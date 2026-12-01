# Shared helpers for the Medora scripts on the hospital computer. Dot-source it: . "$PSScriptRoot\common.ps1"
# Layout:
#   <Root>\releases\<build>\   one folder per installed version (program files only)
#   <Root>\current             junction to the version in use
#   <Root>\data\               settings (.env), licence, logs, backups - never replaced by an update

$ErrorActionPreference = 'Stop'

function Get-MedoraRoot([string]$Root) {
  if ($Root) { return $Root }
  if ($env:MEDORA_HOME) { return $env:MEDORA_HOME }
  return 'C:\Medora'
}

function Get-MedoraPaths([string]$Root) {
  $r = Get-MedoraRoot $Root
  $data = Join-Path $r 'data'
  return [pscustomobject]@{
    Root     = $r
    Releases = Join-Path $r 'releases'
    Current  = Join-Path $r 'current'
    Data     = $data
    EnvFile  = Join-Path $data '.env'
    License  = Join-Path $data 'license.key'
    Logs     = Join-Path $data 'logs'
    Backups  = Join-Path $data 'backups'
    Updates  = Join-Path $data 'updates'
  }
}

function Assert-Admin {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  if (-not (New-Object Security.Principal.WindowsPrincipal($id)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Run this as Administrator (right-click PowerShell > Run as administrator).'
  }
}

function Read-EnvFile([string]$File) {
  $map = @{}
  if (-not (Test-Path $File)) { return $map }
  foreach ($line in Get-Content -LiteralPath $File) {
    if ($line -match '^\s*#' -or $line -notmatch '=') { continue }
    $i = $line.IndexOf('=')
    $map[$line.Substring(0, $i).Trim()] = $line.Substring($i + 1).Trim()
  }
  return $map
}

function Get-InstalledVersion($Paths) {
  $file = Join-Path $Paths.Current 'version.json'
  if (-not (Test-Path $file)) { return $null }
  return Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
}

# Environment for every Node process of an installed copy (settings come from data\.env; these add the paths).
function Set-MedoraProcessEnv($Paths, [string]$AppDir) {
  $env:MEDORA_APP_DIR = $AppDir
  $env:MEDORA_LICENSE_FILE = $Paths.License
  $env:ADMIN_SITE_DIR = Join-Path $AppDir 'web\admin'
  $env:DOCTOR_SITE_DIR = Join-Path $AppDir 'web\doctor'
  $env:NODE_ENV = 'production'
}

# Runs node from the given program folder with data\ as the working folder (so data\.env is read). Returns exit code.
function Invoke-MedoraNode($Paths, [string]$AppDir, [string[]]$NodeArgs, [string]$LogFile) {
  Set-MedoraProcessEnv $Paths $AppDir
  $node = Join-Path $AppDir 'runtime\node.exe'
  $argLine = ($NodeArgs | ForEach-Object { '"' + ($_ -replace '"', '\"') + '"' }) -join ' '
  $o = [IO.Path]::GetTempFileName(); $e = [IO.Path]::GetTempFileName()
  try {
    $proc = Start-Process -FilePath $node -ArgumentList $argLine -WorkingDirectory $Paths.Data -RedirectStandardOutput $o -RedirectStandardError $e -NoNewWindow -Wait -PassThru
    $text = @(Get-Content -LiteralPath $o) + @(Get-Content -LiteralPath $e) | Where-Object { $_ -ne $null }
    if ($LogFile) { if ($text) { Add-Content -Path $LogFile -Value $text } } else { $text | Out-Host }
    return [int]$proc.ExitCode
  } finally { Remove-Item -LiteralPath $o, $e -Force -ErrorAction SilentlyContinue }
}

# Database changes of the release in AppDir, then the starter data (new permissions, menus, lab catalogue).
# The seeds never change an existing admin account or anything staff have edited.
function Invoke-MedoraMigrations($Paths, [string]$AppDir, [string]$LogFile) {
  $typeorm = Join-Path $AppDir 'backend\node_modules\typeorm\cli.js'
  $source = Join-Path $AppDir 'backend\dist\config\data-source.cli.js'
  $code = Invoke-MedoraNode $Paths $AppDir @($typeorm, 'migration:run', '-d', $source) $LogFile
  if ($code -ne 0) { return $code }
  $code = Invoke-MedoraNode $Paths $AppDir @((Join-Path $AppDir 'backend\dist\database\seed.js')) $LogFile
  if ($code -ne 0) { return $code }
  return Invoke-MedoraNode $Paths $AppDir @((Join-Path $AppDir 'backend\dist\database\seed-lab-catalog.js')) $LogFile
}

function Stop-MedoraServer($Paths) {
  try { Stop-ScheduledTask -TaskName 'Medora Server' -ErrorAction Stop } catch { }
  $root = (Resolve-Path $Paths.Root).Path
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) } | ForEach-Object {
    try { Stop-Process -Id $_.ProcessId -Force -ErrorAction Stop } catch { }
  }
  Start-Sleep -Seconds 2
}

function Start-MedoraServer { Start-ScheduledTask -TaskName 'Medora Server' }

function Wait-MedoraHealthy([int]$Port, [int]$Seconds = 90) {
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    try {
      $r = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/health/ready" -TimeoutSec 5 -UseBasicParsing
      if ($r.success) { return $true }
    } catch { }
    Start-Sleep -Seconds 3
  }
  return $false
}

function Set-CurrentRelease($Paths, [string]$Target) {
  if (Test-Path $Paths.Current) { cmd /c rmdir "$($Paths.Current)" | Out-Null }
  cmd /c mklink /J "$($Paths.Current)" "$Target" | Out-Null
  if (-not (Test-Path (Join-Path $Paths.Current 'version.json'))) { throw "Could not point $($Paths.Current) at $Target" }
}

function Get-CurrentReleaseTarget($Paths) {
  $item = Get-Item -LiteralPath $Paths.Current -ErrorAction SilentlyContinue
  if ($item -and $item.Target) { return @($item.Target)[0] }
  return $null
}

# Only Administrators and SYSTEM can read the settings, licence and backups.
function Protect-Folder([string]$Folder) {
  icacls "$Folder" /inheritance:r /grant:r "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" /T /C /Q | Out-Null
}

function Write-Step([string]$Text) { Write-Host ''; Write-Host "== $Text" -ForegroundColor Cyan }
