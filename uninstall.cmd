@echo off
rem AI Software House uninstaller wrapper for Windows (beta). Checks Node.js 18 or newer, then runs scripts\uninstall.mjs with your arguments.
rem Usage: uninstall.cmd [options]     (works without changing the PowerShell execution policy)
setlocal
where node >nul 2>nul
if errorlevel 1 (
  echo ERROR: Node.js 18 or newer is required but "node" was not found. Install it from https://nodejs.org and run this again.
  exit /b 1
)
set "NODEMAJOR="
for /f %%v in ('node -p "parseInt(process.versions.node)"') do set "NODEMAJOR=%%v"
if not defined NODEMAJOR (
  echo ERROR: could not determine the Node.js version.
  exit /b 1
)
if %NODEMAJOR% LSS 18 (
  echo ERROR: Node.js 18 or newer is required, found major version %NODEMAJOR%.
  exit /b 1
)
node "%~dp0scripts\uninstall.mjs" %*
exit /b %ERRORLEVEL%
