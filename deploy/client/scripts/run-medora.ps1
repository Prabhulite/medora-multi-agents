# Keeps the Medora server running. Started at boot by the "Medora Server" scheduled task (as SYSTEM).
# If the server stops for any reason it is started again after a few seconds.
param([string]$Root)
. "$PSScriptRoot\common.ps1"
$ErrorActionPreference = 'Continue'
$p = Get-MedoraPaths $Root
New-Item -ItemType Directory -Force -Path $p.Logs | Out-Null

while ($true) {
  $app = (Resolve-Path $p.Current).Path
  Set-MedoraProcessEnv $p $app
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $out = Join-Path $p.Logs "medora-$stamp.log"
  $err = Join-Path $p.Logs "medora-$stamp.err.log"
  $node = Join-Path $app 'runtime\node.exe'
  $server = Join-Path $app 'backend\dist\server.js'
  try {
    $proc = Start-Process -FilePath $node -ArgumentList "`"$server`"" -WorkingDirectory $p.Data -RedirectStandardOutput $out -RedirectStandardError $err -NoNewWindow -PassThru -Wait
    Add-Content -Path $err -Value "$(Get-Date -Format s) server stopped (exit code $($proc.ExitCode)); restarting in 5 seconds"
  } catch {
    Add-Content -Path $err -Value "$(Get-Date -Format s) could not start: $($_.Exception.Message)"
  }
  Start-Sleep -Seconds 5
}
