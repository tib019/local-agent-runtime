"""
finetune_qlora.py – QLoRA-Fine-Tuning für Local Agent (Qwen3 + Unsloth)
==========================================================================
Trainiert einen LoRA-Adapter auf einem Qwen3-Basismodell in zwei Stufen:

  1. pretrain  Fließtext aus data/pretrain.jsonl  → Wissen und Sprache der Quellen
  2. sft       Dialoge aus data/sft.jsonl         → Rolle und Antwortverhalten

Danach wird das Modell als GGUF exportiert und ein Ollama-Modelfile geschrieben,
sodass es als `local-agent-ft` neben dem Antwortmodell `local-agent` läuft.

Vorher den Korpus bauen:  python training/prepare_corpus.py

Basismodell (--base-model oder LOCAL_AGENT_BASE_MODEL)
  unsloth/Qwen3-4B   schnelle Testläufe                ~6 GB VRAM
  unsloth/Qwen3-8B   Standard, lokal auf RX 9070 XT    ~10 GB VRAM
  unsloth/Qwen3-14B  lokal sehr knapp, besser RunPod   ~16 GB VRAM
  größer (27B+)      nur RunPod o. Ä.                  24+ GB VRAM

Umgebung
  - Linux mit ROCm 7.2+ (AMD) oder CUDA (NVIDIA), Unsloth: siehe requirements_train.txt
  - Unter Windows mit AMD ist QLoRA (bitsandbytes) nicht zuverlässig → Ubuntu-Dual-Boot

Beispiele
  python training/finetune_qlora.py                          # pretrain + sft, Qwen3-8B
  python training/finetune_qlora.py --base-model unsloth/Qwen3-4B --max-steps 30   # Rauchtest
  python training/finetune_qlora.py --stage sft --resume models/local-agent-ft-v2/lora
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

ROOT     = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / 'data'

SYSTEM_PROMPT = (
    'Du bist Local Agent, ein lokaler Assistent. Antworte auf Deutsch, präzise und sachlich. '
    'Nenne Quellen, wenn möglich.'
)

LORA_TARGETS = ['q_proj', 'k_proj', 'v_proj', 'o_proj', 'gate_proj', 'up_proj', 'down_proj']


def parse_args() -> argparse.Namespace:
    ap = argparse.ArgumentParser(description='QLoRA-Fine-Tuning für Local Agent')
    ap.add_argument('--base-model', default=os.getenv('LOCAL_AGENT_BASE_MODEL', 'unsloth/Qwen3-8B'))
    ap.add_argument('--stage', choices=['all', 'pretrain', 'sft'], default='all')
    ap.add_argument('--out', default=str(ROOT / 'models' / 'local-agent-ft-v2'))
    ap.add_argument('--resume', default=None, help='vorhandenen LoRA-Adapter weitertrainieren')
    ap.add_argument('--max-seq-len', type=int, default=2048)
    ap.add_argument('--rank', type=int, default=32)
    ap.add_argument('--alpha', type=int, default=32)
    ap.add_argument('--batch', type=int, default=2)
    ap.add_argument('--grad-accum', type=int, default=8)
    ap.add_argument('--pretrain-epochs', type=float, default=1.0)
    ap.add_argument('--sft-epochs', type=float, default=3.0)
    ap.add_argument('--lr', type=float, default=2e-4)
    ap.add_argument('--max-steps', type=int, default=-1, help='Schritte je Stufe begrenzen (Test)')
    ap.add_argument('--gguf-quant', default='q4_k_m', help='GGUF-Quantisierung, leer = kein Export')
    return ap.parse_args()


def read_jsonl(path: Path) -> list[dict]:
    if not path.exists():
        sys.exit(f'Fehlt: {path}\nZuerst ausführen: python training/prepare_corpus.py')
    with open(path, encoding='utf-8') as f:
        return [json.loads(line) for line in f if line.strip()]


def to_chat_text(tokenizer, messages: list[dict]) -> str:
    if messages[0]['role'] != 'system':
        messages = [{'role': 'system', 'content': SYSTEM_PROMPT}] + messages
    try:  # Qwen3: Denkmodus für Trainingsdialoge aus
        return tokenizer.apply_chat_template(messages, tokenize=False, enable_thinking=False)
    except TypeError:
        return tokenizer.apply_chat_template(messages, tokenize=False)


def train_stage(model, tokenizer, texts: list[str], args, *, epochs: float, responses_only: bool, name: str):
    from datasets import Dataset
    from trl import SFTConfig, SFTTrainer

    dataset = Dataset.from_dict({'text': texts}).shuffle(seed=3407)
    print(f'\n  Stufe {name}: {len(dataset)} Beispiele, {epochs} Epoche(n)')
    trainer = SFTTrainer(
        model=model,
        tokenizer=tokenizer,
        train_dataset=dataset,
        args=SFTConfig(
            output_dir=str(Path(args.out) / f'checkpoints-{name}'),
            dataset_text_field='text',
            max_seq_length=args.max_seq_len,
            packing=not responses_only,       # Fließtext packen, Dialoge einzeln
            per_device_train_batch_size=args.batch,
            gradient_accumulation_steps=args.grad_accum,
            num_train_epochs=epochs,
            max_steps=args.max_steps,
            learning_rate=args.lr if name == 'sft' else args.lr / 2,
            lr_scheduler_type='cosine',
            warmup_ratio=0.03,
            weight_decay=0.01,
            optim='adamw_8bit',
            logging_steps=10,
            save_steps=200,
            save_total_limit=2,
            report_to='none',
            seed=3407,
        ),
    )
    if responses_only:  # nur auf die Antworten trainieren, nicht auf Fragen/System-Prompt
        from unsloth.chat_templates import train_on_responses_only
        trainer = train_on_responses_only(
            trainer,
            instruction_part='<|im_start|>user\n',
            response_part='<|im_start|>assistant\n',
        )
    trainer.train()


def write_modelfile(gguf_dir: Path) -> Path | None:
    ggufs = sorted(gguf_dir.rglob('*.gguf'), key=lambda p: p.stat().st_size, reverse=True)
    if not ggufs:
        return None
    modelfile = gguf_dir / 'Modelfile'
    modelfile.write_text(
        f'FROM ./{ggufs[0].relative_to(gguf_dir).as_posix()}\n\n'
        f'SYSTEM """{SYSTEM_PROMPT}"""\n\n'
        'PARAMETER temperature 0.7\nPARAMETER top_p 0.9\n',
        encoding='utf-8',
    )
    return modelfile


def main() -> int:
    args = parse_args()
    try:
        from unsloth import FastLanguageModel
    except ImportError:
        print('Unsloth fehlt. Installation: siehe requirements_train.txt (Linux + ROCm/CUDA).')
        return 1

    print('Local Agent – QLoRA-Fine-Tuning')
    print('=' * 50)
    print(f'  Basismodell: {args.base_model}')
    print(f'  Stufe(n):    {args.stage}')
    print(f'  Ausgabe:     {args.out}')

    model, tokenizer = FastLanguageModel.from_pretrained(
        model_name=args.resume or args.base_model,
        max_seq_length=args.max_seq_len,
        load_in_4bit=True,
    )
    if not args.resume:
        model = FastLanguageModel.get_peft_model(
            model,
            r=args.rank,
            lora_alpha=args.alpha,
            lora_dropout=0,
            target_modules=LORA_TARGETS,
            bias='none',
            use_gradient_checkpointing='unsloth',
            random_state=3407,
        )

    if args.stage in ('all', 'pretrain'):
        rows = read_jsonl(DATA_DIR / 'pretrain.jsonl')
        eos = tokenizer.eos_token or ''
        train_stage(model, tokenizer, [r['text'] + eos for r in rows], args,
                    epochs=args.pretrain_epochs, responses_only=False, name='pretrain')

    if args.stage in ('all', 'sft'):
        rows = read_jsonl(DATA_DIR / 'sft.jsonl')
        train_stage(model, tokenizer, [to_chat_text(tokenizer, r['messages']) for r in rows], args,
                    epochs=args.sft_epochs, responses_only=True, name='sft')

    out = Path(args.out)
    lora_dir = out / 'lora'
    model.save_pretrained(str(lora_dir))
    tokenizer.save_pretrained(str(lora_dir))
    print(f'\n  LoRA-Adapter gespeichert: {lora_dir}')

    if args.gguf_quant:
        gguf_dir = out / 'gguf'
        print(f'  Exportiere GGUF ({args.gguf_quant}) …')
        model.save_pretrained_gguf(str(gguf_dir), tokenizer, quantization_method=args.gguf_quant)
        modelfile = write_modelfile(gguf_dir)
        if modelfile:
            print('\n  In Ollama laden (auch unter Windows, Ordner dorthin kopieren):')
            print(f'    ollama create local-agent-ft -f "{modelfile}"')
            print('    ollama run local-agent-ft')
    print('\n  Fertig.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
