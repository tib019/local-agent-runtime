# Agent-Runtime

Lokale, provider-unabhängige Agenten-Runtime in TypeScript. Ziel:

- Code- und Dateiarbeit
- Shell-Automation
- später Browser- und Desktop-Bedienung
- kontrollierte autonome Arbeitsabläufe

## Status

Frühe Aufbauphase. Vorhanden sind:

- Agentenkern mit REPL und Einmal-Modus, Agent-Loop bis zu 100 Durchläufe, Streaming (SSE)
- Provider-Schicht: `stub-local` (Test) und `openai-compatible` (Ollama, llama.cpp, entfernte APIs)
- Komplettes Tool-Set nach Vorbild Claude Code: bash, read, write, edit, multi_edit, notebook_edit,
  glob, grep, ls, web_fetch, web_search, todo_write, task (Subagenten), ask_user, skill, MCP
- Hooks, Skills, Subagenten, Slash-Befehle, Plugins und MCP im Claude-Code-Format
- Argumentbasierte Rechte (`bash(git push:*)`, `edit(/etc/**)`) und Sicherheits-Guard
- Persistenz und Resume in `.local-agent/` im Arbeitsordner

Referenz: [`docs/assistant/TOOLS.md`](../docs/assistant/TOOLS.md) · Plan: [`docs/assistant/CONTEXT.md`](../docs/assistant/CONTEXT.md)

Tests: `bun test`

## Kurzstart

```bash
cd local-agent/local-agent
npm install            # oder: bun install
npx tsx src/main.ts    # oder: bun run dev
```

Ohne weitere Angaben läuft der Test-Provider `stub-local` (keine echte KI).

## Windows: Startbefehl `local-agent`

`bin/local-agent.cmd` startet die Runtime im **aktuellen Ordner** und fährt Ollama bei Bedarf hoch. Einstellungen,
die überall gelten sollen, stehen in `~/.local-agent/settings.json`:

```json
{
  "provider": "openai-compatible",
  "baseUrl": "http://localhost:11434/v1",
  "model": "local-agent",
  "contextTokens": 32768,
  "reasoning": "off"
}
```

Der Chat in der Ollama-App ist **nicht** Local Agent: Dort antwortet nur das Modell, ohne Dateien, Shell und Subagenten.

## Skills und Plugins aus Claude Code

`~/.local-agent/settings.json` kann vorhandene Plugin-Ordner einbinden, ohne sie zu kopieren:

```json
{
  "pluginDirs": ["~/.claude/plugins/cache/ecc/ecc"],
  "pinnedSkills": ["mein-skill"],
  "trustedPlugins": []
}
```

- `pluginDirs`: ein Plugin oder ein Ordner voller Plugins. Geladen werden Skills, Agenten und Befehle.
- `trustedPlugins`: nur für diese starten auch **Hooks und MCP-Server**, denn beide führen Programme aus.
- `pinnedSkills`: stehen immer im System-Prompt. Bei vielen Skills sind die übrigen nicht gelistet, sondern
  per `skill(query=…)` auffindbar und werden passend zur Eingabe vorgeschlagen.
- `skillDirs`: einzelne Skill-Ordner ohne Plugin.
- In der REPL: `/skills <stichwort>` sucht, `/<skill> <auftrag>` wendet einen Skill direkt an.

## Web und GitHub

```bash
echo "SEARXNG_SECRET=$(openssl rand -hex 32)" > docker/searxng/.env
docker compose -f docker/searxng/docker-compose.yml up -d
```

- `web_search` nutzt diese lokale SearXNG-Instanz (nur auf `127.0.0.1:8888`). Suchbegriffe gehen an öffentliche Suchmaschinen.
- `web_fetch` öffnet ohne Nachfrage nur Adressen aus deiner Eingabe, aus Suchtreffern oder von gelesenen Seiten. Vom Modell
  zusammengesetzte Adressen und Ziele im eigenen Netz brauchen eine Bestätigung, damit eine manipulierte Seite keine Daten abziehen kann.
- `github` liest mit dem angemeldeten `gh`-Konto und kann nichts ändern.

## Pläne mit Subagenten abarbeiten

```bash
local-agent --plan PLAN.md                # alle offenen Aufgaben
local-agent --plan PLAN.md --tasks T04-T06
```

In der REPL: `/plan PLAN.md T04`. Aufgaben stehen als `# T04 – Titel` im Plan, mit `git add …` und `git commit -m "…"` am Ende.

1. **Umsetzer:** frischer Subagent, sieht nur die Regeln und seine Aufgabe im Wortlaut, hat keine Shell und darf nur die Dateien aus `git add` ändern.
2. **Prüfung durch das Programm:** Prüfbefehle des Plans, erwartete Testzahl, geforderter Code wörtlich vorhanden, keine fremden Dateien.
3. **Prüfer:** zweiter Subagent vergleicht Änderung und Aufgabe.
4. Erst dann ein lokaler Commit. Nach zwei erfolglosen Korrekturen hält der Lauf an.

Unterbrechen geht jederzeit mit `Strg+C`. Derselbe Befehl überspringt Fertiges und setzt eine angefangene Aufgabe fort.

## Word und PDF

Das Werkzeug `export_document` macht aus einer Markdown-Datei ein DOCX und ein PDF mit gleichem Inhalt (A4, einspaltig).
Für PDF wird ein vorhandener Chrome, Edge oder Chromium genutzt (`LOCAL_AGENT_BROWSER` setzt den Pfad), LibreOffice ist nicht nötig.

## Mit lokalem Modell

`openai-compatible` spricht jede Schnittstelle im OpenAI-Format
(`/models`, `/chat/completions` mit Tool-Aufrufen).

| Backend | Base-URL | Modell | Wann |
|---|---|---|---|
| **Ollama** | `http://localhost:11434/v1` | `hf.co/unsloth/Qwen3.8-27B-GGUF:UD-Q3_K_XL` | Standard; Modell passt komplett in 16 GB VRAM |
| **llama.cpp** | `http://localhost:8080/v1` | `qwen3.6-35b-a3b` | MoE-Modell fürs Coding, teils im System-RAM, ≥ 60K Kontext |

Local Agent verbinden, am zuverlässigsten per CLI-Optionen:

```bash
# llama.cpp
npx tsx src/main.ts --provider openai-compatible --base-url http://localhost:8080/v1 \
  --model qwen3.6-35b-a3b --probe-provider

# Ollama
npx tsx src/main.ts --provider openai-compatible --base-url http://localhost:11434/v1 \
  --model hf.co/unsloth/Qwen3.8-27B-GGUF:UD-Q3_K_XL --probe-provider
```

`--probe-provider` prüft nur die Verbindung (`/models`) und beendet sich.
Ohne die Option startet die REPL.

### Umgebungsvariablen

| Variable | Bedeutung | Standard |
|---|---|---|
| `LOCAL_AGENT_PROVIDER` | `stub-local` oder `openai-compatible` | `stub-local` |
| `LOCAL_AGENT_MODEL` | Modellname für den Provider | `local-agent-stub` |
| `LOCAL_AGENT_BASE_URL` | Base-URL der OpenAI-kompatiblen API | `http://localhost:11434/v1` |
| `LOCAL_AGENT_API_KEY_ENV` | Name der Variable, die den API-Key enthält | `LOCAL_AGENT_API_KEY` |
| `LOCAL_AGENT_API_KEY` | API-Key (lokal beliebig, z. B. `dummy`) | – |
| `LOCAL_AGENT_CONTEXT_TOKENS` | Kontextfenster des Modells in Tokens, muss zum Server passen (siehe unten) | `8192` |
| `LOCAL_AGENT_OUTPUT_RESERVE_TOKENS` | Platz für Denken und Antwort, zugleich Obergrenze je Durchlauf | ein Viertel des Fensters, bei 8k `1536` |
| `LOCAL_AGENT_CONTEXT_CHARS` | hartes Zeichenbudget für den Verlauf, überschreibt die Rechnung | – |

```bash
# Linux/macOS
export LOCAL_AGENT_PROVIDER=openai-compatible
export LOCAL_AGENT_BASE_URL=http://localhost:8080/v1
export LOCAL_AGENT_MODEL=qwen3.6-35b-a3b
export LOCAL_AGENT_API_KEY=dummy
```

```bat
:: Windows (cmd)
set LOCAL_AGENT_PROVIDER=openai-compatible
set LOCAL_AGENT_BASE_URL=http://localhost:8080/v1
set LOCAL_AGENT_MODEL=qwen3.6-35b-a3b
set LOCAL_AGENT_API_KEY=dummy
```

> **Achtung:** Die Umgebungsvariablen wirken nur beim **ersten** Start in einem
> Arbeitsordner. Danach gilt die in `.local-agent/` gespeicherte Konfiguration.
> Zum Wechseln des Backends die CLI-Optionen nutzen oder `.local-agent/` löschen
> (dabei geht die gespeicherte Sitzung verloren).

## CLI

```
--prompt, -p <text>   Einmal-Prompt (auch: Text ohne Option)
--once                nach einer Antwort beenden
--new                 neue Sitzung statt die letzte dieses Ordners fortzusetzen
--provider <id>       stub-local | openai-compatible
--model <name>        Modellname
--base-url <url>      Base-URL der OpenAI-kompatiblen API
--api-key-env <var>   Variable mit dem API-Key
--probe-provider      nur Verbindung prüfen
--help, -h            Hilfe
```

REPL-Befehle: `/help`, `/status`, `/mode <modus>`, `/think on|off`, `/clear`, `/exit`.

## Prüfen

```bash
npm run check   # TypeScript-Typprüfung (tsc --noEmit)
```

## Weitere Doku

- Architektur und Scope: [`../docs/architektur.md`](../docs/architektur.md), [`../docs/scope-v1.md`](../docs/scope-v1.md)
- Entscheidungen: [`../docs/assistant/adr/`](../docs/assistant/adr/)

## Kontextfenster

Ollama und llama.cpp schneiden einen Prompt, der größer als ihr Kontextfenster ist, **ohne Fehlermeldung** ab. Der Agent rechnet sein Verlaufsbudget deshalb aus dem Fenster:

```
Verlauf (Zeichen) = (Fenster − System-Prompt und Tool-Schemas − Antwortreserve) × 3
```

System-Prompt und die eingebauten Tool-Schemas belegen allein schon gut 10.000 Zeichen (etwa 3.500 Tokens).

Das Fenster muss an **zwei** Stellen gleich eingestellt sein:

1. **Beim Server.** Ollama: `PARAMETER num_ctx 8192` in der `Modelfile` (die OpenAI-kompatible Schnittstelle nimmt `num_ctx` nicht pro Anfrage an) oder `OLLAMA_CONTEXT_LENGTH`. llama.cpp: `--ctx-size`.
2. **Beim Agenten.** `LOCAL_AGENT_CONTEXT_TOKENS` oder `contextTokens` in den Settings.

8192 ist ein vorsichtiger Standard für das 27B-Modell in Q3 (14 GB) auf einer 16-GB-Karte. Ob es passt, zeigt `ollama ps`: Steht dort nicht `100% GPU`, ist das Fenster zu groß. Mehr Platz schafft Ollama mit `OLLAMA_FLASH_ATTENTION=1` und `OLLAMA_KV_CACHE_TYPE=q8_0`. Für das MoE-Modell über llama.cpp mit ≥ 60K Kontext entsprechend höher setzen, zum Beispiel `LOCAL_AGENT_CONTEXT_TOKENS=60000`.

Wird eine Antwort trotzdem am Token-Limit abgeschnitten, arbeitet der Agent ohne Denken in kleineren Schritten weiter.
Nach vier Abbrüchen in Folge hört er mit einer sichtbaren Meldung auf.
