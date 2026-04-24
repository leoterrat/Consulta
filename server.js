const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const express = require('express');
const cookieParser = require('cookie-parser');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

const PORT = parseInt(process.env.PORT || '8090', 10);

// ============================================================
// Middlewares globais
// ============================================================
app.use(cookieParser(process.env.COOKIE_SECRET || 'dev'));

// Log básico
app.use((req, res, next) => {
  const t0 = Date.now();
  res.on('finish', () => {
    if (!req.path.startsWith('/admin/_') && req.path !== '/favicon.ico') {
      console.log(`[${new Date().toISOString()}] ${req.method} ${req.path} → ${res.statusCode} (${Date.now() - t0}ms)`);
    }
  });
  next();
});

// ============================================================
// Boot do DB + bot (importa depois do dotenv)
// ============================================================
require('./api/db');
const { resumeOrphans } = require('./bot/runner');

// ============================================================
// Rotas da API
// ============================================================
const webhookRouter = require('./api/webhook');
const adminRouter = require('./api/admin');

app.use('/api/webhook', webhookRouter);
app.use('/api/admin', adminRouter);

app.get('/api/health', (req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

// ============================================================
// Páginas do admin (protegidas via requireAuth)
// ============================================================
const { requireAuth } = require('./api/auth');

// Assets do admin (CSS/JS compartilhado) — servidos sem auth (não vaza dado)
app.get('/admin/_shared.css', (req, res) => res.sendFile(path.join(__dirname, 'admin', '_shared.css')));
app.get('/admin/_shared.js', (req, res) => res.sendFile(path.join(__dirname, 'admin', '_shared.js')));

// Login — não exige auth
app.get('/admin/login', (req, res) => res.sendFile(path.join(__dirname, 'admin', 'login.html')));

// Páginas protegidas
app.get('/admin', requireAuth, (req, res) => res.sendFile(path.join(__dirname, 'admin', 'index.html')));
app.get('/admin/', requireAuth, (req, res) => res.sendFile(path.join(__dirname, 'admin', 'index.html')));
app.get('/admin/orders', requireAuth, (req, res) => res.sendFile(path.join(__dirname, 'admin', 'orders.html')));
app.get('/admin/leads', requireAuth, (req, res) => res.sendFile(path.join(__dirname, 'admin', 'leads.html')));
app.get('/admin/settings', requireAuth, (req, res) => res.sendFile(path.join(__dirname, 'admin', 'settings.html')));

// ============================================================
// Landing page pública
// ============================================================
app.use(express.static(path.join(__dirname, 'public'), {
  extensions: ['html'],
  setHeaders: (res, p) => {
    if (p.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
  },
}));

// 404
app.use((req, res) => {
  if (req.accepts('html')) {
    return res.status(404).send(`
      <html><body style="font-family:sans-serif;background:#050F29;color:#fff;padding:40px;text-align:center;">
        <h1>404</h1>
        <p>Página não encontrada.</p>
        <a href="/" style="color:#E5B84D;">← voltar</a>
      </body></html>
    `);
  }
  res.status(404).json({ error: 'Not found' });
});

// Error handler
app.use((err, req, res, next) => {
  console.error('[ERR]', err);
  if (res.headersSent) return next(err);
  res.status(err.status || 500).json({ error: err.message || 'Erro interno' });
});

// ============================================================
// Start
// ============================================================
app.listen(PORT, () => {
  console.log(`
┌─────────────────────────────────────────────────┐
│  🚀 Servidor ONLINE                             │
│  Landing:  http://localhost:${PORT}/                │
│  Admin:    http://localhost:${PORT}/admin/login     │
│  API:      http://localhost:${PORT}/api/health      │
└─────────────────────────────────────────────────┘
  `);
  try { resumeOrphans(); } catch (err) { console.warn('[bot] resumeOrphans:', err.message); }
});
