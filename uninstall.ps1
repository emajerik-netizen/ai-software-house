# AI Software House uninstaller wrapper for Windows PowerShell 5.1 / PowerShell 7 (beta).
# Checks Node.js 18 or newer, then runs scripts\uninstall.mjs with your arguments.
# If running scripts is disabled on your PC, do NOT change the policy globally. Run this one script with:
#   powershell -ExecutionPolicy Bypass -File .\uninstall.ps1 [options]
# or use uninstall.cmd instead.
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  [Console]::Error.WriteLine('ERROR: Node.js 18 or newer is required but "node" was not found. Install it from https://nodejs.org and run this again.')
  exit 1
}
$major = [int](& $node.Source -p 'parseInt(process.versions.node)')
if ($major -lt 18) {
  [Console]::Error.WriteLine("ERROR: Node.js 18 or newer is required, found major version $major.")
  exit 1
}
& $node.Source (Join-Path $PSScriptRoot 'scripts\uninstall.mjs') @args
exit $LASTEXITCODE
