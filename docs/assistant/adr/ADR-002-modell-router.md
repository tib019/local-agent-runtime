# ADR-002: Zwei Modelle per Router
**Status:** akzeptiert, noch nicht umgesetzt · 2026-12-13

## Kontext
Das Trainingsskript für `local-agent-ft` (QLoRA auf Qwen3-8B) arbeitet mit `enable_thinking=False`,
2048 Tokens Kontext und ohne Tool-Call-Beispiele. Tool-Calling und Reasoning sind damit nicht abgesichert. `local-agent` (Qwen3.8-27B + System-Prompt) ist unverändert und kann beides.

## Entscheidung
Der Agent bekommt einen Router: Turns ohne Tool-Bedarf (Gespräch) gehen an das
ft-Modell; sobald Tools gebraucht werden, übernimmt das unveränderte Modell mit demselben
System-Prompt. Die Entscheidung trifft eine Regel (Tool-Bedarf im Prompt / Skill / Subagent),
später optional ein kleines Klassifikationsmodell.

## Alternativen
- **Nur ft-Modell.** Erst sinnvoll, wenn es das Eval-Gate aus ADR-003 besteht.
- **Nur unverändertes Modell mit System-Prompt.** Verliert die Anpassung an die Domäne.

## Konsequenzen
- Zwei Modelle im VRAM ist auf 16 GB nicht drin → Ollama lädt um (Latenz beim Wechsel), siehe ADR-007.
- Fällt weg, sobald ein ft-Modell das Gate besteht.
