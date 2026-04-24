const path = require('path');
const { db, logEvent, getSetting } = require('../api/db');
const { sendReportEmail } = require('./mailer');

// ============================================================
// Fila em memória (simples e suficiente pro volume inicial)
// ============================================================
const queue = [];
let workerBusy = false;

function enqueueOrder(orderId) {
  if (queue.includes(orderId)) return;
  queue.push(orderId);
  db.prepare('UPDATE orders SET bot_status = ? WHERE id = ?').run('queued', orderId);
  tick();
}

// ============================================================
// Adapter loader
// ============================================================
function loadAdapter() {
  const name = getSetting('bot_adapter', process.env.BOT_ADAPTER || 'placeholder');
  const file = path.join(__dirname, 'providers', `${name}.js`);
  try {
    const Cls = require(file);
    const allSettings = {};
    for (const r of db.prepare('SELECT key, value FROM settings').all()) {
      allSettings[r.key] = r.value;
    }
    return new Cls(allSettings);
  } catch (err) {
    console.warn(`[bot] adapter "${name}" não encontrado, usando placeholder. ${err.message}`);
    const Placeholder = require('./providers/placeholder');
    return new Placeholder({});
  }
}

// ============================================================
// Worker loop
// ============================================================
async function tick() {
  if (workerBusy) return;
  const orderId = queue.shift();
  if (!orderId) return;

  workerBusy = true;
  try {
    await runOne(orderId);
  } catch (err) {
    console.error('[bot] erro no tick', err);
  } finally {
    workerBusy = false;
    if (queue.length) setImmediate(tick);
  }
}

async function runOne(orderId) {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!order) return;
  if (order.status !== 'paid' && order.status !== 'processing') {
    logEvent(orderId, 'bot.skipped', `status=${order.status}, ignorando`);
    return;
  }

  db.prepare('UPDATE orders SET bot_status = ?, status = ?, bot_attempts = bot_attempts + 1 WHERE id = ?')
    .run('running', 'processing', orderId);
  logEvent(orderId, 'bot.started', `tentativa #${order.bot_attempts + 1}`);

  const adapter = loadAdapter();
  const ctx = {
    logEvent: (type, msg, payload) => logEvent(orderId, type, msg, payload),
    reportsDir: path.join(__dirname, '..', 'data', 'reports'),
    settings: adapter.settings,
  };

  let result;
  try {
    result = await adapter.process(order, ctx);
  } catch (err) {
    result = { success: false, error: err.message, retry: true };
  }

  if (result.success) {
    const update = {
      bot_status: 'success',
      status: 'delivered',
      delivered_at: new Date().toISOString(),
      report_path: result.reportPath || order.report_path || null,
      bot_last_error: null,
    };
    db.prepare(`
      UPDATE orders SET bot_status=?, status=?, delivered_at=?, report_path=?, bot_last_error=?, updated_at=CURRENT_TIMESTAMP
      WHERE id=?
    `).run(update.bot_status, update.status, update.delivered_at, update.report_path, update.bot_last_error, orderId);
    logEvent(orderId, 'bot.success', 'processamento concluído', result.meta);

    // Envia e-mail se SMTP configurado
    try {
      await sendReportEmail({ ...order, report_path: update.report_path });
      logEvent(orderId, 'email.sent', `para ${order.customer_email}`);
    } catch (err) {
      logEvent(orderId, 'email.failed', err.message);
    }
    return;
  }

  // Falhou
  const maxRetries = parseInt(process.env.BOT_RETRY_MAX || '3', 10);
  const delay = parseInt(process.env.BOT_RETRY_DELAY_MS || '60000', 10);
  const canRetry = result.retry && order.bot_attempts + 1 < maxRetries;

  db.prepare(`
    UPDATE orders SET bot_status=?, bot_last_error=?, updated_at=CURRENT_TIMESTAMP WHERE id=?
  `).run(canRetry ? 'queued' : 'manual', result.error || 'falha', orderId);
  logEvent(orderId, 'bot.failed', result.error || 'falha', result.meta);

  if (canRetry) {
    setTimeout(() => enqueueOrder(orderId), delay);
    logEvent(orderId, 'bot.retry', `reagendado em ${delay}ms`);
  } else {
    logEvent(orderId, 'bot.manual', 'esgotou tentativas — atenção manual');
  }
}

// ============================================================
// Reprocessa pedidos "órfãos" ao iniciar
// ============================================================
function resumeOrphans() {
  const rows = db.prepare(`
    SELECT id FROM orders
    WHERE (bot_status = 'queued' OR (status = 'paid' AND bot_status IN ('idle','queued')))
    ORDER BY created_at ASC
  `).all();
  for (const r of rows) enqueueOrder(r.id);
  if (rows.length) console.log(`[bot] ${rows.length} pedido(s) retomado(s) da fila`);
}

module.exports = { enqueueOrder, resumeOrphans };
