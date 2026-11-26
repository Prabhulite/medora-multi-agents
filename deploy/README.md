# Deploying Medora to a hospital (office guide)

One Windows computer at the hospital runs Medora (server + MySQL). Every other computer and tablet on the hospital
network just opens it in a browser. You keep control from your office with two things only you have: the
**signing key** (licences and updates) and the **release packages**.

```
Office (you)                                   Hospital server PC (C:\Medora)
------------                                   ------------------------------
~/.medora-signing/medora-signing-key.pem       current\   -> releases\<build>\   program (obfuscated, no source)
  |  issue-license.mjs ---- license.key ---->  data\license.key   (locked to that PC's machine code)
  |  build-release.mjs ---- zip + release.json  data\.env, logs\, backups\ (admins only)
  +--> upload zip + latest.json to UPDATE_URL ---> 03:00 "Medora Update Check" installs it
                                               23:30 "Medora Daily Backup";  "Medora Server" at boot
Hospital LAN:  http://<server-ip>:8080 (admin, reception, billing, nurses)   http://<server-ip>:8081 (doctors)
```

## One-time office setup (done)

* Signing key: `C:\Users\<you>\.medora-signing\medora-signing-key.pem`. **Back it up offline now** (USB kept locked
  away). Lose it and you cannot issue licences or updates for existing installs; leak it and anyone can.
* Its public half is built into the program: `backend/src/licensing/public-key.ts` (safe to commit).
* `cd deploy/office && npm install` (the obfuscator; office only).

## Make a release

```
git commit ...                                   # releases must come from committed code
node deploy/office/build-release.mjs --version 1.0.0 --notes "First release"
```
Output in `releases/1.0.0/`: `medora-1.0.0.zip`, `release.json`, `latest.json`. The build type-checks, runs the
licence tests, compiles, strips tests/source maps, switches licence checking on, obfuscates the server, adds the
production libraries, both portals and the Node runtime, then signs the package. Bump `--version` every release.

## Install at a new hospital

1. On their server PC: install MySQL Server 8 (note the root password); give the PC a fixed IP in the router.
2. Copy `medora-<version>.zip`, unpack, run as Administrator:
   `powershell -ExecutionPolicy Bypass -File .\Install-Medora.ps1 [-UpdateUrl https://.../medora] [-BackupCopyDir D:\MedoraBackups]`
3. It prints the LAN addresses and the **machine code**. Issue the licence in the office:
   `node deploy/office/issue-license.mjs --hospital "VRSI Hospital" --machine 6820-3158-... [--expires 2027-12-31]`
4. Send the `.key` file; on the hospital PC: `C:\Medora\current\scripts\install-license.ps1 -File <file>`.
   Renewal = issue a new licence with a later `--expires` and install it the same way (no restart).

## Updates

* **Online (automatic):** host `latest.json` and the zip in one folder reachable over HTTPS (your own web server,
  S3/R2/Azure blob, a GitHub release of a *private* repo behind a token, etc.). Set `UPDATE_URL` (and `UPDATE_TOKEN`
  if the host needs a bearer token) in `C:\Medora\data\.env`. Every night at 03:00 the hospital PC installs any newer build.
* **By hand / remote desktop (AnyDesk, TeamViewer):** copy zip + `release.json`, run
  `C:\Medora\current\scripts\update.ps1 -Package <zip>`.
* Every update: signature check with the key already installed (fake or altered packages are refused) -> database
  backup -> stop -> switch program folder -> database migrations + starter data -> start -> health check. If the new
  version does not come up, the previous one is put back automatically. Three versions are kept.

## Protection against copying - what it does and does not do

| Threat | Protection |
|---|---|
| Copying C:\Medora to another PC | Licence names the machine code (from Windows' MachineGuid); another PC = locked, shows its own code |
| Editing / forging the licence | Ed25519 signature; only your private key can sign |
| Fake or tampered updates | Signed release.json + SHA-256 of the zip, checked by the installed program |
| Reading the source code | No TypeScript or source maps shipped; server JS obfuscated (licence code heavily) |
| Setting the PC clock back | Licence remembers the latest time it has seen |
| Licence lapses | 30-day warning banner, 15-day grace, then **read-only** (records still viewable/printable - patient care never stops) |
| Settings/DB password exposure | `data\` readable by Administrators and SYSTEM only; dedicated MySQL user limited to the Medora database |

Honest limits: a determined expert with administrator rights on their own PC can still de-obfuscate and patch
JavaScript. This stops casual copying and resale; legal protection (licence agreement) covers the rest. Reinstalling
Windows changes the machine code - issue a new licence.

## Files

* `deploy/office/` - office only (never shipped): `medora-keys.mjs`, `issue-license.mjs`, `build-release.mjs`.
* `deploy/client/` - goes into every package: `Install-Medora.ps1`, `README.txt`, `scripts/` (run-medora, backup,
  update, install-license, uninstall, common).
* Server side: `backend/src/licensing/` (licence check, CLI used by the scripts), `backend/src/site.ts` (serves the
  portals), `LAN_MODE` / `DOCTOR_PORT` / `*_SITE_DIR` settings in `backend/src/config/env.ts`.
