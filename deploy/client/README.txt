MEDORA - INSTALLING ON THE HOSPITAL SERVER COMPUTER
====================================================

Before you start
  * Windows 10 or 11 computer that stays on (it becomes the hospital's Medora server).
  * MySQL Server 8 installed on it (MySQL Installer > "Server only"); note the root password.
  * Give the computer a fixed IP address in the router (DHCP reservation).
  * Turn on BitLocker for drive C: (Windows Pro) and keep the recovery key away from the computer.

Install (once)
  1. Unpack this zip to any folder (e.g. Desktop\medora-setup).
  2. Double-click Install-Medora.cmd and click Yes (it needs administrator rights).
     Or, in PowerShell as Administrator:  powershell -ExecutionPolicy Bypass -File .\Install-Medora.ps1
     Options (PowerShell way only): -UpdateUrl https://your-update-address/medora   -BackupCopyDir D:\MedoraBackups
  3. It prints the addresses to open on other computers and tablets, e.g.
        http://192.168.1.20:8080   (admin / reception / billing / nurses)
        http://192.168.1.20:8081   (doctors)
  4. It warns if drive C: is not encrypted.

Every day
  * Medora starts by itself when the computer starts, and restarts itself if it stops.
  * The database is backed up every night at 23:30 to C:\Medora\data\backups (30 days kept).
  * If an update address is set, new versions are installed by themselves at 03:00.

Install an update by hand (zip + release.json from your provider):
     C:\Medora\current\scripts\update.ps1 -Package <path to medora-x.y.z.zip>
  The update is refused unless it is genuinely from your provider. The database is backed up first, and if the
  new version does not start, the previous version is put back automatically.

Folders
  C:\Medora\data      settings, licence, logs, backups (administrators only) - never replaced by updates
  C:\Medora\current   the program version in use
