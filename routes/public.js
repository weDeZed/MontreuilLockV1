// Accueil, classement, historique, fiche joueur, bilan de saison et « Mon compte ».
const express = require('express');
const { get, all, run } = require('../db');
const core = require('../lib/core');
const auth = require('../lib/auth');
const fmt = require('../lib/format');
const discord = require('../lib/discord');

const router = express.Router();

router.get('/', (req, res) => {
  const season = core.currentSeason();
  let next = null, top = [];
  if (season) {
    next = get(
      `SELECT * FROM matches WHERE season_id = ? AND score_a IS NULL AND date >= ? ORDER BY date ASC, time ASC LIMIT 1`,
      season.id, fmt.today()
    );
    if (next) {
      next.regs = core.registrations(next.id);
      next.state = core.matchState(next, next.regs);
      next.place = core.matchPlace(next);
      next.me = req.user ? next.regs.all.find((r) => r.user_id === req.user.id) || null : null;
      if (next.teams_published) next.teamsData = core.teams(next.id);
    }
    top = core.standings(season.id).slice(0, 5);
  }
  const last = get('SELECT * FROM matches WHERE score_a IS NOT NULL AND score_b IS NOT NULL AND cancelled = 0 ORDER BY date DESC, time DESC LIMIT 1');
  if (last) last.summary = core.matchSummary(last);
  const votes = all(`SELECT * FROM matches WHERE vote_status = 'open' ORDER BY date DESC`);
  if (req.user) {
    votes.forEach((v) => {
      v.canVote = !!get('SELECT 1 FROM registrations WHERE match_id = ? AND user_id = ? AND team IS NOT NULL AND present = 1', v.id, req.user.id);
      v.voted = get('SELECT COUNT(*) AS n FROM votes WHERE match_id = ? AND voter_id = ?', v.id, req.user.id).n;
    });
  }
  res.set('Cache-Control', 'no-store');
  res.render('home', {
    title: 'Accueil', season, next, last, votes, top,
    member: req.user && season ? core.isSeasonMember(season.id, req.user.id) : false,
  });
});

const SORTS = {
  points: { label: 'Pts', full: 'Points' },
  played: { label: 'MJ', full: 'Matchs joués' },
  wins: { label: 'V', full: 'Victoires' },
  goals: { label: 'B', full: 'Buts' },
  assists: { label: 'PD', full: 'Passes décisives' },
  mvp: { label: 'MVP', full: 'MVP' },
  dmvp: { label: 'MVP D', full: 'MVP défensif' },
  ppm: { label: 'Pts/M', full: 'Points par match' },
};

router.get('/classement', (req, res) => {
  const seasons = core.allSeasons();
  const season = req.query.saison ? core.getSeason(parseInt(req.query.saison, 10)) : core.currentSeason();
  const sort = SORTS[req.query.tri] ? req.query.tri : 'points';
  const dir = req.query.ordre === 'asc' ? 'asc' : 'desc';
  const threshold = core.ppmThreshold();
  let rows = season ? core.standings(season.id) : [];
  if (sort === 'ppm') rows = rows.filter((r) => r.played >= threshold);
  if (sort !== 'points' || dir !== 'desc') {
    const k = dir === 'asc' ? 1 : -1;
    rows = [...rows].sort((a, b) => k * (a[sort] - b[sort]) || b.points - a.points || a.pseudo.localeCompare(b.pseudo, 'fr'));
  }
  res.render('standings', { title: 'Classement', seasons, season, rows, sort, dir, SORTS, threshold });
});

router.get('/historique', (req, res) => {
  const seasons = core.allSeasons();
  const season = req.query.saison ? core.getSeason(parseInt(req.query.saison, 10)) : core.currentSeason() || seasons[0];
  const matches = season
    ? all('SELECT * FROM matches WHERE season_id = ? ORDER BY date DESC, time DESC', season.id).map((m) => {
        m.played = core.isPlayed(m);
        m.summary = m.played ? core.matchSummary(m) : null;
        m.place = core.matchPlace(m);
        return m;
      })
    : [];
  let podium = null;
  if (season && !season.is_current) podium = core.standings(season.id).filter((r) => r.played > 0).slice(0, 3);
  res.render('history', { title: 'Historique', seasons, season, matches, podium });
});

router.get('/saisons/:id/bilan', (req, res) => {
  const rv = core.seasonReview(parseInt(req.params.id, 10));
  if (!rv) return res.status(404).render('message', { title: 'Saison introuvable', text: 'Cette saison n’existe pas.' });
  res.render('review', { title: `Bilan · ${rv.season.name}`, rv, seasons: core.allSeasons() });
});

router.get('/joueur/:pseudo', (req, res) => {
  const u = get('SELECT id, name, pseudo, active, role, positions, featured_badges, created_at FROM users WHERE pseudo_key = ?', req.params.pseudo.toLocaleLowerCase('fr'));
  if (!u) return res.status(404).render('message', { title: 'Joueur introuvable', text: 'Aucun joueur avec ce pseudo.' });
  const season = core.currentSeason();
  const seasonStats = season ? core.playerStats(u.id, season.id) : null;
  let rank = null;
  if (season) {
    const r = core.standings(season.id).find((x) => x.id === u.id);
    rank = r && r.played ? r.rank : null;
  }
  const perSeason = all(
    `SELECT DISTINCT s.* FROM seasons s JOIN matches m ON m.season_id = s.id JOIN registrations r ON r.match_id = m.id
     WHERE r.user_id = ? AND r.team IS NOT NULL AND m.counted = 1 AND r.present = 1 ORDER BY s.start_date DESC`, u.id
  ).map((s) => ({ season: s, stats: core.playerStats(u.id, s.id) }));
  const history = core.playerHistory(u.id);
  const career = core.playerStats(u.id, null);
  const trophies = core.trophiesOf(u.id);
  const badgeList = core.syncBadges(u.id);

  // Face-à-face avec un autre joueur.
  let vs = null, vsUser = null;
  if (req.query.vs) {
    vsUser = get('SELECT id, pseudo FROM users WHERE pseudo_key = ?', String(req.query.vs).toLocaleLowerCase('fr'));
    if (vsUser && vsUser.id !== u.id) vs = core.headToHead(u.id, vsUser.id);
  }
  const opponents = all(
    `SELECT DISTINCT u2.pseudo FROM registrations r1 JOIN registrations r2 ON r2.match_id = r1.match_id AND r2.user_id <> r1.user_id
     JOIN users u2 ON u2.id = r2.user_id JOIN matches m ON m.id = r1.match_id
     WHERE r1.user_id = ? AND m.counted = 1 AND r1.present = 1 AND r2.present = 1 ORDER BY u2.pseudo COLLATE NOCASE`, u.id
  );

  res.render('player', {
    title: u.pseudo, p: u, season, seasonStats, rank, career, perSeason, history, trophies,
    streak: core.streaks(history),
    badges: badgeList, featured: core.featuredBadges(u, badgeList),
    vs, vsUser, opponents,
  });
});

router.get('/compte', auth.requireLogin, (req, res) => {
  const season = core.currentSeason();
  const regs = all(
    `SELECT m.*, r.id AS reg_id FROM registrations r JOIN matches m ON m.id = r.match_id
     WHERE r.user_id = ? AND m.score_a IS NULL ORDER BY m.date ASC`, req.user.id
  ).map((m) => {
    const lst = core.registrations(m.id);
    const me = lst.all.find((x) => x.user_id === req.user.id);
    m.position = me.position;
    m.retained = me.position <= core.MAX_PLAYERS;
    m.waitPos = me.position - core.MAX_PLAYERS;
    m.team = me.team && m.teams_published ? me.team : null;
    m.penalized = me.penalized;
    return m;
  });
  const pendingVotes = all(
    `SELECT m.* FROM matches m JOIN registrations r ON r.match_id = m.id AND r.user_id = ? AND r.team IS NOT NULL AND r.present = 1
     WHERE m.vote_status = 'open' AND (SELECT COUNT(*) FROM votes v WHERE v.match_id = m.id AND v.voter_id = ?) < 2
     ORDER BY m.date DESC`, req.user.id, req.user.id
  );
  const incidents = all(
    `SELECT i.*, m.date, m.slug FROM incidents i JOIN matches m ON m.id = i.match_id WHERE i.user_id = ? ORDER BY i.created_at DESC LIMIT 10`, req.user.id
  );
  const badgeList = core.syncBadges(req.user.id);
  res.render('account', {
    title: 'Mon compte', season, regs, pendingVotes, incidents,
    badges: badgeList, featured: core.featuredBadges(req.user, badgeList),
    member: season ? core.isSeasonMember(season.id, req.user.id) : false,
    discordOn: discord.oauthEnabled(),
  });
});

// ---------- Liaison du compte Discord (rôle « Samedi » des retenus) ----------
const discordRedirect = (res) => `${res.locals.baseUrl}/compte/discord/retour`;
const backAccount = (res, msg, isErr) => res.redirect(`/compte?${isErr ? 'err' : 'ok'}=${encodeURIComponent(msg)}#discord`);

router.get('/compte/discord', auth.requireLogin, (req, res) => {
  if (!discord.oauthEnabled()) return backAccount(res, 'La liaison Discord n’est pas encore configurée sur le site.', true);
  const state = auth.token(18);
  res.append('Set-Cookie', `dstate=${state}; Max-Age=600; ${auth.cookieFlags(req)}`);
  res.redirect(discord.authorizeUrl(state, discordRedirect(res)));
});

router.get('/compte/discord/retour', auth.requireLogin, async (req, res, next) => {
  try {
    const expected = auth.parseCookies(req.headers.cookie).dstate;
    res.append('Set-Cookie', `dstate=; Max-Age=0; ${auth.cookieFlags(req)}`);
    if (req.query.error) return backAccount(res, 'Liaison Discord annulée.', true);
    if (!expected || req.query.state !== expected || !req.query.code) return backAccount(res, 'Liaison Discord expirée, recommence.', true);
    let me;
    try { me = await discord.identify(String(req.query.code), discordRedirect(res)); } catch (e) { return backAccount(res, e.message, true); }
    const other = get('SELECT pseudo FROM users WHERE discord_id = ? AND id <> ?', me.id, req.user.id);
    if (other) return backAccount(res, `Ce compte Discord est déjà lié à ${other.pseudo}. Demande à un organisateur si c’est une erreur.`, true);
    run('UPDATE users SET discord_id = ?, discord_name = ? WHERE id = ?', me.id, me.name, req.user.id);
    discord.schedule(core, fmt.today, 0);
    backAccount(res, `Compte Discord ${me.name} lié.`);
  } catch (e) { next(e); }
});

router.post('/compte/discord/delier', auth.requireLogin, async (req, res) => {
  await discord.removeRole(req.user.discord_id);
  run('UPDATE users SET discord_id = NULL, discord_name = NULL WHERE id = ?', req.user.id);
  backAccount(res, 'Compte Discord délié.');
});

// Badges mis en avant à côté du pseudo (3 maximum, parmi ceux débloqués).
router.post('/compte/badges', auth.requireLogin, (req, res) => {
  const earned = new Set(all('SELECT key FROM user_badges WHERE user_id = ?', req.user.id).map((r) => r.key));
  const keys = req.body.mode === 'auto' ? [] : [...new Set([].concat(req.body.featured || []))].filter((k) => earned.has(k)).slice(0, 3);
  run('UPDATE users SET featured_badges = ? WHERE id = ?', keys.length ? keys.join(',') : (req.body.mode === 'auto' ? '' : 'none'), req.user.id);
  res.redirect('/compte?ok=' + encodeURIComponent(keys.length ? 'Badges mis en avant enregistrés.' : req.body.mode === 'auto' ? 'Badges mis en avant automatiquement (les plus rares).' : 'Aucun badge mis en avant.') + '#badges');
});

// Modale de déblocage fermée : les badges présentés sont marqués comme vus.
router.post('/compte/badges/vus', auth.requireLogin, (req, res) => {
  core.markBadgesSeen(req.user.id, [].concat(req.body.keys || []).map(String).slice(0, 50));
  res.status(204).end();
});

router.post('/compte/profil', auth.requireLogin, (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  if (name.length < 2 || name.length > 60 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.redirect('/compte?err=' + encodeURIComponent('Nom ou e-mail invalide.'));
  }
  if (get('SELECT 1 FROM users WHERE email = ? AND id <> ?', email, req.user.id)) {
    return res.redirect('/compte?err=' + encodeURIComponent('Cet e-mail est déjà utilisé.'));
  }
  const allowed = core.POSITIONS.map((p) => p.key);
  const positions = [].concat(req.body.positions || []).filter((p) => allowed.includes(p));
  run('UPDATE users SET name = ?, email = ?, positions = ? WHERE id = ?', name, email, [...new Set(positions)].join(''), req.user.id);
  res.redirect('/compte?ok=' + encodeURIComponent('Profil mis à jour.'));
});

router.post('/compte/mot-de-passe', auth.requireLogin, (req, res) => {
  const cur = String(req.body.current || '');
  const pw = String(req.body.password || '');
  if (!auth.verifyPassword(cur, req.user.password_hash)) return res.redirect('/compte?err=' + encodeURIComponent('Mot de passe actuel incorrect.'));
  if (pw.length < 8) return res.redirect('/compte?err=' + encodeURIComponent('Le nouveau mot de passe doit faire au moins 8 caractères.'));
  run('UPDATE users SET password_hash = ? WHERE id = ?', auth.hashPassword(pw), req.user.id);
  res.redirect('/compte?ok=' + encodeURIComponent('Mot de passe modifié.'));
});

module.exports = router;
