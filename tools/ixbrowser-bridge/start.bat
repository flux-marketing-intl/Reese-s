@echo off
cd /d "%~dp0"
echo Starting Reese's ixBrowser Bridge on http://127.0.0.1:27843 ...
node "%~dp0bridge.mjs"
pause
