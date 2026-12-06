// Pages publiques d'un match (lien d'inscription) et du vote MVP.
const express = require('express');
const { get, run, tx, audit } = require('../db');
const core = require('../lib/core');
const { requireLogin } = require('../lib/auth');

const router = express.Router();
const enc = encodeURIComponent;
const findMatch = (slug) => get('SELECT * FROM matches WHERE slug = ?', slug);

router.get('/m/:slug', (req, res) => {
  const m = findMatch(req.params.slug);
  if (!m) return res.status(404).render('message', { title: 'Match introuvable', text: 'Ce lien d’inscription n’existe pas ou plus.' });
  const regs = core.registrations(m.id);
  const season = core.getSeason(m.season_id);
  const me = req.user ? regs.all.find((r) => r.user_id === req.user.id) : null;
  const member = req.user ? core.isSeasonMember(m.season_id, req.user.id) : false;
  const showTeams = core.isPlayed(m) || m.teams_published;
  // Toujours l'état réel : jamais de page en cache montrant « Je participe » à un inscrit.
  res.set('Cache-Control', 'no-store');
  res.render('match', {
    title: `Match du ${res.locals.fmt.dateShort(m.date)}`,
    m, regs, season, me, member,
    place: core.matchPlace(m),
    state: core.matchState(m, regs),
    regOpen: core.registrationOpen(m),
    withdraw: core.withdrawRule(m),
    cutoff: core.withdrawCutoff(m),
    seasonIsCurrent: !!season.is_current,
    penaltyLeft: req.user ? get('SELECT penalty_left FROM users WHERE id = ?', req.user.id).penalty_left : 0,
    summary: showTeams ? core.matchSummary(m) : null,
  });
});

router.post('/m/:slug/participer', requireLogin, (req, res) => {
  const m = findMatch(req.params.slug);
  if (!m) return res.redirect('/');
  const back = `/m/${m.slug}`;
  if (!core.registrationOpen(m)) return res.redirect(back + '?err=' + enc('Les inscriptions ne sont pas ouvertes.'));
  if (!core.isSeasonMember(m.season_id, req.user.id)) return res.redirect(back + '?err=' + enc('Rejoins d’abord la saison.'));
  // L'heure d'inscription est celle du serveur, prise dans une transaction exclusive.
  const added = core.registerPlayer(m.id, req.user.id);
  res.redirect(back + (added ? '' : '?err=' + enc('Tu es déjà inscrit à ce match.')) + '#moi');
});

router.post('/m/:slug/desister', requireLogin, (req, res) => {
  const m = findMatch(req.params.slug);
  if (!m) return res.redirect('/');
  const back = `/m/${m.slug}`;
  const rule = core.withdrawRule(m);
  if (!rule.ok) {
    return res.redirect(back + '?err=' + enc('Il est trop tard pour te désister en ligne : préviens un organisateur sur Discord.'));
  }
  let penalized = false;
  tx(() => {
    const regs = core.registrations(m.id);
    const me = regs.all.find((r) => r.user_id === req.user.id);
    if (!me) return;
    const wasRetained = me.position <= core.MAX_PLAYERS;
    // Le premier de la liste d'attente remonte automatiquement (l'ordre est recalculé).
    run('DELETE FROM registrations WHERE id = ?', me.id);
    if (rule.late && wasRetained) {
      const next = regs.waitlist[0];
      audit(req.user.id, m.id, `Désistement après clôture : ${me.pseudo}${me.team ? ' (équipe ' + me.team + ')' : ''}${next ? ' — ' + next.pseudo + ' remonte de la liste d’attente' : ' — personne en attente'}`);
      core.addIncident(m.id, req.user.id, 'late_withdrawal', req.user.id);
      penalized = true;
    } else if (me.penalized) {
      // Désistement dans les temps : l'inscription pénalisée n'est pas consommée.
      run('UPDATE users SET penalty_left = penalty_left + 1 WHERE id = ?', req.user.id);
    }
  });
  res.redirect(back + '?ok=' + enc(penalized
    ? 'Désistement enregistré. Comme il arrive après la clôture, ta priorité est réduite pour tes prochaines inscriptions.'
    : 'Tu t’es désisté.'));
});

// ---------- Vote MVP ----------
const CATS = [
  { key: 'mvp', label: 'MVP du match' },
  { key: 'dmvp', label: 'MVP défensif' },
];
const playedIn = (matchId, userId) =>
  !!get('SELECT 1 FROM registrations WHERE match_id = ? AND user_id = ? AND team IS NOT NULL AND present = 1', matchId, userId);

function voteContext(m, user) {
  const ctx = { m, cats: CATS, played: false, myVotes: {}, status: m.vote_status };
  ctx.cands = { mvp: core.candidates(m.id, 'mvp'), dmvp: core.candidates(m.id, 'dmvp') };
  if (user) {
    ctx.played = playedIn(m.id, user.id);
    for (const c of CATS) {
      const v = get('SELECT candidate_id FROM votes WHERE match_id = ? AND category = ? AND voter_id = ?', m.id, c.key, user.id);
      if (v) ctx.myVotes[c.key] = v.candidate_id;
    }
  }
  if (m.vote_status === 'closed') {
    ctx.results = { mvp: core.voteResults(m.id, 'mvp'), dmvp: core.voteResults(m.id, 'dmvp') };
    ctx.winners = { mvp: core.userName(m.mvp_id), dmvp: core.userName(m.dmvp_id) };
  }
  return ctx;
}

router.get('/v/:slug', (req, res) => {
  const m = get('SELECT * FROM matches WHERE vote_slug = ?', req.params.slug);
  if (!m || m.vote_status === 'none') return res.status(404).render('message', { title: 'Vote introuvable', text: 'Ce vote n’existe pas ou n’est pas encore ouvert.' });
  res.render('vote', { title: 'Vote MVP', ...voteContext(m, req.user) });
});

router.post('/v/:slug', requireLogin, (req, res) => {
  const m = get('SELECT * FROM matches WHERE vote_slug = ?', req.params.slug);
  if (!m) return res.redirect('/');
  const back = `/v/${m.vote_slug}`;
  if (m.vote_status !== 'open') return res.redirect(back + '?err=' + enc('Le vote est clos.'));
  if (!playedIn(m.id, req.user.id)) return res.redirect(back);
  let count = 0;
  tx(() => {
    for (const c of CATS) {
      const cand = parseInt(req.body[c.key], 10);
      if (!cand) continue;
      if (!get('SELECT 1 FROM mvp_candidates WHERE match_id = ? AND category = ? AND user_id = ?', m.id, c.key, cand)) continue;
      // Un seul vote par catégorie, non modifiable (la clé primaire l'interdit).
      const r = run('INSERT OR IGNORE INTO votes(match_id, category, voter_id, candidate_id, voted_at) VALUES(?,?,?,?,?)', m.id, c.key, req.user.id, cand, Date.now());
      count += Number(r.changes);
    }
  });
  res.redirect(back + (count ? '?ok=' + enc('Vote enregistré, merci !') : '?err=' + enc('Choisis un candidat.')));
});

module.exports = router;
