@echo off
cd /d "%~dp0"
if not exist dist\index.html (
  echo Run node tools\build-engine.mjs and npm run build first.
  pause
  exit /b 1
)
node tools\serve.mjs --open
if errorlevel 1 pause
