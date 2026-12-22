// Espace organisateur : matchs, inscriptions, équipes, feuille de match, votes MVP, membres, stades, saisons, journal.
const express = require('express');
const { get, all, run, tx, setSetting, audit } = require('../db');
const core = require('../lib/core');
const auth = require('../lib/auth');
const fmt = require('../lib/format');

const router = express.Router();
router.use(auth.requireOrga);

const enc = encodeURIComponent;
const backTo = (res, url, msg, isErr) => {
  const [base, hash] = url.split('#');
  res.redirect(`${base}${base.includes('?') ? '&' : '?'}${isErr ? 'err' : 'ok'}=${enc(msg)}${hash ? '#' + hash : ''}`);
};
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;
const list = (v) => (v === undefined ? [] : [].concat(v));
const matchLabel = (m) => `${fmt.dateShort(m.date)} ${fmt.timeFr(m.time)}`;

function loadMatch(req, res, next) {
  const m = get('SELECT * FROM matches WHERE id = ?', parseInt(req.params.id, 10));
  if (!m) return res.status(404).render('message', { title: 'Match introuvable', text: 'Ce match n’existe pas.' });
  req.match = m;
  req.back = `/orga/matchs/${m.id}`;
  req.log = (action) => audit(req.user.id, m.id, action);
  next();
}

// ---------- Tableau de bord ----------
router.get('/', (req, res) => {
  const current = core.currentSeason();
  const seasons = all('SELECT id, name, is_current FROM seasons ORDER BY is_current DESC, start_date DESC');
  // ?saison=<id> : matchs d'une saison passée (pour corriger un résultat).
  const picked = req.query.saison ? seasons.find((x) => String(x.id) === String(req.query.saison)) : null;
  const season = picked ? core.getSeason(picked.id) : current;
  const matches = season
    ? all('SELECT * FROM matches WHERE season_id = ? ORDER BY date DESC, time DESC', season.id).map((m) => {
        m.regs = core.registrations(m.id);
        m.state = core.matchState(m, m.regs);
        m.place = core.matchPlace(m);
        m.lateCount = get(`SELECT COUNT(*) AS n FROM incidents WHERE match_id = ? AND type = 'late_withdrawal'`, m.id).n;
        return m;
      })
    : [];
  const stats = {
    members: get('SELECT COUNT(*) AS n FROM users WHERE active = 1').n,
    seasonMembers: season ? get('SELECT COUNT(*) AS n FROM season_members WHERE season_id = ?', season.id).n : 0,
    stadiums: get('SELECT COUNT(*) AS n FROM stadiums WHERE active = 1').n,
    pending: season ? get(`SELECT COUNT(*) AS n FROM users u WHERE u.active = 1 AND u.id NOT IN (SELECT user_id FROM season_members WHERE season_id = ?)`, season.id).n : 0,
  };
  res.render('admin/dashboard', { title: 'Espace organisateur', season, current, seasons, matches, stats });
});

// ---------- Badges (succès) ----------
router.get('/badges', (req, res) => {
  core.syncAllBadges();
  res.render('admin/badges', { title: 'Badges', catalog: core.badgeCatalog() });
});

// ---------- Création / édition d'un match ----------
router.get('/matchs/nouveau', (req, res) => {
  const season = core.currentSeason();
  if (!season) return backTo(res, '/orga/saisons', 'Crée d’abord une saison : le match y sera rattaché.', true);
  const stadiums = core.stadiums(true);
  if (!stadiums.length) return backTo(res, '/orga/stades', 'Ajoute d’abord un stade : tu le choisiras à la création du match.', true);
  // Par défaut : le prochain samedi, au stade du dernier match.
  const d = new Date();
  d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7 || 7));
  const p = (n) => String(n).padStart(2, '0');
  const last = get('SELECT stadium_id, time FROM matches WHERE stadium_id IS NOT NULL ORDER BY id DESC LIMIT 1');
  res.render('admin/match-form', {
    title: 'Nouveau match', season, stadiums,
    v: { date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, time: last ? last.time : '10:00', stadium_id: last ? last.stadium_id : '', message: '', opens_at: '' },
  });
});

function readMatchForm(body) {
  const stadium = get('SELECT * FROM stadiums WHERE id = ?', parseInt(body.stadium_id, 10));
  const v = {
    date: String(body.date || ''),
    time: String(body.time || ''),
    stadium_id: stadium ? stadium.id : '',
    location: stadium ? stadium.name : '',
    message: String(body.message || '').trim().slice(0, 2000),
    opens_at: body.schedule === '1' ? fmt.fromLocalInput(String(body.opens_at || '')) : null,
  };
  let error = null;
  if (!DATE_RE.test(v.date)) error = 'Date invalide.';
  else if (!TIME_RE.test(v.time)) error = 'Heure invalide.';
  else if (!stadium) error = 'Choisis le stade.';
  else if (body.schedule === '1' && !v.opens_at) error = 'Indique l’heure d’ouverture des inscriptions.';
  return { v, error };
}

router.post('/matchs', (req, res) => {
  const season = core.currentSeason();
  if (!season) return backTo(res, '/orga/saisons', 'Crée d’abord une saison.', true);
  const { v, error } = readMatchForm(req.body);
  if (error) {
    return res.status(400).render('admin/match-form', { title: 'Nouveau match', season, stadiums: core.stadiums(true), v: { ...v, opens_at: fmt.toLocalInput(v.opens_at) }, error });
  }
  const r = run(
    `INSERT INTO matches(season_id, date, time, location, stadium_id, message, slug, opens_at, vote_slug, created_at) VALUES(?,?,?,?,?,?,?,?,?,?)`,
    season.id, v.date, v.time, v.location, v.stadium_id, v.message, auth.token(9), v.opens_at, auth.token(9), Date.now()
  );
  audit(req.user.id, Number(r.lastInsertRowid), `Match créé : ${matchLabel(v)} à ${v.location}${v.opens_at ? ', ouverture ' + fmt.dateTimeFr(v.opens_at) : ''}`);
  res.redirect(`/orga/matchs/${r.lastInsertRowid}?ok=${enc('Match créé. Copie le lien et partage-le sur Discord.')}`);
});

router.post('/matchs/:id/infos', loadMatch, (req, res) => {
  const { v, error } = readMatchForm(req.body);
  if (error) return backTo(res, req.back + '#infos', error, true);
  run('UPDATE matches SET date = ?, time = ?, location = ?, stadium_id = ?, message = ?, opens_at = ? WHERE id = ?',
    v.date, v.time, v.location, v.stadium_id, v.message, v.opens_at, req.match.id);
  req.log(`Infos modifiées : ${matchLabel(v)} à ${v.location}`);
  backTo(res, req.back + '#infos', 'Infos mises à jour.');
});

router.post('/matchs/:id/annuler', loadMatch, (req, res) => {
  if (req.body.action === 'restore') {
    run(`UPDATE matches SET cancelled = 0, cancel_reason = '' WHERE id = ?`, req.match.id);
    req.log('Match rétabli');
    return backTo(res, req.back, 'Match rétabli.');
  }
  if (core.isPlayed(req.match)) return backTo(res, req.back, 'Un match joué ne peut pas être annulé.', true);
  const reason = String(req.body.reason || '').trim().slice(0, 200);
  run('UPDATE matches SET cancelled = 1, cancel_reason = ? WHERE id = ?', reason, req.match.id);
  req.log(`Match annulé${reason ? ' : ' + reason : ''}`);
  backTo(res, req.back, 'Match annulé. Le lien affiche maintenant « Annulé ».');
});

router.post('/matchs/:id/supprimer', loadMatch, (req, res) => {
  const m = req.match;
  tx(() => {
    run('DELETE FROM votes WHERE match_id = ?', m.id);
    run('DELETE FROM mvp_candidates WHERE match_id = ?', m.id);
    run('DELETE FROM goals WHERE match_id = ?', m.id);
    run('DELETE FROM assists WHERE match_id = ?', m.id);
    // Les pénalités liées à ce match sont rendues.
    for (const inc of all('SELECT * FROM incidents WHERE match_id = ?', m.id)) {
      run('UPDATE users SET penalty_left = MAX(0, penalty_left - ?) WHERE id = ?', inc.penalty, inc.user_id);
    }
    run('DELETE FROM incidents WHERE match_id = ?', m.id);
    run('DELETE FROM registrations WHERE match_id = ?', m.id);
    run('DELETE FROM matches WHERE id = ?', m.id);
    audit(req.user.id, null, `Match du ${matchLabel(m)} supprimé`);
  });
  backTo(res, '/orga', 'Match supprimé.');
});

// ---------- Page de gestion d'un match ----------
router.get('/matchs/:id', loadMatch, (req, res) => {
  const m = req.match;
  const regs = core.registrations(m.id);
  const t = core.teams(m.id);
  const cands = { mvp: core.candidates(m.id, 'mvp'), dmvp: core.candidates(m.id, 'dmvp') };
  const voters = { mvp: core.voterCount(m.id, 'mvp'), dmvp: core.voterCount(m.id, 'dmvp') };
  let results = null, ties = null;
  if (m.vote_status === 'closed') {
    results = { mvp: core.voteResults(m.id, 'mvp'), dmvp: core.voteResults(m.id, 'dmvp') };
    ties = {};
    for (const k of ['mvp', 'dmvp']) {
      const winnerField = k === 'mvp' ? m.mvp_id : m.dmvp_id;
      if (winnerField || !results[k].length) continue;
      const max = results[k][0].votes;
      ties[k] = results[k].filter((r) => r.votes === max);
    }
  }
  const pickList = core.pickList(regs);
  const available = all(
    `SELECT u.id, u.pseudo, u.name, u.positions,
       (SELECT 1 FROM season_members sm WHERE sm.user_id = u.id AND sm.season_id = ?) AS in_season
     FROM users u WHERE u.active = 1 AND u.id NOT IN (SELECT user_id FROM registrations WHERE match_id = ? AND user_id IS NOT NULL)
     ORDER BY in_season DESC, u.pseudo COLLATE NOCASE`, m.season_id, m.id
  );
  const late = all(
    `SELECT i.*, u.pseudo FROM incidents i JOIN users u ON u.id = i.user_id WHERE i.match_id = ? AND i.type = 'late_withdrawal' ORDER BY i.created_at`, m.id
  );
  const unassigned = t.all.length && !core.isPlayed(m) ? regs.retained.filter((r) => !r.team) : [];
  res.render('admin/match', {
    title: `Gérer le match du ${fmt.dateShort(m.date)}`,
    m, regs, t, cands, voters, results, ties, available, pickList, late, unassigned,
    place: core.matchPlace(m),
    stadiums: core.stadiums(false).filter((s) => s.active || s.id === m.stadium_id),
    season: core.getSeason(m.season_id),
    state: core.matchState(m, regs),
    events: core.goalEvents(m.id),
    passes: core.assistEvents(m.id),
    voteParticipants: t.all.filter((r) => r.present && r.user_id),
    log: all(`SELECT a.*, u.pseudo AS actor FROM audit a LEFT JOIN users u ON u.id = a.actor_id WHERE a.match_id = ? ORDER BY a.id DESC LIMIT 30`, m.id),
  });
});

router.post('/matchs/:id/inscriptions', loadMatch, (req, res) => {
  const action = req.body.action;
  if (action === 'close') { run('UPDATE matches SET reg_closed = 1 WHERE id = ?', req.match.id); req.log('Inscriptions clôturées'); }
  else if (action === 'reopen') { run('UPDATE matches SET reg_closed = 0 WHERE id = ?', req.match.id); req.log('Inscriptions rouvertes'); }
  else if (action === 'open_now') { run('UPDATE matches SET opens_at = NULL WHERE id = ?', req.match.id); req.log('Inscriptions ouvertes immédiatement'); }
  backTo(res, req.back + '#inscrits', action === 'close' ? 'Inscriptions clôturées.' : 'Inscriptions ouvertes.');
});

router.post('/matchs/:id/retirer', loadMatch, (req, res) => {
  const reg = get(`SELECT r.*, COALESCE(u.pseudo, r.guest_name) AS pseudo FROM registrations r LEFT JOIN users u ON u.id = r.user_id WHERE r.id = ? AND r.match_id = ?`,
    parseInt(req.body.reg_id, 10), req.match.id);
  if (!reg) return res.redirect(req.back + '#inscrits');
  tx(() => {
    run('UPDATE goals SET scorer_reg = NULL WHERE scorer_reg = ?', reg.id);
    run('DELETE FROM assists WHERE reg_id = ?', reg.id);
    run('DELETE FROM registrations WHERE id = ?', reg.id);
    // Retrait par l'orga : l'inscription pénalisée n'est pas consommée.
    if (reg.penalized && reg.user_id) run('UPDATE users SET penalty_left = penalty_left + 1 WHERE id = ?', reg.user_id);
    // Les MVP ne peuvent pas être un joueur retiré du match.
    if (req.match.mvp_id && req.match.mvp_id === reg.user_id) run('UPDATE matches SET mvp_id = NULL WHERE id = ?', req.match.id);
    if (req.match.dmvp_id && req.match.dmvp_id === reg.user_id) run('UPDATE matches SET dmvp_id = NULL WHERE id = ?', req.match.id);
    req.log(`${reg.pseudo}${reg.user_id ? '' : ' (invité)'} retiré du match`);
  });
  if (reg.user_id && core.isPlayed(req.match)) core.syncBadges(reg.user_id);
  const after = core.isPlayed(req.match) ? ' Mets à jour la feuille de match si le score ou les présents changent.' : '';
  backTo(res, req.back + '#inscrits', `${reg.pseudo} retiré.${after}`);
});

// Ajout manuel : un membre ou un invité, en retenu prioritaire, en fin de liste ou directement dans une équipe.
router.post('/matchs/:id/ajouter', loadMatch, (req, res) => {
  const m = req.match;
  const anchor = req.body.from === 'sheet' ? '#feuille' : '#inscrits';
  const team = req.body.team === 'A' || req.body.team === 'B' ? req.body.team : null;
  const priority = req.body.priority === '1' || team ? 1 : 0;
  const replacement = team ? 1 : 0;
  const guest = String(req.body.guest_name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  let label;
  if (guest) {
    if (guest.length < 2) return backTo(res, req.back + anchor, 'Nom d’invité trop court.', true);
    run('INSERT INTO registrations(match_id, guest_name, registered_at, priority, replacement, team) VALUES(?,?,?,?,?,?)',
      m.id, guest, Date.now(), priority, replacement, team);
    label = `${guest} (invité)`;
  } else {
    const u = get('SELECT id, pseudo FROM users WHERE id = ? AND active = 1', parseInt(req.body.user_id, 10));
    if (!u) return backTo(res, req.back + anchor, 'Choisis un joueur ou indique le nom d’un invité.', true);
    tx(() => {
      run('INSERT OR IGNORE INTO season_members(season_id, user_id, joined_at) VALUES(?,?,?)', m.season_id, u.id, Date.now());
      const existing = get('SELECT id, team FROM registrations WHERE match_id = ? AND user_id = ?', m.id, u.id);
      if (existing && team && !existing.team) {
        // Joueur déjà inscrit (liste d'attente) appelé en remplaçant.
        run('UPDATE registrations SET team = ?, team_end = NULL, replacement = 1, present = 1 WHERE id = ?', team, existing.id);
      } else {
        run('INSERT OR IGNORE INTO registrations(match_id, user_id, registered_at, priority, replacement, team) VALUES(?,?,?,?,?,?)',
          m.id, u.id, Date.now(), priority, replacement, team);
      }
    });
    label = u.pseudo;
  }
  req.log(`${label} ajouté${team ? ' en remplaçant dans l’équipe ' + team : priority ? ' aux retenus' : ' en fin de liste'}`);
  backTo(res, req.back + anchor, `${label} ajouté${team ? ' à l’équipe ' + team : ''}.`);
});

// ---------- Équipes ----------
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Tirage aléatoire des équipes parmi les retenus, puis placement sur le terrain selon les postes préférés.
function randomTeams(req, regs) {
  const m = req.match;
  const shuffled = shuffle(regs.retained);
  const half = Math.ceil(shuffled.length / 2);
  const groups = { A: shuffled.slice(0, half), B: shuffled.slice(half) };
  tx(() => {
    run('UPDATE registrations SET team = NULL, team_end = NULL, slot = NULL, gk_order = NULL WHERE match_id = ?', m.id);
    for (const k of ['A', 'B']) {
      const f = k === 'A' ? m.formation_a : m.formation_b;
      const slots = core.autoSlots(groups[k], f);
      const coords = core.formationSlots(f); // en mode libre : positions de départ d'un 4-4-2
      groups[k].forEach((r) => {
        const s = slots.has(r.id) ? slots.get(r.id) : null;
        run('UPDATE registrations SET team = ?, team_end = NULL, slot = ?, pos_x = ?, pos_y = ? WHERE id = ?', k, s, s === null ? null : coords[s].x, s === null ? null : coords[s].y, r.id);
      });
    }
    req.log(`Répartition aléatoire des équipes (${groups.A.length} contre ${groups.B.length})`);
  });
}

// ---------- Outil de composition (terrains, glisser-déposer) ----------
router.get('/matchs/:id/compo', loadMatch, (req, res) => {
  const m = req.match;
  const regs = core.registrations(m.id);
  const players = core.pickList(regs).map((r) => ({
    id: r.id, name: r.pseudo, guest: !!r.is_guest, pos: r.positions || '',
    team: r.team, slot: r.team && r.slot !== null && r.slot !== undefined ? r.slot : null,
    x: r.pos_x ?? null, y: r.pos_y ?? null,
    wait: r.position > core.MAX_PLAYERS && !r.team, present: !!r.present,
  }));
  const data = {
    players, formations: [...core.FORMATIONS, core.FREE],
    formation: { A: m.formation_a, B: m.formation_b },
    layouts: Object.fromEntries(core.FORMATIONS.map((f) => [f, core.formationSlots(f)])),
  };
  res.set('Cache-Control', 'no-store');
  res.render('admin/compo', {
    title: `Composition · ${fmt.dateShort(m.date)}`, wide: true,
    m, regs, place: core.matchPlace(m), played: core.isPlayed(m),
    json: JSON.stringify(data),
  });
});

router.post('/matchs/:id/compo', loadMatch, (req, res) => {
  const m = req.match;
  const back = `/orga/matchs/${m.id}/compo`;
  const regs = core.registrations(m.id);
  const action = req.body.action;
  if (m.cancelled) return backTo(res, back, 'Ce match est annulé.', true);
  if (action === 'random') {
    randomTeams(req, regs);
    return backTo(res, back, 'Équipes tirées au sort et placées selon les postes préférés. Ajuste si besoin.');
  }
  if (action === 'unpublish') {
    run('UPDATE matches SET teams_published = 0 WHERE id = ?', m.id);
    req.log('Compositions masquées');
    return backTo(res, back, 'Compositions masquées.');
  }
  let layout;
  try { layout = JSON.parse(String(req.body.layout || '[]')); } catch (e) { layout = null; }
  if (!Array.isArray(layout)) return backTo(res, back, 'Composition illisible, recharge la page.', true);
  const fa = core.isFormation(req.body.formation_a) ? req.body.formation_a : m.formation_a;
  const fb = core.isFormation(req.body.formation_b) ? req.body.formation_b : m.formation_b;
  // État final = état actuel + modifications envoyées. Un poste ne peut être occupé que par un joueur :
  // en cas de conflit, le joueur envoyé l'emporte et l'autre passe sur le banc de son équipe.
  const editable = new Map(core.pickList(regs).map((r) => [r.id, r]));
  const coord = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(100, Math.max(0, Math.round(v * 10) / 10)) : null);
  const next = new Map([...editable.values()].map((r) => [r.id, { team: r.team || null, slot: r.team && Number.isInteger(r.slot) ? r.slot : null, x: r.pos_x ?? null, y: r.pos_y ?? null, sent: false }]));
  for (const item of layout) {
    const st = next.get(parseInt(item && item.id, 10));
    if (!st) continue;
    st.team = item.team === 'A' || item.team === 'B' ? item.team : null;
    st.slot = st.team && Number.isInteger(item.slot) && item.slot >= 0 && item.slot < core.TEAM_SIZE ? item.slot : null;
    st.x = coord(item.x);
    st.y = coord(item.y);
    st.sent = true;
  }
  const used = new Set();
  const ordered = [...next.entries()].sort((a, b) => b[1].sent - a[1].sent);
  for (const [, st] of ordered) {
    if (st.slot === null) continue;
    const key = st.team + st.slot;
    if (used.has(key)) st.slot = null; else used.add(key);
  }
  tx(() => {
    run('UPDATE matches SET formation_a = ?, formation_b = ? WHERE id = ?', fa, fb, m.id);
    for (const [id, st] of next) {
      const cur = editable.get(id);
      const x = st.slot === null ? null : st.x, y = st.slot === null ? null : st.y;
      if ((cur.team || null) !== st.team) run('UPDATE registrations SET team = ?, team_end = NULL, slot = ?, pos_x = ?, pos_y = ?, gk_order = NULL WHERE id = ?', st.team, st.slot, x, y, id);
      else run('UPDATE registrations SET slot = ?, pos_x = ?, pos_y = ? WHERE id = ?', st.slot, x, y, id);
    }
    if (action === 'publish') run('UPDATE matches SET teams_published = 1 WHERE id = ?', m.id);
  });
  const t = core.teams(m.id);
  req.log(`Compositions ${action === 'publish' ? 'enregistrées et publiées' : 'enregistrées'} depuis l’outil (${t.A.length} contre ${t.B.length}, ${fa} / ${fb})`);
  let msg = action === 'publish' ? 'Compositions publiées : visibles sur la page du match.' : 'Compositions enregistrées.';
  if (t.A.length !== t.B.length) msg += ` Attention : ${t.A.length} contre ${t.B.length}.`;
  backTo(res, back, msg);
});

router.post('/matchs/:id/equipes', loadMatch, (req, res) => {
  const m = req.match;
  const regs = core.registrations(m.id);
  const action = req.body.action;
  if (action === 'random') {
    randomTeams(req, regs);
    return backTo(res, req.back + '#equipes', 'Répartition aléatoire faite. Ajuste si besoin puis publie.');
  }
  if (action === 'unpublish') {
    run('UPDATE matches SET teams_published = 0 WHERE id = ?', m.id);
    req.log('Compositions masquées');
    return backTo(res, req.back + '#equipes', 'Compositions masquées.');
  }
  // Enregistrement manuel : retenus + joueurs déjà placés (remplaçants).
  const editable = new Set([...regs.retained.map((r) => r.id), ...regs.all.filter((r) => r.team).map((r) => r.id)]);
  tx(() => {
    for (const id of editable) {
      const t = req.body[`team_${id}`];
      const cur = regs.all.find((r) => r.id === id);
      const next = t === 'A' || t === 'B' ? t : null;
      if (cur.team !== next) run('UPDATE registrations SET team = ?, team_end = NULL, slot = NULL, gk_order = NULL WHERE id = ?', next, id);
    }
    if (action === 'publish') run('UPDATE matches SET teams_published = 1 WHERE id = ?', m.id);
  });
  const t = core.teams(m.id);
  req.log(`Compositions ${action === 'publish' ? 'enregistrées et publiées' : 'enregistrées'} (${t.A.length} contre ${t.B.length})`);
  let msg = action === 'publish' ? 'Compositions publiées.' : 'Compositions enregistrées.';
  if (t.A.length !== t.B.length) msg += ` Attention : ${t.A.length} contre ${t.B.length}.`;
  backTo(res, req.back + '#equipes', msg);
});

// Ordre aléatoire de passage au poste de gardien, par équipe (joueurs présents).
router.post('/matchs/:id/gardiens', loadMatch, (req, res) => {
  const t = core.teams(req.match.id);
  if (!t.all.length) return backTo(res, req.back + '#equipes', 'Compose d’abord les équipes.', true);
  tx(() => {
    run('UPDATE registrations SET gk_order = NULL WHERE match_id = ?', req.match.id);
    for (const k of ['A', 'B']) {
      shuffle(t[k].filter((r) => r.present)).forEach((r, i) => run('UPDATE registrations SET gk_order = ? WHERE id = ?', i + 1, r.id));
    }
  });
  const fresh = core.teams(req.match.id);
  req.log(`Ordre des gardiens tiré — A : ${fresh.gk.A.map((r) => r.pseudo).join(', ')} · B : ${fresh.gk.B.map((r) => r.pseudo).join(', ')}`);
  backTo(res, req.back + '#equipes', 'Ordre des gardiens tiré au sort.');
});

// ---------- Feuille de match ----------
// Fin du match : un organisateur clique « Terminer le match » une fois la partie jouée.
// Les inscriptions et désistements sont figés, la feuille de match puis le vote MVP deviennent accessibles.
router.post('/matchs/:id/terminer', loadMatch, (req, res) => {
  const m = req.match;
  if (m.cancelled) return backTo(res, req.back, 'Ce match est annulé.', true);
  if (req.body.action === 'reopen') {
    if (core.isPlayed(m)) return backTo(res, req.back, 'La feuille de match est déjà saisie : le match ne peut plus être rouvert.', true);
    run('UPDATE matches SET ended_at = NULL WHERE id = ?', m.id);
    req.log('Match rouvert (fin annulée)');
    return backTo(res, req.back, 'Match rouvert.');
  }
  if (core.isEnded(m)) return res.redirect(req.back + '#feuille');
  if (!core.teams(m.id).all.length) return backTo(res, req.back + '#equipes', 'Compose d’abord les équipes.', true);
  run('UPDATE matches SET ended_at = ?, reg_closed = 1, teams_published = 1 WHERE id = ?', Date.now(), m.id);
  req.log('Match terminé');
  backTo(res, req.back + '#feuille', 'Match terminé ! Saisis le score et les buteurs, puis lance le vote MVP.');
});

router.post('/matchs/:id/feuille', loadMatch, (req, res) => {
  const m = req.match;
  if (m.cancelled) return backTo(res, req.back, 'Ce match est annulé.', true);
  if (!core.isEnded(m)) return backTo(res, req.back, 'Termine d’abord le match (bouton « Terminer le match »).', true);
  const t = core.teams(m.id);
  if (!t.all.length) return backTo(res, req.back + '#feuille', 'Compose d’abord les équipes.', true);

  const presence = {};
  for (const r of t.all) presence[r.id] = req.body[`present_${r.id}`] === '1';
  const byId = Object.fromEntries(t.all.map((r) => [r.id, r]));
  // Changement d'équipe en cours de match : le joueur finit dans l'autre équipe (team_end), il peut marquer
  // et passer pour ses deux équipes, et sa victoire suit l'équipe de fin de match.
  const switched = {};
  for (const r of t.all) switched[r.id] = req.body[`switch_${r.id}`] === '1';
  const playsFor = (r, k) => r.team === k || (switched[r.id] && r.team !== k);

  // Buts et passes décisives saisis un par un, chacun sur sa ligne (g_mode) :
  // « but » : équipe créditée = équipe du buteur ; « csc » : l'auteur est de l'équipe adverse de l'équipe créditée ;
  // « passe » : une passe décisive, sans lien avec un but précis (elle ne change pas le score).
  const gMode = list(req.body.g_mode), gTeam = list(req.body.g_team), gScorer = list(req.body.g_scorer), gMinute = list(req.body.g_minute);
  const goals = [], passes = [];
  const other = (k) => (k === 'A' ? 'B' : 'A');
  let nGoal = 0, nPass = 0;
  for (let i = 0; i < gTeam.length; i++) {
    const pass = gMode[i] === 'passe';
    const own = gMode[i] === 'csc' ? 1 : 0;
    const n = pass ? `Passe n° ${++nPass}` : `But n° ${++nGoal}`;
    const team = gTeam[i];
    if (team !== 'A' && team !== 'B') return backTo(res, req.back + '#feuille', `${n} : choisis l’équipe.`, true);
    const who = byId[parseInt(gScorer[i], 10)];
    if (!who) return backTo(res, req.back + '#feuille', `${n} : choisis ${pass ? 'le passeur' : own ? 'l’auteur du CSC' : 'le buteur'}.`, true);
    if (own && !playsFor(who, other(team))) return backTo(res, req.back + '#feuille', `${n} : l’auteur d’un CSC doit être de l’équipe ${other(team)} (le but est accordé à l’équipe ${team}).`, true);
    if (!own && !playsFor(who, team)) return backTo(res, req.back + '#feuille', `${n} : ${who.pseudo} n’est pas dans l’équipe ${team}${switched[who.id] ? '' : ' (s’il a changé d’équipe pendant le match, coche « ⇄ finit en ' + other(who.team) + ' » à côté de son nom)'}.`, true);
    if (!presence[who.id]) return backTo(res, req.back + '#feuille', `${n} : ${who.pseudo} est décoché « présent ».`, true);
    let minute = null;
    if (String(gMinute[i] || '').trim()) {
      minute = parseInt(gMinute[i], 10);
      if (!Number.isInteger(minute) || minute < 1 || minute > 150) return backTo(res, req.back + '#feuille', `${n} : minute invalide (entre 1 et 150).`, true);
    }
    if (pass) passes.push({ team, reg: who.id, minute });
    else goals.push({ team, scorer: who.id, own, minute });
  }
  // Plus de passes décisives que de vrais buts dans une équipe : probablement une erreur de saisie (signalée, pas bloquée).
  const passWarn = ['A', 'B'].map((k) => {
    const p = passes.filter((x) => x.team === k).length, g = goals.filter((x) => x.team === k && !x.own).length;
    return p > g ? ` Attention : équipe ${k}, ${p} passes décisives pour ${g} but${g > 1 ? 's' : ''}.` : '';
  }).join('');
  const sa = goals.filter((g) => g.team === 'A').length;
  const sb = goals.filter((g) => g.team === 'B').length;
  const presentA = t.A.filter((r) => presence[r.id]).length;
  const presentB = t.B.filter((r) => presence[r.id]).length;
  // Règle de l'asso : seuls les matchs à 11 contre 11 comptent pour les stats.
  const counted = presentA === core.TEAM_SIZE && presentB === core.TEAM_SIZE ? 1 : 0;

  tx(() => {
    run('UPDATE matches SET score_a = ?, score_b = ?, counted = ?, reg_closed = 1, teams_published = 1 WHERE id = ?', sa, sb, counted, m.id);
    run('DELETE FROM goals WHERE match_id = ?', m.id);
    for (const g of goals) run('INSERT INTO goals(match_id, team, scorer_reg, own_goal, minute) VALUES(?,?,?,?,?)', m.id, g.team, g.scorer, g.own, g.minute);
    run('DELETE FROM assists WHERE match_id = ?', m.id);
    for (const p of passes) run('INSERT INTO assists(match_id, team, reg_id, minute) VALUES(?,?,?,?)', m.id, p.team, p.reg, p.minute);
    for (const r of t.all) {
      // Stats : seuls les vrais buts comptent. Un CSC ne donne ni but, ni passe, ni point (compteur informatif à part).
      const goalsN = goals.filter((g) => !g.own && g.scorer === r.id).length;
      const assistsN = passes.filter((p) => p.reg === r.id).length;
      const ownN = goals.filter((g) => g.own && g.scorer === r.id).length;
      run('UPDATE registrations SET present = ?, goals = ?, assists = ?, own_goals = ?, team_end = ? WHERE id = ?',
        presence[r.id] ? 1 : 0, goalsN, assistsN, ownN, switched[r.id] ? other(r.team) : null, r.id);
      if (!r.user_id) continue;
      if (!presence[r.id]) core.addIncident(m.id, r.user_id, 'absence', req.user.id);
      else core.removeIncident(m.id, r.user_id, 'absence', req.user.id);
    }
    const moved = t.all.filter((r) => switched[r.id]).map((r) => `${r.pseudo} (${r.team} → ${other(r.team)})`);
    req.log(`Feuille de match ${core.isPlayed(m) ? 'modifiée' : 'saisie'} : A ${sa} – ${sb} B (${presentA} contre ${presentB}${counted ? '' : ', non comptabilisé'})${moved.length ? ', changement d’équipe : ' + moved.join(', ') : ''}`);
  });

  let msg = `Feuille enregistrée : A ${sa} – ${sb} B.${passWarn}`;
  if (!counted) msg += ` Match à ${presentA} contre ${presentB} : il ne compte pas pour les stats ni le classement.`;
  const absents = t.all.filter((r) => !presence[r.id] && r.user_id).length;
  if (absents) msg += ` ${absents} absent${absents > 1 ? 's' : ''} non prévenu${absents > 1 ? 's' : ''} : priorité réduite.`;
  core.syncMatchBadges(m.id);
  if (counted && m.vote_status === 'none') msg += ' Étape suivante : choisis les candidats MVP.';
  backTo(res, req.back + (counted ? '#vote' : '#feuille'), msg);
});

// ---------- Votes MVP ----------
router.post('/matchs/:id/candidats', loadMatch, (req, res) => {
  const m = req.match;
  if (m.vote_status !== 'none') return backTo(res, req.back + '#vote', 'Le vote a déjà été ouvert : candidats figés.', true);
  const participants = new Set(core.teams(m.id).all.filter((r) => r.present && r.user_id).map((r) => r.user_id));
  const pick = (k) => list(req.body[k]).map((x) => parseInt(x, 10)).filter((x) => participants.has(x));
  const lists = { mvp: [...new Set(pick('mvp'))], dmvp: [...new Set(pick('dmvp'))] };
  const need = Math.min(4, participants.size);
  for (const k of ['mvp', 'dmvp']) {
    if (lists[k].length !== need) {
      return backTo(res, req.back + '#vote', `Sélectionne exactement ${need} candidats pour ${k === 'mvp' ? 'le MVP' : 'le MVP défensif'}.`, true);
    }
  }
  tx(() => {
    run('DELETE FROM mvp_candidates WHERE match_id = ?', m.id);
    for (const k of ['mvp', 'dmvp']) lists[k].forEach((id) => run('INSERT INTO mvp_candidates(match_id, category, user_id) VALUES(?,?,?)', m.id, k, id));
  });
  const names = (ids) => ids.map((id) => core.userName(id).pseudo).join(', ');
  req.log(`Candidats MVP : ${names(lists.mvp)} · MVP défensif : ${names(lists.dmvp)}`);
  backTo(res, req.back + '#vote', 'Candidats enregistrés.');
});

router.post('/matchs/:id/vote', loadMatch, (req, res) => {
  const m = req.match;
  const action = req.body.action;
  if (action === 'open') {
    if (!core.isPlayed(m)) return backTo(res, req.back + '#vote', 'Saisis d’abord la feuille de match.', true);
    if (!m.counted) return backTo(res, req.back + '#vote', 'Ce match n’est pas comptabilisé (pas 11 contre 11) : pas de vote MVP.', true);
    const c = get('SELECT COUNT(*) AS n FROM mvp_candidates WHERE match_id = ?', m.id).n;
    if (!c) return backTo(res, req.back + '#vote', 'Choisis d’abord les candidats.', true);
    run(`UPDATE matches SET vote_status = 'open' WHERE id = ? AND vote_status = 'none'`, m.id);
    req.log('Vote MVP ouvert');
    return backTo(res, req.back + '#vote', 'Vote ouvert. Copie le lien et partage-le sur Discord.');
  }
  if (action === 'close') {
    tx(() => {
      run(`UPDATE matches SET vote_status = 'closed' WHERE id = ?`, m.id);
      // Désigne automatiquement le gagnant s'il n'y a pas d'égalité.
      for (const k of ['mvp', 'dmvp']) {
        const r = core.voteResults(m.id, k);
        if (r.length && (r.length === 1 || r[0].votes > r[1].votes)) {
          run(`UPDATE matches SET ${k === 'mvp' ? 'mvp_id' : 'dmvp_id'} = ? WHERE id = ?`, r[0].user_id, m.id);
        }
      }
    });
    core.syncMatchBadges(m.id);
    const fresh = get('SELECT mvp_id, dmvp_id FROM matches WHERE id = ?', m.id);
    const tie = !fresh.mvp_id || !fresh.dmvp_id;
    req.log(`Vote MVP clos${fresh.mvp_id ? ' — MVP : ' + core.userName(fresh.mvp_id).pseudo : ''}${fresh.dmvp_id ? ' — MVP déf. : ' + core.userName(fresh.dmvp_id).pseudo : ''}${tie ? ' — égalité à départager' : ''}`);
    return backTo(res, req.back + '#vote', tie ? 'Vote clos. Égalité : départage les candidats ci-dessous.' : 'Vote clos, MVP désignés.');
  }
  if (action === 'override') {
    // Correction d'un match passé : l'organisateur fixe directement les MVP (ou les retire), quel que soit le vote.
    if (!core.isPlayed(m) || !m.counted) return backTo(res, req.back + '#vote', 'Pas de MVP pour un match non joué ou non comptabilisé.', true);
    if (m.vote_status === 'open') return backTo(res, req.back + '#vote', 'Clôture d’abord le vote en cours.', true);
    const eligible = new Set(all('SELECT user_id FROM registrations WHERE match_id = ? AND present = 1 AND user_id IS NOT NULL AND team IS NOT NULL', m.id).map((x) => x.user_id));
    const pick = {};
    for (const k of ['mvp', 'dmvp']) {
      const v = String(req.body[k] || '');
      pick[k] = v ? parseInt(v, 10) : null;
      if (pick[k] && !eligible.has(pick[k])) return backTo(res, req.back + '#vote', 'Le MVP doit être un membre présent sur la feuille de match.', true);
    }
    const before = [m.mvp_id, m.dmvp_id].filter(Boolean);
    run('UPDATE matches SET mvp_id = ?, dmvp_id = ? WHERE id = ?', pick.mvp, pick.dmvp, m.id);
    core.syncMatchBadges(m.id);
    for (const id of before) core.syncBadges(id);
    const name = (id) => (id ? core.userName(id).pseudo : 'aucun');
    req.log(`MVP corrigés par un organisateur — MVP : ${name(pick.mvp)}, MVP déf. : ${name(pick.dmvp)}`);
    return backTo(res, req.back + '#vote', 'MVP mis à jour.');
  }
  if (action === 'tiebreak') {
    if (m.vote_status !== 'closed') return res.redirect(req.back);
    for (const k of ['mvp', 'dmvp']) {
      const field = k === 'mvp' ? 'mvp_id' : 'dmvp_id';
      const pickId = parseInt(req.body[k], 10);
      if (m[field] || !pickId) continue;
      const r = core.voteResults(m.id, k);
      const max = r.length ? r[0].votes : 0;
      if (r.some((x) => x.user_id === pickId && x.votes === max)) {
        run(`UPDATE matches SET ${field} = ? WHERE id = ?`, pickId, m.id);
        req.log(`Égalité ${k === 'mvp' ? 'MVP' : 'MVP défensif'} tranchée : ${core.userName(pickId).pseudo}`);
      }
    }
    core.syncMatchBadges(m.id);
    return backTo(res, req.back + '#vote', 'Égalité tranchée.');
  }
  res.redirect(req.back);
});

// ---------- Membres ----------
router.get('/membres', (req, res) => {
  const season = core.currentSeason();
  const q = String(req.query.q || '').trim().toLowerCase();
  let members = all(
    `SELECT u.id, u.name, u.pseudo, u.email, u.role, u.active, u.created_at, u.positions, u.penalty_left,
       ${season ? '(SELECT 1 FROM season_members sm WHERE sm.user_id = u.id AND sm.season_id = ?)' : 'NULL'} AS in_season,
       (SELECT COUNT(*) FROM incidents i WHERE i.user_id = u.id AND i.type = 'absence') AS absences,
       (SELECT COUNT(*) FROM incidents i WHERE i.user_id = u.id AND i.type = 'late_withdrawal') AS lates
     FROM users u ORDER BY u.active DESC, u.pseudo COLLATE NOCASE`,
    ...(season ? [season.id] : [])
  );
  if (q) members = members.filter((u) => [u.name, u.pseudo, u.email].some((x) => x.toLowerCase().includes(q)));
  if (req.query.filtre === 'penalites') members = members.filter((u) => u.penalty_left > 0 || u.absences || u.lates);
  if (req.query.filtre === 'hors-saison') members = members.filter((u) => u.active && !u.in_season);
  res.render('admin/members', {
    title: 'Membres', members, season, q, filtre: req.query.filtre || '',
    pendingCount: season ? get(`SELECT COUNT(*) AS n FROM users u WHERE u.active = 1 AND u.id NOT IN (SELECT user_id FROM season_members WHERE season_id = ?)`, season.id).n : 0,
    resetLink: req.query.lien || null, resetFor: req.query.pour || null, isNew: req.query.nouveau === '1',
  });
});

function loadUserParam(req, res, next) {
  req.target = get('SELECT * FROM users WHERE id = ?', parseInt(req.params.id, 10));
  if (!req.target) return backTo(res, '/orga/membres', 'Membre introuvable.', true);
  next();
}

// Création d'un compte par un organisateur : mot de passe aléatoire que personne ne connaît, puis lien de
// réinitialisation à envoyer au joueur. Sans e-mail, on met une adresse provisoire prenom.matchday@gmail.fr
// que le joueur pourra remplacer depuis son compte (ses stats suivent le compte, pas l'e-mail).
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PSEUDO_RE = /^[\p{L}\p{N}_.\- ]{2,24}$/u;
const pseudoKey = (p) => p.trim().toLocaleLowerCase('fr');
const mailSlug = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '') || 'joueur';

router.post('/membres/nouveau', (req, res) => {
  const back = '/orga/membres#nouveau';
  const pseudo = String(req.body.pseudo || '').trim().replace(/\s+/g, ' ');
  const name = String(req.body.name || '').trim() || pseudo;
  let email = String(req.body.email || '').trim().toLowerCase();
  if (!PSEUDO_RE.test(pseudo)) return backTo(res, back, 'Le pseudo doit faire 2 à 24 caractères (lettres, chiffres, espace, _ . -).', true);
  if (name.length < 2 || name.length > 60) return backTo(res, back, 'Le nom doit faire 2 à 60 caractères.', true);
  if (email && !EMAIL_RE.test(email)) return backTo(res, back, 'Adresse e-mail invalide (laisse vide pour une adresse provisoire).', true);
  if (get('SELECT 1 FROM users WHERE pseudo_key = ?', pseudoKey(pseudo))) return backTo(res, back, `Le pseudo « ${pseudo} » est déjà pris.`, true);
  if (email && get('SELECT 1 FROM users WHERE email = ?', email)) return backTo(res, back, 'Un compte existe déjà avec cet e-mail.', true);
  if (!email) {
    const base = mailSlug(pseudo);
    email = `${base}.matchday@gmail.fr`;
    for (let i = 2; get('SELECT 1 FROM users WHERE email = ?', email); i++) email = `${base}${i}.matchday@gmail.fr`;
  }
  const season = core.currentSeason();
  const addToSeason = season && req.body.season === '1';
  const token = auth.token(32);
  tx(() => {
    const r = run('INSERT INTO users(name, pseudo, pseudo_key, email, password_hash, role, created_at) VALUES(?,?,?,?,?,?,?)',
      name, pseudo, pseudoKey(pseudo), email, auth.hashPassword(auth.token(18)), 'player', Date.now());
    const id = Number(r.lastInsertRowid);
    if (addToSeason) run('INSERT OR IGNORE INTO season_members(season_id, user_id, joined_at) VALUES(?,?,?)', season.id, id, Date.now());
    run('INSERT INTO password_resets(token, user_id, expires_at) VALUES(?,?,?)', token, id, Date.now() + 24 * 3600000);
    audit(req.user.id, null, `Compte créé pour ${pseudo} (${email})${addToSeason ? ', inscrit à la saison ' + season.name : ''}`);
  });
  res.redirect(`/orga/membres?lien=${enc(`${res.locals.baseUrl}/reinitialiser/${token}`)}&pour=${enc(pseudo)}&nouveau=1`);
});

// Modifier le pseudo, le nom ou l'e-mail d'un membre (y compris le sien). Les stats, badges et votes sont liés
// au compte (user_id), pas au pseudo : un renommage ne perd rien, la fiche joueur suit sous sa nouvelle adresse.
router.post('/membres/:id/modifier', loadUserParam, (req, res) => {
  const u = req.target;
  const back = `/orga/membres?q=${enc(String(req.body.q || ''))}#membre-${u.id}`;
  const pseudo = String(req.body.pseudo || '').trim().replace(/\s+/g, ' ');
  const name = String(req.body.name || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  if (!PSEUDO_RE.test(pseudo)) return backTo(res, back, 'Le pseudo doit faire 2 à 24 caractères (lettres, chiffres, espace, _ . -).', true);
  if (name.length < 2 || name.length > 60) return backTo(res, back, 'Le nom doit faire 2 à 60 caractères.', true);
  if (!EMAIL_RE.test(email)) return backTo(res, back, 'Adresse e-mail invalide.', true);
  if (get('SELECT 1 FROM users WHERE pseudo_key = ? AND id <> ?', pseudoKey(pseudo), u.id)) return backTo(res, back, `Le pseudo « ${pseudo} » est déjà pris.`, true);
  if (get('SELECT 1 FROM users WHERE email = ? AND id <> ?', email, u.id)) return backTo(res, back, 'Un autre compte utilise déjà cet e-mail.', true);
  const changes = [];
  if (pseudo !== u.pseudo) changes.push(`pseudo « ${u.pseudo} » → « ${pseudo} »`);
  if (name !== u.name) changes.push(`nom « ${u.name} » → « ${name} »`);
  if (email !== u.email) changes.push(`e-mail ${u.email} → ${email}`);
  if (!changes.length) return backTo(res, back, 'Aucun changement.');
  run('UPDATE users SET pseudo = ?, pseudo_key = ?, name = ?, email = ? WHERE id = ?', pseudo, pseudoKey(pseudo), name, email, u.id);
  audit(req.user.id, null, `Compte de ${u.pseudo} modifié : ${changes.join(', ')}`);
  backTo(res, `/orga/membres?q=${enc(pseudo)}#membre-${u.id}`, `Compte de ${pseudo} mis à jour.`);
});

router.post('/membres/:id/role', loadUserParam, (req, res) => {
  const u = req.target;
  if (u.role === 'organizer') {
    const n = get(`SELECT COUNT(*) AS n FROM users WHERE role = 'organizer' AND active = 1`).n;
    if (n <= 1) return backTo(res, '/orga/membres', 'Il doit rester au moins un organisateur.', true);
    run(`UPDATE users SET role = 'player' WHERE id = ?`, u.id);
    audit(req.user.id, null, `${u.pseudo} n’est plus organisateur`);
    return backTo(res, '/orga/membres', `${u.pseudo} n’est plus organisateur.`);
  }
  run(`UPDATE users SET role = 'organizer' WHERE id = ?`, u.id);
  audit(req.user.id, null, `${u.pseudo} nommé organisateur`);
  backTo(res, '/orga/membres', `${u.pseudo} est maintenant organisateur.`);
});

router.post('/membres/:id/actif', loadUserParam, (req, res) => {
  const u = req.target;
  if (u.id === req.user.id) return backTo(res, '/orga/membres', 'Tu ne peux pas désactiver ton propre compte.', true);
  if (u.active) {
    tx(() => {
      run('UPDATE users SET active = 0 WHERE id = ?', u.id);
      run('DELETE FROM sessions WHERE user_id = ?', u.id);
      // Retire ses inscriptions aux matchs à venir ; ses stats passées sont conservées.
      run(`DELETE FROM registrations WHERE user_id = ? AND match_id IN (SELECT id FROM matches WHERE score_a IS NULL)`, u.id);
      audit(req.user.id, null, `Compte de ${u.pseudo} désactivé`);
    });
    return backTo(res, '/orga/membres', `Compte de ${u.pseudo} désactivé (stats conservées).`);
  }
  run('UPDATE users SET active = 1 WHERE id = ?', u.id);
  audit(req.user.id, null, `Compte de ${u.pseudo} réactivé`);
  backTo(res, '/orga/membres', `Compte de ${u.pseudo} réactivé.`);
});

// Inscription groupée à la saison en cours (cases cochées dans la liste « Hors saison »).
router.post('/membres/saison-groupe', (req, res) => {
  const s = core.currentSeason();
  const back = '/orga/membres?filtre=hors-saison';
  if (!s) return backTo(res, back, 'Aucune saison en cours.', true);
  const ids = list(req.body.user_ids).map((x) => parseInt(x, 10)).filter(Boolean);
  if (!ids.length) return backTo(res, back, 'Coche au moins un membre.', true);
  const names = [];
  tx(() => {
    for (const id of ids) {
      const u = get('SELECT id, pseudo FROM users WHERE id = ? AND active = 1', id);
      if (!u) continue;
      const r = run('INSERT OR IGNORE INTO season_members(season_id, user_id, joined_at) VALUES(?,?,?)', s.id, u.id, Date.now());
      if (Number(r.changes)) names.push(u.pseudo);
    }
    if (names.length) audit(req.user.id, null, `Inscrits à la saison ${s.name} : ${names.join(', ')}`);
  });
  backTo(res, back, `${names.length} membre${names.length > 1 ? 's' : ''} inscrit${names.length > 1 ? 's' : ''} à la saison.`);
});

router.post('/membres/:id/saison', loadUserParam, (req, res) => {
  const s = core.currentSeason();
  const back = '/orga/membres' + (req.body.filtre ? '?filtre=' + enc(req.body.filtre) : '');
  if (!s) return backTo(res, back, 'Aucune saison en cours.', true);
  if (req.body.action === 'remove') {
    tx(() => {
      run('DELETE FROM season_members WHERE season_id = ? AND user_id = ?', s.id, req.target.id);
      // Retire aussi ses inscriptions aux matchs à venir de la saison ; ses stats passées restent.
      run(`DELETE FROM registrations WHERE user_id = ? AND match_id IN (SELECT id FROM matches WHERE season_id = ? AND score_a IS NULL)`, req.target.id, s.id);
      audit(req.user.id, null, `${req.target.pseudo} retiré de la saison ${s.name}`);
    });
    return backTo(res, back, `${req.target.pseudo} retiré de la saison.`);
  }
  if (!req.target.active) return backTo(res, back, 'Ce compte est désactivé.', true);
  run('INSERT OR IGNORE INTO season_members(season_id, user_id, joined_at) VALUES(?,?,?)', s.id, req.target.id, Date.now());
  audit(req.user.id, null, `${req.target.pseudo} inscrit à la saison ${s.name}`);
  backTo(res, back, `${req.target.pseudo} inscrit à la saison.`);
});

router.post('/membres/:id/penalite', loadUserParam, (req, res) => {
  run('UPDATE users SET penalty_left = 0 WHERE id = ?', req.target.id);
  audit(req.user.id, null, `Pénalité de ${req.target.pseudo} remise à zéro`);
  backTo(res, '/orga/membres', `Pénalité de ${req.target.pseudo} remise à zéro.`);
});

router.post('/membres/:id/lien-mdp', loadUserParam, (req, res) => {
  const t = auth.token(32);
  run('INSERT INTO password_resets(token, user_id, expires_at) VALUES(?,?,?)', t, req.target.id, Date.now() + 24 * 3600000);
  audit(req.user.id, null, `Lien de mot de passe généré pour ${req.target.pseudo}`);
  res.redirect(`/orga/membres?lien=${enc(`${res.locals.baseUrl}/reinitialiser/${t}`)}&pour=${enc(req.target.pseudo)}`);
});

// ---------- Stades ----------
router.get('/stades', (req, res) => {
  const rows = all(`SELECT s.*, (SELECT COUNT(*) FROM matches m WHERE m.stadium_id = s.id) AS nb FROM stadiums s ORDER BY s.active DESC, s.name COLLATE NOCASE`);
  res.render('admin/stadiums', { title: 'Stades', rows });
});

function readStadium(body) {
  return {
    name: String(body.name || '').trim().slice(0, 80),
    address: String(body.address || '').trim().slice(0, 200),
    notes: String(body.notes || '').trim().slice(0, 500),
  };
}
router.post('/stades', (req, res) => {
  const s = readStadium(req.body);
  if (s.name.length < 2) return backTo(res, '/orga/stades', 'Indique le nom du stade.', true);
  run('INSERT INTO stadiums(name, address, notes, created_at) VALUES(?,?,?,?)', s.name, s.address, s.notes, Date.now());
  audit(req.user.id, null, `Stade ajouté : ${s.name}`);
  backTo(res, '/orga/stades', `Stade « ${s.name} » ajouté.`);
});
router.post('/stades/:id', (req, res) => {
  const cur = get('SELECT * FROM stadiums WHERE id = ?', parseInt(req.params.id, 10));
  if (!cur) return res.redirect('/orga/stades');
  if (req.body.action === 'toggle') {
    run('UPDATE stadiums SET active = ? WHERE id = ?', cur.active ? 0 : 1, cur.id);
    audit(req.user.id, null, `Stade ${cur.active ? 'archivé' : 'réactivé'} : ${cur.name}`);
    return backTo(res, '/orga/stades', `Stade ${cur.active ? 'archivé' : 'réactivé'}.`);
  }
  const s = readStadium(req.body);
  if (s.name.length < 2) return backTo(res, '/orga/stades', 'Indique le nom du stade.', true);
  tx(() => {
    run('UPDATE stadiums SET name = ?, address = ?, notes = ? WHERE id = ?', s.name, s.address, s.notes, cur.id);
    run('UPDATE matches SET location = ? WHERE stadium_id = ?', s.name, cur.id);
  });
  audit(req.user.id, null, `Stade modifié : ${s.name}`);
  backTo(res, '/orga/stades', 'Stade modifié.');
});

// ---------- Saisons et réglages ----------
router.get('/saisons', (req, res) => {
  const seasons = all(
    `SELECT s.*, (SELECT COUNT(*) FROM matches m WHERE m.season_id = s.id) AS nb_matches,
       (SELECT COUNT(*) FROM season_members sm WHERE sm.season_id = s.id) AS nb_members
     FROM seasons s ORDER BY s.is_current DESC, s.start_date DESC`
  );
  res.render('admin/seasons', {
    title: 'Saisons', seasons, current: core.currentSeason(),
    settings: { ppm: core.ppmThreshold(), absence: core.penaltyAbsence(), late: core.penaltyLate(), cutoff: core.lateCutoffHour() },
  });
});

router.post('/saisons', (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 60);
  const start = String(req.body.start_date || '');
  const end = String(req.body.end_date || '');
  if (!name || !DATE_RE.test(start) || !DATE_RE.test(end) || end < start) {
    return backTo(res, '/orga/saisons', 'Nom ou dates invalides (la fin doit suivre le début).', true);
  }
  const prev = core.currentSeason() || get('SELECT * FROM seasons ORDER BY start_date DESC, id DESC LIMIT 1');
  let carried = 0;
  tx(() => {
    // Une seule saison en cours : la précédente est archivée.
    run('UPDATE seasons SET is_current = 0 WHERE is_current = 1');
    setImmediate(core.syncAllBadges);
    const r = run('INSERT INTO seasons(name, start_date, end_date, is_current, created_at) VALUES(?,?,?,1,?)', name, start, end, Date.now());
    // Option : réinscrire d'office les joueurs (comptes actifs) de la saison précédente.
    if (req.body.carry_over === '1' && prev) {
      carried = Number(run(
        `INSERT OR IGNORE INTO season_members(season_id, user_id, joined_at)
         SELECT ?, sm.user_id, ? FROM season_members sm JOIN users u ON u.id = sm.user_id WHERE sm.season_id = ? AND u.active = 1`,
        Number(r.lastInsertRowid), Date.now(), prev.id
      ).changes);
    }
    audit(req.user.id, null, `Saison « ${name} » créée${prev && prev.is_current ? ', « ' + prev.name + ' » terminée' : ''}${carried ? ', ' + carried + ' joueurs réinscrits' : ''}`);
  });
  backTo(res, '/orga/saisons', `Saison « ${name} » créée. Le classement repart de zéro.${carried ? ' ' + carried + ' joueurs de la saison précédente réinscrits.' : ' Inscris les joueurs depuis l’onglet Membres.'}`);
});

router.post('/saisons/:id/modifier', (req, res) => {
  const s = core.getSeason(parseInt(req.params.id, 10));
  const name = String(req.body.name || '').trim().slice(0, 60);
  const start = String(req.body.start_date || '');
  const end = String(req.body.end_date || '');
  if (!s || !name || !DATE_RE.test(start) || !DATE_RE.test(end) || end < start) return backTo(res, '/orga/saisons', 'Données invalides.', true);
  run('UPDATE seasons SET name = ?, start_date = ?, end_date = ? WHERE id = ?', name, start, end, s.id);
  audit(req.user.id, null, `Saison modifiée : ${name}`);
  backTo(res, '/orga/saisons', 'Saison modifiée.');
});

router.post('/saisons/:id/terminer', (req, res) => {
  const s = core.getSeason(parseInt(req.params.id, 10));
  if (!s) return res.redirect('/orga/saisons');
  run('UPDATE seasons SET is_current = 0 WHERE id = ?', s.id);
  core.syncAllBadges(); // trophées de fin de saison
  audit(req.user.id, null, `Saison « ${s.name} » terminée`);
  res.redirect(`/saisons/${s.id}/bilan?ok=${enc('Saison terminée. Voici son bilan, à partager sur Discord.')}`);
});

router.post('/reglages', (req, res) => {
  const vals = {
    ppm_threshold: parseInt(req.body.ppm_threshold, 10),
    penalty_absence: parseInt(req.body.penalty_absence, 10),
    penalty_late: parseInt(req.body.penalty_late, 10),
    late_cutoff_hour: parseInt(req.body.late_cutoff_hour, 10),
  };
  const okRange = (v, a, b) => Number.isInteger(v) && v >= a && v <= b;
  if (!okRange(vals.ppm_threshold, 0, 50) || !okRange(vals.penalty_absence, 0, 20) || !okRange(vals.penalty_late, 0, 20) || !okRange(vals.late_cutoff_hour, 0, 23)) {
    return backTo(res, '/orga/saisons#reglages', 'Valeurs invalides.', true);
  }
  for (const [k, v] of Object.entries(vals)) setSetting(k, v);
  audit(req.user.id, null, `Réglages : seuil pts/match ${vals.ppm_threshold}, pénalité absence ${vals.penalty_absence}, désistement tardif ${vals.penalty_late}, désistement possible jusqu’à ${vals.late_cutoff_hour}h le jour J`);
  backTo(res, '/orga/saisons#reglages', 'Réglages enregistrés.');
});

// ---------- Journal ----------
router.get('/journal', (req, res) => {
  const matchId = parseInt(req.query.match, 10) || null;
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const per = 100;
  const rows = all(
    `SELECT a.*, u.pseudo AS actor, m.date AS m_date, m.time AS m_time FROM audit a
     LEFT JOIN users u ON u.id = a.actor_id LEFT JOIN matches m ON m.id = a.match_id
     ${matchId ? 'WHERE a.match_id = ?' : ''} ORDER BY a.id DESC LIMIT ? OFFSET ?`,
    ...(matchId ? [matchId] : []), per + 1, (page - 1) * per
  );
  res.render('admin/journal', { title: 'Journal', rows: rows.slice(0, per), more: rows.length > per, page, matchId });
});

module.exports = router;
