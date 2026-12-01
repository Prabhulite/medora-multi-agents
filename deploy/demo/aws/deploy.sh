#!/usr/bin/env bash
# Builds Medora and deploys it to the AWS demo server. Run from Git Bash in the repository root:
#   bash deploy/demo/aws/deploy.sh <public-ip> <path-to-key.pem> [--fresh-data]
# First run (or --fresh-data): sets up the server, creates the database and loads the synthetic demo data.
# Later runs: ship the new code, run new migrations, restart. Demo data only.
set -euo pipefail
IP="${1:?usage: deploy.sh <public-ip> <key.pem> [--fresh-data]}"
KEY="${2:?usage: deploy.sh <public-ip> <key.pem> [--fresh-data]}"
FRESH="${3:-}"
HOST="${IP//./-}.sslip.io"
SSH="ssh -i $KEY -o StrictHostKeyChecking=accept-new ubuntu@$IP"
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
DEMO_ENV="$ROOT/deploy/demo/demo.env"
[ -f "$DEMO_ENV" ] || { echo "Missing $DEMO_ENV (demo admin/staff passwords)"; exit 1; }
# shellcheck disable=SC1090
set -a; . "$DEMO_ENV"; set +a

echo "== 1/5 Build server and portals (portal links point at https://$HOST)"
(cd "$ROOT/backend" && rm -rf dist && npm run -s build)
(cd "$ROOT/frontend" && VITE_ADMIN_PORTAL_URL="https://$HOST" VITE_DOCTOR_PORTAL_URL="https://doctor.$HOST/doctor" npm run -s build)

echo "== 2/5 Package"
PKG="$(mktemp -d)/medora-demo.tgz"
tar -czf "$PKG" -C "$ROOT" backend/dist backend/package.json backend/package-lock.json admin-frontend/dist doctor-frontend/dist deploy/demo/aws/server-setup.sh

echo "== 3/5 Upload and server setup (first run installs Node, MySQL, Caddy)"
scp -i "$KEY" -o StrictHostKeyChecking=accept-new "$PKG" "ubuntu@$IP:/tmp/medora-demo.tgz"
$SSH "set -e; sudo mkdir -p /opt/medora/release && sudo tar -xzf /tmp/medora-demo.tgz -C /opt/medora/release && rm /tmp/medora-demo.tgz
  if ! command -v caddy >/dev/null || [ ! -f /opt/medora/db.secret ]; then sudo bash /opt/medora/release/deploy/demo/aws/server-setup.sh $IP; fi"

echo "== 4/5 Install release and settings"
$SSH "set -e; cd /opt/medora
  sudo rm -rf backend/dist web/admin web/doctor && sudo mkdir -p backend web
  sudo cp -r release/backend/dist release/backend/package.json release/backend/package-lock.json backend/
  sudo cp -r release/admin-frontend/dist web/admin && sudo cp -r release/doctor-frontend/dist web/doctor && sudo rm -rf release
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
  fi
  sudo chown -R medora:medora /opt/medora
  sudo -u medora bash -c 'set -a; . ./.env; set +a; npm run -s migration:run:prod >/dev/null && npm run -s db:seed:prod >/dev/null'
  sudo systemctl enable medora-demo >/dev/null 2>&1; sudo systemctl restart medora-demo"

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
