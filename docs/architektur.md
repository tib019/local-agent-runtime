# Architekturgrundsätze

> Entwurfsdokument: beschreibt das Zielbild. Browser- und Desktop-Bedienung sind noch nicht umgesetzt.
> Der aktuelle Stand steht im [README](../README.md).

## 1. Zweck

Dieses Dokument beschreibt die Architekturgrundsätze von `Local Agent`.

Es definiert:

- die verbindlichen Module
- ihre Verantwortlichkeiten
- die Schnittstellen zwischen ihnen
- die erlaubten Datenfluesse
- die Capability-Matrix
- die Architekturregeln, die Stabilitaet, Austauschbarkeit und Nutzerkontrolle schuetzen

Dieses Dokument ist kein lose gemeinter Architekturtext.

Es ist die normative Grundlage dafuer, wie `Local Agent` gebaut wird.

## 2. Grundsatz

`Local Agent` wird als user-owned Agenten-Runtime gebaut.

Die Architektur muss daher gleichzeitig:

- lokal benutzbar
- provider-unabhaengig
- tool-zentriert
- transparent
- kontrollierbar
- erweiterbar
- auf normaler Hardware brauchbar

sein.

## 3. Oberste Architekturprinzipien

### 3.1 Tool-first

Die Wirksamkeit des Systems kommt primaer aus:

- Tool-Runtime
- Kontext
- Evaluation
- Orchestrierung

nicht aus einem einzelnen Modell.

### 3.2 Provider-Austauschbarkeit

Kein Modul ausser dem Provider Layer darf von einem spezifischen Modellanbieter ausgehen.

### 3.3 Beobachtbare Autonomie

Der Agent darf autonom handeln, aber sein Handeln muss beobachtbar, stoppbar und pruefbar bleiben.

### 3.4 Klare Modulschnitte

Jedes Modul hat:

- eine klare Verantwortung
- ein klares Eingangsformat
- ein klares Ausgangsformat
- definierte Fehlergrenzen

### 3.5 Evaluation als erste Klasse

Eine Aktion gilt nicht als abgeschlossen, nur weil sie ausgefuehrt wurde.

Sie gilt erst als abgeschlossen, wenn ihr Ergebnis in der Welt oder im Systemkontext erneut gelesen und bewertet wurde.

### 3.6 Local-first

Kernmodule muessen lokal lauffaehig sein. Externe Dienste sind Verstaerkung, nicht Grundlage.

## 4. Schichtenmodell

`Local Agent` besteht aus neun primaeren Modulen bzw. Modulgruppen:

1. `Client Surface`
2. `Session and Application State`
3. `Agent Core`
4. `Planning and Evaluation`
5. `Provider Layer`
6. `Tool Runtime`
7. `Desktop and Browser Operator`
8. `Persistence and Memory`
9. `Policy, Permission and Safety`

## 5. Module

## 5.1 Client Surface

### Verantwortung

Die Schicht, durch die Nutzer mit dem System interagieren.

### Bestandteile

- CLI
- Terminal-UI
- spaeter Desktop-UI
- Statusanzeige
- Eingabeflaechen
- Ausgabe-Streaming

### Aufgaben

- Eingaben entgegennehmen
- Status und Fortschritt anzeigen
- Rueckfragen anzeigen
- Toolaktivitaet visualisieren
- den Nutzer nie ueber den Zustand des Systems im Dunkeln lassen

### Darf nicht

- Providerlogik enthalten
- Toollogik enthalten
- direkte Dateisystem- oder Browserlogik implementieren

## 5.2 Session and Application State

### Verantwortung

Haelt den aktuellen Zustand einer aktiven Sitzung.

### Bestandteile

- Session-ID
- aktuelle Messages
- aktiver Task-Kontext
- App-State
- offene Toolvorgaenge
- aktuelle CWD / Projektwurzel
- Browser-/Desktop-Kontextreferenzen

### Aufgaben

- aktiven Zustand strukturieren
- Session-Fortsetzung erlauben
- Status fuer UI und Core bereitstellen

### Darf nicht

- langfristige Memory-Politik festlegen
- Provider-Requests senden

## 5.3 Agent Core

### Verantwortung

Der Agent Core ist das Herz der Runtime.

Er steuert den Hauptloop:

1. Eingabe verstehen
2. Kontext aufbereiten
3. Modell befragen
4. Toolcalls ausfuehren
5. Ergebnisse einspeisen
6. Abschluss oder Fortsetzung entscheiden

### Bestandteile

- turn loop
- message normalization
- tool call loop
- response assembler
- context window management

### Aufgaben

- Agententurns steuern
- Toolergebnisse in den Loop zurueckfuehren
- Stoppbedingungen erkennen
- Zwischenantworten streamen

### Darf nicht

- konkrete Providerdetails kennen
- Browser oder Desktop direkt bedienen
- Permissions umgehen

## 5.4 Planning and Evaluation

### Verantwortung

Planung und Re-Evaluation sind ein eigenstaendiges Modul, nicht nur eine implizite Nebenwirkung des Agent Core.

### Teilbereiche

- Task decomposition
- action planning
- post-action evaluation
- retry / recovery logic
- success criteria checking

### Aufgaben

- Ziele in Schritte zerlegen
- nach Aktionen pruefen, ob der Sollzustand erreicht wurde
- Fehlversuche klassifizieren
- Alternativstrategien waehlen

### Darf nicht

- selbst Toolzugriffe ohne Tool Runtime ausfuehren
- eigene Hidden-State-Logik ausserhalb der Session erzeugen

## 5.5 Provider Layer

### Verantwortung

Abstraktionsschicht fuer alle Modellanbieter.

### Bestandteile

- provider adapters
- request/response normalizers
- streaming adapters
- capability registry
- fallback routing

### Aufgaben

- internes Anfrageformat in providerspezifische Requests uebersetzen
- Toolcalls aus Providerformaten normalisieren
- Streaming auf ein gemeinsames internes Ereignismodell bringen
- Modelfaehigkeiten explizit beschreiben

### Darf nicht

- Toolimplementierungen enthalten
- direkte Sessionpersistenz verwalten
- UI-Entscheidungen treffen

## 5.6 Tool Runtime

### Verantwortung

Ausfuehrung standardisierter Faehigkeiten der Agenten-Runtime.

### Toolfamilien

- `filesystem.*`
- `shell.*`
- `search.*`
- `git.*`
- `task.*`
- `memory.*`
- `browser.*`
- `desktop.*`
- `agent.*`

### Aufgaben

- Eingaben validieren
- Tools sicher ausfuehren
- Ergebnisse strukturiert zurueckgeben
- Progresszustand melden
- Fehler typisieren

### Darf nicht

- eigenmaechtig Provider wechseln
- Permissionregeln uebergehen

## 5.7 Desktop and Browser Operator

### Verantwortung

Spezialisierte Laufzeit fuer echte Umweltinteraktion ausserhalb von reinem Code/Dateisystem.

### Unterteilung

#### Browser Operator

- navigation
- extraction
- element interaction
- screenshots / DOM snapshots
- success verification

#### Desktop Operator

- app/window focus
- keystrokes
- mouse actions
- file manager interactions
- visual state capture

### Aufgaben

- Computer-Use-Operationen ausfuehren
- Rueckmeldungen aus Browser/Desktop fuer Evaluation verfuegbar machen

### Darf nicht

- ausserhalb der Tool Runtime als versteckte Sonderlogik laufen

## 5.8 Persistence and Memory

### Verantwortung

Langlebige Speicherung von Sitzungen, History, Artefakten und optionalem Memory.

### Bestandteile

- session transcript store
- resume metadata
- task log
- artifact references
- memory files oder store

### Aufgaben

- Session fortsetzbar machen
- nachvollziehbaren Arbeitsverlauf schaffen
- Eingriffe und Ergebnisse dokumentieren

### Darf nicht

- ungefragt alles dauerhaft speichern
- schwer loeschbare Blackbox-Daten produzieren

## 5.9 Policy, Permission and Safety

### Verantwortung

Schutzschicht fuer:

- Nutzerkontrolle
- gefaehrliche Aktionen
- Rechte
- Transparenz

### Teilbereiche

- permission modes
- dangerous action classification
- audit events
- approval flows
- policy evaluation

### Aufgaben

- Toolaufrufe bewerten
- Leserechte, Schreibrechte und Systemrechte trennen
- Desktop- und Browseraktionen absichern
- Nutzerintervention ermoeglichen

### Darf nicht

- zu einem reinen Lock-in- oder Obfuskationsinstrument werden

## 6. Schnittstellen

## 6.1 Grundsatz

Jede Schnittstelle in `Local Agent` soll aus klaren Vertraegen bestehen.

Es gibt keine versteckte Sonderlogik ueber Modulgrenzen hinweg.

## 6.2 Kernschnittstellen

### A. `UserInput -> Agent Core`

Minimalvertrag:

- raw input
- optional attachments
- session reference
- invocation context

### B. `Agent Core -> Provider Layer`

Minimalvertrag:

- normalized messages
- tool schema set
- model selection
- reasoning config
- structured output expectations

### C. `Provider Layer -> Agent Core`

Minimalvertrag:

- streamed text chunks
- structured tool call events
- completion events
- usage metadata
- provider warnings/errors

### D. `Agent Core -> Tool Runtime`

Minimalvertrag:

- tool name
- validated input payload
- session context
- working directory context
- permission context

### E. `Tool Runtime -> Agent Core`

Minimalvertrag:

- result status
- output payload
- progress events
- execution metadata
- typed errors

### F. `Tool Runtime <-> Policy Layer`

Minimalvertrag:

- requested action
- tool type
- danger level
- environment context
- approval decision

### G. `Planning/Evaluation <-> Tool Runtime`

Minimalvertrag:

- step objective
- expected postcondition
- observed result snapshot
- retry recommendation

### H. `Persistence <-> Session State`

Minimalvertrag:

- session id
- message log
- task state
- artifacts
- resume handles

## 7. Standardisierte Datenformen

## 7.1 Message Model

Interne Nachrichtentypen muessen mindestens unterscheiden:

- system
- user
- assistant
- tool_use
- tool_result
- progress
- local_event

## 7.2 Tool Result Model

Jedes Toolresultat braucht:

- `status`
- `content`
- `structured_data`
- `artifacts`
- `error` falls vorhanden
- `observations`

## 7.3 Evaluation Result Model

Jede Bewertung nach einer Aktion braucht:

- `goal`
- `expected_state`
- `observed_state`
- `success`
- `confidence`
- `next_action_recommendation`

## 7.4 Capability Descriptor Model

Jede Capability-Beschreibung braucht:

- `id`
- `domain`
- `supported`
- `quality`
- `constraints`
- `notes`

## 8. Datenfluesse

## 8.1 Primärer Datenfluss pro Turn

```text
User Input
  -> Client Surface
  -> Session State
  -> Agent Core
  -> Context Assembly
  -> Provider Layer
  -> Agent Response
  -> Tool Calls (optional)
  -> Tool Runtime
  -> Observations / Results
  -> Evaluation
  -> Agent Core
  -> Final or Continued Response
  -> Persistence
```

## 8.2 Datenfluss fuer Browser-/Desktop-Arbeit

```text
Goal
  -> Planning
  -> browser.* / desktop.* tool request
  -> Policy check
  -> Operator execution
  -> State capture (DOM/screenshot/window state)
  -> Evaluation
  -> Retry / next step / success
```

## 8.3 Datenfluss fuer Resume

```text
Session Resume Request
  -> Persistence
  -> Session State restore
  -> Agent Core resume context
  -> User continues work
```

## 9. Capability-Matrix

## 9.1 Zweck

Capabilities duerfen nicht implizit angenommen werden.

Sie muessen fuer Provider, Tools und Ausfuehrungsmodi explizit erfasst werden.

## 9.2 Provider Capability Matrix

Jeder Provider/Modus muss mindestens auf diesen Achsen beschrieben werden:

- `supports_streaming`
- `supports_tools`
- `supports_parallel_tools`
- `supports_json_mode`
- `supports_structured_output`
- `supports_reasoning`
- `supports_vision`
- `supports_long_context`
- `supports_system_messages`
- `supports_computer_use_style_tasks`
- `supports_local_execution`
- `supports_cost_tracking`
- `supports_usage_reporting`

Zusatzfelder:

- `latency_profile`
- `cost_profile`
- `stability_profile`
- `privacy_profile`
- `recommended_use_cases`

### Beispielklassen

- `local-small`
- `local-coder`
- `remote-cheap`
- `remote-strong`
- `remote-vision`

## 9.3 Tool Capability Matrix

Jede Toolfamilie braucht eine Capabilitybeschreibung:

- `requires_confirmation`
- `reads_world_state`
- `modifies_world_state`
- `supports_dry_run`
- `returns_structured_observation`
- `returns_artifact`
- `danger_level`
- `determinism_level`
- `evaluation_required`

## 9.4 Execution Mode Matrix

Jeder Laufmodus wird beschrieben ueber:

- `is_interactive`
- `is_background`
- `allows_permission_prompts`
- `allows_desktop_actions`
- `allows_browser_actions`
- `allows_write_actions`
- `allows_shell_actions`
- `requires_audit`

### Erwartete Modi

- `interactive_safe`
- `interactive_trusted`
- `semi_auto`
- `background_limited`
- `dangerous_full_control`

## 10. Modulgrenzen, die nie verletzt werden duerfen

### 10.1 Kein Providerwissen im Agent Core

Der Agent Core darf nicht hart auf DeepSeek, Ollama, Anthropic oder andere APIs zugeschnitten sein.

### 10.2 Kein direktes Filesystem-/Desktop-Hacken aus der UI

Die UI darf keine verdeckte Operatorlogik enthalten.

### 10.3 Keine stillschweigende Uebergehung des Policy Layers

Besonders bei:

- Shell
- Schreiben
- Browserinteraktion
- Desktopinteraktion
- systemnahen Aktionen

### 10.4 Kein unkontrolliertes implizites Memory

Langlebiger Zustand muss bewusst persistiert und loeschbar sein.

### 10.5 Kein Tool ohne strukturiertes Ergebnis

Jedes Tool muss maschinenlesbar auswertbare Resultate erzeugen koennen.

## 11. Architekturregeln fuer Desktop- und Browser-Agentik

## 11.1 Kein blinder Aktionismus

Jede externe Aktion braucht:

- Zielbeschreibung
- beobachtbaren Vorzustand
- beobachtbares Ergebnis
- Erfolgskontrolle

## 11.2 Operatoren muessen rueckmeldefaehig sein

Desktop- und Browsertools muessen nicht nur ausfuehren, sondern Beobachtungen liefern.

## 11.3 DOM wenn moeglich, Vision wenn noetig

Browseragentik nutzt zuerst strukturierte Seiteninformationen.

Visuelle Methoden sind wichtig, aber nicht erste Wahl, wenn sauberere Signale verfuegbar sind.

## 11.4 Desktop-Operatoren muessen auf Windows ernsthaft gedacht werden

`Local Agent` darf keine Architektur haben, die nur auf Unix-artigen Umgebungen elegant wirkt.

## 12. Architekturregeln fuer lokale Nutzung

## 12.1 Local-first Defaults

Wenn eine Aufgabe lokal sinnvoll loesbar ist, soll die Architektur das zulassen.

## 12.2 Hybrid statt Dogma

Lokale Nutzung ist wichtig, aber starke Remote-Modelle duerfen als optionale Verstaerkung eingebunden werden.

## 12.3 Kosten und Latenz sind Architekturparameter

Nicht nur Qualitaet zaehlt.
Kosten, Reaktionszeit und Hardwarebelastung muessen beruecksichtigt werden.

## 13. Fehler und Recovery

## 13.1 Fehlerklassen

Fehler sind mindestens zu trennen in:

- provider errors
- validation errors
- permission denials
- tool runtime errors
- environment errors
- evaluation failures

## 13.2 Recovery

Der Core muss in der Lage sein:

- Toolfehler zu erkennen
- Alternativschritte zu versuchen
- Kontext zu aktualisieren
- den Nutzer gezielt einzubeziehen

## 13.3 Kein stilles Scheitern

Wenn ein Browser- oder Desktopschritt nicht sicher verifiziert werden konnte, darf das System nicht so tun, als sei das Ziel erreicht.

## 14. Beobachtbarkeit und Audit

## 14.1 Was protokolliert werden sollte

- Sessionstarts
- Providerwechsel
- Toolaufrufe
- Permissionentscheidungen
- Browser-/Desktopaktionen
- Fehler
- Resumes

## 14.2 Was sichtbar sein sollte

- aktueller Modus
- aktueller Provider
- laufende Tools
- kritische Aktionen
- ungepruefte Ergebnisse

## 15. Verbotene Fehlentwicklungen

Die Architektur gilt als bedroht, wenn:

- Providerdetails in viele Module auslaufen
- Browser/Desktoplogik als Sonderfallwildwuchs entsteht
- stateful hidden magic nicht mehr nachvollziehbar ist
- Permissions aus Bequemlichkeit aufgeweicht werden
- Toolergebnisse unstrukturiert bleiben
- das System nur noch mit einem starken Cloudmodell brauchbar ist

## 16. Minimaler Implementierungsvertrag fuer v1

Bevor `v1` als architektonisch tragfaehig gilt, muss es mindestens geben:

- sauberen Agent Core
- Provider Layer mit austauschbaren Adaptern
- strukturierte Tool Runtime
- Browser- und Desktop-Basisoperatoren
- Permissionschicht
- Persistenz und Resume
- einfache, aber echte Reevaluation

## 17. Zusammenfassung

`Local Agent` wird als lokale, provider-unabhaengige, beobachtbare und kontrollierbare Agenten-Runtime gebaut, deren Macht aus klaren Modulen, offenen Faehigkeiten, echter Toolausfuehrung und pruefbarer Rueckkopplung entsteht.

