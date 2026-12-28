@echo off
setlocal
cd /d "%~dp0"
where npm >nul 2>nul
if errorlevel 1 (
  echo Node.js and npm are required. Install Node.js 20 or newer first.
  pause
  exit /b 1
)
powershell -NoProfile -Command "try { $h=Invoke-RestMethod 'http://127.0.0.1:3000/api/health' -TimeoutSec 2; if ($h.ok) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>nul
if not errorlevel 1 (
  start "" http://localhost:3000
  exit /b 0
)
if not exist node_modules (
  echo Installing project dependencies...
  call npm install
  if errorlevel 1 exit /b 1
)
start "SKINEX server" /D "%~dp0" cmd /k "npm start"
timeout /t 3 /nobreak >nul
start "" http://localhost:3000
endlocal
