$ErrorActionPreference = "Stop"
$viewerRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$pidFile = Join-Path $viewerRoot ".server.pid"

if (-not (Test-Path $pidFile)) {
  Write-Host "No viewer server PID file found."
  exit 0
}

$serverPid = Get-Content -LiteralPath $pidFile | Select-Object -First 1

if ($serverPid -and (Get-Process -Id $serverPid -ErrorAction SilentlyContinue)) {
  Stop-Process -Id $serverPid
  Write-Host "Stopped viewer server process $serverPid."
} else {
  Write-Host "Viewer server process $serverPid is not running."
}

Remove-Item -LiteralPath $pidFile -Force
