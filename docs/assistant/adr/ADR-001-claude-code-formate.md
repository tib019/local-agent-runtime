# ADR-001: Eigene Runtime, aber die Formate von Claude Code
**Status:** akzeptiert · 2026-12-13

## Kontext
`agent/` ist eine eigene Agenten-Runtime. Sie hatte drei Tools (`read_file`, `search_files`, `shell`), keine Hooks,
keine Skills, keine Plugins, kein MCP. Vorgabe: ein komplettes Tool-Set nach bewährtem Vorbild,
bei dem nichts fehlt.

## Entscheidung
Die Runtime bleibt eigen. Tool-Namen, Parameter und Semantik, Hook-Events und Hook-Protokoll,
`SKILL.md`, `plugin.json` und `.mcp.json` folgen Claude Code.

Tool-Set: `bash` (mit Hintergrundmodus), `bash_output`, `kill_shell`, `read`, `write`, `edit`,
`multi_edit`, `glob`, `grep`, `ls`, `web_fetch`, `web_search`, `todo_write`, `task` (Subagent),
`notebook_edit`, `ask_user`, `skill`, dazu alle MCP-Tools als `mcp__<server>__<tool>`.

Hook-Events: `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop`,
`SubagentStop`, `PreCompact`, `SessionEnd`, `Notification`. Hook-Befehle bekommen JSON auf stdin,
Exit-Code 2 blockiert und gibt stderr an das Modell zurück.

## Alternativen
- **Claude Code über Ollamas Anthropic-API nutzen.** Sofort lauffähig, aber geschlossener Kern,
  der nicht in den Voice-Daemon integrierbar ist. Verworfen als Basis,
  bleibt als Vergleichsmaßstab.
- **OpenCode / Nanocoder forken.** Fremde Architektur, eigenes Plugin-Format. Verworfen.
- **Eigene Formate.** Würde jeden vorhandenen Skill und Hook zum Umbau zwingen. Verworfen.

## Konsequenzen
- Vorhandene Skills (`~/.claude/skills`) und Hooks laufen mit, `.claude/`-Pfade werden mitgelesen.
- Änderungen an Claude Codes Formaten müssen beobachtet werden; Abweichungen werden hier nachgetragen.
