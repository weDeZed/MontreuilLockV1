// Création de compte, connexion, déconnexion, mot de passe oublié, adhésion à la saison.
const express = require('express');
const { get, run, tx } = require('../db');
const auth = require('../lib/auth');
const { sendResetMail } = require('../lib/mail');

const router = express.Router();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PSEUDO_RE = /^[\p{L}\p{N}_.\- ]{2,24}$/u;
const pseudoKey = (p) => p.trim().toLocaleLowerCase('fr');

router.get('/connexion', (req, res) => {
  if (req.user) return res.redirect(auth.safeNext(req.query.next));
  res.render('login', { title: 'Connexion', next: auth.safeNext(req.query.next), error: null, email: '' });
});

router.post('/connexion', (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const next = auth.safeNext(req.body.next);
  const u = get('SELECT * FROM users WHERE email = ? OR pseudo_key = ?', email, pseudoKey(email));
  if (!u || !auth.verifyPassword(String(req.body.password || ''), u.password_hash)) {
    return res.status(401).render('login', { title: 'Connexion', next, error: 'Identifiants incorrects.', email });
  }
  if (!u.active) {
    return res.status(403).render('login', { title: 'Connexion', next, error: 'Ce compte a été désactivé. Contacte un organisateur sur Discord.', email });
  }
  auth.createSession(req, res, u.id);
  res.redirect(next);
});

router.get('/inscription', (req, res) => {
  if (req.user) return res.redirect(auth.safeNext(req.query.next));
  res.render('register', { title: 'Créer un compte', next: auth.safeNext(req.query.next), error: null, v: {} });
});

router.post('/inscription', (req, res) => {
  const v = {
    name: String(req.body.name || '').trim(),
    pseudo: String(req.body.pseudo || '').trim().replace(/\s+/g, ' '),
    email: String(req.body.email || '').trim().toLowerCase(),
  };
  const password = String(req.body.password || '');
  const next = auth.safeNext(req.body.next);
  const fail = (error) => res.status(400).render('register', { title: 'Créer un compte', next, error, v });

  if (v.name.length < 2 || v.name.length > 60) return fail('Indique ton nom (2 à 60 caractères).');
  if (!PSEUDO_RE.test(v.pseudo)) return fail('Le pseudo doit faire 2 à 24 caractères (lettres, chiffres, espace, _ . -).');
  if (!EMAIL_RE.test(v.email)) return fail('Adresse e-mail invalide.');
  if (password.length < 8) return fail('Le mot de passe doit faire au moins 8 caractères.');

  let userId;
  try {
    userId = tx(() => {
      if (get('SELECT 1 FROM users WHERE pseudo_key = ?', pseudoKey(v.pseudo))) throw new Error('pseudo');
      if (get('SELECT 1 FROM users WHERE email = ?', v.email)) throw new Error('email');
      // Le tout premier compte devient organisateur.
      const first = !get('SELECT 1 FROM users LIMIT 1');
      const r = run(
        'INSERT INTO users(name, pseudo, pseudo_key, email, password_hash, role, created_at) VALUES(?,?,?,?,?,?,?)',
        v.name, v.pseudo, pseudoKey(v.pseudo), v.email, auth.hashPassword(password), first ? 'organizer' : 'player', Date.now()
      );
      return Number(r.lastInsertRowid);
    });
  } catch (e) {
    if (e.message === 'pseudo') return fail('Ce pseudo est déjà pris.');
    if (e.message === 'email') return fail('Un compte existe déjà avec cet e-mail.');
    throw e;
  }
  auth.createSession(req, res, userId);
  res.redirect(next);
});

router.post('/deconnexion', (req, res) => {
  auth.destroySession(req, res);
  res.redirect('/');
});

router.get('/mot-de-passe-oublie', (req, res) => {
  res.render('forgot', { title: 'Mot de passe oublié', sent: false });
});

router.post('/mot-de-passe-oublie', async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const u = get('SELECT * FROM users WHERE email = ? AND active = 1', email);
    if (u) {
      const t = auth.token(32);
      run('INSERT INTO password_resets(token, user_id, expires_at) VALUES(?,?,?)', t, u.id, Date.now() + 3600000);
      await sendResetMail(u.email, u.pseudo, `${res.locals.baseUrl}/reinitialiser/${t}`);
    }
    // Même réponse que le compte existe ou non.
    res.render('forgot', { title: 'Mot de passe oublié', sent: true });
  } catch (e) { next(e); }
});

function validReset(t) {
  const r = get('SELECT * FROM password_resets WHERE token = ?', t);
  return r && !r.used && r.expires_at > Date.now() ? r : null;
}

router.get('/reinitialiser/:token', (req, res) => {
  const r = validReset(req.params.token);
  res.render('reset', { title: 'Nouveau mot de passe', valid: !!r, token: req.params.token, error: null });
});

router.post('/reinitialiser/:token', (req, res) => {
  const r = validReset(req.params.token);
  if (!r) return res.render('reset', { title: 'Nouveau mot de passe', valid: false, token: '', error: null });
  const pw = String(req.body.password || '');
  if (pw.length < 8) {
    return res.render('reset', { title: 'Nouveau mot de passe', valid: true, token: req.params.token, error: 'Au moins 8 caractères.' });
  }
  tx(() => {
    run('UPDATE users SET password_hash = ? WHERE id = ?', auth.hashPassword(pw), r.user_id);
    run('UPDATE password_resets SET used = 1 WHERE token = ?', r.token);
    run('DELETE FROM sessions WHERE user_id = ?', r.user_id);
  });
  auth.createSession(req, res, r.user_id);
  res.redirect('/compte?ok=' + encodeURIComponent('Mot de passe modifié.'));
});

// L'inscription à une saison est réservée aux organisateurs (Organisation → Membres).

module.exports = router;
