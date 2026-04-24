const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { db, logEvent, getSetting, setSetting } = require('./db');
const {
  findUserByEmail, verifyPassword, hashPassword, signToken,
  setAuthCookie, clearAuthCookie, requireAuth,
} = require('./auth');
const rateLimit = require('express-rate-limit');

const router = express.Router();

// ============================================================
// Upload de relatórios
// ============================================================
const REPORTS_DIR = path.join(__dirname, '..', 'data', 'reports');
if (!fs.existsSync(REPORTS_DIR)) fs.mkdirSync(REPORTS_DIR, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: REPORTS_DIR,
    filename: (req, file, cb) => {
      const orderId = req.params.id;
      const ts = Date.now();
      const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
      cb(null, `order_${orderId}_${ts}_${safe}`);
    },
  }),
  limits: { fileSize: 20 * 1024 * 1024 }, // 20 MB
});

// ============================================================
// Auth
// ============================================================
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10 });

router.post('/auth/login', loginLimiter, express.json(), (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'Informe email e senha' });

  const user = findUserByEmail(email.trim().toLowerCase());
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Credenciais inválidas' });
  }
  const token = signToken(user);
  setAuthCookie(res, token);
  res.json({ ok: true, user: { id: user.id, email: user.email, name: user.name, role: user.role } });
});

router.post('/auth/logout', (req, res) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

router.get('/auth/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

router.post('/auth/change-password', requireAuth, express.json(), (req, res) => {
  const { current, next } = req.body || {};
  if (!current || !next || next.length < 8) {
    return res.status(400).json({ error: 'Senha nova precisa de no mínimo 8 caracteres' });
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!verifyPassword(current, user.password_hash)) {
    return res.status(401).json({ error: 'Senha atual incorreta' });
  }
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(next), req.user.id);
  res.json({ ok: true });
});

// ============================================================
// Estatísticas (dashboard)
// ============================================================
router.get('/stats', requireAuth, (req, res) => {
  const totals = db.prepare(`
    SELECT
      COUNT(*) AS total,
      COUNT(CASE WHEN status = 'paid' THEN 1 END) AS paid,
      COUNT(CASE WHEN status = 'delivered' THEN 1 END) AS delivered,
      COUNT(CASE WHEN status = 'pending' THEN 1 END) AS pending,
      COUNT(CASE WHEN status IN ('failed','refunded','chargeback') THEN 1 END) AS problems,
      COALESCE(SUM(CASE WHEN status IN ('paid','delivered') THEN amount_cents END), 0) AS revenue_cents
    FROM orders
  `).get();

  const today = db.prepare(`
    SELECT COUNT(*) AS c, COALESCE(SUM(amount_cents), 0) AS revenue_cents
    FROM orders
    WHERE status IN ('paid','delivered') AND date(created_at) = date('now', 'localtime')
  `).get();

  const last7 = db.prepare(`
    SELECT date(created_at, 'localtime') AS day, COUNT(*) AS c, COALESCE(SUM(amount_cents),0) AS cents
    FROM orders
    WHERE status IN ('paid','delivered') AND created_at >= datetime('now','-7 days')
    GROUP BY day
    ORDER BY day ASC
  `).all();

  const leads = db.prepare('SELECT COUNT(*) AS c FROM leads').get();
  const recent = db.prepare(`
    SELECT id, customer_name, customer_email, amount_cents, status, bot_status, created_at
    FROM orders
    ORDER BY created_at DESC
    LIMIT 10
  `).all();

  res.json({ totals, today, last7, leads: leads.c, recent });
});

// ============================================================
// Pedidos (CRUD)
// ============================================================
router.get('/orders', requireAuth, (req, res) => {
  const { status, q, page = 1, limit = 50 } = req.query;
  const where = [];
  const params = {};
  if (status) { where.push('status = @status'); params.status = status; }
  if (q) {
    where.push('(customer_email LIKE @q OR customer_name LIKE @q OR customer_document LIKE @q OR kirvano_sale_id LIKE @q)');
    params.q = `%${q}%`;
  }
  const sql = `
    SELECT id, kirvano_sale_id, customer_name, customer_email, customer_phone, customer_document,
           amount_cents, status, bot_status, bot_attempts, delivered_at, created_at
    FROM orders
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY created_at DESC
    LIMIT @limit OFFSET @offset
  `;
  params.limit = Math.min(parseInt(limit, 10) || 50, 200);
  params.offset = (Math.max(parseInt(page, 10) || 1, 1) - 1) * params.limit;

  const rows = db.prepare(sql).all(params);
  const total = db.prepare(
    `SELECT COUNT(*) AS c FROM orders ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`
  ).get(params).c;
  res.json({ orders: rows, total, page: Number(page), limit: params.limit });
});

router.get('/orders/:id', requireAuth, (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Não encontrado' });
  const events = db.prepare(`
    SELECT * FROM order_events WHERE order_id = ? ORDER BY created_at DESC LIMIT 200
  `).all(req.params.id);
  res.json({ order, events });
});

router.post('/orders/:id/reprocess', requireAuth, (req, res) => {
  const order = db.prepare('SELECT id, status FROM orders WHERE id = ?').get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Não encontrado' });
  db.prepare('UPDATE orders SET bot_status = ?, bot_attempts = 0, bot_last_error = NULL WHERE id = ?')
    .run('queued', order.id);
  logEvent(order.id, 'bot.requeued', `reprocesso solicitado por ${req.user.email}`);
  const { enqueueOrder } = require('../bot/runner');
  enqueueOrder(order.id);
  res.json({ ok: true });
});

router.post('/orders/:id/status', requireAuth, express.json(), (req, res) => {
  const { status } = req.body || {};
  const allowed = ['pending','paid','processing','delivered','failed','refunded','chargeback'];
  if (!allowed.includes(status)) return res.status(400).json({ error: 'Status inválido' });
  db.prepare('UPDATE orders SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
    .run(status, req.params.id);
  logEvent(req.params.id, 'status.changed', `manual → ${status} por ${req.user.email}`);
  res.json({ ok: true });
});

router.post('/orders/:id/upload-report', requireAuth, upload.single('report'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Arquivo não enviado' });
  const relPath = path.relative(path.join(__dirname, '..'), req.file.path).replace(/\\/g, '/');
  db.prepare(`
    UPDATE orders SET report_path = ?, status = 'delivered', delivered_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(relPath, req.params.id);
  logEvent(req.params.id, 'manual.upload', `upload por ${req.user.email}: ${req.file.originalname}`, { file: relPath });
  res.json({ ok: true, path: relPath });
});

router.get('/orders/:id/report', requireAuth, (req, res) => {
  const order = db.prepare('SELECT report_path FROM orders WHERE id = ?').get(req.params.id);
  if (!order || !order.report_path) return res.status(404).json({ error: 'Sem relatório' });
  const abs = path.join(__dirname, '..', order.report_path);
  if (!fs.existsSync(abs)) return res.status(404).json({ error: 'Arquivo não existe' });
  res.sendFile(abs);
});

router.post('/orders/:id/resend-email', requireAuth, async (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Não encontrado' });
  try {
    const { sendReportEmail } = require('../bot/mailer');
    await sendReportEmail(order);
    logEvent(order.id, 'email.sent', `reenvio manual por ${req.user.email}`);
    res.json({ ok: true });
  } catch (err) {
    logEvent(order.id, 'email.failed', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ============================================================
// Leads
// ============================================================
router.get('/leads', requireAuth, (req, res) => {
  const rows = db.prepare(`
    SELECT * FROM leads ORDER BY created_at DESC LIMIT 500
  `).all();
  res.json({ leads: rows });
});

// ============================================================
// Settings
// ============================================================
router.get('/settings', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const settings = {};
  for (const r of rows) settings[r.key] = r.value;
  res.json({ settings });
});

router.put('/settings', requireAuth, express.json(), (req, res) => {
  const payload = req.body || {};
  const allowed = [
    'smtp_host', 'smtp_port', 'smtp_user', 'smtp_password', 'smtp_from', 'smtp_secure',
    'bot_adapter', 'bot_target_url', 'bot_username', 'bot_password', 'bot_api_key',
    'kirvano_webhook_secret', 'email_subject', 'email_template',
  ];
  for (const k of allowed) {
    if (k in payload) setSetting(k, String(payload[k] ?? ''));
  }
  logEvent(0, 'settings.updated', `por ${req.user.email}`).catch?.(() => {});
  res.json({ ok: true });
});

module.exports = router;
