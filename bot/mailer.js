const nodemailer = require('nodemailer');
const fs = require('fs');
const path = require('path');
const { getSetting } = require('../api/db');

function getTransporter() {
  const host = getSetting('smtp_host', '');
  if (!host) return null;
  return nodemailer.createTransport({
    host,
    port: parseInt(getSetting('smtp_port', '465'), 10),
    secure: getSetting('smtp_secure', 'true') === 'true',
    auth: {
      user: getSetting('smtp_user', ''),
      pass: getSetting('smtp_password', ''),
    },
  });
}

async function sendReportEmail(order) {
  const transporter = getTransporter();
  if (!transporter) throw new Error('SMTP não configurado em Settings');

  const from = getSetting('smtp_from', 'Igor Arantes <no-reply@igorarantes.com.br>');
  const subject = getSetting('email_subject', 'Seu Relatório de Rating Financeiro chegou');

  const body = getSetting('email_template', '').trim() || defaultTemplate(order);

  const attachments = [];
  if (order.report_path) {
    const abs = path.join(__dirname, '..', order.report_path);
    if (fs.existsSync(abs)) {
      attachments.push({ filename: path.basename(abs), path: abs });
    }
  }

  const info = await transporter.sendMail({
    from,
    to: order.customer_email,
    subject,
    html: body.replace(/\{\{name\}\}/g, order.customer_name || 'Cliente'),
    attachments,
  });

  return info;
}

function defaultTemplate(order) {
  return `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #222;">
      <h2 style="color: #0A1E3F;">Olá, {{name}} 👋</h2>
      <p>Seu relatório de <strong>Consulta de Rating Financeiro</strong> está pronto e anexado a este e-mail em PDF.</p>
      <p>Dentro dele você encontra:</p>
      <ul>
        <li>Sua classificação atual (A, B, C ou D)</li>
        <li>Os fatores que estão te impactando</li>
        <li>O plano de ação para subir de letra</li>
      </ul>
      <p>Em caso de dúvidas, basta responder este e-mail.</p>
      <p>Abraços,<br/>Igor Arantes</p>
    </div>
  `;
}

module.exports = { sendReportEmail };
