# ADR-006: Voller Zugriff, abgesichert durch Mechanik statt Verbote
**Status:** akzeptiert, Punkte 1, 2 und 6 umgesetzt · 2026-12-13

## Kontext
Gefordert ist uneingeschränkter Zugriff *und* sicheres agentisches Coding. Die bisherigen Rechte
prüften nur den Tool-Namen, `ls` und `rm -rf /` fielen unter dieselbe Regel. Bei Sprachsteuerung
kommen zwei Risiken dazu: falsch erkanntes Weckwort und Anweisungen, die in gelesenen Dateien
oder Webseiten stecken.

## Entscheidung
1. **Argumentbasierte Regeln** im Claude-Code-Format: `bash(git push:*)`, `edit(/etc/**)`.
2. **Eingebauter PreToolUse-Guard** für das kleine Set unumkehrbarer Aktionen (rm -rf auf
   / ~ /home /etc /usr /boot, dd/mkfs auf Geräte, Fork-Bombe, chmod -R 777 /, curl|sh von
   unbekannt, `git push --force` auf main). Er fragt nach, statt zu blockieren — per Sprache
   oder REPL. Abschaltbar in den Settings.
3. **Snapshots:** `SessionStart`-Hook ruft `snapper create` (btrfs), wenn vorhanden.
4. **Git-Checkpoints** vor jedem Schreib-Tool in einem Repo (Phase 2).
5. **Herkunft:** Tool-Ergebnisse werden dem Modell als Daten markiert; Aktionen, die nur aus
   gelesenem Inhalt motiviert sind, laufen durch dieselbe Bestätigung.
6. Modus `bypassPermissions` bleibt verfügbar — dann gelten nur noch Hooks.

## Alternativen
- **Sandbox/Container für alles.** Widerspricht „voller Zugriff auf Desktop und System“. Nur für Subagenten optional.
- **Alles erlauben, nur Snapshots.** Snapshots schützen nicht vor `git push --force` oder gelöschten Remote-Daten.

## Konsequenzen
- Der Guard muss Negativtests haben: normale `rm`, `dd` auf Dateien, `git push` ohne force bleiben frei.
