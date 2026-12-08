#!/usr/bin/env bash
# Resets the AWS demo to fresh sample data, so every doctor who tries the demo starts clean.
# Installed by deploy.sh as /opt/medora/reset-demo.sh and run by medora-demo-reset.timer (weekly by default).
# Run by hand on the server:  sudo /opt/medora/reset-demo.sh
# Demo data only: the previous demo database is saved to /opt/medora/backups first (the last 4 are kept).
set -euo pipefail
APP=/opt/medora
DB=medora_demo
[ "$(id -u)" = 0 ] || { echo "Run as root (sudo)"; exit 1; }
[ -f "$APP/demo-reset.env" ] || { echo "Missing $APP/demo-reset.env (written by deploy.sh)"; exit 1; }

echo "== $(date '+%F %T') Demo reset started"
mkdir -p "$APP/backups" && chmod 700 "$APP/backups"
mysqldump --single-transaction --routines "$DB" | gzip > "$APP/backups/$DB-$(date +%F-%H%M).sql.gz"
ls -1t "$APP/backups/$DB"-*.sql.gz | tail -n +5 | xargs -r rm --

systemctl stop medora-demo
mysql -e "DROP DATABASE IF EXISTS $DB; CREATE DATABASE $DB CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
cd "$APP/backend"
sudo -u medora bash -c 'set -a; . ./.env; set +a; npm run -s migration:run:prod >/dev/null && npm run -s db:seed:prod >/dev/null'
systemctl start medora-demo
for i in $(seq 1 90); do curl -sf http://127.0.0.1:8080/health/ready >/dev/null && break; sleep 1; done

# Sample catalogue and the synthetic demo patients, with the logins from deploy/demo/demo.env.
set -a; . "$APP/demo-reset.env"; set +a
sudo -u medora --preserve-env=DEMO_STAFF_PASSWORD,DEMO_USER_PASSWORDS,DEMO_ADMIN_PASSWORD bash -c \
  'set -a; . ./.env; set +a; NODE_ENV=development node dist/database/seed.js >/dev/null && DEMO_API=http://127.0.0.1:8080 node dist/demo/seed-demo.js >/dev/null'
echo "== $(date '+%F %T') Demo reset finished"
