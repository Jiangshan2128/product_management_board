@echo off
setlocal EnableExtensions
cd /d "%~dp0"

echo ========================================
echo  Gitea Sprint Board - starting...
echo ========================================
echo.

where npm >nul 2>nul
if errorlevel 1 (
  echo [ERROR] npm not found. Install Node.js and add it to PATH.
  echo.
  pause
  exit /b 1
)

if not exist "node_modules\" (
  echo [1/3] npm install ...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
) else (
  echo [1/3] dependencies OK
)

echo [2/3] starting Vite server ...
start "Gitea Sprint Board" /D "%~dp0" cmd /k "npm run dev -- --host 127.0.0.1 --port 5300"

echo [3/3] waiting for port and opening browser ...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0open-browser.ps1"
if errorlevel 1 (
  echo [WARN] auto-open failed, try http://127.0.0.1:5300/
  start "" "http://127.0.0.1:5300/"
)

echo.
echo Server window title: Gitea Sprint Board
echo Stop: Ctrl+C in that window, or close it.
echo.
pause
endlocal