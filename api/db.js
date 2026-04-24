const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'app.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// ============================================================
// Schema
// ============================================================
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    name TEXT,
    role TEXT NOT NULL DEFAULT 'admin',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS leads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT,
    email TEXT,
    whatsapp TEXT,
    utm_source TEXT,
    utm_medium TEXT,
    utm_campaign TEXT,
    ip TEXT,
    user_agent TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_leads_email ON leads(email);
  CREATE INDEX IF NOT EXISTS idx_leads_created ON leads(created_at);

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kirvano_sale_id TEXT UNIQUE,
    customer_name TEXT,
    customer_email TEXT NOT NULL,
    customer_phone TEXT,
    customer_document TEXT,     -- CPF/CNPJ
    product_name TEXT,
    amount_cents INTEGER,
    payment_method TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    -- pending | paid | processing | delivered | failed | refunded | chargeback
    bot_status TEXT DEFAULT 'idle',
    -- idle | queued | running | success | failed | manual
    bot_attempts INTEGER DEFAULT 0,
    bot_last_error TEXT,
    report_path TEXT,           -- caminho do PDF gerado
    delivered_at DATETIME,
    raw_payload TEXT,           -- JSON bruto do webhook
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
  CREATE INDEX IF NOT EXISTS idx_orders_bot_status ON orders(bot_status);
  CREATE INDEX IF NOT EXISTS idx_orders_email ON orders(customer_email);
  CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);

  CREATE TABLE IF NOT EXISTS order_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL,
    type TEXT NOT NULL,         -- webhook.received | bot.started | bot.success | bot.failed | email.sent | manual.upload | status.changed
    message TEXT,
    payload TEXT,               -- JSON
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_events_order ON order_events(order_id);

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    expires_at DATETIME NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
`);

// ============================================================
// Seed admin do .env se tabela vazia
// ============================================================
const bcrypt = require('bcryptjs');
const existing = db.prepare('SELECT COUNT(*) AS c FROM users').get();
if (existing.c === 0 && process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
  const hash = bcrypt.hashSync(process.env.ADMIN_PASSWORD, 10);
  db.prepare('INSERT INTO users (email, password_hash, name, role) VALUES (?, ?, ?, ?)')
    .run(process.env.ADMIN_EMAIL, hash, 'Administrador', 'admin');
  console.log(`[db] admin seedado: ${process.env.ADMIN_EMAIL}`);
}

// Seed default settings
const defaultSettings = {
  'smtp_host': process.env.SMTP_HOST || '',
  'smtp_port': process.env.SMTP_PORT || '465',
  'smtp_user': process.env.SMTP_USER || '',
  'smtp_from': process.env.SMTP_FROM || '',
  'bot_adapter': process.env.BOT_ADAPTER || 'placeholder',
  'kirvano_webhook_secret': process.env.KIRVANO_WEBHOOK_SECRET || '',
};
const setIfAbsent = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
for (const [k, v] of Object.entries(defaultSettings)) setIfAbsent.run(k, v);

// ============================================================
// Helpers
// ============================================================
function logEvent(orderId, type, message = '', payload = null) {
  db.prepare(
    'INSERT INTO order_events (order_id, type, message, payload) VALUES (?, ?, ?, ?)'
  ).run(orderId, type, message, payload ? JSON.stringify(payload) : null);
}

function getSetting(key, fallback = '') {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function setSetting(key, value) {
  db.prepare(`
    INSERT INTO settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP
  `).run(key, value);
}

module.exports = { db, logEvent, getSetting, setSetting };
