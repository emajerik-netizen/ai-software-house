# aih - launcher for the AI Software House CLI (installed by the AI House installer, Windows PowerShell 5.1 / PowerShell 7).
#   aih dashboard [--stop|--status|--foreground|--port N|--no-open|--demo]   |   aih help
# If script execution is disabled on your PC, use aih.cmd instead (or: powershell -ExecutionPolicy Bypass -File aih.ps1 ...).
$node = '{{NODE_WIN}}'
$aihmjs = '{{AIH_WIN}}\bin\aih.mjs'
if (-not (Test-Path -LiteralPath $node)) {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $cmd) { [Console]::Error.WriteLine('aih: Node.js was not found. Re-run the AI House installer.'); exit 1 }
  $node = $cmd.Source
}
& $node $aihmjs @args
exit $LASTEXITCODE
