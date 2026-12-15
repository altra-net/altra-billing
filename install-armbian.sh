#!/usr/bin/env bash
set -euo pipefail

APP_DIR="/var/www/altra-billing"
REPO_URL="${REPO_URL:-https://github.com/adhyhimlu-hue/altra-billing.git}"
PORT="${PORT:-8088}"
TIMEZONE="${TZ:-Asia/Makassar}"
SERVICE_NAME="altra-billing"

echo "============================================================"
echo "  ALTRA-BILLING — Installer Server STB Armbian"
echo "============================================================"

if [ "${EUID}" -ne 0 ]; then
  echo "[ERROR] Jalankan skrip ini sebagai root (sudo bash install-armbian.sh)"
  exit 1
fi

apt-get update -y
apt-get install -y git curl ca-certificates gnupg

NEED_NODE=0
if ! command -v node >/dev/null 2>&1; then
  NEED_NODE=1
else
  NODE_MAJOR=$(node -v | sed 's/v//' | cut -d. -f1)
  if [ "${NODE_MAJOR}" -lt 18 ]; then NEED_NODE=1; fi
fi

if [ "${NEED_NODE}" -eq 1 ]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi

mkdir -p "$(dirname "${APP_DIR}")"
if [ -f "${APP_DIR}/data/database.json" ]; then
  cp -f "${APP_DIR}/data/database.json" "/root/altra-database-backup-$(date +%Y%m%d%H%M%S).json"
fi
CUR_REAL="$(cd "$(pwd)" && pwd -P)"
mkdir -p "${APP_DIR}"
APP_REAL="$(cd "${APP_DIR}" && pwd -P)"

if [ "${CUR_REAL}" = "${APP_REAL}" ]; then
  echo "[INFO] Installer dijalankan langsung dari ${APP_DIR}, melewati penyalinan file."
elif [ -f "./server.js" ] && { [ -f "./index.html" ] || [ -f "./altra-billing.html" ]; }; then
  echo "[INFO] Menyalin file aplikasi dari ${CUR_REAL} ke ${APP_DIR}..."
  cp -f ./server.js "${APP_DIR}/server.js"
  if [ -f "./index.html" ]; then cp -f ./index.html "${APP_DIR}/index.html"; else cp -f ./altra-billing.html "${APP_DIR}/index.html"; fi
  if [ -f "./package.json" ]; then cp -f ./package.json "${APP_DIR}/package.json"; fi
elif [ -d "${APP_DIR}/.git" ]; then
  git -C "${APP_DIR}" pull --ff-only || true
else
  rm -rf "${APP_DIR}"
  git clone "${REPO_URL}" "${APP_DIR}"
fi

if [ ! -f "${APP_DIR}/index.html" ] && [ -f "${APP_DIR}/altra-billing.html" ]; then
  cp -f "${APP_DIR}/altra-billing.html" "${APP_DIR}/index.html"
fi

if [ ! -f "${APP_DIR}/server.js" ]; then
  echo "[ERROR] File server.js tidak ditemukan di ${APP_DIR}."
  exit 1
fi

mkdir -p "${APP_DIR}/data/backups"
mkdir -p "${APP_DIR}/data/baileys-auth"
if [ -f "${APP_DIR}/package.json" ]; then
  echo "[3b/6] Memasang dependensi Node.js (Baileys WhatsApp & QRCode)..."
  npm --prefix "${APP_DIR}" install --omit=dev || true
fi
NODE_BIN="$(command -v node)"
cat << EOF > "/etc/systemd/system/${SERVICE_NAME}.service"
[Unit]
Description=ALTRA-BILLING Web Server & Automation Engine (Armbian)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${APP_DIR}
ExecStart=${NODE_BIN} ${APP_DIR}/server.js
Restart=always
RestartSec=5
Environment=PORT=${PORT}
Environment=TZ=${TIMEZONE}
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable "${SERVICE_NAME}"
systemctl restart "${SERVICE_NAME}"

CRON_CMD="0 8 * * * /usr/bin/curl -s -X POST http://127.0.0.1:${PORT}/api/cron/run >> /var/log/altra-billing-cron.log 2>&1"
(crontab -l 2>/dev/null | grep -v "/api/cron/run" || true; echo "${CRON_CMD}") | crontab -

if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  ufw allow "${PORT}/tcp" >/dev/null 2>&1 || true
fi

IP_LOCAL=$(hostname -I | awk '{print $1}')
echo "============================================================"
echo "  INSTALASI ALTRA-BILLING ARMBIAN SELESAI!"
echo "  Dashboard Admin  : http://${IP_LOCAL}:${PORT}/"
echo "  Portal Pelanggan : http://${IP_LOCAL}:${PORT}/?portal=pelanggan"
echo "============================================================"
