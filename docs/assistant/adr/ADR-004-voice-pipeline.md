# ADR-004: Voice-Pipeline openWakeWord → VAD → whisper.cpp → Agent-Stream → Piper
**Status:** akzeptiert, noch nicht umgesetzt · 2026-12-13

## Kontext
Sprache rein, Sprache raus, komplett lokal, auf einer AMD-GPU (RX 9070 XT), deren VRAM
weitgehend das LLM belegt.

## Entscheidung
- **Weckwort:** openWakeWord (eigenes Wort trainierbar, läuft auf CPU)
- **Sprachende:** Silero VAD
- **STT:** whisper.cpp mit `large-v3-turbo`, Vulkan-Backend wenn VRAM frei, sonst CPU
- **TTS:** Piper, deutsche Stimme, satzweise aus dem Text-Stream (ADR-008)
- Eigener Python-Daemon `voice/`, spricht über Unix-Socket mit dem Agenten
- **Bestätigung per Sprache** für alles, was der Sicherheits-Guard als destruktiv einstuft (ADR-006)

## Alternativen
- **faster-whisper.** CTranslate2 ist auf NVIDIA/CUDA ausgerichtet; auf AMD unsicher. Verworfen.
- **Home Assistant Assist / Wyoming.** Gut für Smart Home, aber ein zweites Ökosystem. Kann später
  als Wyoming-Brücke angebunden werden.
- **Pipecat.** Gut für Telefonie/WebRTC, für lokal Overkill.

## Konsequenzen
- Spracherkennung auf CPU kostet ~1–2 s bei kurzen Befehlen; akzeptiert.
- Fehl-Trigger des Weckworts werden durch die Sprachbestätigung entschärft.
