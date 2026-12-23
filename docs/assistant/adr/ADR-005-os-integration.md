# ADR-005: systemd-User-Dienst, Desktop über MCP, Root nur über gezielte Regeln
**Status:** akzeptiert, noch nicht umgesetzt · 2026-12-13

## Kontext
„Auf OS-Ebene, uneingeschränkter Zugriff auf Dateisystem, Desktop und CLI.“

## Entscheidung
- Agent und Voice-Daemon laufen als `systemd --user`-Units, starten mit der Sitzung.
- Voller Zugriff auf alles, was der Nutzer darf. Für Root-Aufgaben: sudo-Regeln für konkrete
  Befehle (pacman/apt, systemctl, …) oder polkit — ohne Passwortabfrage, aber protokolliert.
- Desktop-Steuerung als MCP-Server (eigenes Paket): Screenshot (grim/spectacle), Eingabe (ydotool),
  Zwischenablage (wl-clipboard), Fenster/Inhalte (AT-SPI), Benachrichtigungen (notify-send),
  Programme starten (xdg-open, gtk-launch).
- Browser über einen Playwright-MCP-Server.

## Alternativen
- **Agent als Root.** Ein Fehlgriff zerstört das System, ohne dass Snapshots greifen. Verworfen.
- **Desktop-Tools fest in der Runtime.** Würde die Runtime an Wayland/KDE binden. Als MCP austauschbar.

## Konsequenzen
- Wayland: ydotool braucht den `ydotoold`-Dienst und `uinput`-Rechte.
