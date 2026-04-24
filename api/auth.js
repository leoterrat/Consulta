const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { db } = require('./db');

const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
const COOKIE_NAME = 'rating_admin_session';

function signToken(user) {
  return jwt.sign(
    { uid: user.id, email: user.email, role: user.role },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

function verifyToken(token) {
  try { return jwt.verify(token, JWT_SECRET); } catch (_) { return null; }
}

function findUserByEmail(email) {
  return db.prepare('SELECT * FROM users WHERE email = ?').get(email);
}

function verifyPassword(plain, hash) {
  return bcrypt.compareSync(plain, hash);
}

function hashPassword(plain) {
  return bcrypt.hashSync(plain, 10);
}

// Middleware de autenticação
function requireAuth(req, res, next) {
  const token = req.cookies?.[COOKIE_NAME] || (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const payload = token ? verifyToken(token) : null;
  if (!payload) {
    if (req.accepts('html') && !req.path.startsWith('/api/')) {
      return res.redirect('/admin/login');
    }
    return res.status(401).json({ error: 'Não autenticado' });
  }
  const user = db.prepare('SELECT id, email, name, role FROM users WHERE id = ?').get(payload.uid);
  if (!user) {
    if (req.accepts('html')) return res.redirect('/admin/login');
    return res.status(401).json({ error: 'Sessão inválida' });
  }
  req.user = user;
  next();
}

function setAuthCookie(res, token) {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

function clearAuthCookie(res) {
  res.clearCookie(COOKIE_NAME);
}

module.exports = {
  COOKIE_NAME,
  signToken,
  verifyToken,
  findUserByEmail,
  verifyPassword,
  hashPassword,
  requireAuth,
  setAuthCookie,
  clearAuthCookie,
};
