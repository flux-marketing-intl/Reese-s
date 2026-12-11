@echo off
setlocal
set "BRIDGE_DIR=%~dp0"
if "%BRIDGE_DIR:~-1%"=="\" set "BRIDGE_DIR=%BRIDGE_DIR:~0,-1%"
set "STARTUP_DIR=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "VBS_PATH=%STARTUP_DIR%\Reeses-ixBrowser-Bridge.vbs"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found in PATH. Install Node.js 18+ first from https://nodejs.org
  pause
  exit /b 1
)

> "%VBS_PATH%" (
  echo Set WshShell = CreateObject("WScript.Shell"^)
  echo WshShell.CurrentDirectory = "%BRIDGE_DIR%"
  echo WshShell.Run "node """ ^& "%BRIDGE_DIR%\bridge.mjs" ^& """", 0, False
)

wscript.exe "%VBS_PATH%"
echo.
echo Reese's ixBrowser Bridge is now installed and running in the background (port 27843^).
echo It will also start automatically whenever you sign in to Windows.
pause
