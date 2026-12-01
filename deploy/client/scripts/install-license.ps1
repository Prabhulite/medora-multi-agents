# Installs (or renews) the Medora licence on this computer. Run as Administrator:
#   install-license.ps1 -File D:\vrsi-hospital-7F3A-91C2-0B5D-E4A8-36F1.key
# Without -File it shows this computer's machine code (send it to your Medora provider).
param([string]$Root, [string]$File)
. "$PSScriptRoot\common.ps1"
$p = Get-MedoraPaths $Root
$app = (Resolve-Path $p.Current).Path
$cli = Join-Path $app 'backend\dist\licensing\cli.js'
if (-not $File) {
  $code = Invoke-MedoraNode $p $app @($cli, 'machine-code')
  Write-Host 'Send the machine code above to your Medora provider.'
  exit 0
}
Assert-Admin
$File = (Resolve-Path $File).Path
$code = Invoke-MedoraNode $p $app @($cli, 'check-license', $File)
if ($code -ne 0) { Write-Host 'This licence file cannot be used on this computer (see above). Nothing was changed.' -ForegroundColor Red; exit 1 }
Copy-Item -LiteralPath $File -Destination $p.License -Force
Protect-Folder $p.Data
Write-Host 'Licence installed. Medora picks it up within a minute (no restart needed).' -ForegroundColor Green
exit 0
