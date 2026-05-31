param(
  [int]$Port = 5173,
  [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$viewerRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$pidFile = Join-Path $viewerRoot ".server.pid"
$url = "http://127.0.0.1:$Port"
$bundledPython = Join-Path $env:USERPROFILE ".cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe"
$serverScript = Join-Path $viewerRoot "server.py"

function Test-Port {
  param([int]$PortToCheck)

  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $client.Connect("127.0.0.1", $PortToCheck)
    return $true
  } catch {
    return $false
  } finally {
    $client.Dispose()
  }
}

function Test-BagPython {
  param([string]$PythonPath)

  try {
    & $PythonPath -c "import h5py, numpy" *> $null
    return $LASTEXITCODE -eq 0
  } catch {
    return $false
  }
}

if (Test-Port -PortToCheck $Port) {
  try {
    $health = Invoke-RestMethod -Uri "$url/api/health" -TimeoutSec 2
    if ($health.service -eq "planet-topo-viewer") {
      Write-Host "Viewer server is already running at $url"
      if (-not $NoBrowser) {
        Start-Process $url
      }
      exit 0
    }
  } catch {
    Write-Host "Port $Port is in use by an older server. Run .\stop-viewer.ps1, then start again."
    exit 1
  }
}

$pythonCandidates = @()
if (Test-Path $bundledPython) {
  $pythonCandidates += $bundledPython
}

$pythonCommand = Get-Command python -ErrorAction SilentlyContinue
if ($pythonCommand) {
  $pythonCandidates += $pythonCommand.Source
}

$python = $pythonCandidates | Select-Object -Unique | Where-Object { Test-BagPython $_ } | Select-Object -First 1
if (-not $python) {
  throw "The BAG importer needs Python with h5py and numpy installed. Install those modules, then run start-viewer.ps1 again."
}

Write-Host "Starting Project Atlas Planet Topography Viewer..."
Write-Host "Serving $viewerRoot"
Write-Host "URL: $url"
Write-Host "Python: $python"

$server = Start-Process -FilePath $python `
  -ArgumentList @("server.py", "--port", "$Port", "--host", "127.0.0.1") `
  -WorkingDirectory $viewerRoot `
  -WindowStyle Hidden `
  -PassThru

Set-Content -LiteralPath $pidFile -Value $server.Id

for ($attempt = 0; $attempt -lt 30; $attempt += 1) {
  if (Test-Port -PortToCheck $Port) {
    if (-not $NoBrowser) {
      Start-Process $url
    }
    Write-Host "Server process $($server.Id) is running. Close it with .\stop-viewer.ps1"
    exit 0
  }
  Start-Sleep -Milliseconds 200
}

throw "Server did not start on $url"
