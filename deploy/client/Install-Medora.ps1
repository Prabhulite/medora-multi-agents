# Installs Medora on the hospital's server computer. Run once, as Administrator, from the unpacked release folder:
#   powershell -ExecutionPolicy Bypass -File .\Install-Medora.ps1
# Needs: Windows 10/11, MySQL Server 8 installed (you need its root password).
# Other computers and tablets on the hospital network then open http://<this computer>:8080 (admin) and :8081 (doctors).
param(
  [string]$Root = 'C:\Medora',
  [int]$AdminPort = 8080,
  [int]$DoctorPort = 8081,
  [string]$DbName = 'medora_hms',
  [string]$DbUser = 'medora_app',
  [string]$UpdateUrl = '',
  [string]$BackupCopyDir = '',
  [string]$LicenseFile = '',
  [switch]$NoKeepAwake,
  # Lock C:\Medora to Administrators and SYSTEM only (staff logins cannot open or copy it). Off unless asked for.
  [switch]$LockFolder
)
. "$PSScriptRoot\scripts\common.ps1"
Assert-Admin
# Everything shown in this window is also saved next to the installer, so an error can be read after the window closes.
try { Start-Transcript -Path (Join-Path $PSScriptRoot 'setup-log.txt') -Force | Out-Null } catch { }
$os =[Environment]::OSVersion.Version
if ($os.Major -lt 10) { throw "This computer runs an old Windows (version $os). Medora needs Windows 10 or 11 (or Windows Server 2016+). Upgrade Windows first; nothing was installed." }
$package = $PSScriptRoot
$version = Get-Content -LiteralPath (Join-Path $package 'version.json') -Raw | ConvertFrom-Json
$p = Get-MedoraPaths $Root
Write-Host "Medora $($version.version) - installing to $Root" -ForegroundColor Green

if (Test-Path $p.EnvFile) { throw "Medora is already installed in $Root. To install a new version use $Root\current\scripts\update.ps1." }
# A setup that stopped half-way (no settings file yet, so no hospital data): stop what it started and clear it.
if (Test-Path $Root) {
  Write-Step 'Clearing an unfinished earlier setup'
  Get-ScheduledTask -TaskName 'Medora*' -ErrorAction SilentlyContinue | ForEach-Object { Stop-ScheduledTask -TaskName $_.TaskName -ErrorAction SilentlyContinue; Unregister-ScheduledTask -TaskName $_.TaskName -Confirm:$false -ErrorAction SilentlyContinue }
  Get-Process -Name node -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$Root*" } | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 2
  icacls "$Root" /reset /T /C /Q | Out-Null
  Remove-Item -LiteralPath $Root -Recurse -Force -ErrorAction SilentlyContinue
  if (Test-Path $Root) { throw "$Root is still in use. Close any window showing it (or restart the computer), then run this again." }
}

Write-Step 'Checking MySQL'
$mysql = Get-ChildItem 'C:\Program Files\MySQL' -Recurse -Filter 'mysql.exe' -ErrorAction SilentlyContinue | Where-Object { $_.DirectoryName -like '*\bin' } | Select-Object -First 1
if (-not $mysql) { throw 'MySQL Server 8 was not found under C:\Program Files\MySQL. Install it first (MySQL Installer, Server only), then run this again.' }
$mysqlBin = $mysql.DirectoryName
Write-Host "Found $($mysql.FullName)"
$rootPw = Read-Host 'MySQL root password' -AsSecureString
$rootPwPlain = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($rootPw))

Write-Step 'Hospital administrator account (first sign-in)'
$adminUser = Read-Host 'Admin username [admin]'; if (-not $adminUser) { $adminUser = 'admin' }
$adminName = Read-Host 'Admin full name [Hospital Administrator]'; if (-not $adminName) { $adminName = 'Hospital Administrator' }
$adminEmail = Read-Host 'Admin email [admin@hospital.local]'; if (-not $adminEmail) { $adminEmail = 'admin@hospital.local' }
while ($true) {
  $a = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR((Read-Host 'Admin password (12+ characters)' -AsSecureString)))
  $b = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR((Read-Host 'Type it again' -AsSecureString)))
  if ($a.Length -lt 12) { Write-Host 'At least 12 characters, please.' -ForegroundColor Yellow; continue }
  if ($a -ne $b) { Write-Host 'The two passwords differ.' -ForegroundColor Yellow; continue }
  if ($a -match '[\r\n]') { Write-Host 'No line breaks, please.' -ForegroundColor Yellow; continue }
  $adminPw = $a; break
}

function New-Secret([int]$Length) {
  $chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'.ToCharArray()
  $bytes = New-Object byte[] $Length
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  return -join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })
}
$dbPw = New-Secret 28
$jwt = New-Secret 64

Write-Step 'Creating the database and its account'
if ($DbName -notmatch '^[A-Za-z0-9_]+$' -or $DbUser -notmatch '^[A-Za-z0-9_]+$') { throw 'Database and user names: letters, digits and _ only.' }
$sql = @"
CREATE DATABASE IF NOT EXISTS ``$DbName`` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '$DbUser'@'localhost' IDENTIFIED BY '$dbPw';
ALTER USER '$DbUser'@'localhost' IDENTIFIED BY '$dbPw';
GRANT ALL PRIVILEGES ON ``$DbName``.* TO '$DbUser'@'localhost';
FLUSH PRIVILEGES;
"@
$env:MYSQL_PWD = $rootPwPlain
$sql | & (Join-Path $mysqlBin 'mysql.exe') --user=root --host=127.0.0.1 --batch
$ok = $LASTEXITCODE -eq 0
Remove-Item Env:\MYSQL_PWD -ErrorAction SilentlyContinue
if (-not $ok) { throw 'MySQL refused (wrong root password?). Nothing was installed.' }
$rootPwPlain = $null

Write-Step 'Copying program files'
New-Item -ItemType Directory -Force -Path $p.Releases, $p.Data, $p.Logs, $p.Backups, $p.Updates | Out-Null
$target = Join-Path $p.Releases ([string]$version.build)
if (Test-Path $target) { Remove-Item -LiteralPath $target -Recurse -Force }
# Only the package's own parts: the zip may have been unpacked onto the Desktop or into a folder with other files.
foreach ($dir in 'backend', 'runtime', 'scripts', 'web') {
  if (-not (Test-Path (Join-Path $package $dir))) { throw "The package is incomplete: '$dir' is missing next to Install-Medora.ps1. Unpack the whole zip again." }
  robocopy (Join-Path $package $dir) (Join-Path $target $dir) /E /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "Copying files failed (robocopy $LASTEXITCODE)" }
}
foreach ($file in 'version.json', 'Install-Medora.ps1', 'Install-Medora.cmd', 'README.txt') {
  $source = Join-Path $package $file
  if (Test-Path $source) { Copy-Item -LiteralPath $source -Destination (Join-Path $target $file) -Force }
}
Set-CurrentRelease $p $target

Write-Step 'Writing settings'
$hostName = $env:COMPUTERNAME.ToLower()
$envText = @"
# Medora settings for this hospital. Keep private. Changes take effect after restarting the "Medora Server" task.
NODE_ENV=production
LAN_MODE=true
PORT=$AdminPort
DOCTOR_PORT=$DoctorPort
APP_URL=http://${hostName}:$AdminPort
FRONTEND_URL=http://${hostName}:$AdminPort
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=$DbUser
DB_PASSWORD=$dbPw
DB_NAME=$DbName
JWT_SECRET=$jwt
JWT_EXPIRES_IN=12h
SUPER_ADMIN_USERNAME=$adminUser
SUPER_ADMIN_PASSWORD=$adminPw
SUPER_ADMIN_FULL_NAME=$adminName
SUPER_ADMIN_EMAIL=$adminEmail
MYSQL_BIN=$(Join-Path $mysqlBin 'mysql.exe')
MYSQLDUMP_BIN=$(Join-Path $mysqlBin 'mysqldump.exe')
# Where updates are fetched from (left empty: updates are installed by hand with update.ps1 -Package).
UPDATE_URL=$UpdateUrl
UPDATE_TOKEN=
# A second place for the nightly backup copy (another disk, USB drive or network folder). Empty: none.
BACKUP_COPY_DIR=$BackupCopyDir
"@
[IO.File]::WriteAllText($p.EnvFile, $envText, (New-Object Text.UTF8Encoding($false)))
$adminPw = $null
# Optional: program, settings, logs and backups readable by Administrators and SYSTEM only (-LockFolder).
if ($LockFolder) { Protect-Folder $p.Root; Write-Host "$Root is locked to administrators." }

Write-Step 'Creating the database tables and starter data'
$setupLog = Join-Path $p.Logs 'install.log'
$app = (Resolve-Path $p.Current).Path
$code = Invoke-MedoraMigrations $p $app $setupLog
if ($code -ne 0) { throw "Database setup failed - see $setupLog" }

# Only for packages built with --with-licence; normal packages need no licence.
if ($LicenseFile) { Copy-Item -LiteralPath $LicenseFile -Destination $p.License -Force; Write-Host 'Licence installed.' }

Write-Step 'Disk encryption (protects the program and patient data if the computer or disk is taken)'
$drive = (Split-Path $Root -Qualifier)
$encrypted = $null
try { $encrypted = (Get-BitLockerVolume -MountPoint $drive -ErrorAction Stop).ProtectionStatus -eq 'On' } catch { }
if ($encrypted -eq $true) { Write-Host "BitLocker is on for $drive." -ForegroundColor Green }
elseif ($encrypted -eq $false) { Write-Host "WARNING: $drive is NOT encrypted. Turn on BitLocker (Control Panel > BitLocker Drive Encryption) and keep the recovery key safe." -ForegroundColor Yellow }
else { Write-Host "Could not read the BitLocker state of $drive (Windows Home has no BitLocker: use Settings > Privacy & security > Device encryption if offered)." -ForegroundColor Yellow }

Write-Step 'Opening the network ports (hospital network only)'
foreach ($rule in @(@{ Name = 'Medora admin portal'; Port = $AdminPort }, @{ Name = 'Medora doctor portal'; Port = $DoctorPort })) {
  Get-NetFirewallRule -DisplayName $rule.Name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  New-NetFirewallRule -DisplayName $rule.Name -Direction Inbound -Protocol TCP -LocalPort $rule.Port -Action Allow -Profile Domain, Private | Out-Null
}
$public = Get-NetConnectionProfile | Where-Object { $_.NetworkCategory -eq 'Public' }
if ($public) {
  Write-Host "This computer's network '$($public[0].Name)' is set to Public, which blocks other computers." -ForegroundColor Yellow
  if ((Read-Host 'Set it to Private (recommended for the hospital network)? [Y/n]') -ne 'n') { $public | Set-NetConnectionProfile -NetworkCategory Private }
}

Write-Step 'Starting automatically with Windows, nightly backup and update check'
$ps = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$scripts = Join-Path $p.Current 'scripts'
$system = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$serverSettings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew
$jobSettings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Hours 2) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew
function Register-MedoraTask($Name, $Script, $Trigger, $Settings, $Extra = '') {
  Unregister-ScheduledTask -TaskName $Name -Confirm:$false -ErrorAction SilentlyContinue
  $action = New-ScheduledTaskAction -Execute $ps -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$scripts\$Script`" -Root `"$Root`" $Extra"
  Register-ScheduledTask -TaskName $Name -Action $action -Trigger $Trigger -Principal $system -Settings $Settings | Out-Null
}
Register-MedoraTask 'Medora Server' 'run-medora.ps1' (New-ScheduledTaskTrigger -AtStartup) $serverSettings
Register-MedoraTask 'Medora Daily Backup' 'backup.ps1' (New-ScheduledTaskTrigger -Daily -At '23:30') $jobSettings
Register-MedoraTask 'Medora Update Check' 'update.ps1' (New-ScheduledTaskTrigger -Daily -At '03:00') $jobSettings '-Online -Quiet'
[Environment]::SetEnvironmentVariable('MEDORA_HOME', $Root, 'Machine')
if (-not $NoKeepAwake) {
  # A server must not go to sleep: plugged in, never sleep (the screen may still switch off).
  powercfg /change standby-timeout-ac 0 | Out-Null
  powercfg /change hibernate-timeout-ac 0 | Out-Null
}
Start-MedoraServer

Write-Step 'Waiting for Medora to start'
if (-not (Wait-MedoraHealthy $AdminPort 120)) { throw "Medora did not start. See the newest files in $($p.Logs)" }
$ips = Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | Select-Object -ExpandProperty IPAddress
Write-Host ''
Write-Host 'Medora is installed and running.' -ForegroundColor Green
Write-Host "  On this computer:     http://localhost:$AdminPort"
foreach ($ip in $ips) { Write-Host "  Other computers:      http://${ip}:$AdminPort   (doctors / tablets: http://${ip}:$DoctorPort)" }
Write-Host "  Sign in as:           $adminUser"
Write-Host ''
if ($encrypted -ne $true) { Write-Host "Reminder: turn on disk encryption for $drive before real patient data goes in." -ForegroundColor Yellow }
Write-Host 'Give this computer a fixed IP address in the router so the address above never changes.'
