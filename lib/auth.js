// Authentification : hachage des mots de passe, sessions par cookie, protection CSRF.
const crypto = require('crypto');
const { get, run } = require('../db');

const SESSION_DAYS = 60;
const COOKIE = 'sid';

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}
function verifyPassword(password, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const test = crypto.scryptSync(password, salt, 64);
  const ref = Buffer.from(hash, 'hex');
  return ref.length === test.length && crypto.timingSafeEqual(ref, test);
}
const token = (n = 24) => crypto.randomBytes(n).toString('base64url');

function parseCookies(header) {
  const out = {};
  (header || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

function cookieFlags(req) {
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  return `Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

function createSession(req, res, userId) {
  const t = token(32);
  const expires = Date.now() + SESSION_DAYS * 86400000;
  run('INSERT INTO sessions(token, user_id, csrf, expires_at) VALUES(?,?,?,?)', t, userId, token(18), expires);
  res.setHeader('Set-Cookie', `${COOKIE}=${t}; Max-Age=${SESSION_DAYS * 86400}; ${cookieFlags(req)}`);
}

function destroySession(req, res) {
  const t = parseCookies(req.headers.cookie)[COOKIE];
  if (t) run('DELETE FROM sessions WHERE token = ?', t);
  res.setHeader('Set-Cookie', `${COOKIE}=; Max-Age=0; ${cookieFlags(req)}`);
}

// Charge l'utilisateur courant et le jeton CSRF (session ou cookie anonyme).
function loadUser(req, res, next) {
  const cookies = parseCookies(req.headers.cookie);
  req.user = null;
  const t = cookies[COOKIE];
  if (t) {
    const s = get(
      `SELECT s.csrf, s.expires_at, u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?`,
      t
    );
    if (s && s.expires_at > Date.now() && s.active) {
      req.csrf = s.csrf;
      req.user = s;
    } else if (s) {
      run('DELETE FROM sessions WHERE token = ?', t);
    }
  }
  if (!req.user) {
    // Jeton CSRF pour les formulaires anonymes (connexion, inscription).
    let anon = cookies.csrf;
    if (!anon || anon.length < 20) {
      anon = token(18);
      res.append('Set-Cookie', `csrf=${anon}; Max-Age=86400; ${cookieFlags(req)}`);
    }
    req.csrf = anon;
  }
  res.locals.user = req.user;
  res.locals.csrf = req.csrf;
  res.locals.isOrga = !!(req.user && req.user.role === 'organizer');
  next();
}

function checkCsrf(req, res, next) {
  if (req.method !== 'POST') return next();
  const sent = (req.body && req.body._csrf) || req.headers['x-csrf-token'];
  if (!sent || sent !== req.csrf) {
    return res.status(403).render('message', {
      title: 'Session expirée',
      text: 'Le formulaire a expiré. Reviens en arrière, recharge la page et réessaie.',
    });
  }
  next();
}

function requireLogin(req, res, next) {
  if (req.user) return next();
  res.redirect('/connexion?next=' + encodeURIComponent(req.originalUrl));
}
function requireOrga(req, res, next) {
  if (!req.user) return res.redirect('/connexion?next=' + encodeURIComponent(req.originalUrl));
  if (req.user.role !== 'organizer') {
    return res.status(403).render('message', { title: 'Accès réservé', text: 'Cette page est réservée aux organisateurs.' });
  }
  next();
}

// N'accepte qu'une redirection interne (évite les redirections vers un autre site).
function safeNext(n) {
  return typeof n === 'string' && n.startsWith('/') && !n.startsWith('//') && !n.startsWith('/\\') ? n : '/';
}

module.exports = {
  hashPassword, verifyPassword, token, createSession, destroySession,
  loadUser, checkCsrf, requireLogin, requireOrga, safeNext, parseCookies, cookieFlags,
};
