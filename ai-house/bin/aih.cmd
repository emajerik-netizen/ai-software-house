@echo off
rem aih - launcher for the AI Software House CLI (installed by the AI House installer, Windows).
rem   aih dashboard [--stop|--status|--foreground|--port N|--no-open|--demo]   |   aih help
setlocal
set "NODE={{NODE_WIN}}"
set "AIHMJS={{AIH_WIN}}\bin\aih.mjs"
if not exist "%NODE%" set "NODE=node"
"%NODE%" "%AIHMJS%" %*
exit /b %ERRORLEVEL%
