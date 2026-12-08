#!/usr/bin/env bash
# Builds Medora and deploys it to the AWS demo server. Run from Git Bash in the repository root:
#   bash deploy/demo/aws/deploy.sh <public-ip> <path-to-key.pem> [--fresh-data]
# First run (or --fresh-data): sets up the server, creates the database and loads the synthetic demo data.
# Later runs: ship the new code, run new migrations, restart. Demo data only.
#
# Optional settings (put them in front of the command, e.g.  DEMO_END=2027-01-31 bash deploy/demo/aws/deploy.sh ...):
#   DEMO_END=YYYY-MM-DD   The demo ends on this date: the server gets a licence for this machine that ends that day.
#                         Doctors see a reminder in the last 30 days; after the date there are 15 days of grace,
#                         then the demo is read-only (records can be viewed, nothing new can be saved).
#                         Without DEMO_END the demo has no end date (licence check off, as before).
#   DEMO_RESET=...        When the demo data is reset to fresh sample data (systemd calendar, server time zone given):
#                         default "Sun *-*-* 23:30:00 Asia/Kolkata" (every Sunday 11:30 pm IST); "off" = no reset.
#   MEDORA_HOST=name      Your own domain (e.g. medora.example.com, with DNS A records for it and doctor.<it>);
#                         default <ip>.sslip.io.
set -euo pipefail
IP="${1:?usage: deploy.sh <public-ip> <key.pem> [--fresh-data]}"
KEY="${2:?usage: deploy.sh <public-ip> <key.pem> [--fresh-data]}"
FRESH="${3:-}"
HOST="${MEDORA_HOST:-${IP//./-}.sslip.io}"
DEMO_END="${DEMO_END:-}"
DEMO_RESET="${DEMO_RESET:-Sun *-*-* 23:30:00 Asia/Kolkata}"
if [ -n "$DEMO_END" ]; then
  [[ "$DEMO_END" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || { echo "DEMO_END must be a date like 2027-01-31"; exit 1; }
  [ "$(date -d "$DEMO_END" +%F 2>/dev/null)" = "$DEMO_END" ] || { echo "DEMO_END $DEMO_END is not a real date"; exit 1; }
  [ "$DEMO_END" \> "$(date +%F)" ] || { echo "DEMO_END $DEMO_END is not in the future"; exit 1; }
fi
SSH="ssh -i $KEY -o StrictHostKeyChecking=accept-new ubuntu@$IP"
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
DEMO_ENV="$ROOT/deploy/demo/demo.env"
[ -f "$DEMO_ENV" ] || { echo "Missing $DEMO_ENV (demo admin/staff passwords)"; exit 1; }
# shellcheck disable=SC1090
set -a; . "$DEMO_ENV"; set +a

echo "== 1/5 Build server and portals (portal links point at https://$HOST)"
(cd "$ROOT/backend" && rm -rf dist && npm run -s build)
if [ -n "$DEMO_END" ]; then
  # Same switch as the hospital release build (deploy/office/build-release.mjs): this build checks its licence.
  ENFORCE="$ROOT/backend/dist/licensing/enforce.js"
  sed -i 's/LICENSE_ENFORCED = false/LICENSE_ENFORCED = true/' "$ENFORCE"
  grep -q 'LICENSE_ENFORCED = true' "$ENFORCE" || { echo "Could not switch on the licence check in $ENFORCE"; exit 1; }
  echo "   Licence check on: the demo ends on $DEMO_END"
fi
(cd "$ROOT/frontend" && VITE_ADMIN_PORTAL_URL="https://$HOST" VITE_DOCTOR_PORTAL_URL="https://doctor.$HOST/doctor" npm run -s build)

echo "== 2/5 Package"
WORK="$(mktemp -d)"
PKG="$WORK/medora-demo.tgz"
tar -czf "$PKG" -C "$ROOT" backend/dist backend/package.json backend/package-lock.json admin-frontend/dist doctor-frontend/dist deploy/demo/aws/server-setup.sh deploy/demo/aws/reset-demo.sh
# Logins the weekly reset needs to recreate the demo users (kept on the server, readable by root only).
{
  printf 'DEMO_STAFF_PASSWORD=%q\n' "${DEMO_STAFF_PASSWORD:-}"
  printf 'DEMO_USER_PASSWORDS=%q\n' "${DEMO_USER_PASSWORDS:-}"
  printf 'DEMO_ADMIN_PASSWORD=%q\n' "${DEMO_ADMIN_PASSWORD:-}"
} > "$WORK/demo-reset.env"

echo "== 3/5 Upload and server setup (first run installs Node, MySQL, Caddy)"
scp -i "$KEY" -o StrictHostKeyChecking=accept-new "$PKG" "$WORK/demo-reset.env" "ubuntu@$IP:/tmp/"
$SSH "set -e; sudo mkdir -p /opt/medora/release && sudo tar -xzf /tmp/medora-demo.tgz -C /opt/medora/release && rm /tmp/medora-demo.tgz
  if ! command -v caddy >/dev/null || [ ! -f /opt/medora/db.secret ]; then sudo bash /opt/medora/release/deploy/demo/aws/server-setup.sh $IP; fi"

echo "== 4/5 Install release and settings"
$SSH "set -e; cd /opt/medora
  sudo rm -rf backend/dist web/admin web/doctor && sudo mkdir -p backend web
  sudo cp -r release/backend/dist release/backend/package.json release/backend/package-lock.json backend/
  sudo cp -r release/admin-frontend/dist web/admin && sudo cp -r release/doctor-frontend/dist web/doctor
  sudo install -m 750 -o root -g root release/deploy/demo/aws/reset-demo.sh /opt/medora/reset-demo.sh
  sudo install -m 600 -o root -g root /tmp/demo-reset.env /opt/medora/demo-reset.env && rm -f /tmp/demo-reset.env
  sudo rm -rf release
  cd backend && sudo npm ci --omit=dev --no-audit --no-fund --ignore-scripts >/dev/null
  if [ ! -f .env ]; then
    sudo tee .env >/dev/null <<ENV
NODE_ENV=production
PORT=8080
DOCTOR_PORT=8081
ADMIN_SITE_DIR=/opt/medora/web/admin
DOCTOR_SITE_DIR=/opt/medora/web/doctor
APP_URL=https://$HOST
FRONTEND_URL=https://$HOST
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=medora
DB_PASSWORD=\$(sudo cat /opt/medora/db.secret)
DB_NAME=medora_demo
JWT_SECRET=$JWT_SECRET
JWT_EXPIRES_IN=8h
SUPER_ADMIN_USERNAME=$SUPER_ADMIN_USERNAME
SUPER_ADMIN_PASSWORD=$SUPER_ADMIN_PASSWORD
SUPER_ADMIN_FULL_NAME="Demo Administrator"
SUPER_ADMIN_EMAIL=admin@medora-demo.local
MEDICATION_SCAN_REQUIRED=false
ENV
    sudo chmod 600 .env
  fi"

if [ -n "$DEMO_END" ]; then
  # The licence is tied to this server (its machine id), signed with the office key (~/.medora-signing).
  CODE=$($SSH "cd /opt/medora/backend && node dist/licensing/cli.js machine-code" | tr -d '\r' | tail -n 1)
  [[ "$CODE" =~ ^([0-9A-F]{4}-){4}[0-9A-F]{4}$ ]] || { echo "Could not read the server's machine code (got: $CODE)"; exit 1; }
  node "$ROOT/deploy/office/issue-license.mjs" --hospital "Medora demo" --machine "$CODE" --expires "$DEMO_END" --out "$WORK/license.key" >/dev/null
  scp -i "$KEY" -o StrictHostKeyChecking=accept-new "$WORK/license.key" "ubuntu@$IP:/tmp/license.key"
  $SSH "set -e; sudo install -m 640 /tmp/license.key /opt/medora/backend/license.key && rm -f /tmp/license.key
    cd /opt/medora/backend && node dist/licensing/cli.js check-license license.key"
  echo "   Licence installed for machine $CODE, ends $DEMO_END"
fi

$SSH "set -e; cd /opt/medora/backend
  sudo chown -R medora:medora /opt/medora
  # The reset runs as root, so its script and the saved logins stay root's.
  sudo chown root:root /opt/medora/reset-demo.sh /opt/medora/demo-reset.env
  sudo -u medora bash -c 'set -a; . ./.env; set +a; npm run -s migration:run:prod >/dev/null && npm run -s db:seed:prod >/dev/null'
  sudo systemctl enable medora-demo >/dev/null 2>&1; sudo systemctl restart medora-demo"

# Weekly reset to fresh sample data (systemd timer; logs: journalctl -u medora-demo-reset).
if [ "$DEMO_RESET" = "off" ]; then
  $SSH "sudo systemctl disable --now medora-demo-reset.timer >/dev/null 2>&1 || true"
  echo "   Automatic demo reset: off"
else
  $SSH "set -e
    sudo tee /etc/systemd/system/medora-demo-reset.service >/dev/null <<UNIT
[Unit]
Description=Reset the Medora demo to fresh sample data
After=mysql.service medora-demo.service

[Service]
Type=oneshot
ExecStart=/opt/medora/reset-demo.sh
UNIT
    sudo tee /etc/systemd/system/medora-demo-reset.timer >/dev/null <<UNIT
[Unit]
Description=Reset the Medora demo on a schedule

[Timer]
OnCalendar=$DEMO_RESET
Persistent=false

[Install]
WantedBy=timers.target
UNIT
    sudo systemctl daemon-reload && sudo systemctl enable --now medora-demo-reset.timer >/dev/null
    systemctl list-timers medora-demo-reset.timer --no-pager | sed -n 2p"
  echo "   Automatic demo reset: $DEMO_RESET"
fi

echo "== 5/5 Demo data"
$SSH "for i in \$(seq 1 60); do curl -sf http://127.0.0.1:8080/health/ready >/dev/null && break; sleep 1; done"
HAS_DATA=$($SSH "sudo mysql -N -e 'SELECT COUNT(*) FROM medora_demo.patients'")
if [ "$FRESH" = "--fresh-data" ] || [ "$HAS_DATA" = "0" ]; then
  if [ "$HAS_DATA" != "0" ]; then
    echo "Recreating the demo database (--fresh-data)"
    $SSH "set -e; sudo systemctl stop medora-demo; sudo mysql -e 'DROP DATABASE medora_demo; CREATE DATABASE medora_demo CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;'
      cd /opt/medora/backend && sudo -u medora bash -c 'set -a; . ./.env; set +a; npm run -s migration:run:prod >/dev/null && npm run -s db:seed:prod >/dev/null'; sudo systemctl start medora-demo
      for i in \$(seq 1 60); do curl -sf http://127.0.0.1:8080/health/ready >/dev/null && break; sleep 1; done"
  fi
  $SSH "cd /opt/medora/backend && sudo -u medora bash -c 'set -a; . ./.env; set +a; NODE_ENV=development node dist/database/seed.js >/dev/null && DEMO_API=http://127.0.0.1:8080 DEMO_STAFF_PASSWORD=\"$DEMO_STAFF_PASSWORD\" DEMO_USER_PASSWORDS=\"${DEMO_USER_PASSWORDS:-}\" DEMO_ADMIN_PASSWORD=\"${DEMO_ADMIN_PASSWORD:-}\" node dist/demo/seed-demo.js'"
fi
echo
echo "Done. Admin portal:  https://$HOST"
echo "      Doctor portal: https://doctor.$HOST/doctor"
echo "Logins: deploy/demo/logins.txt (admin password: SUPER_ADMIN_PASSWORD in deploy/demo/demo.env)"
