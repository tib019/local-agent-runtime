# ADR-008: SSE-Streaming im Provider, TTS satzweise
**Status:** akzeptiert, Streaming umgesetzt, Sprachausgabe offen · 2026-12-13

## Kontext
Der OpenAI-kompatible Adapter lief mit `stream: false`. Für Sprache heißt das: Stille, bis die
komplette Antwort fertig ist.

## Entscheidung
Adapter auf SSE umstellen (`stream: true`, Tool-Call-Deltas zusammensetzen). Der Agent gibt
`text_delta` an einen Listener weiter; der Voice-Daemon schneidet an Satzgrenzen und spricht
sofort. Thinking-Inhalte (`<think>`) werden nie gesprochen.

## Alternativen
- **Nicht streamen, nur kurze Antworten erzwingen.** Schlechteres Reasoning. Verworfen.

## Konsequenzen
- Tool-Call-Deltas müssen robust zusammengesetzt werden (Ollama und llama.cpp unterscheiden sich).
