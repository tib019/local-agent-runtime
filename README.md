# Local Agent Runtime

Agenten-Runtime für lokale Sprachmodelle, geschrieben in TypeScript. Das Modell läuft über Ollama, llama.cpp oder eine
andere OpenAI-kompatible Schnittstelle und arbeitet mit Dateien, Shell, Websuche und Subagenten. Dazu kommen
Python-Skripte für einen eigenen Korpus, RAG und QLoRA-Fine-Tuning.

Privatprojekt von Tobias Buß, entwickelt mit KI-Unterstützung (Claude Code).

## Was das Projekt kann

| Bereich | Stand |
|---|---|
| Agent-Loop mit Streaming, Kontextbudget und Kompaktierung | umgesetzt |
| Werkzeuge: Shell, Dateien, Suche, Web, GitHub lesend, Word- und PDF-Export | umgesetzt |
| Rechte je Argument, z. B. `bash(git push:*)`, und ein Guard für unumkehrbare Befehle | umgesetzt |
| Hooks, Skills, Subagenten, Plugins und MCP in den Dateiformaten von Claude Code | umgesetzt |
| Pläne mit Umsetzer- und Prüfer-Subagent abarbeiten | umgesetzt |
| Korpus-Aufbau, RAG mit ChromaDB, QLoRA-Skript mit Unsloth | als Skripte vorhanden |
| Modell-Router und Modell-Eval | geplant |
| Sprachsteuerung, Desktop- und Browser-Bedienung | geplant |

**Nicht enthalten:** trainierte Gewichte, Trainingsdaten und Messwerte zur Modellqualität. Das Basismodell ist ein
vorhandenes Qwen-Modell und kein selbst entwickeltes Sprachmodell.

## Aufbau

```mermaid
graph LR
  U[Nutzer] --> CLI[CLI / REPL]
  CLI --> A[Agent-Loop]
  A <--> P[Provider: Ollama, llama.cpp, OpenAI-kompatibel]
  A --> R[Rechte, Hooks, Guard]
  R --> T[Werkzeuge und MCP]
  T --> A
```

| Ordner | Inhalt |
|---|---|
| [`agent/`](agent/) | Agenten-Runtime in TypeScript mit Tests |
| [`training/`](training/) | Korpus-Aufbau und QLoRA-Fine-Tuning |
| [`rag/`](rag/) | Vektorindex und Suche mit ChromaDB |
| [`inference/`](inference/) | einfacher Chat über Ollama, auf Wunsch mit RAG |
| [`docs/`](docs/) | Architektur, Scope und Entscheidungen (ADRs) |

## Agent starten

```bash
cd agent
bun install
bun run dev        # ohne Konfiguration läuft ein Test-Provider ohne echtes Modell
```

Anbindung an ein lokales Modell, Rechte und Befehle stehen in [`agent/README.md`](agent/README.md).

## Tests

```bash
cd agent
npm run check      # Typprüfung
bun test
```

Die Tests decken nur die Runtime in `agent/` ab. Einige laufen nur unter Windows und werden sonst übersprungen.
Für die Python-Skripte gibt es noch keine automatischen Tests.

## Chat mit RAG

```bash
pip install -r requirements_inference.txt
pip install pypdf                               # nur für PDF-Dateien im Korpus
ollama create local-agent -f Modelfile
python training/prepare_corpus.py               # baut data/pretrain.jsonl und data/sft.jsonl
python rag/build_index.py
python inference/chat.py --rag
```

Die Quellen sind austauschbar: `training/sources.json` enthält zwei gemeinfreie Beispieltexte, eigene Dateien
kommen nach `data/corpus/own/`, `data/books/<kategorie>/` und `data/qa/`. Alles unter `data/` bleibt lokal.

## Fine-Tuning

```bash
pip install -r requirements_train.txt
python training/finetune_qlora.py               # QLoRA auf Qwen3-8B, Export als GGUF
ollama create local-agent-ft -f models/local-agent-ft-v2/gguf/Modelfile
```

Braucht Linux mit CUDA (NVIDIA) oder ROCm (AMD). Urheberrechtlich geschützte Texte und damit trainierte Modelle
nicht veröffentlichen.

## Lizenz

MIT, siehe [LICENSE](LICENSE).
