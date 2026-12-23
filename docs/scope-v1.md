# Scope v1

> Entwurfsdokument: beschreibt das Zielbild. Browser- und Desktop-Bedienung sind noch nicht umgesetzt.
> Der aktuelle Stand steht im [README](../README.md).

## 1. Zweck dieses Dokuments

Dieses Dokument definiert den verbindlichen Scope von `Local Agent v1`.

Es beantwortet:

- Was `v1` unbedingt sein muss
- Was `v1` bewusst noch nicht sein muss
- Welche Kernfunktionen nicht verhandelbar sind
- Welche Architekturgrenzen `v1` braucht
- Woran wir erkennen, dass `v1` erfolgreich ist

`v1` ist nicht das Endziel von `Local Agent`.

`v1` ist der erste reale, belastbare Beweis, dass eine lokale, user-owned Agenten-Runtime mit echter Arbeitsfaehigkeit moeglich ist.

## 2. Produktdefinition

`Local Agent v1` ist eine lokale und provider-unabhaengige Agenten-Runtime fuer:

- Code-Arbeit
- Dateiarbeit
- Shell-Automation
- Browser-Bedienung
- grundlegende Desktop-Bedienung
- kontrollierte autonome Aufgabenablaeufe

`v1` soll nicht alles koennen.

`v1` soll aber bereits stark genug sein, dass ein Nutzer auf seinem eigenen Rechner reale Arbeitsaufgaben delegieren und zusammen mit dem Agenten erledigen kann.

## 3. Strategische Funktion von v1

`v1` ist der erste operative Kern von `Local Agent`.

Seine strategische Aufgabe ist:

- technische Handlungsfaehigkeit lokal verallgemeinern
- Nutzer unabhaengiger von zentralen Plattformen machen
- eine Grundlage fuer spaetere Integrationen schaffen

## 4. Leitfragen fuer jede Entscheidung

Jede Scope-Entscheidung fuer `v1` wird an diesen Fragen gemessen:

1. Erhoeht das reale Handlungsfaehigkeit am Desktop?
2. Ist es lokal oder hybrid sinnvoll betreibbar?
3. Hilft es bei echten Arbeitsablaeufen, nicht nur bei Demos?
4. Erhoeht es Nutzerkontrolle statt Plattformabhaengigkeit?
5. Ist es robust genug fuer einen ersten brauchbaren Release?

Wenn eine Funktion beeindruckend wirkt, aber diese Fragen nicht gut beantwortet, gehoert sie nicht in `v1`.

## 5. Produktkern von v1

## 5.1 Nicht verhandelbare Kernfunktionen

Diese Funktionen muessen in `v1` vorhanden und benutzbar sein.

### A. Agentischer Session-Loop

- persistente Session
- mehrstufige Tool-Nutzung in einem Turn
- Streaming-Antworten
- Kontext ueber mehrere Schritte hinweg
- Wiederaufnahme frueherer Sessions

### B. Code- und Filesystem-Arbeit

- Dateien lesen
- Dateien schreiben
- Dateien partiell editieren
- Verzeichnisstrukturen durchsuchen
- in Dateien suchen
- Diffs verstehen oder erzeugen
- Arbeitsverzeichnis bewusst fuehren

### C. Shell- und Prozessarbeit

- Shell-Befehle ausfuehren
- Prozessausgabe lesen
- Logs auswerten
- Builds/Tests starten
- Toolbasierte Korrekturschleifen

### D. Projekt- und Git-Kontext

- Projektwurzel erkennen
- Git-Status verstehen
- geaenderte Dateien einordnen
- Arbeitskontext im Projekt halten

### E. Browser-Basisagentik

- Seiten oeffnen
- Inhalte lesen
- Elemente anklicken
- Formulare ausfuellen
- Screenshots oder DOM-basierte Rueckmeldung
- Nachpruefen, ob eine Browseraktion erfolgreich war

### F. Desktop-Basisagentik

- Anwendungen oeffnen oder fokussieren
- Fenster erkennen oder adressieren
- einfache Eingaben/Shortcuts ausfuehren
- Dateimanager auf grundlegender Ebene bedienen

### G. Permission- und Kontrollsystem

- abgestufte Berechtigungen
- gefaehrliche Aktionen besonders behandeln
- Sichtbarkeit darueber, was getan wird
- Stop/Abbruch moeglich
- kontrollierte Automatik statt Vollchaos

### H. Provider-Unabhaengigkeit

- mindestens ein lokaler Provider
- mindestens ein externer Provider
- ein gemeinsames internes Interface
- konfigurierbarer Modellwechsel

### I. Persistenz

- Session-History
- Task-Verlauf
- ggf. einfache Memory- oder Kontextdateien
- Resume nach Unterbrechung

### J. Erfolgskontrolle

- nach Toolaktionen den neuen Zustand lesen
- erkennen, ob eine Aufgabe gelungen ist
- bei Fehlschlag anders weitermachen

## 5.2 Was v1 ausdruecklich beweisen muss

`v1` muss beweisen, dass ein user-owned Agent:

- echten Code- und Dateiarbeitsnutzen bringt
- mit lokalem Modell ernsthaft einsetzbar ist
- mit externem Provider deutlich staerker werden kann
- nicht nur Text ausgibt, sondern Computerarbeit ausfuehrt
- auf normaler Hardware sinnvoll benutzbar bleibt

## 6. Nicht-Ziele von v1

Diese Dinge sind fuer spaeter wichtig, gehoeren aber nicht in den harten Scope von `v1`.

### 6.1 Kein vollstaendiges eigenes Betriebssystem

`v1` ist keine komplette neue Plattform, kein Betriebssystem und kein allumfassendes Orchestrierungszentrum.

### 6.2 Kein riesiger Plugin-Marktplatz

Erweiterbarkeit ja.
Voll ausgebaute Oekosystem-Oberflaeche nein.

### 6.3 Keine voll entwickelte Multi-User-Koordination

Mehrbenutzer- und Ressourcenkoordination kommt spaeter.

### 6.4 Keine perfekte allgemeine Computerautonomie

`v1` darf ambitioniert sein, aber nicht so breit, dass Zuverlaessigkeit zerfaellt.

### 6.5 Kein Modell-Finetuning als Hauptfokus

Domaenenspezifische Modelle koennen wichtig sein, aber `v1` wird ueber Runtime und Tooling gewinnen, nicht ueber bloesses Modelltraining.

## 7. Produktform von v1

## 7.1 Erwartete Nutzererfahrung

Ein Nutzer soll `Local Agent v1` oeffnen koennen und dann:

- ein lokales Projekt bearbeiten lassen
- Terminalarbeit delegieren
- Browser- oder Formulararbeit teilweise delegieren
- Dateioperationen sicher ausfuehren lassen
- bei Bedarf eingreifen und umsteuern

Die UX darf terminal-first oder desktop-first sein, aber sie muss schnell, nachvollziehbar und nicht ueberladen sein.

## 7.2 Erwartete Arbeitsarten

`v1` soll gut sein fuer:

- Codeaenderungen
- Bugfixing
- Refactorings in mehreren Schritten
- Repo-Analyse
- lokale Automation
- Browser-gestuetzte Recherche und Dateneingabe
- wiederkehrende Wissensarbeit

## 8. Architekturgrenzen von v1

## 8.1 Schichten, die v1 haben muss

### 1. Agent Core

- Turn loop
- Nachrichtenverwaltung
- Tool-Auswahl
- Ausfuehrungsschleife
- Evaluation

### 2. Provider Layer

- Adapter
- Capabilities
- Konfiguration
- Modellrouting

### 3. Tool Runtime

- Filesystem
- Shell
- Search
- Git
- Task-Management

### 4. Browser Layer

- lesen
- klicken
- tippen
- evaluieren
- Screenshot oder DOM-Rueckmeldung

### 5. Desktop Layer

- Fenster
- Fokus
- Hotkeys
- einfache UI-Aktionen

### 6. Safety Layer

- Permissions
- Logs
- gefaehrliche Aktionen

### 7. Persistence Layer

- Sessions
- History
- Aufgaben

## 8.2 Schichten, die v1 noch nicht voll ausbauen muss

- umfassender Plugin-Marketplace
- ausgefeilte verteilte Agentenkoordination
- grosses Policy-Management fuer Organisationen
- komplexes Mehrbenutzer-Rechtemodell

## 9. Provider-Scope fuer v1

## 9.1 Muss

- lokaler Betrieb ueber einen lokalen Modellserver
- externer Betrieb ueber mindestens einen API-Provider
- ein gemeinsames internes Chat-/Toolcall-Interface

## 9.2 Soll

- Hybridmodus
- einfache Fallback-Strategie
- modellbasierte Capability-Matrix

## 9.3 Nicht noetig fuer v1

- zehn Provider gleichzeitig
- maximal komplexes Kostenrouting
- vollautomatische intelligente Modellorchestrierung fuer jede Kleinigkeit

## 10. Browser-Scope fuer v1

## 10.1 Muss

- URL oeffnen
- Seite lesen
- Element interagieren
- Text eingeben
- Navigation ueberpruefen
- Erfolg der Aktion pruefen

## 10.2 Soll

- DOM-Auswertung
- selektive Extraktion
- Screenshots
- Download-Ausloesung

## 10.3 Spaeter

- sehr robuste Multi-Tab-Orchestrierung
- tiefgreifende Web-App-Agentik in allen Sonderfaellen
- visuell hochkomplexe autonome Shopping- oder Growth-Workflows

## 11. Desktop-Scope fuer v1

## 11.1 Muss

- App/Fenster fokussieren
- Grundinteraktionen senden
- Dateimanager-Interaktionen auf Basisniveau
- Ergebnisse beobachten

## 11.2 Soll

- Fensterlisten
- App-Zustandslese
- Screenshot-gestuetzte Kontrolle

## 11.3 Spaeter

- sehr tiefe native OS-Integrationen
- komplexe cross-app Makro-Orchestrierung
- reichhaltige Accessibility-basierte Vollautomatik

## 12. Task- und Evaluationsscope fuer v1

## 12.1 Muss

- Aufgaben in Einzelschritte zerlegen
- Zwischenergebnisse halten
- nach jedem kritischen Schritt reevaluieren
- bei Fehlschlag alternative Aktion probieren

## 12.2 Soll

- einfache To-do- oder Tasklisten
- Statuswechsel
- Artefaktpfade pro Task

## 12.3 Spaeter

- laenger laufende Hintergrundorganisation ueber viele Threads
- teamweite Taskverteilung
- globale orchestrierende Planwirtschaftsschicht

## 13. Sicherheits- und Kontrollscope fuer v1

## 13.1 Muss

- Leserechte von Schreib-/Aktionsrechten trennen
- Shell- und Desktop-Aktionen deutlich markieren
- gefaehrliche Aktionen nicht stillschweigend erlauben
- Session stop/reset

## 13.2 Soll

- Konfigurierbare Modi
- einfache Audit-History
- Trust pro Workspace

## 13.3 Spaeter

- sehr feingranulare Richtliniensteuerung
- organisationsweite Governance

## 14. Zielarchitektur in Produktsprache

`Local Agent v1` ist kein Chatbot mit Tools.

`v1` ist ein arbeitsfaehiger Agentenkern mit:

- stateful loop
- provider adapter
- kontrollierter Tool-Runtime
- Browser- und Desktop-Basisagentik
- Reevaluationslogik
- local-first Betrieb

## 15. Technische Mindeststreams fuer v1

### Stream A: Runtime Core

- Session loop
- context assembly
- result handling
- tool orchestration

### Stream B: Local/Cloud Provider Adapter

- lokale API
- externer API-Adapter
- gemeinsames Schema

### Stream C: Core Tools

- read
- write
- edit
- search
- shell
- git

### Stream D: Browser Runtime

- browser open/read/act/evaluate

### Stream E: Desktop Runtime

- window focus/input/basic inspection

### Stream F: Safety and Persistence

- permissions
- sessions
- resume
- audit trail light

## 16. Harte Priorisierung fuer v1

## 16.1 Muss zuerst funktionieren

1. Session starten
2. Projektkontext lesen
3. Shell ausfuehren
4. Dateien lesen/editieren/schreiben
5. Suchtools benutzen
6. Session speichern/wieder aufnehmen
7. Mit lokalem Modell laufen
8. Mit externem Modell laufen
9. Browseraktion ausfuehren und pruefen
10. Desktop-Grundaktion ausfuehren und pruefen

## 16.2 Darf erst danach stabilisiert werden

- Sub-Agenten
- fortgeschrittene Skills
- komplexe Remote-Funktionen
- Marktplatz und groessere Pluginlogik

## 17. Erfolgskriterien

`v1` ist erfolgreich, wenn ein Nutzer damit diese Dinge real erledigen kann:

### 17.1 Codearbeit

- eine Codebasis analysieren
- einen Bug finden und fixen
- Tests laufen lassen und das Ergebnis auswerten
- mehrere Dateien zielgerichtet aendern

### 17.2 Wissens- und Dateiarbeit

- lokale Dokumente durchsuchen
- Inhalte extrahieren
- strukturierte Ergebnisse erzeugen

### 17.3 Browserarbeit

- eine Website oeffnen
- sich dort gezielt bewegen
- Daten lesen
- Formulare oder Eingaben teilweise erledigen
- danach verifizieren, dass die Aktion geklappt hat

### 17.4 Desktoparbeit

- eine App oder einen Dateimanager bedienen
- Dateien oder Fenster in einen brauchbaren Zielzustand bringen

### 17.5 Systemqualitaet

- Nutzer versteht, was der Agent tut
- Nutzer kann ihn stoppen
- Nutzer kann den Provider wechseln
- lokale Nutzung ist sinnvoll moeglich

## 18. Failure Conditions

`v1` gilt als verfehlt, wenn:

- er nur mit Cloud ernsthaft funktioniert
- Desktop/Browser nur Demo-Fassade sind
- Tool-Nutzung instabil oder unkontrolliert bleibt
- Session-Persistenz fehlt
- die Architektur wieder an einen Anbieter gekettet ist
- der Funktionsumfang so breit wird, dass nichts robust genug ist

## 19. Konkreter Abschluss von v1

`v1` ist erreicht, wenn wir guten Gewissens sagen koennen:

`Local Agent ist ein lokaler, provider-unabhaengiger, arbeitsfaehiger Agent fuer Code, Desktop und Browser, der nicht nur antwortet, sondern reale Computerarbeit kontrolliert ausfuehrt.`

## 20. Was nach v1 kommt

Nach `v1` folgen sinnvollerweise:

1. robustere Evaluation
2. bessere Desktop-Autonomie
3. staerkere Browser-Agentik
4. kontrollierte Sub-Agenten
