# Backs up the Medora database to data\backups (and to BACKUP_COPY_DIR if set in data\.env, e.g. a second disk,
# USB drive or network folder). Run daily at 23:30 by the "Medora Daily Backup" task, and before every update.
# Keeps 30 days of backups (always at least the 7 newest). Exit code 0 = backup made.
param([string]$Root, [string]$Reason = 'daily', [int]$KeepDays = 30)
. "$PSScriptRoot\common.ps1"
$p = Get-MedoraPaths $Root
$settings = Read-EnvFile $p.EnvFile
$db = $settings['DB_NAME']; if (-not $db) { $db = 'medora_hms' }
New-Item -ItemType Directory -Force -Path $p.Backups, $p.Logs | Out-Null
$app = (Resolve-Path $p.Current).Path
$file = Join-Path $p.Backups ("{0}-{1}-{2}.sql" -f $db, $Reason, (Get-Date -Format 'yyyyMMdd-HHmmss'))
$log = Join-Path $p.Logs 'backup.log'
Add-Content -Path $log -Value "$(Get-Date -Format s) backup ($Reason) starting"
$code = Invoke-MedoraNode $p $app @((Join-Path $app 'backend\dist\database\backup.js'), $file) $log
if ($code -ne 0 -or -not (Test-Path $file)) {
  Add-Content -Path $log -Value "$(Get-Date -Format s) BACKUP FAILED (exit $code)"
  Write-Error "Backup failed - see $log"
  exit 1
}
Add-Content -Path $log -Value "$(Get-Date -Format s) backup ok: $file ($([math]::Round((Get-Item $file).Length / 1MB, 1)) MB)"

$copyDir = $settings['BACKUP_COPY_DIR']
if ($copyDir) {
  try {
    New-Item -ItemType Directory -Force -Path $copyDir | Out-Null
    Copy-Item -LiteralPath $file, "$file.manifest.json" -Destination $copyDir -Force
    Add-Content -Path $log -Value "$(Get-Date -Format s) copied to $copyDir"
  } catch { Add-Content -Path $log -Value "$(Get-Date -Format s) COPY TO $copyDir FAILED: $($_.Exception.Message)" }
}

# Tidy: old backups (keep the 7 newest whatever their age) and old logs.
$cutoff = (Get-Date).AddDays(-$KeepDays)
$all = Get-ChildItem -LiteralPath $p.Backups -Filter '*.sql' | Sort-Object LastWriteTime -Descending
$all | Select-Object -Skip 7 | Where-Object { $_.LastWriteTime -lt $cutoff } | ForEach-Object {
  Remove-Item -LiteralPath $_.FullName, "$($_.FullName).manifest.json" -Force -ErrorAction SilentlyContinue
}
Get-ChildItem -LiteralPath $p.Logs -Filter 'medora-*.log' | Where-Object { $_.LastWriteTime -lt $cutoff } | Remove-Item -Force -ErrorAction SilentlyContinue
Write-Host "Backup saved: $file"
exit 0
