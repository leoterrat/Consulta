#!/usr/bin/env bash
# Update rápido (sem mexer em Nginx/systemd)
# Uso: sudo bash /opt/rating/deploy/update.sh

set -euo pipefail
APP_DIR="/opt/rating"
APP_USER="rating"
SERVICE_NAME="rating"

echo "== pulling latest =="
sudo -u "$APP_USER" git -C "$APP_DIR" pull --ff-only

echo "== npm install =="
sudo -u "$APP_USER" bash -lc "cd '$APP_DIR' && npm install --omit=dev --no-audit --no-fund"

echo "== restart =="
systemctl restart "$SERVICE_NAME"
sleep 2
systemctl status "$SERVICE_NAME" --no-pager | head -10
