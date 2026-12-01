# Starts the simulator (backend + UI) on http://127.0.0.1:8100
# First run installs dependencies and builds the UI.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location "$root\backend"
if (-not (Test-Path .venv)) {
  python -m venv .venv
  .\.venv\Scripts\python.exe -m pip install -r requirements.txt
}
Set-Location "$root\frontend"
if (-not (Test-Path node_modules)) { npm install }
if (-not (Test-Path dist)) { npm run build }
Set-Location "$root\backend"
Write-Host "Simulator: http://127.0.0.1:8100" -ForegroundColor Green
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8100
