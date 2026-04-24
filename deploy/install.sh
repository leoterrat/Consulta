#!/usr/bin/env bash
# ==============================================================================
#  RATING — Deploy script isolado para VPS Debian/Ubuntu
#  - Cria usuário dedicado, pasta isolada, systemd service, bloco Nginx próprio
#  - NÃO toca em nenhum outro site/serviço já existente
#  - Idempotente: pode rodar de novo sem quebrar nada
#
#  Uso:
#     sudo bash install.sh <GIT_URL> <DOMAIN> [BRANCH]
#
#  Exemplo:
#     sudo bash install.sh https://github.com/USER/landing-rating.git rating.auroraexpresslatam.com.br main
# ==============================================================================

set -euo pipefail

GIT_URL="${1:-}"
DOMAIN="${2:-}"
BRANCH="${3:-main}"

if [[ -z "$GIT_URL" || -z "$DOMAIN" ]]; then
  echo "uso: sudo bash install.sh <GIT_URL> <DOMAIN> [BRANCH]"
  exit 1
fi

APP_USER="rating"
APP_DIR="/opt/rating"
APP_PORT="3001"
SERVICE_NAME="rating"
NGINX_SITE="/etc/nginx/sites-available/${SERVICE_NAME}"
NGINX_SITE_LINK="/etc/nginx/sites-enabled/${SERVICE_NAME}"

log() { echo -e "\n\033[1;36m== $* ==\033[0m"; }
warn() { echo -e "\033[1;33m!! $* !!\033[0m"; }
ok()  { echo -e "\033[1;32m✔ $*\033[0m"; }

if [[ $EUID -ne 0 ]]; then
  echo "Rode como root: sudo bash install.sh ..."
  exit 1
fi

# ------------------------------------------------------------------------------
# 1) Dependências do sistema
# ------------------------------------------------------------------------------
log "Atualizando apt e instalando dependências base"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq curl git nginx ufw ca-certificates gnupg build-essential sqlite3 >/dev/null
ok "apt base ok"

# ------------------------------------------------------------------------------
# 2) Node.js 22 LTS via NodeSource (não afeta outros node instalados)
# ------------------------------------------------------------------------------
if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | cut -c2-3)" -lt 20 ]]; then
  log "Instalando Node.js 22 LTS"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
ok "Node: $(node -v)  npm: $(npm -v)"

# ------------------------------------------------------------------------------
# 3) Usuário dedicado
# ------------------------------------------------------------------------------
if ! id "$APP_USER" >/dev/null 2>&1; then
  log "Criando usuário '$APP_USER'"
  useradd --system --create-home --home-dir "/home/$APP_USER" --shell /bin/bash "$APP_USER"
fi
ok "user $APP_USER existe"

# ------------------------------------------------------------------------------
# 4) Clonar / atualizar repo em $APP_DIR
# ------------------------------------------------------------------------------
if [[ -d "$APP_DIR/.git" ]]; then
  log "Atualizando repo em $APP_DIR"
  sudo -u "$APP_USER" git -C "$APP_DIR" fetch origin "$BRANCH"
  sudo -u "$APP_USER" git -C "$APP_DIR" reset --hard "origin/$BRANCH"
else
  log "Clonando $GIT_URL em $APP_DIR"
  mkdir -p "$APP_DIR"
  chown "$APP_USER:$APP_USER" "$APP_DIR"
  sudo -u "$APP_USER" git clone --branch "$BRANCH" --depth 1 "$GIT_URL" "$APP_DIR"
fi
ok "repo em $APP_DIR"

# ------------------------------------------------------------------------------
# 5) Instalar deps Node
# ------------------------------------------------------------------------------
log "Instalando deps Node (produção)"
sudo -u "$APP_USER" bash -lc "cd '$APP_DIR' && npm install --omit=dev --no-audit --no-fund"
ok "npm install ok"

# ------------------------------------------------------------------------------
# 6) .env — só cria se não existir (preserva edições manuais posteriores)
# ------------------------------------------------------------------------------
ENV_FILE="$APP_DIR/.env"
if [[ ! -f "$ENV_FILE" ]]; then
  log "Gerando .env inicial com secrets aleatórios"
  JWT_SECRET=$(openssl rand -hex 32)
  COOKIE_SECRET=$(openssl rand -hex 32)
  KIRVANO_SECRET=$(openssl rand -hex 20)
  ADMIN_PASS=$(openssl rand -base64 18 | tr -d '/+=' | head -c 18)

  cat > "$ENV_FILE" <<EOF
PORT=${APP_PORT}
NODE_ENV=production
APP_URL=https://${DOMAIN}

ADMIN_EMAIL=admin@${DOMAIN}
ADMIN_PASSWORD=${ADMIN_PASS}
JWT_SECRET=${JWT_SECRET}
COOKIE_SECRET=${COOKIE_SECRET}

KIRVANO_WEBHOOK_SECRET=${KIRVANO_SECRET}

SMTP_HOST=
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=
SMTP_PASSWORD=
SMTP_FROM="Igor Arantes <no-reply@${DOMAIN}>"

BOT_ADAPTER=placeholder
BOT_CONCURRENCY=1
BOT_RETRY_MAX=3
BOT_RETRY_DELAY_MS=60000
EOF
  chown "$APP_USER:$APP_USER" "$ENV_FILE"
  chmod 600 "$ENV_FILE"

  echo ""
  echo "┌────────────────────────────────────────────────────────────┐"
  echo "│  CREDENCIAIS INICIAIS (anota AGORA, não aparece de novo!)  │"
  echo "├────────────────────────────────────────────────────────────┤"
  echo "│  Admin email:    admin@${DOMAIN}"
  echo "│  Admin senha:    ${ADMIN_PASS}"
  echo "│  Kirvano token:  ${KIRVANO_SECRET}"
  echo "└────────────────────────────────────────────────────────────┘"
  echo ""
else
  ok ".env já existe, preservando"
fi

# ------------------------------------------------------------------------------
# 7) Systemd service
# ------------------------------------------------------------------------------
log "Configurando systemd service"
cat > "/etc/systemd/system/${SERVICE_NAME}.service" <<EOF
[Unit]
Description=Rating Landing + Admin + Bot (Node/Express)
After=network.target

[Service]
Type=simple
User=${APP_USER}
Group=${APP_USER}
WorkingDirectory=${APP_DIR}
ExecStart=/usr/bin/node ${APP_DIR}/server.js
Restart=always
RestartSec=5
Environment=NODE_ENV=production
StandardOutput=append:/var/log/${SERVICE_NAME}.log
StandardError=append:/var/log/${SERVICE_NAME}.err.log

# Isolamento
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ProtectHome=false
ReadWritePaths=${APP_DIR}/data ${APP_DIR}/logs

[Install]
WantedBy=multi-user.target
EOF

touch "/var/log/${SERVICE_NAME}.log" "/var/log/${SERVICE_NAME}.err.log"
chown "$APP_USER:$APP_USER" "/var/log/${SERVICE_NAME}.log" "/var/log/${SERVICE_NAME}.err.log"

systemctl daemon-reload
systemctl enable "${SERVICE_NAME}.service" >/dev/null 2>&1
systemctl restart "${SERVICE_NAME}.service"

sleep 3
if systemctl is-active --quiet "${SERVICE_NAME}.service"; then
  ok "serviço ${SERVICE_NAME} ativo"
else
  warn "serviço falhou ao iniciar — conferindo logs:"
  journalctl -u "${SERVICE_NAME}.service" --no-pager -n 30
  exit 1
fi

# ------------------------------------------------------------------------------
# 8) Nginx — bloco próprio (não toca em outros sites)
# ------------------------------------------------------------------------------
log "Configurando Nginx para ${DOMAIN}"
cat > "$NGINX_SITE" <<EOF
# Gerado pelo deploy do Rating — não editar manualmente sem antes parar o deploy
server {
    listen 80;
    listen [::]:80;
    server_name ${DOMAIN};

    access_log /var/log/nginx/${SERVICE_NAME}.access.log;
    error_log  /var/log/nginx/${SERVICE_NAME}.error.log;

    client_max_body_size 25M;

    location / {
        proxy_pass http://127.0.0.1:${APP_PORT};
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 60s;
    }
}
EOF
ln -sf "$NGINX_SITE" "$NGINX_SITE_LINK"

if nginx -t 2>&1 | grep -q "successful"; then
  systemctl reload nginx
  ok "Nginx reload ok"
else
  warn "Nginx config inválida — rollback"
  rm -f "$NGINX_SITE_LINK"
  nginx -t
  exit 1
fi

# ------------------------------------------------------------------------------
# 9) Firewall (abre 80/443 só se UFW ativo; não liga por conta própria)
# ------------------------------------------------------------------------------
if ufw status | grep -q "Status: active"; then
  ufw allow 80/tcp  >/dev/null 2>&1 || true
  ufw allow 443/tcp >/dev/null 2>&1 || true
  ok "UFW: 80/443 liberados"
fi

# ------------------------------------------------------------------------------
# 10) SSL (Let's Encrypt) — só se DNS já apontar pro IP da VPS
# ------------------------------------------------------------------------------
if ! command -v certbot >/dev/null 2>&1; then
  log "Instalando certbot"
  apt-get install -y -qq certbot python3-certbot-nginx >/dev/null
fi

VPS_IP=$(curl -fsSL https://api.ipify.org || hostname -I | awk '{print $1}')
DNS_IP=$(getent hosts "${DOMAIN}" | awk '{print $1}' | head -1 || true)

if [[ "$DNS_IP" == "$VPS_IP" ]]; then
  log "DNS ok (${DOMAIN} → ${VPS_IP}). Solicitando certificado SSL"
  certbot --nginx -d "${DOMAIN}" \
    --non-interactive --agree-tos \
    --email "admin@${DOMAIN#*.}" \
    --redirect --no-eff-email || warn "certbot falhou — rode manualmente depois: certbot --nginx -d ${DOMAIN}"
  systemctl reload nginx
  ok "SSL configurado"
else
  warn "DNS ainda não apontou (domínio resolve para '${DNS_IP:-nada}', VPS é '${VPS_IP}')."
  warn "Após apontar, rode: sudo certbot --nginx -d ${DOMAIN}"
fi

# ------------------------------------------------------------------------------
# Fim
# ------------------------------------------------------------------------------
echo ""
echo "╔══════════════════════════════════════════════════════════════╗"
echo "║  DEPLOY CONCLUÍDO                                            ║"
echo "╠══════════════════════════════════════════════════════════════╣"
echo "║  Landing:     http://${DOMAIN}/"
echo "║  Admin:       http://${DOMAIN}/admin/login"
echo "║  Webhook:     http://${DOMAIN}/api/webhook/kirvano?token=..."
echo "║                                                              "
echo "║  Serviço:     systemctl status ${SERVICE_NAME}"
echo "║  Logs:        journalctl -u ${SERVICE_NAME} -f"
echo "║  Re-deploy:   bash ${APP_DIR}/deploy/update.sh"
echo "║  Arquivos:    ${APP_DIR}"
echo "║  .env:        ${APP_DIR}/.env  (chmod 600, user ${APP_USER})"
echo "╚══════════════════════════════════════════════════════════════╝"
