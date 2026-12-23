# ADR-007: GPU fürs LLM, Speech auf CPU
**Status:** akzeptiert · 2026-12-13

## Kontext
RX 9070 XT, 16 GB. Qwen3.8-27B in Q3 belegt fast alles; ein 8B-ft in Q4 ~5–6 GB plus Kontext.

## Entscheidung
- LLM bekommt die GPU. Kontext für Agentenbetrieb ≥ 32k (Ziel 64k), KV-Cache als q8_0.
- whisper.cpp und Piper auf CPU; whisper auf Vulkan nur, wenn das aktive Modell Platz lässt.
- Ollama `keep_alive` lang für das Ausführungsmodell, damit der Router nicht ständig umlädt.
- Für MoE-Coding (Qwen3.6-35B-A3B) bleibt llama.cpp mit teilweisem CPU-Offload die Alternative.

## Alternativen
- **Zweite GPU / mehr VRAM kaufen.** Aktuell bewusst nicht (Speichermarkt).

## Konsequenzen
- Modellwechsel im Router kostet einige Sekunden; der Router bevorzugt deshalb, beim
  Ausführungsmodell zu bleiben, solange eine Aufgabe läuft.
