# ADR-003: SFT mit Tool-Call- und Thinking-Beispielen, Eval-Gate vor Deployment
**Status:** akzeptiert, noch nicht umgesetzt · 2026-12-13

## Kontext
Ein QLoRA nur auf Fließtext und Q&A verschiebt das Modell weg vom Tool-Call-Format und vom
Denkmodus (Catastrophic Forgetting in genau den Fähigkeiten, die ein Agent braucht).

## Entscheidung
- `prepare_corpus.py` bekommt eine dritte Quelle `data/agentic/*.jsonl` mit Tool-Call-Verläufen
  im Qwen3-Chat-Template (Tool-Schema, `<tool_call>`, Tool-Ergebnis, Antwort).
- Ein Teil der Dialoge wird mit `enable_thinking=True` und `<think>`-Spuren trainiert.
- Mischung als Ausgangswert: ~60 % Domänentexte, ~30 % Tool-Verläufe, ~10 % Thinking.
- `max_seq_len` auf mindestens 8192, damit Tool-Verläufe nicht abgeschnitten werden.
- Rang niedrig halten (r=16) und Stufe `pretrain` kürzer, um das Basismodell weniger zu verschieben.
- **Eval-Gate:** fester Satz von ~50 Tool-Aufgaben. Das ft-Modell muss Format-Trefferquote und
  Aufgabenerfolg des Basismodells mindestens zu 95 % halten, sonst kein Deployment.

## Alternativen
- **Kein Tool-Training, nur Router.** Funktioniert (ADR-002), verdoppelt aber Modellwechsel.
- **Tool-Verläufe synthetisch vom 27B erzeugen lassen.** Wird gemacht — als Quelle für
  `data/agentic/`, gefiltert auf erfolgreiche Läufe aus der eigenen Runtime.

## Konsequenzen
- Die Runtime protokolliert erfolgreiche Tool-Verläufe exportierbar als JSONL → eigener Datensatz.
- Mehr Trainingszeit; 8B lokal bleibt auf der RX 9070 XT machbar, 14B+ auf RunPod.
