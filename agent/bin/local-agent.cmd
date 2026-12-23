@echo off
rem Startet Local Agent im aktuellen Ordner. Ollama wird bei Bedarf mitgestartet.
setlocal
curl -s -o nul --max-time 2 http://localhost:11434/api/version
if errorlevel 1 (
  echo Starte Ollama ...
  powershell -NoProfile -Command "Start-Process ollama -ArgumentList serve -WindowStyle Hidden"
  curl -s -o nul --retry 30 --retry-delay 1 --retry-connrefused http://localhost:11434/api/version
)
bun run "%~dp0..\src\main.ts" %*
