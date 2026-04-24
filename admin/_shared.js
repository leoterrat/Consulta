/* Utilidades compartilhadas do painel admin */

const API = '/api/admin';

async function api(path, opts = {}) {
  const res = await fetch(API + path, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  if (res.status === 401) {
    location.href = '/admin/login';
    throw new Error('Não autenticado');
  }
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) {
    const msg = (data && data.error) || 'Erro na requisição';
    throw new Error(msg);
  }
  return data;
}

function money(cents) {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function fmtDate(s) {
  if (!s) return '—';
  const d = new Date(s);
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function fmtPhone(p) {
  if (!p) return '—';
  const n = p.replace(/\D/g, '');
  if (n.length === 11) return `(${n.slice(0,2)}) ${n.slice(2,7)}-${n.slice(7)}`;
  if (n.length === 10) return `(${n.slice(0,2)}) ${n.slice(2,6)}-${n.slice(6)}`;
  return p;
}

function maskDoc(d) {
  if (!d) return '—';
  const n = d.replace(/\D/g, '');
  if (n.length === 11) return `${n.slice(0,3)}.***.***-${n.slice(9)}`;
  if (n.length === 14) return `${n.slice(0,2)}.***.***/${n.slice(8,12)}-${n.slice(12)}`;
  return d;
}

function toast(msg, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, 3500);
}

async function logout() {
  try { await api('/auth/logout', { method: 'POST' }); } catch (_) {}
  location.href = '/admin/login';
}

function renderSidebar(active) {
  const items = [
    { id: 'dashboard', label: 'Dashboard', href: '/admin/', icon: '▦' },
    { id: 'orders',    label: 'Pedidos',   href: '/admin/orders', icon: '◈' },
    { id: 'leads',     label: 'Leads',     href: '/admin/leads', icon: '◎' },
    { id: 'settings',  label: 'Configurações', href: '/admin/settings', icon: '⚙' },
  ];
  return `
    <aside class="sidebar">
      <div class="brand">@IGORARANTES<br/><span style="color:#fff;font-size:11px;font-weight:500;">painel admin</span></div>
      <nav>
        ${items.map(i => `
          <a href="${i.href}" class="${i.id === active ? 'active' : ''}">
            <span style="width:18px;text-align:center;opacity:0.7">${i.icon}</span>
            ${i.label}
          </a>
        `).join('')}
      </nav>
      <div class="foot">
        <div id="user-email">carregando…</div>
        <button onclick="logout()">Sair</button>
      </div>
    </aside>
  `;
}

async function fillCurrentUser() {
  try {
    const { user } = await api('/auth/me');
    const el = document.getElementById('user-email');
    if (el) el.textContent = user.email;
  } catch (_) { /* já redirecionou */ }
}
