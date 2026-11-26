# Deploying Medora to a hospital (office guide)

One Windows computer at the hospital runs Medora (server + MySQL). Every other computer and tablet on the hospital
network just opens it in a browser. You keep control of updates from your office with the **signing key** (every
update is signed with it) and the **release packages**. Hospitals are supplied on trust: no licence check.

```
Office (you)                                   Hospital server PC (C:\Medora, drive C: BitLocker-encrypted)
------------                                   ------------------------------------------------------------
~/.medora-signing/medora-signing-key.pem       current\   -> releases\<build>\   program (obfuscated, no source)
  |  build-release.mjs ---- zip + release.json  data\.env, logs\, backups\ (admins only)
  +--> upload zip + latest.json to UPDATE_URL ---> 03:00 "Medora Update Check" installs it
                                               23:30 "Medora Daily Backup";  "Medora Server" at boot
Hospital LAN:  http://<server-ip>:8080 (admin, reception, billing, nurses)   http://<server-ip>:8081 (doctors)
```

## One-time office setup (done)

* Signing key: `C:\Users\<you>\.medora-signing\medora-signing-key.pem`. **Back it up offline now** (USB kept locked
  away). Lose it and existing installs can no longer receive updates; leak it and anyone can sign updates.
* Its public half is built into the program: `backend/src/licensing/public-key.ts` (safe to commit).
* `cd deploy/office && npm install` (the obfuscator; office only).

## Make a release

```
git commit ...                                   # releases must come from committed code
node deploy/office/build-release.mjs --version 1.0.1 --notes "What changed"
```
Output in `releases/<version>/`: `medora-<version>.zip`, `release.json`, `latest.json`. The build type-checks, runs
the signature tests, compiles, strips tests/source maps, obfuscates the server, adds the production libraries, both
portals and the Node runtime, then signs the package. Bump `--version` every release.

## Install at a new hospital

1. On their server PC: install MySQL Server 8 (note the root password); give the PC a fixed IP in the router; turn on
   BitLocker for C: (Windows Pro) and keep the recovery key in your office, not on the PC.
2. Copy `medora-<version>.zip`, unpack, run as Administrator:
   `powershell -ExecutionPolicy Bypass -File .\Install-Medora.ps1 [-UpdateUrl https://.../medora] [-BackupCopyDir D:\MedoraBackups]`
3. It prints the LAN addresses to open on other computers and tablets, and warns if the disk is not encrypted.

## Updates

* **Online (automatic):** host `latest.json` and the zip in one folder reachable over HTTPS (your own web server,
  S3/R2/Azure blob, etc.). Set `UPDATE_URL` (and `UPDATE_TOKEN` if the host needs a bearer token) in
  `C:\Medora\data\.env`. Every night at 03:00 the hospital PC installs any newer build.
* **By hand / remote desktop (AnyDesk, TeamViewer):** copy zip + `release.json`, run
  `C:\Medora\current\scripts\update.ps1 -Package <zip>`.
* Every update: signature check with the key already installed (fake or altered packages are refused) -> database
  backup -> stop -> switch program folder -> database migrations + starter data -> start -> health check. If the new
  version does not come up, the previous one is put back automatically. Three versions are kept.

## Protection

| Threat | Protection |
|---|---|
| PC or disk taken away | BitLocker on C: - program, settings and database unreadable without Windows sign-in / recovery key |
| Fake or tampered updates | Signed release.json + SHA-256 of the zip, checked by the installed program |
| Reading the source code | No TypeScript or source maps shipped; server JS obfuscated |
| Settings / DB password exposure | `data\` readable by Administrators and SYSTEM only; dedicated MySQL user limited to the Medora database |

BitLocker does not stop someone who can sign in to Windows as administrator from copying files while the PC runs:
keep the administrator password yourself and give hospital staff a standard Windows account (they only need a browser).

Optional, if ever needed: `build-release.mjs --with-licence` builds a package that requires a machine-locked licence
(`issue-license.mjs`, `scripts\install-license.ps1`; 30-day warning, 15-day grace, then read-only). Off by default.

## Files

* `deploy/office/` - office only (never shipped): `medora-keys.mjs`, `build-release.mjs`, `issue-license.mjs` (optional).
* `deploy/client/` - goes into every package: `Install-Medora.ps1`, `README.txt`, `scripts/` (run-medora, backup,
  update, uninstall, common, install-license).
* Server side: `backend/src/licensing/` (update-signature check used by the scripts; licence check off by default),
  `backend/src/site.ts` (serves the portals), `LAN_MODE` / `DOCTOR_PORT` / `*_SITE_DIR` in `backend/src/config/env.ts`.
