# CONTEXT.md — Local Agent Home-Assistant

## 1 · Auftrag

Zielbild, nicht Ist-Stand: Umgesetzt ist Phase 1, dazu Streaming aus Phase 2. Router, Modell-Eval, Sprache, OS-Dienst
und Desktop-Steuerung sind geplant.

Aus Local Agent soll ein lokaler Home-Assistant werden, der:

- Sprachbefehle aufnimmt (Weckwort → Spracherkennung) und als Prompt an den Agenten gibt
- auf OS-Ebene läuft (Dienst, startet mit der Sitzung, Zugriff auf Dateisystem, Desktop und CLI)
- komplett lokal antwortet (lokales Modell, eigener System-Prompt)
- volles Tooling hat, wie es aktuelle Coding-Agenten bieten (Referenz: Claude Code)
- agentisches Coding sicher betreibt, ohne den Zugriff künstlich einzuschränken
- über Plugins, Hooks und Skills erweiterbar ist
- gut reasoned

**Erfolg misst sich an:** Ein Sprachbefehl wie „leg im Projekt X einen Branch an, fix den
fehlschlagenden Test und sag mir, was es war“ läuft ohne Tastatur bis zum Ergebnis durch, und
ein falsch erkanntes Weckwort oder eine manipulierte Datei kann dabei nichts Unumkehrbares auslösen.

## 2 · Scope — was ausdrücklich NICHT gebaut wird

- **Kein eigener Kernel-Agent.** Der Assistent läuft im Userspace als systemd-User-Dienst.
  Root-Aktionen gehen über gezielte sudo/polkit-Regeln, nicht über einen Root-Prozess.
- **Kein eigenes Speech-Modell.** whisper.cpp, Piper, openWakeWord werden genutzt, nicht trainiert.
- **Keine Cloud-Pflicht.** Remote-Provider bleiben möglich, aber nichts setzt sie voraus.
- **Kein eigenes Tool-, Hook- oder Skill-Format.** Formate von Claude Code werden übernommen
  (ADR-001), damit vorhandene Skills, Hooks und MCP-Server ohne Umbau laufen.
- **Keine GUI in Phase 1–3.** CLI/REPL plus Sprachschnittstelle. Ein Tray/Overlay kommt frühestens Phase 5.
- **Kein Multi-User.** Ein Rechner, ein Nutzer.

## 3 · Architektur & Stack

```mermaid
graph LR
  Mic[Mikrofon] --> WW[openWakeWord]
  WW --> VAD[Silero VAD]
  VAD --> STT[whisper.cpp<br/>large-v3-turbo]
  STT -->|Prompt| D[local-agent-daemon]
  D --> Agent[Agent-Loop<br/>Hooks · Rechte · Skills]
  Agent --> R{Router}
  R -->|Gespräch| M1[local-agent-ft]
  R -->|Tools / Code| M2[Qwen unverändert]
  Agent --> T[Built-in Tools]
  Agent --> MCP[MCP-Server<br/>Desktop · Browser · …]
  Agent -->|Text-Stream| TTS[Piper TTS]
  TTS --> Spk[Lautsprecher]
```

| Schicht | Stack |
|---|---|
| Agent-Runtime | TypeScript, Bun/Node, `agent/` |
| LLM-Backend | Ollama (OpenAI-kompatibel, SSE), alternativ llama.cpp für MoE |
| Voice | Python-Daemon: openWakeWord, Silero VAD, whisper.cpp (Vulkan/CPU), Piper |
| OS | systemd `--user`, Unix-Socket zwischen Voice-Daemon und Agent |
| Desktop | MCP-Server: ydotool, grim/spectacle, wl-clipboard, AT-SPI, notify-send |
| Sicherheit | Argumentbasierte Rechte, PreToolUse-Guard, btrfs/snapper, Git-Checkpoints |

## 4 · Teststrategie

- **Unit:** jedes Tool einzeln (Lesen, Schreiben, Edit-Eindeutigkeit, Grep, Glob, Bash-Timeout)
- **Regeln:** Rechte- und Hook-Matching. **Negativtest Pflicht:** zu jeder Blockregel ein Test,
  der belegt, dass harmlose Befehle (`ls`, `rm` im Projekt) *nicht* blockiert werden
- **Konsistenz:** Tool-Call-Verlauf, der an den Provider geht, entspricht dem Sessionspeicher
- **Modell-Eval (Gate vor jedem neuen ft-Modell):** fester Satz Tool-Call-Aufgaben;
  Format-Trefferquote und Aufgabenerfolg gegen das unveränderte Basismodell
- **E2E:** Sprachdatei rein → erwartete Tool-Aufrufe → gesprochene Antwort raus

## 5 · ADRs

| Nr | Entscheidung |
|---|---|
| [001](adr/ADR-001-claude-code-formate.md) | Eigene Runtime, aber Tool-, Hook-, Skill-, Plugin- und MCP-Formate von Claude Code |
| [002](adr/ADR-002-modell-router.md) | Zwei Modelle per Router: ft-Modell fürs Gespräch, unverändertes Qwen für Tools |
| [003](adr/ADR-003-training-tool-thinking.md) | SFT bekommt Tool-Call- und Thinking-Beispiele, Eval-Gate vor Deployment |
| [004](adr/ADR-004-voice-pipeline.md) | Voice: openWakeWord → VAD → whisper.cpp → Agent-Stream → Piper |
| [005](adr/ADR-005-os-integration.md) | systemd-User-Dienst, Desktop über MCP, Root nur über gezielte Regeln |
| [006](adr/ADR-006-sicherheit-mechanik.md) | Voller Zugriff, abgesichert durch Mechanik statt Verbote |
| [007](adr/ADR-007-vram-budget.md) | GPU fürs LLM, Speech auf CPU |
| [008](adr/ADR-008-streaming.md) | SSE-Streaming im Provider, TTS satzweise |

## 6 · Repo-Struktur & Doku

```
agent/src/
  runtime/tools/core/     Built-in Tools (ADR-001)
  runtime/hooks/          Hook-Engine
  runtime/skills/         SKILL.md-Loader
  runtime/plugins/        plugin.json-Loader
  runtime/mcp/            MCP-Client (stdio)
  policy/permissions/     Rechte inkl. Argument-Regeln
voice/                    (Phase 3) Python-Voice-Daemon
deploy/systemd/           (Phase 4) Unit-Dateien
docs/assistant/           dieser Plan, ADRs, Tool-Referenz
```

## 7 · Arbeitsweise

- Branch je Phase, PR gegen `main`
- Jede Entscheidung, die später jemand begründen muss, bekommt einen ADR — vor dem Code
- Guardrails, die zählen, werden durch Hook oder Test erzwungen, nicht nur aufgeschrieben

## 8 · Definition of Done

| | |
|---|---|
| **Technisch fertig** | `tsc` sauber, alle Tests grün inkl. Negativtests, Modell-Eval-Gate bestanden |
| **Fachlich abgenommen** | Ablauf auf dem Zielrechner per Sprache durchlaufen und bestätigt |

## Phasen

| Phase | Inhalt | Abnahme |
|---|---|---|
| **1 · Tooling** | Komplettes Tool-Set, Hooks, Skills, Plugins, MCP, Argument-Rechte, Agent-Loop ohne 3-Schritt-Limit | Coding-Aufgabe über CLI mit unverändertem Qwen läuft durch |
| **2 · Modell** | SSE-Streaming, Router, SFT-Datensatz mit Tool/Thinking, Eval-Gate | ft-Modell besteht Gate oder Router übernimmt |
| **3 · Voice** | Python-Voice-Daemon, Socket zum Agenten, Sprachbestätigung | Sprachbefehl → Antwort gesprochen |
| **4 · OS** | systemd-Units, Desktop-MCP-Server, sudo/polkit-Regeln, snapper-Hook | läuft nach Login ohne Terminal |
| **5 · Komfort** | Barge-in, Tray, Notifications, eigenes Wake-Word trainieren | Alltagsbetrieb eine Woche |
