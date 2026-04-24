const express = require('express');
const { db, logEvent, getSetting } = require('./db');
const { enqueueOrder } = require('../bot/runner');

const router = express.Router();

/**
 * Webhook Kirvano.
 *
 * Configure no painel Kirvano (Integrações → Webhook/Postback) com a URL:
 *   POST  {APP_URL}/api/webhook/kirvano?token=SEU_KIRVANO_WEBHOOK_SECRET
 *
 * O handler é tolerante a diferentes formatos de payload porque a Kirvano já
 * teve algumas variações — extrai os campos de forma defensiva.
 */
router.post('/kirvano', express.json({ limit: '1mb' }), (req, res) => {
  const secret = getSetting('kirvano_webhook_secret', '') || process.env.KIRVANO_WEBHOOK_SECRET || '';
  const provided = req.query.token || req.headers['x-kirvano-token'] || req.body?.token || '';

  if (!secret || provided !== secret) {
    return res.status(401).json({ error: 'Token inválido' });
  }

  const payload = req.body || {};
  const event = payload.event || payload.type || 'unknown';
  const sale = payload.sale || payload.data || payload;

  const saleId = String(sale.id || sale.sale_id || sale.transaction_id || sale.order_id || '').trim();
  const customer = sale.customer || sale.buyer || sale.client || {};
  const product = sale.product || sale.item || {};

  const email = (customer.email || sale.customer_email || '').trim().toLowerCase();
  const name = (customer.name || customer.fullname || sale.customer_name || '').trim();
  const phone = (customer.phone || customer.phone_number || sale.customer_phone || '').replace(/\D/g, '');
  const document = (customer.document || customer.cpf || customer.cnpj || sale.customer_document || '').replace(/\D/g, '');

  const amountRaw = sale.amount || sale.total || sale.value || sale.price || 0;
  const amountCents = Math.round(
    (typeof amountRaw === 'string' ? parseFloat(amountRaw) : Number(amountRaw)) * 100
  );
  const paymentMethod = sale.payment_method || sale.method || sale.payment?.method || '';

  const status = mapKirvanoStatus(event, sale.status);

  if (!email) {
    return res.status(400).json({ error: 'Payload sem e-mail do cliente' });
  }

  const now = new Date().toISOString();

  let orderId;
  const existing = saleId
    ? db.prepare('SELECT id, status FROM orders WHERE kirvano_sale_id = ?').get(saleId)
    : null;

  if (existing) {
    db.prepare(`
      UPDATE orders
      SET status = ?, raw_payload = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(status, JSON.stringify(payload), existing.id);
    orderId = existing.id;
    logEvent(orderId, 'webhook.received', `status → ${status} (${event})`, payload);
  } else {
    const info = db.prepare(`
      INSERT INTO orders (
        kirvano_sale_id, customer_name, customer_email, customer_phone, customer_document,
        product_name, amount_cents, payment_method, status, raw_payload
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      saleId || null,
      name,
      email,
      phone,
      document,
      product.name || product.title || '',
      amountCents || 0,
      paymentMethod,
      status,
      JSON.stringify(payload)
    );
    orderId = info.lastInsertRowid;
    logEvent(orderId, 'webhook.received', `pedido criado via ${event}`, payload);
  }

  // Se está pago/aprovado, coloca na fila do bot
  if (status === 'paid') {
    enqueueOrder(orderId);
    logEvent(orderId, 'bot.queued', 'enfileirado para processamento automático');
  }

  res.json({ ok: true, order_id: orderId, status });
});

function mapKirvanoStatus(event, rawStatus) {
  const ev = (event || '').toLowerCase();
  const st = (rawStatus || '').toLowerCase();

  if (ev.includes('approved') || ev.includes('paid') || st === 'approved' || st === 'paid') return 'paid';
  if (ev.includes('refund') || st.includes('refund')) return 'refunded';
  if (ev.includes('chargeback') || st.includes('chargeback')) return 'chargeback';
  if (ev.includes('cancel') || st.includes('cancel')) return 'failed';
  if (ev.includes('pending') || st === 'pending' || st === 'waiting') return 'pending';
  return st || 'pending';
}

// Captura de leads da landing (antes do checkout)
router.post('/lead', express.json({ limit: '64kb' }), (req, res) => {
  const { name, email, whatsapp, utm_source, utm_medium, utm_campaign } = req.body || {};
  if (!email) return res.status(400).json({ error: 'E-mail obrigatório' });
  db.prepare(`
    INSERT INTO leads (name, email, whatsapp, utm_source, utm_medium, utm_campaign, ip, user_agent)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    name || '', email, (whatsapp || '').replace(/\D/g, ''),
    utm_source || '', utm_medium || '', utm_campaign || '',
    req.ip, req.headers['user-agent'] || ''
  );
  res.json({ ok: true });
});

module.exports = router;
