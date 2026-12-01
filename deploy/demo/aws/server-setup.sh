#!/usr/bin/env bash
# One-time setup of an Ubuntu 24.04 server (AWS EC2) for the Medora DEMO. Run as root (sudo).
#   sudo bash server-setup.sh <public-ip>
# Installs Node.js 22, MySQL 8 (local only), Caddy (automatic HTTPS), a 2 GB swap file, the demo database and user,
# and the systemd service. Demo data only: never put real patient data on a demo server.
set -euo pipefail
IP="${1:?usage: server-setup.sh <public-ip>}"
HOST="${IP//./-}.sslip.io"
APP=/opt/medora

export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y ca-certificates curl gnupg debian-keyring debian-archive-keyring apt-transport-https mysql-server

# Swap: small instances need it for MySQL + Node.
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# Node.js 22 LTS
if ! command -v node >/dev/null || ! node -v | grep -q '^v22'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

# Caddy (HTTPS certificates are obtained and renewed automatically)
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y && apt-get install -y caddy
fi

# MySQL: local connections only; a dedicated demo user with a random password.
sed -i 's/^bind-address.*/bind-address = 127.0.0.1/' /etc/mysql/mysql.conf.d/mysqld.cnf || true
systemctl enable --now mysql
mkdir -p "$APP/backend" "$APP/web" "$APP/deploy/demo"
if [ ! -f "$APP/db.secret" ]; then
  openssl rand -base64 24 | tr -d '/+=' > "$APP/db.secret"; chmod 600 "$APP/db.secret"
fi
DBPASS="$(cat "$APP/db.secret")"
mysql -e "CREATE DATABASE IF NOT EXISTS medora_demo CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'medora'@'localhost' IDENTIFIED BY '${DBPASS}';
ALTER USER 'medora'@'localhost' IDENTIFIED BY '${DBPASS}';
GRANT ALL PRIVILEGES ON medora_demo.* TO 'medora'@'localhost'; FLUSH PRIVILEGES;"

# Service user and systemd unit
id medora >/dev/null 2>&1 || useradd --system --home "$APP" --shell /usr/sbin/nologin medora
cat > /etc/systemd/system/medora-demo.service <<UNIT
[Unit]
Description=Medora HMS demo
After=network.target mysql.service
Requires=mysql.service

[Service]
User=medora
WorkingDirectory=$APP/backend
EnvironmentFile=$APP/backend/.env
ExecStart=/usr/bin/node dist/server.js
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectSystem=full
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload

# HTTPS front door: admin portal + API, and the doctor portal on its own address.
cat > /etc/caddy/Caddyfile <<CADDY
$HOST {
  encode gzip
  reverse_proxy 127.0.0.1:8080
}
doctor.$HOST {
  encode gzip
  reverse_proxy 127.0.0.1:8081
}
CADDY
systemctl enable caddy && systemctl reload caddy || systemctl restart caddy
chown -R medora:medora "$APP"
echo "Server ready. Admin portal: https://$HOST   Doctor portal: https://doctor.$HOST/doctor"
