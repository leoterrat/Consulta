# Landing Rating + Admin + Bot

Sistema completo para vender "Consulta de Rating Financeiro": landing page pública, captura de leads, webhook da Kirvano, painel administrativo e bot plugável para fulfillment automático.

## Stack

- **Node 22 + Express** — servidor único servindo tudo
- **SQLite (better-sqlite3)** — banco embarcado, zero setup
- **Vanilla HTML/CSS/JS** — painel admin sem build
- **Cookies httpOnly + JWT** — auth segura
- **Nodemailer** — envio do PDF por e-mail
- **systemd** + **Nginx** + **Let's Encrypt** — em produção

## Estrutura

```
landing-rating/
├── server.js                  Express glue (landing + admin + API + webhook)
├── package.json
├── .env.example               Copiar para .env e preencher
├── public/
│   └── index.html             Landing page (público)
├── admin/                     Painel admin (protegido)
│   ├── login.html
│   ├── index.html             Dashboard
│   ├── orders.html            Lista + detalhe de pedidos
│   ├── leads.html             Leads capturados pelo form
│   ├── settings.html          Config Kirvano/SMTP/Bot
│   ├── _shared.css
│   └── _shared.js
├── api/
│   ├── db.js                  Schema + seed
│   ├── auth.js                JWT cookie auth
│   ├── webhook.js             POST /api/webhook/kirvano
│   └── admin.js               Rotas protegidas do painel
├── bot/
│   ├── adapter.js             Interface base
│   ├── runner.js              Worker/queue com retry
│   ├── mailer.js              SMTP sender
│   └── providers/
│       └── placeholder.js     Adapter neutro (marca como manual)
├── data/                      SQLite + PDFs entregues (runtime; gitignored)
└── deploy/
    ├── install.sh             Deploy isolado numa VPS Debian/Ubuntu
    └── update.sh              Re-deploy rápido (git pull + restart)
```

## Deploy em VPS (1 comando)

Na VPS (Debian 12/13 ou Ubuntu 22/24), como `root`:

```bash
curl -fsSL https://raw.githubusercontent.com/USER/REPO/main/deploy/install.sh -o install.sh
sudo bash install.sh https://github.com/USER/REPO.git rating.seudominio.com.br main
```

O script:

- Cria usuário Linux dedicado `rating` e pasta `/opt/rating` (isolamento total).
- Instala Node 22 LTS, clona o repo, `npm install --omit=dev`.
- Gera `.env` com secrets aleatórios (anota na tela — não guarda em log).
- Cria serviço `systemd` (restart automático, logs segregados).
- Adiciona bloco Nginx só pro subdomínio (não toca em outros sites).
- Solicita certificado SSL via certbot, se o DNS já estiver apontando.

Re-deploy posterior:

```bash
sudo bash /opt/rating/deploy/update.sh
```

## Configuração pós-deploy

1. **Trocar a senha inicial do admin** em `https://seudominio/admin/settings`.
2. **SMTP** em Configurações → necessário para o envio do PDF por e-mail.
3. **Webhook Kirvano**: Kirvano → Integrações → Postback → cole a URL mostrada em Configurações.
4. **Bot adapter**: por padrão vem `placeholder` (marca pedidos como `manual`). Crie `bot/providers/NOME.js` seguindo a interface em `adapter.js`, ajuste `BOT_ADAPTER` em Configurações, reinicie.

## Desenvolvimento local

```bash
cp .env.example .env    # edite ADMIN_EMAIL/PASSWORD
npm install
npm start               # http://localhost:8090
```

Endpoints úteis:

- `GET  /`                                 landing
- `GET  /admin/login`                      login
- `GET  /api/health`                       health check
- `POST /api/webhook/kirvano?token=...`    receber vendas
- `POST /api/webhook/lead`                 capturar leads da landing

## Licença

Privado. Igor Arantes.
