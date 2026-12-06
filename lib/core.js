// Logique métier : saisons, inscriptions, pénalités, états des matchs, points, stats, badges et trophées.
const { get, all, run, tx, getSetting, audit } = require('../db');

const MAX_PLAYERS = 22;
const TEAM_SIZE = 11;
const POINTS = { win: 1, goal: 2, assist: 1, mvp: 3, dmvp: 3 };
const POSITIONS = [
  { key: 'G', label: 'Gardien' },
  { key: 'D', label: 'Défense' },
  { key: 'M', label: 'Milieu' },
  { key: 'A', label: 'Attaque' },
];

// Schémas proposés dans l'outil de composition (gardien + lignes, de la défense à l'attaque).
const FORMATIONS = ['4-4-2', '4-3-3', '4-2-3-1', '3-5-2', '3-4-3', '5-3-2', '4-5-1'];
// « libre » : chaque joueur est placé où l'on veut sur le terrain (coordonnées pos_x / pos_y en %).
const FREE = 'libre';
const isFormation = (f) => FORMATIONS.includes(f) || f === FREE;

// ---------- Réglages ----------
const intSetting = (k, d) => { const v = parseInt(getSetting(k, String(d)), 10); return Number.isFinite(v) ? v : d; };
const ppmThreshold = () => intSetting('ppm_threshold', 3);
const penaltyAbsence = () => intSetting('penalty_absence', 2);
const penaltyLate = () => intSetting('penalty_late', 1);
const lateCutoffHour = () => intSetting('late_cutoff_hour', 8);

// ---------- Saisons ----------
const currentSeason = () => get('SELECT * FROM seasons WHERE is_current = 1 ORDER BY id DESC LIMIT 1');
const getSeason = (id) => get('SELECT * FROM seasons WHERE id = ?', id);
const allSeasons = () => all('SELECT * FROM seasons ORDER BY is_current DESC, start_date DESC, id DESC');
function isSeasonMember(seasonId, userId) {
  if (!seasonId || !userId) return false;
  return !!get('SELECT 1 FROM season_members WHERE season_id = ? AND user_id = ?', seasonId, userId);
}

// ---------- Stades ----------
const stadiums = (activeOnly) => all(`SELECT * FROM stadiums ${activeOnly ? 'WHERE active = 1' : ''} ORDER BY active DESC, name COLLATE NOCASE`);
const mapsUrl = (q) => (q ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q) : null);
function matchPlace(m) {
  const s = m.stadium_id ? get('SELECT * FROM stadiums WHERE id = ?', m.stadium_id) : null;
  if (!s) return { name: m.location, address: '', notes: '', maps: mapsUrl(m.location) };
  return { name: s.name, address: s.address, notes: s.notes, maps: mapsUrl(s.address ? `${s.name}, ${s.address}` : s.name) };
}

// ---------- Inscriptions ----------
const REG_SELECT = `SELECT r.*, COALESCE(u.pseudo, r.guest_name) AS pseudo, u.name, u.active, u.positions,
  CASE WHEN r.user_id IS NULL THEN 1 ELSE 0 END AS is_guest
  FROM registrations r LEFT JOIN users u ON u.id = r.user_id`;

// Ordre : ajouts prioritaires de l'orga, puis inscrits sans pénalité, puis heure d'inscription serveur.
function registrations(matchId) {
  const rows = all(`${REG_SELECT} WHERE r.match_id = ? ORDER BY r.priority DESC, r.penalized ASC, r.registered_at ASC, r.id ASC`, matchId);
  rows.forEach((r, i) => { r.position = i + 1; });
  return {
    all: rows,
    retained: rows.slice(0, MAX_PLAYERS),
    waitlist: rows.slice(MAX_PLAYERS).map((r, i) => ({ ...r, waitPos: i + 1 })),
  };
}

const isPlayed = (m) => m.score_a !== null && m.score_a !== undefined && m.score_b !== null && m.score_b !== undefined;
// Match terminé par un organisateur (bouton « Terminer le match »), feuille saisie ou non.
const isEnded = (m) => !!m.ended_at || isPlayed(m);
function winnerTeam(m) {
  if (!isPlayed(m)) return null;
  if (m.score_a > m.score_b) return 'A';
  if (m.score_b > m.score_a) return 'B';
  return 'N';
}

function matchState(m, regs) {
  const count = regs ? regs.retained.length : 0;
  if (m.cancelled) return { key: 'cancelled', label: 'Annulé' };
  if (isPlayed(m)) return m.counted ? { key: 'played', label: 'Terminé' } : { key: 'friendly', label: 'Terminé · non comptabilisé' };
  if (m.ended_at) return { key: 'ended', label: 'Terminé · résultat à venir' };
  if (m.teams_published) return { key: 'teams', label: 'Équipes publiées' };
  if (m.reg_closed) return { key: 'closed', label: 'Inscriptions closes' };
  if (m.opens_at && m.opens_at > Date.now()) return { key: 'soon', label: 'Ouverture prochaine' };
  if (count >= MAX_PLAYERS) return { key: 'full', label: 'Complet — liste d’attente' };
  return { key: 'open', label: 'Inscriptions ouvertes', left: MAX_PLAYERS - count };
}

const registrationOpen = (m) => !m.cancelled && !m.reg_closed && !isEnded(m) && !(m.opens_at && m.opens_at > Date.now());

// Heure limite du désistement tardif : le jour du match à l'heure réglée (au plus tard au coup d'envoi).
function withdrawCutoff(m) {
  const [y, mo, d] = m.date.split('-').map(Number);
  const [hh, mm] = m.time.split(':').map(Number);
  const kickoff = new Date(y, mo - 1, d, hh, mm).getTime();
  const cutoff = new Date(y, mo - 1, d, lateCutoffHour(), 0).getTime();
  return Math.min(kickoff, cutoff);
}
// Retourne { ok, late } : late = désistement après clôture (pénalisé si le joueur était retenu).
function withdrawRule(m) {
  if (m.cancelled || isEnded(m)) return { ok: false };
  if (!m.reg_closed) return { ok: true, late: false };
  return Date.now() < withdrawCutoff(m) ? { ok: true, late: true } : { ok: false };
}

// ---------- Pénalités ----------
// Enregistre un incident (absence non prévenue, désistement tardif) et la perte de priorité associée.
function addIncident(matchId, userId, type, actorId) {
  return tx(() => {
    const penalty = type === 'absence' ? penaltyAbsence() : penaltyLate();
    const r = run('INSERT OR IGNORE INTO incidents(match_id, user_id, type, penalty, created_at) VALUES(?,?,?,?,?)', matchId, userId, type, penalty, Date.now());
    if (!Number(r.changes)) return false;
    run('UPDATE users SET penalty_left = penalty_left + ? WHERE id = ?', penalty, userId);
    const u = userName(userId);
    audit(actorId, matchId, `${type === 'absence' ? 'Absence non prévenue' : 'Désistement tardif'} : ${u ? u.pseudo : '?'} (priorité réduite sur ${penalty} inscription${penalty > 1 ? 's' : ''})`);
    return true;
  });
}
function removeIncident(matchId, userId, type, actorId) {
  return tx(() => {
    const inc = get('SELECT * FROM incidents WHERE match_id = ? AND user_id = ? AND type = ?', matchId, userId, type);
    if (!inc) return false;
    run('DELETE FROM incidents WHERE id = ?', inc.id);
    run('UPDATE users SET penalty_left = MAX(0, penalty_left - ?) WHERE id = ?', inc.penalty, userId);
    const u = userName(userId);
    audit(actorId, matchId, `Absence annulée : ${u ? u.pseudo : '?'} (pénalité retirée)`);
    return true;
  });
}
// Inscription d'un joueur : consomme une inscription pénalisée s'il en reste.
function registerPlayer(matchId, userId) {
  return tx(() => {
    if (get('SELECT 1 FROM registrations WHERE match_id = ? AND user_id = ?', matchId, userId)) return false;
    const u = get('SELECT penalty_left FROM users WHERE id = ?', userId);
    const penalized = u && u.penalty_left > 0 ? 1 : 0;
    run('INSERT INTO registrations(match_id, user_id, registered_at, penalized) VALUES(?,?,?,?)', matchId, userId, Date.now(), penalized);
    if (penalized) run('UPDATE users SET penalty_left = penalty_left - 1 WHERE id = ?', userId);
    return true;
  });
}

// ---------- Équipes ----------
function teams(matchId) {
  const rows = all(`${REG_SELECT} WHERE r.match_id = ? AND r.team IS NOT NULL ORDER BY r.slot IS NULL, r.slot, pseudo COLLATE NOCASE`, matchId);
  const pick = (k) => rows.filter((r) => r.team === k);
  const gk = (k) => pick(k).filter((r) => r.gk_order).sort((a, b) => a.gk_order - b.gk_order);
  return { A: pick('A'), B: pick('B'), all: rows, gk: { A: gk('A'), B: gk('B') } };
}

// Postes d'un schéma : slot 0 = gardien, puis défense → attaque. x/y en % d'un terrain vertical (attaque en haut).
function formationSlots(f) {
  const lines = (FORMATIONS.includes(f) ? f : '4-4-2').split('-').map(Number);
  const out = [{ slot: 0, type: 'G', x: 50, y: 90 }];
  let s = 1;
  lines.forEach((n, j) => {
    const y = 73 - j * (58 / (lines.length - 1));
    const type = j === 0 ? 'D' : j === lines.length - 1 ? 'A' : 'M';
    for (let i = 0; i < n; i++) out.push({ slot: s++, type, x: 12 + (76 * (i + 0.5)) / n, y });
  });
  return out;
}

// Place les joueurs d'une équipe sur les postes d'un schéma selon leurs postes préférés.
// Renvoie Map(reg_id → slot) ; au-delà de 11 joueurs, les suivants restent sur le banc (absents de la map).
function autoSlots(players, formation) {
  const slots = formationSlots(formation);
  const res = new Map();
  const left = players.slice();
  const take = (pred) => {
    let best = -1;
    left.forEach((p, i) => { if (pred(p) && (best < 0 || (p.positions || '').length < (left[best].positions || '').length)) best = i; });
    return best < 0 ? null : left.splice(best, 1)[0];
  };
  const order = ['G', 'A', 'D', 'M'];
  for (const type of order) {
    for (const s of slots.filter((x) => x.type === type)) {
      const p = take((q) => (q.positions || '').includes(type));
      if (p) res.set(p.id, s.slot);
    }
  }
  for (const s of slots) {
    if ([...res.values()].includes(s.slot)) continue;
    const p = left.shift();
    if (p) res.set(p.id, s.slot);
  }
  return res;
}

// Joueurs à placer dans les équipes : retenus + toute personne déjà dans une équipe (remplaçants).
function pickList(regs) {
  const seen = new Set();
  const out = [];
  for (const r of [...regs.retained, ...regs.all.filter((x) => x.team)]) {
    if (!seen.has(r.id)) { seen.add(r.id); out.push(r); }
  }
  return out;
}

// Buts d'un match, un par ligne (ordre des minutes si elles sont saisies, sinon ordre de saisie).
// team = équipe créditée ; scorer_team = équipe de l'auteur (l'équipe adverse pour un CSC).
function goalEvents(matchId) {
  return all(
    `SELECT g.*, COALESCE(su.pseudo, s.guest_name) AS scorer, s.user_id AS scorer_uid, s.team AS scorer_team,
       CASE WHEN s.id IS NOT NULL AND s.user_id IS NULL THEN 1 ELSE 0 END AS scorer_guest,
       COALESCE(au.pseudo, a.guest_name) AS assister, a.user_id AS assist_uid,
       CASE WHEN a.id IS NOT NULL AND a.user_id IS NULL THEN 1 ELSE 0 END AS assist_guest
     FROM goals g
     LEFT JOIN registrations s ON s.id = g.scorer_reg LEFT JOIN users su ON su.id = s.user_id
     LEFT JOIN registrations a ON a.id = g.assist_reg LEFT JOIN users au ON au.id = a.user_id
     WHERE g.match_id = ? ORDER BY g.minute IS NULL, g.minute, g.id`, matchId
  );
}

function candidates(matchId, category) {
  return all(
    `SELECT c.user_id, u.pseudo, u.name, u.positions, r.team FROM mvp_candidates c JOIN users u ON u.id = c.user_id
     LEFT JOIN registrations r ON r.match_id = c.match_id AND r.user_id = c.user_id
     WHERE c.match_id = ? AND c.category = ? ORDER BY u.pseudo COLLATE NOCASE`,
    matchId, category
  );
}
function voteResults(matchId, category) {
  return all(
    `SELECT c.user_id, u.pseudo, (SELECT COUNT(*) FROM votes v WHERE v.match_id = c.match_id AND v.category = c.category AND v.candidate_id = c.user_id) AS votes
     FROM mvp_candidates c JOIN users u ON u.id = c.user_id WHERE c.match_id = ? AND c.category = ?
     ORDER BY votes DESC, u.pseudo COLLATE NOCASE`,
    matchId, category
  );
}
const voterCount = (matchId, category) => get('SELECT COUNT(*) AS n FROM votes WHERE match_id = ? AND category = ?', matchId, category).n;
const userName = (id) => (id ? get('SELECT id, pseudo, name FROM users WHERE id = ?', id) : null);

// ---------- Statistiques ----------
// Seuls comptent les matchs comptabilisés (11 contre 11) et les joueurs présents.
const COUNTED = 'm.counted = 1 AND r.present = 1 AND r.team IS NOT NULL';
const STAT_SELECT = `
  COUNT(r.id) AS played,
  COALESCE(SUM(CASE WHEN (r.team = 'A' AND m.score_a > m.score_b) OR (r.team = 'B' AND m.score_b > m.score_a) THEN 1 ELSE 0 END), 0) AS wins,
  COALESCE(SUM(CASE WHEN m.score_a = m.score_b THEN 1 ELSE 0 END), 0) AS draws,
  COALESCE(SUM(r.goals), 0) AS goals,
  COALESCE(SUM(r.assists), 0) AS assists,
  COALESCE(SUM(r.own_goals), 0) AS own_goals,
  COALESCE(SUM(CASE WHEN m.mvp_id = r.user_id THEN 1 ELSE 0 END), 0) AS mvp,
  COALESCE(SUM(CASE WHEN m.dmvp_id = r.user_id THEN 1 ELSE 0 END), 0) AS dmvp,
  COALESCE(SUM(CASE WHEN (r.team = 'A' AND m.score_b = 0) OR (r.team = 'B' AND m.score_a = 0) THEN 1 ELSE 0 END), 0) AS cleansheets`;

function finalize(s) {
  s.losses = s.played - s.wins - s.draws;
  s.points = s.wins * POINTS.win + s.goals * POINTS.goal + s.assists * POINTS.assist + s.mvp * POINTS.mvp + s.dmvp * POINTS.dmvp;
  s.ppm = s.played ? s.points / s.played : 0;
  return s;
}

function standings(seasonId) {
  const rows = all(
    `SELECT u.id, u.pseudo, u.name, u.active, ${STAT_SELECT}
     FROM season_members sm JOIN users u ON u.id = sm.user_id
     LEFT JOIN registrations r ON r.user_id = u.id AND r.team IS NOT NULL AND r.present = 1
       AND r.match_id IN (SELECT id FROM matches WHERE season_id = ? AND counted = 1)
     LEFT JOIN matches m ON m.id = r.match_id
     WHERE sm.season_id = ?
     GROUP BY u.id`,
    seasonId, seasonId
  ).map(finalize);
  // Départage à points égaux : points par match, puis buts, puis victoires. Si tout est égal, même rang
  // (r.tied = true, affiché « 01= ») ; le pseudo ne sert qu'à l'ordre d'affichage.
  const tie = (a, b) => b.points - a.points || b.ppm - a.ppm || b.goals - a.goals || b.wins - a.wins;
  rows.sort((a, b) => tie(a, b) || a.pseudo.localeCompare(b.pseudo, 'fr'));
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    r.rank = prev && tie(prev, r) === 0 ? prev.rank : i + 1;
  });
  rows.forEach((r, i) => { r.tied = (i > 0 && rows[i - 1].rank === r.rank) || (i < rows.length - 1 && rows[i + 1].rank === r.rank); });
  return rows;
}

function playerStats(userId, seasonId) {
  const row = get(
    `SELECT ${STAT_SELECT} FROM registrations r JOIN matches m ON m.id = r.match_id
     WHERE r.user_id = ? AND ${COUNTED} ${seasonId ? 'AND m.season_id = ?' : ''}`,
    ...(seasonId ? [userId, seasonId] : [userId])
  );
  return finalize(row);
}

// Historique d'un joueur (matchs où il était dans une équipe), du plus récent au plus ancien.
function playerHistory(userId, seasonId) {
  return all(
    `SELECT m.*, r.team, r.goals, r.assists, r.present, s.name AS season_name FROM registrations r
     JOIN matches m ON m.id = r.match_id JOIN seasons s ON s.id = m.season_id
     WHERE r.user_id = ? AND r.team IS NOT NULL AND m.cancelled = 0 ${seasonId ? 'AND m.season_id = ?' : ''}
     ORDER BY m.date DESC, m.time DESC`,
    ...(seasonId ? [userId, seasonId] : [userId])
  ).map((m) => {
    const w = winnerTeam(m);
    m.result = !w ? null : w === 'N' ? 'N' : w === m.team ? 'V' : 'D';
    m.countsForStats = !!(m.counted && m.present);
    m.points = m.countsForStats
      ? (m.result === 'V' ? POINTS.win : 0) + m.goals * POINTS.goal + m.assists * POINTS.assist +
        (m.mvp_id === userId ? POINTS.mvp : 0) + (m.dmvp_id === userId ? POINTS.dmvp : 0)
      : null;
    return m;
  });
}

// Séries de victoires sur les matchs comptabilisés (history : du plus récent au plus ancien).
function streaks(history) {
  const games = history.filter((m) => m.countsForStats).slice().reverse();
  let best = 0, cur = 0;
  for (const g of games) { cur = g.result === 'V' ? cur + 1 : 0; best = Math.max(best, cur); }
  return { best, current: cur };
}

// Meilleurs duos passeur → buteur (matchs comptabilisés, membres uniquement).
function duos({ seasonId, userId, limit = 5 } = {}) {
  const where = ['m.counted = 1', 'g.own_goal = 0', 's.user_id IS NOT NULL', 'a.user_id IS NOT NULL'];
  const params = [];
  if (seasonId) { where.push('m.season_id = ?'); params.push(seasonId); }
  if (userId) { where.push('(s.user_id = ? OR a.user_id = ?)'); params.push(userId, userId); }
  return all(
    `SELECT a.user_id AS passer_id, ap.pseudo AS passer, s.user_id AS scorer_id, sp.pseudo AS scorer, COUNT(*) AS n
     FROM goals g JOIN matches m ON m.id = g.match_id
     JOIN registrations s ON s.id = g.scorer_reg JOIN users sp ON sp.id = s.user_id
     JOIN registrations a ON a.id = g.assist_reg JOIN users ap ON ap.id = a.user_id
     WHERE ${where.join(' AND ')} GROUP BY a.user_id, s.user_id ORDER BY n DESC, sp.pseudo LIMIT ?`,
    ...params, limit
  );
}

// Bilan d'un joueur face à un autre (adversaires) et avec lui (coéquipiers).
function headToHead(userA, userB) {
  const rows = all(
    `SELECT m.score_a, m.score_b, ra.team AS ta, rb.team AS tb FROM matches m
     JOIN registrations ra ON ra.match_id = m.id AND ra.user_id = ? AND ra.present = 1 AND ra.team IS NOT NULL
     JOIN registrations rb ON rb.match_id = m.id AND rb.user_id = ? AND rb.present = 1 AND rb.team IS NOT NULL
     WHERE m.counted = 1`, userA, userB
  );
  const res = { against: { played: 0, w: 0, d: 0, l: 0 }, with: { played: 0, w: 0, d: 0, l: 0 } };
  for (const r of rows) {
    const bucket = r.ta === r.tb ? res.with : res.against;
    const w = winnerTeam(r);
    bucket.played++;
    if (w === 'N') bucket.d++; else if (w === r.ta) bucket.w++; else bucket.l++;
  }
  return res;
}

// Résumé d'un match joué : buteurs, passeurs, CSC, MVP.
function matchSummary(m) {
  const t = teams(m.id);
  const events = goalEvents(m.id);
  return {
    teams: t,
    events,
    goalsBy: { A: events.filter((e) => e.team === 'A'), B: events.filter((e) => e.team === 'B') },
    guestStats: events.some((e) => !e.own_goal && (e.scorer_guest || e.assist_guest)),
    absents: t.all.filter((r) => !r.present),
    format: { A: t.A.filter((r) => r.present).length, B: t.B.filter((r) => r.present).length },
    mvp: userName(m.mvp_id),
    dmvp: userName(m.dmvp_id),
    winner: winnerTeam(m),
  };
}

// ---------- Badges ----------
// Succès : chaque badge a une condition ; il est débloqué (et daté) dès qu'elle est remplie.
const BADGE_GROUPS = ['Matchs', 'Buts', 'Passes', 'Exploits', 'MVP', 'Séries', 'Saison'];
// Chaque badge : catégorie (forme du cadre : attaque, defense, leadership, assiduite), rareté (bronze, argent,
// or, platine), et au centre un grand chiffre (num) ou une icône au trait fin (icon). Voir lib/badge.js.
const BADGES = [
  { key: 'm1', group: 'Matchs', cat: 'assiduite', tier: 'bronze', icon: 'calendar', label: 'Premier match', desc: 'Jouer son premier match comptabilisé.', test: (c) => c.played >= 1 },
  { key: 'm10', group: 'Matchs', cat: 'assiduite', tier: 'bronze', num: 10, unit: 'matchs', label: '10 matchs', desc: 'Jouer 10 matchs comptabilisés.', test: (c) => c.played >= 10, prog: (c) => [c.played, 10] },
  { key: 'm25', group: 'Matchs', cat: 'assiduite', tier: 'argent', num: 25, unit: 'matchs', label: '25 matchs', desc: 'Jouer 25 matchs comptabilisés.', test: (c) => c.played >= 25, prog: (c) => [c.played, 25] },
  { key: 'm50', group: 'Matchs', cat: 'assiduite', tier: 'or', num: 50, unit: 'matchs', label: '50 matchs', desc: 'Jouer 50 matchs comptabilisés.', test: (c) => c.played >= 50, prog: (c) => [c.played, 50] },
  { key: 'm100', group: 'Matchs', cat: 'assiduite', tier: 'platine', num: 100, unit: 'matchs', label: '100 matchs', desc: 'Jouer 100 matchs comptabilisés.', test: (c) => c.played >= 100, prog: (c) => [c.played, 100] },
  { key: 'g1', group: 'Buts', cat: 'attaque', tier: 'bronze', icon: 'ball', label: 'Premier but', desc: 'Marquer son premier but.', test: (c) => c.goals >= 1 },
  { key: 'g10', group: 'Buts', cat: 'attaque', tier: 'argent', num: 10, unit: 'buts', label: '10 buts', desc: 'Marquer 10 buts au total.', test: (c) => c.goals >= 10, prog: (c) => [c.goals, 10] },
  { key: 'g25', group: 'Buts', cat: 'attaque', tier: 'or', num: 25, unit: 'buts', label: '25 buts', desc: 'Marquer 25 buts au total.', test: (c) => c.goals >= 25, prog: (c) => [c.goals, 25] },
  { key: 'g50', group: 'Buts', cat: 'attaque', tier: 'platine', num: 50, unit: 'buts', label: '50 buts', desc: 'Marquer 50 buts au total.', test: (c) => c.goals >= 50, prog: (c) => [c.goals, 50] },
  { key: 'a1', group: 'Passes', cat: 'attaque', tier: 'bronze', icon: 'assist', label: 'Première passe décisive', desc: 'Délivrer sa première passe décisive.', test: (c) => c.assists >= 1 },
  { key: 'a10', group: 'Passes', cat: 'attaque', tier: 'argent', num: 10, unit: 'passes', label: '10 passes décisives', desc: 'Délivrer 10 passes décisives au total.', test: (c) => c.assists >= 10, prog: (c) => [c.assists, 10] },
  { key: 'a25', group: 'Passes', cat: 'attaque', tier: 'or', num: 25, unit: 'passes', label: '25 passes décisives', desc: 'Délivrer 25 passes décisives au total.', test: (c) => c.assists >= 25, prog: (c) => [c.assists, 25] },
  { key: 'brace', group: 'Exploits', cat: 'attaque', tier: 'bronze', num: 2, label: 'Doublé', desc: 'Marquer 2 buts dans un même match.', test: (c, x) => x.maxGoals >= 2 },
  { key: 'hat', group: 'Exploits', cat: 'attaque', tier: 'argent', num: 3, label: 'Triplé', desc: 'Marquer 3 buts dans un même match.', test: (c, x) => x.maxGoals >= 3 },
  { key: 'poker', group: 'Exploits', cat: 'attaque', tier: 'or', num: 4, label: 'Quadruplé', desc: 'Marquer 4 buts ou plus dans un même match.', test: (c, x) => x.maxGoals >= 4 },
  { key: 'a3m', group: 'Exploits', cat: 'attaque', tier: 'argent', num: 3, label: 'Triple passeur', desc: 'Délivrer 3 passes décisives dans un même match.', test: (c, x) => x.maxAssists >= 3 },
  { key: 'both', group: 'Exploits', cat: 'attaque', tier: 'bronze', icon: 'bolt', label: 'Buteur et passeur', desc: 'Marquer et faire une passe décisive dans un même match.', test: (c, x) => x.both },
  { key: 'mvp1', group: 'MVP', cat: 'leadership', tier: 'argent', icon: 'trophy', label: 'Premier MVP', desc: 'Être élu MVP d’un match.', test: (c) => c.mvp >= 1 },
  { key: 'mvp5', group: 'MVP', cat: 'leadership', tier: 'or', num: 5, unit: 'MVP', label: '5 fois MVP', desc: 'Être élu MVP 5 fois.', test: (c) => c.mvp >= 5, prog: (c) => [c.mvp, 5] },
  { key: 'mvp10', group: 'MVP', cat: 'leadership', tier: 'platine', num: 10, unit: 'MVP', label: '10 fois MVP', desc: 'Être élu MVP 10 fois.', test: (c) => c.mvp >= 10, prog: (c) => [c.mvp, 10] },
  { key: 'd1', group: 'MVP', cat: 'defense', tier: 'argent', icon: 'shield', label: 'Premier MVP défensif', desc: 'Être élu MVP défensif d’un match.', test: (c) => c.dmvp >= 1 },
  { key: 'd5', group: 'MVP', cat: 'defense', tier: 'or', num: 5, unit: 'MVP déf.', label: '5 fois MVP défensif', desc: 'Être élu MVP défensif 5 fois.', test: (c) => c.dmvp >= 5, prog: (c) => [c.dmvp, 5] },
  { key: 'double', group: 'MVP', cat: 'leadership', tier: 'platine', icon: 'star', label: 'Homme du match', desc: 'Être élu MVP et MVP défensif du même match.', test: (c, x) => x.doubleMvp },
  { key: 's3', group: 'Séries', cat: 'assiduite', tier: 'argent', num: 3, unit: 'victoires', label: '3 victoires d’affilée', desc: 'Gagner 3 matchs de suite.', test: (c, x) => x.bestStreak >= 3, prog: (c, x) => [x.bestStreak, 3] },
  { key: 's5', group: 'Séries', cat: 'assiduite', tier: 'or', num: 5, unit: 'victoires', label: '5 victoires d’affilée', desc: 'Gagner 5 matchs de suite.', test: (c, x) => x.bestStreak >= 5, prog: (c, x) => [x.bestStreak, 5] },
  { key: 'cs5', group: 'Séries', cat: 'defense', tier: 'argent', num: 5, unit: 'matchs', label: '5 matchs sans encaisser', desc: 'Être dans l’équipe qui n’encaisse aucun but, 5 fois.', test: (c) => c.cleansheets >= 5, prog: (c) => [c.cleansheets, 5] },
  { key: 'champ', group: 'Saison', cat: 'leadership', tier: 'platine', icon: 'crown', label: 'Champion de saison', desc: 'Finir 1er du classement d’une saison.', test: (c, x) => x.titles >= 1 },
  { key: 'troph', group: 'Saison', cat: 'leadership', tier: 'or', icon: 'medal', label: 'Trophée de fin de saison', desc: 'Remporter un trophée de fin de saison (buteur, passeur, MVP…).', test: (c, x) => x.trophies >= 1 },
];
const BADGE_BY_KEY = Object.fromEntries(BADGES.map((b) => [b.key, b]));

// Calcule l'état de chaque badge pour un joueur (sans rien enregistrer).
function computeBadges(userId) {
  const career = playerStats(userId, null);
  const history = playerHistory(userId);
  const trophies = trophiesOf(userId);
  const best = get(
    `SELECT MAX(r.goals) AS g, MAX(r.assists) AS a, MAX(CASE WHEN r.goals > 0 AND r.assists > 0 THEN 1 ELSE 0 END) AS both
     FROM registrations r JOIN matches m ON m.id = r.match_id WHERE r.user_id = ? AND ${COUNTED}`, userId
  );
  const doubleMvp = !!get('SELECT 1 FROM matches WHERE counted = 1 AND mvp_id = ? AND dmvp_id = ?', userId, userId);
  const extra = {
    maxGoals: best.g || 0, maxAssists: best.a || 0, both: !!best.both, doubleMvp,
    bestStreak: streaks(history).best, titles: trophies.filter((t) => t.key === 'champion').length, trophies: trophies.length,
  };
  return BADGES.map((b) => {
    const earned = !!b.test(career, extra);
    return { ...b, earned, prog: !earned && b.prog ? b.prog(career, extra) : null };
  });
}

// Enregistre les badges nouvellement débloqués (avec leur date) et retire ceux qui ne sont plus mérités
// (feuille de match corrigée, match supprimé…). Renvoie la liste complète avec earned_at.
function syncBadges(userId) {
  const list = computeBadges(userId);
  const stored = new Map(all('SELECT key, earned_at FROM user_badges WHERE user_id = ?', userId).map((r) => [r.key, r.earned_at]));
  const now = Date.now();
  tx(() => {
    for (const b of list) {
      if (b.earned && !stored.has(b.key)) { run('INSERT OR IGNORE INTO user_badges(user_id, key, earned_at, seen) VALUES(?,?,?,0)', userId, b.key, now); stored.set(b.key, now); }
      if (!b.earned && stored.has(b.key)) { run('DELETE FROM user_badges WHERE user_id = ? AND key = ?', userId, b.key); stored.delete(b.key); }
    }
    for (const k of stored.keys()) if (!BADGE_BY_KEY[k]) run('DELETE FROM user_badges WHERE user_id = ? AND key = ?', userId, k);
  });
  return list.map((b) => ({ ...b, earned_at: stored.get(b.key) || null }));
}

// Après une feuille de match, un vote ou une fin de saison : met à jour les badges des joueurs concernés.
function syncMatchBadges(matchId) {
  for (const r of all('SELECT DISTINCT user_id FROM registrations WHERE match_id = ? AND user_id IS NOT NULL', matchId)) syncBadges(r.user_id);
}
function syncAllBadges() {
  for (const u of all('SELECT id FROM users')) syncBadges(u.id);
}

// Badges débloqués que le joueur n'a pas encore vus (modale de déblocage), du plus ancien au plus récent.
function unseenBadges(userId) {
  return all('SELECT key, earned_at FROM user_badges WHERE user_id = ? AND seen = 0 ORDER BY earned_at, key', userId)
    .filter((r) => BADGE_BY_KEY[r.key])
    .map((r) => ({ ...BADGE_BY_KEY[r.key], earned: true, earned_at: r.earned_at }));
}
function markBadgesSeen(userId, keys) {
  for (const k of keys) run('UPDATE user_badges SET seen = 1 WHERE user_id = ? AND key = ?', userId, k);
}

// Nombre de joueurs ayant chaque badge (pour la rareté).
function badgeCounts() {
  return Object.fromEntries(all('SELECT b.key, COUNT(*) AS n FROM user_badges b JOIN users u ON u.id = b.user_id WHERE u.active = 1 GROUP BY b.key').map((r) => [r.key, r.n]));
}

// Badges mis en avant à côté du pseudo (fiche joueur, Mon compte) : ceux choisis par le joueur,
// sinon ses 3 badges les plus rares.
function featuredBadges(user, list) {
  const earned = list.filter((b) => b.earned);
  const chosen = String(user.featured_badges || '').split(',').filter(Boolean);
  const picked = chosen.map((k) => earned.find((b) => b.key === k)).filter(Boolean);
  if (picked.length || chosen.includes('none')) return picked.slice(0, 3);
  const counts = badgeCounts();
  return earned.slice().sort((a, b) => (counts[a.key] || 0) - (counts[b.key] || 0) || BADGES.indexOf(b) - BADGES.indexOf(a)).slice(0, 3);
}

// Catalogue des badges (espace orga) : condition et détenteurs.
function badgeCatalog() {
  const holders = all(
    `SELECT b.key, b.earned_at, u.pseudo FROM user_badges b JOIN users u ON u.id = b.user_id WHERE u.active = 1 ORDER BY b.earned_at DESC`
  );
  const active = get('SELECT COUNT(*) AS n FROM users WHERE active = 1').n;
  return BADGE_GROUPS.map((g) => ({
    group: g,
    badges: BADGES.filter((b) => b.group === g).map((b) => ({ ...b, holders: holders.filter((h) => h.key === b.key) })),
  })).filter((g) => g.badges.length).map((g) => ({ ...g, active }));
}

// ---------- Bilan de saison et trophées ----------
const TROPHIES = [
  { key: 'champion', label: 'Champion', stat: 'points', unit: 'pts' },
  { key: 'scorer', label: 'Meilleur buteur', stat: 'goals', unit: 'buts' },
  { key: 'assister', label: 'Meilleur passeur', stat: 'assists', unit: 'passes' },
  { key: 'mvp', label: 'Le plus de MVP', stat: 'mvp', unit: 'MVP' },
  { key: 'dmvp', label: 'Le plus de MVP défensifs', stat: 'dmvp', unit: 'MVP déf.' },
  { key: 'regular', label: 'Le plus régulier', stat: 'played', unit: 'matchs' },
  { key: 'ppm', label: 'Meilleure moyenne', stat: 'ppm', unit: 'pts/match', minPlayed: true },
];
const TROPHY_MARKS = { champion: 'Nº1', scorer: 'B', assister: 'P', mvp: 'MVP', dmvp: 'DEF', regular: 'J', ppm: 'Ø' };
TROPHIES.forEach((t) => { t.mark = TROPHY_MARKS[t.key]; });

function seasonReview(seasonId) {
  const season = getSeason(seasonId);
  if (!season) return null;
  const rows = standings(seasonId).filter((r) => r.played > 0);
  const threshold = ppmThreshold();
  const trophies = TROPHIES.map((t) => {
    const pool = t.minPlayed ? rows.filter((r) => r.played >= threshold) : rows;
    const best = pool.reduce((mx, r) => Math.max(mx, r[t.stat]), 0);
    const winners = best > 0 ? pool.filter((r) => r[t.stat] === best) : [];
    return { ...t, value: best, winners };
  });
  const matches = all('SELECT * FROM matches WHERE season_id = ? AND cancelled = 0 ORDER BY date, time', seasonId);
  const counted = matches.filter((m) => m.counted);
  const totalGoals = counted.reduce((s, m) => s + m.score_a + m.score_b, 0);
  const biggest = counted.slice().sort((a, b) => Math.abs(b.score_a - b.score_b) - Math.abs(a.score_a - a.score_b))[0] || null;
  const wildest = counted.slice().sort((a, b) => (b.score_a + b.score_b) - (a.score_a + a.score_b))[0] || null;
  // Meilleure série de victoires de la saison.
  let streak = { best: 0, players: [] };
  for (const r of rows) {
    const s = streaks(playerHistory(r.id, seasonId)).best;
    if (s > streak.best) streak = { best: s, players: [r] };
    else if (s === streak.best && s > 0) streak.players.push(r);
  }
  return {
    season, rows, trophies, threshold,
    podium: rows.slice(0, 3),
    totals: {
      played: counted.length,
      friendly: matches.filter((m) => isPlayed(m) && !m.counted).length,
      cancelled: get('SELECT COUNT(*) AS n FROM matches WHERE season_id = ? AND cancelled = 1', seasonId).n,
      goals: totalGoals,
      avg: counted.length ? totalGoals / counted.length : 0,
      players: rows.length,
    },
    biggest, wildest, streak,
    duos: duos({ seasonId, limit: 3 }),
  };
}

// Trophées gagnés par un joueur sur les saisons terminées.
function trophiesOf(userId) {
  const out = [];
  for (const s of all('SELECT id FROM seasons WHERE is_current = 0 ORDER BY start_date DESC')) {
    const rv = seasonReview(s.id);
    for (const t of rv.trophies) if (t.winners.some((w) => w.id === userId)) out.push({ ...t, season: rv.season });
  }
  return out;
}

module.exports = {
  MAX_PLAYERS, TEAM_SIZE, POINTS, POSITIONS, TROPHIES, FORMATIONS, FREE, isFormation, formationSlots, autoSlots, pickList,
  ppmThreshold, penaltyAbsence, penaltyLate, lateCutoffHour,
  currentSeason, getSeason, allSeasons, isSeasonMember,
  stadiums, matchPlace, mapsUrl,
  registrations, isPlayed, isEnded, winnerTeam, matchState, registrationOpen, withdrawCutoff, withdrawRule,
  addIncident, removeIncident, registerPlayer,
  BADGES, BADGE_GROUPS, unseenBadges, markBadgesSeen, computeBadges, syncBadges, syncMatchBadges, syncAllBadges, featuredBadges, badgeCatalog, badgeCounts,
  teams, goalEvents, candidates, voteResults, voterCount, userName,
  standings, playerStats, playerHistory, streaks, duos, headToHead, matchSummary, seasonReview, trophiesOf,
};
