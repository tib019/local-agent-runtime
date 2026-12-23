# Tooling-Referenz (Phase 1)

Vorbild ist Claude Code (ADR-001). Namen in Settings dürfen auch in Claude-Code-Schreibweise
stehen (`Bash`, `Edit`, …); sie werden abgebildet.

## Built-in Tools

| Tool | Zweck | Stufe |
|---|---|---|
| `bash` | Shell (bash/zsh, unter Windows PowerShell), Arbeitsverzeichnis bleibt erhalten, Timeout bis 600 s, `run_in_background` | high |
| `bash_output` / `kill_shell` | Hintergrund-Shells lesen / beenden | low |
| `read` | Datei mit Zeilennummern, `offset`/`limit`, Notebooks zellenweise | low |
| `write` | Datei anlegen/überschreiben (bestehende nur nach `read`) | medium |
| `edit` / `multi_edit` | exakte Ersetzung, eindeutig oder `replace_all`; multi_edit atomar | medium |
| `notebook_edit` | Jupyter-Zelle ersetzen/einfügen/löschen | medium |
| `glob` | Dateien per Muster, neueste zuerst | low |
| `grep` | ripgrep mit `content`/`files_with_matches`/`count`, `-A/-B/-C`, `glob`, `type` | low |
| `ls` | Verzeichnis listen | low |
| `web_fetch` | Seite als Text, abschnittsweise. Nur gesehene Adressen laufen frei, sonst Nachfrage | low |
| `github` | Lesen auf GitHub über `gh` (Repos, Dateien, Issues, PRs, Suche), ändert nichts | low |
| `web_search` | Websuche über eigene SearXNG-Instanz (`LOCAL_AGENT_SEARXNG_URL`, Standard `http://localhost:8888`) | low |
| `todo_write` | Aufgabenliste der Sitzung | low |
| `task` | Subagent mit frischem Kontext, optional `subagent_type` aus `agents/*.md` | medium |
| `ask_user` | Rückfrage an den Nutzer | low |
| `skill` | SKILL.md laden | low |
| `mcp__<server>__<tool>` | alle Tools verbundener MCP-Server (stdio und HTTP) | medium |

## Rechte

Modi: `default` (low frei, Rest fragt), `acceptEdits` (nur bash fragt), `plan` (nur lesende Tools),
`dontAsk`, `bypassPermissions`. Reihenfolge: deny > ask > allow > Modus.

```json
{
  "permissions": {
    "defaultMode": "acceptEdits",
    "allow": ["bash(git status:*)", "bash(npm run test:*)", "edit(src/**)", "web_fetch(domain:github.com)"],
    "ask":   ["bash(git push:*)"],
    "deny":  ["edit(/etc/**)", "bash(sudo rm:*)"]
  }
}
```

Bei `bash` gilt `allow` nur, wenn **alle** Teilbefehle (`&&`, `;`, `|`) passen; `deny`/`ask`
greifen, wenn **einer** passt.

## Sicherheits-Guard (ADR-006)

Eingebauter PreToolUse-Hook, fragt auch im `bypassPermissions`-Modus nach bei: `rm -rf` auf
`/ ~ $HOME /etc /usr …`, `dd of=/dev/…`, `mkfs`/`wipefs`, Fork-Bombe, `curl | sh`, `chmod -R … /`,
Herunterfahren, `git push --force`, `git reset --hard`, `git clean -f`, Schreiben in `/etc /boot /usr`.
Ohne erreichbaren Nutzer wird blockiert. Abschalten: `"guard": { "enabled": false }`.

## Settings-Dateien

`~/.local-agent/settings.json` → `<projekt>/.local-agent/settings.json` → `<projekt>/.local-agent/settings.local.json`,
dazu `<projekt>/.mcp.json`.

## Hooks

Format und Protokoll wie Claude Code. JSON auf stdin, Exit 2 blockiert (stderr → Modell),
JSON-Ausgabe mit `decision`, `continue`, `hookSpecificOutput.permissionDecision`, `additionalContext`, `updatedInput`.

Events: `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop`, `SubagentStop`,
`PreCompact`, `SessionEnd`, `Notification`.

Snapshot vor jeder Sitzung (btrfs/snapper):

```json
{
  "hooks": {
    "SessionStart": [{ "hooks": [{ "type": "command", "command": "command -v snapper >/dev/null && sudo -n snapper create -d local-agent-session || true", "timeout": 30 }] }],
    "PostToolUse":  [{ "matcher": "edit|write|multi_edit", "hooks": [{ "type": "command", "command": "jq -r .tool_input.file_path | xargs -r npx prettier --write 2>/dev/null || true" }] }]
  }
}
```

## Skills, Agents, Commands, Plugins

| Was | Wo (aufsteigende Priorität) |
|---|---|
| Skills | `~/.claude/skills`, `~/.local-agent/skills`, Plugin `skills/`, `<projekt>/.claude/skills`, `<projekt>/.local-agent/skills` — je `<name>/SKILL.md` |
| Subagenten | dieselben Orte mit `agents/*.md` (Frontmatter `name`, `description`, `tools`, `model`) |
| Slash-Befehle | dieselben Orte mit `commands/*.md`, `$ARGUMENTS` wird ersetzt |
| Plugins | `~/.local-agent/plugins/<name>/` und `<projekt>/.local-agent/plugins/<name>/` mit `.claude-plugin/plugin.json`, darin `skills/`, `agents/`, `commands/`, `hooks/hooks.json`, `.mcp.json`; `${CLAUDE_PLUGIN_ROOT}` wird ersetzt. Abschalten über `enabledPlugins: { "<name>": false }` |

`~/.claude`-Pfade werden mitgelesen (`includeClaudeDirs: false` schaltet das ab), Hooks aus
Claude-Code-Settings dagegen nicht — die gehören in `~/.local-agent/settings.json`.

## Noch offen (Phase 2+)

- Router zwischen ft-Modell und Ausführungsmodell (ADR-002)
- Git-Checkpoints vor Schreib-Tools, Rewind
- Bilder an das Modell geben (`read` auf PNG/Screenshots) — braucht ein Vision-Modell
- Desktop-MCP-Server (ADR-005), Voice-Daemon (ADR-004)
- Export erfolgreicher Tool-Verläufe als SFT-Daten (ADR-003)
