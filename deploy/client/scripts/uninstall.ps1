# Stops Medora and removes its scheduled tasks and firewall rules. The database, settings, licence and backups
# (data\) are KEPT unless -RemoveProgramFiles is given, which deletes only the program folders (releases\, current).
param([string]$Root, [switch]$RemoveProgramFiles)
. "$PSScriptRoot\common.ps1"
Assert-Admin
$p = Get-MedoraPaths $Root
Stop-MedoraServer $p
foreach ($t in 'Medora Server', 'Medora Daily Backup', 'Medora Update Check') { Unregister-ScheduledTask -TaskName $t -Confirm:$false -ErrorAction SilentlyContinue }
foreach ($r in 'Medora admin portal', 'Medora doctor portal') { Get-NetFirewallRule -DisplayName $r -ErrorAction SilentlyContinue | Remove-NetFirewallRule }
[Environment]::SetEnvironmentVariable('MEDORA_HOME', $null, 'Machine')
if ($RemoveProgramFiles) {
  Set-Location $env:SystemRoot
  if (Test-Path $p.Current) { cmd /c rmdir "$($p.Current)" | Out-Null }
  Remove-Item -LiteralPath $p.Releases -Recurse -Force -ErrorAction SilentlyContinue
}
Write-Host "Medora stopped and unregistered. Kept: $($p.Data) and the MySQL database." -ForegroundColor Green
