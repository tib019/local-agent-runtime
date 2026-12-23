"""
chat.py – Interaktiver Chat mit Local Agent
================================================
Nutzt Ollama für lokale Inferenz mit dem fine-getuned Modell.
Fallback auf Qwen 3.8-27B, wenn kein Fine-Tune verfügbar ist.

Voraussetzungen:
  1. Ollama installiert: https://ollama.ai
  2. Modell in Ollama importiert:
       ollama create local-agent -f Modelfile
  3. pip install -r requirements_inference.txt

Nutzung:
  python chat.py                    # normaler Chat
  python chat.py --rag              # mit ChromaDB RAG-Kontext
  python chat.py --model hf.co/unsloth/Qwen3.8-27B-GGUF:UD-Q3_K_XL  # alternatives Modell
"""

import sys
import argparse
import requests
import json
from pathlib import Path

# Repo-Wurzel in den Suchpfad: Bei `python inference/chat.py` liegt dort sonst nur inference/.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

# Optional: RAG-Support
try:
    from rag.retriever import CorpusRetriever
    HAS_RAG = True
except ImportError:
    HAS_RAG = False

OLLAMA_URL   = 'http://localhost:11434'
DEFAULT_MODEL = 'local-agent'
# Ersatz, wenn das eigene Modell fehlt: Qwen 3.8-27B, 16-GB-Variante
FALLBACK_MODEL = 'hf.co/unsloth/Qwen3.8-27B-GGUF:UD-Q3_K_XL'

SYSTEM_PROMPT = """Du bist Local Agent, ein lokaler Assistent. Antworte auf Deutsch, präzise und sachlich. Nenne Quellen, wenn möglich."""


def check_ollama() -> bool:
    """Prüft ob Ollama läuft."""
    try:
        r = requests.get(f'{OLLAMA_URL}/api/tags', timeout=3)
        return r.status_code == 200
    except Exception:
        return False


def find_model(wanted: str, available: list) -> 'str | None':
    """Liefert den Ollama-Namen zu `wanted` (ohne Tag = ':latest'), sonst None."""
    w = wanted.lower()
    for name in available:
        n = name.lower()
        if n == w or n == f'{w}:latest':
            return name
    return None


def list_models() -> list:
    """Listet verfügbare Ollama-Modelle."""
    try:
        r = requests.get(f'{OLLAMA_URL}/api/tags', timeout=5)
        if r.status_code == 200:
            return [m['name'] for m in r.json().get('models', [])]
    except Exception:
        pass
    return []


def chat_stream(model: str, messages: list) -> str:
    """Streamt eine Antwort von Ollama."""
    payload = {
        'model': model,
        'messages': messages,
        'stream': True,
        'options': {
            'temperature': 0.7,
            'top_p': 0.9,
            'num_predict': 512,
        }
    }
    response_text = ''
    try:
        with requests.post(
            f'{OLLAMA_URL}/api/chat',
            json=payload,
            stream=True,
            timeout=120
        ) as resp:
            for line in resp.iter_lines():
                if line:
                    chunk = json.loads(line)
                    if 'message' in chunk:
                        token = chunk['message'].get('content', '')
                        print(token, end='', flush=True)
                        response_text += token
                    if chunk.get('done'):
                        break
    except Exception as e:
        print(f'\n[Fehler: {e}]')
    print()
    return response_text


def format_with_rag(user_input: str, retriever) -> str:
    """Ergänzt Benutzerfrage mit RAG-Kontext."""
    context_docs = retriever.retrieve(user_input, k=3)
    if not context_docs:
        return user_input
    context = '\n\n'.join([f'[{d["source"]}]: {d["text"][:400]}' for d in context_docs])
    return (
        f'{user_input}\n\n'
        f'Relevanter Kontext aus dem Korpus:\n{context}'
    )


def main():
    parser = argparse.ArgumentParser(description='Local Agent Chat')
    parser.add_argument('--model', default=DEFAULT_MODEL,
                        help=f'Ollama-Modell (Standard: {DEFAULT_MODEL})')
    parser.add_argument('--rag', action='store_true',
                        help='ChromaDB RAG-Kontext aktivieren')
    parser.add_argument('--no-system', action='store_true',
                        help='System-Prompt deaktivieren')
    args = parser.parse_args()

    # Ollama prüfen
    if not check_ollama():
        print('FEHLER: Ollama läuft nicht. Starte mit: ollama serve')
        sys.exit(1)

    # Modell prüfen
    available = list_models()
    model = find_model(args.model, available)
    if model is None:
        model = find_model(FALLBACK_MODEL, available)
        if model is None:
            print(f'FEHLER: Kein passendes Modell gefunden. Verfügbar: {available}')
            print(f'Importiere das Modell mit: ollama pull {FALLBACK_MODEL}')
            sys.exit(1)
        print(f'Modell "{args.model}" nicht gefunden. Fallback auf: {model}')

    # RAG initialisieren
    retriever = None
    if args.rag:
        if not HAS_RAG:
            print('RAG nicht verfügbar. Installiere: pip install chromadb sentence-transformers')
        else:
            try:
                retriever = CorpusRetriever()
                print(f'RAG aktiv: {retriever.count()} Dokumente im Index')
            except Exception as e:
                print(f'RAG-Fehler: {e}')

    # Chat-Session
    print()
    print('╔══════════════════════════════════════════════╗')
    print('║              Local Agent – Chat              ║')
    print('╚══════════════════════════════════════════════╝')
    print(f'  Modell: {model}{"  [RAG aktiv]" if retriever else ""}')
    print('  Beenden mit: exit, quit oder Ctrl+C')
    print()

    history = []
    if not args.no_system:
        history.append({'role': 'system', 'content': SYSTEM_PROMPT})

    try:
        while True:
            user_input = input('\nDu: ').strip()
            if not user_input:
                continue
            if user_input.lower() in ('exit', 'quit', 'bye', ':q'):
                print('\nTschüss.')
                break

            # Sonderbefehle
            if user_input == '/clear':
                history = []
                if not args.no_system:
                    history.append({'role': 'system', 'content': SYSTEM_PROMPT})
                print('[Geschichte gelöscht]')
                continue
            if user_input == '/history':
                for msg in history:
                    if msg['role'] != 'system':
                        print(f"  [{msg['role']}]: {msg['content'][:80]}...")
                continue

            # RAG-Kontext einbauen
            augmented = format_with_rag(user_input, retriever) if retriever else user_input
            history.append({'role': 'user', 'content': augmented})

            print(f'\nLocal Agent: ', end='', flush=True)
            response = chat_stream(model, history)

            if response:
                history.append({'role': 'assistant', 'content': response})
            else:
                history.pop()

    except KeyboardInterrupt:
        print('\n\nUnterbrochen.')


if __name__ == '__main__':
    main()
