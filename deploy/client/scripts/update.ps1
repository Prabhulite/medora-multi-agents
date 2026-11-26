# Installs a new Medora version. Only packages signed in the Medora provider's office are accepted.
#   From a file (copied over by USB / AnyDesk):  update.ps1 -Package D:\medora-1.2.0.zip   (release.json beside it)
#   From the update address in data\.env:        update.ps1 -Online      (the nightly "Medora Update Check" does this)
# Steps: check signature > back up the database > stop > switch program files > database changes > start > check.
# If the new version does not start, the previous one is put back automatically.
param([string]$Root, [string]$Package, [string]$Manifest, [switch]$Online, [switch]$Force, [switch]$Quiet)
. "$PSScriptRoot\common.ps1"
Assert-Admin
$p = Get-MedoraPaths $Root
New-Item -ItemType Directory -Force -Path $p.Updates, $p.Logs | Out-Null
$log = Join-Path $p.Logs ("update-{0}.log" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
function Say([string]$Text, [string]$Color = 'Gray') { Add-Content -Path $log -Value "$(Get-Date -Format s) $Text"; if (-not $Quiet) { Write-Host $Text -ForegroundColor $Color } }

$settings = Read-EnvFile $p.EnvFile
$port = [int]$settings['PORT']
$installed = Get-InstalledVersion $p
$app = (Resolve-Path $p.Current).Path
$previous = Get-CurrentReleaseTarget $p
$switched = $false

try {
  if ($Online) {
    $url = $settings['UPDATE_URL']
    if (-not $url) { Say 'No UPDATE_URL in data\.env - nothing to check.'; exit 0 }
    $url = $url.TrimEnd('/')
    $headers = @{}
    if ($settings['UPDATE_TOKEN']) { $headers['Authorization'] = "Bearer $($settings['UPDATE_TOKEN'])" }
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $Manifest = Join-Path $p.Updates 'latest.json'
    Invoke-WebRequest -Uri "$url/latest.json" -Headers $headers -OutFile $Manifest -UseBasicParsing
    $m = Get-Content -LiteralPath $Manifest -Raw | ConvertFrom-Json
    if (-not $Force -and $installed -and [int64]$m.build -le [int64]$installed.build) { Say "Up to date ($($installed.version))."; exit 0 }
    if ($m.file -notmatch '^[A-Za-z0-9._-]+\.zip$') { throw 'Bad file name in latest.json' }
    $Package = Join-Path $p.Updates $m.file
    Say "Downloading Medora $($m.version)..."
    Invoke-WebRequest -Uri "$url/$($m.file)" -Headers $headers -OutFile $Package -UseBasicParsing
  } else {
    if (-not $Package) { throw 'Give -Package <medora-x.y.z.zip> or -Online' }
    $Package = (Resolve-Path $Package).Path
    if (-not $Manifest) { $Manifest = Join-Path (Split-Path $Package) 'release.json' }
    if (-not (Test-Path $Manifest)) { throw "release.json not found beside the package ($Manifest)" }
  }

  # Checked with the program already installed (its built-in office public key), never with the new package.
  Say 'Checking the signature...'
  $code = Invoke-MedoraNode $p $app @((Join-Path $app 'backend\dist\licensing\cli.js'), 'verify-release', $Manifest, $Package) $log
  if ($code -ne 0) { throw 'REFUSED: this update is not genuine (signature or file check failed). Nothing was changed.' }
  $m = Get-Content -LiteralPath $Manifest -Raw | ConvertFrom-Json
  if (-not $Force -and $installed -and [int64]$m.build -le [int64]$installed.build) { Say "Already on $($installed.version) (build $($installed.build)); use -Force to reinstall."; exit 0 }
  Say "Installing Medora $($m.version) (installed: $($installed.version))" 'Cyan'

  $target = Join-Path $p.Releases ([string]$m.build)
  if (Test-Path $target) { $target = "$target-$(Get-Date -Format 'HHmmss')" }
  $staging = "$target.new"
  New-Item -ItemType Directory -Force -Path $staging | Out-Null
  & "$env:SystemRoot\System32\tar.exe" -xf "$Package" -C "$staging"
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path (Join-Path $staging 'backend\dist\server.js'))) { Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue; throw 'The package could not be unpacked.' }
  Rename-Item -LiteralPath $staging -NewName (Split-Path $target -Leaf)

  Say 'Backing up the database...'
  & "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'backup.ps1') -Root $p.Root -Reason "before-$($m.version)" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'The database backup failed, so the update was not installed. See data\logs\backup.log.' }

  Say 'Stopping Medora...'
  Stop-MedoraServer $p
  Set-CurrentRelease $p $target
  $switched = $true

  Say 'Updating the database...'
  $code = Invoke-MedoraMigrations $p $target $log
  if ($code -ne 0) { throw 'The database update failed.' }

  Say 'Starting the new version...'
  Start-MedoraServer
  if (-not (Wait-MedoraHealthy $port 150)) { throw 'The new version did not start.' }
  $switched = $false

  # Keep the three newest versions (for going back by hand); remove older ones and the downloaded package.
  $keep = @((Resolve-Path $target).Path, $previous) | Where-Object { $_ }
  Get-ChildItem -LiteralPath $p.Releases -Directory | Sort-Object CreationTime -Descending | Select-Object -Skip 3 |
    Where-Object { $keep -notcontains $_.FullName } | ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }
  if ($Online) { Remove-Item -LiteralPath $Package -Force -ErrorAction SilentlyContinue }
  Say "Medora $($m.version) is installed and running." 'Green'
  exit 0
} catch {
  Say "UPDATE FAILED: $($_.Exception.Message)" 'Red'
  if ($switched -and $previous) {
    Say 'Putting the previous version back...' 'Yellow'
    try {
      Stop-MedoraServer $p
      Set-CurrentRelease $p $previous
      Start-MedoraServer
      if (Wait-MedoraHealthy $port 120) { Say "Previous version ($($installed.version)) is running again. The pre-update backup is in data\backups." 'Yellow' }
      else { Say 'The previous version did not start either. Call your Medora provider; backups are in data\backups.' 'Red' }
    } catch { Say "Could not restore the previous version: $($_.Exception.Message)" 'Red' }
  } else {
    try { Start-MedoraServer } catch { }
  }
  Say "Details: $log"
  exit 1
}
