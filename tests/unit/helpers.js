// Outils communs aux tests unitaires.
// À importer EN PREMIER : place la base de données dans un dossier temporaire avant que db.js ne l'ouvre.
// (node --test lance chaque fichier dans son propre processus : chaque fichier a sa propre base vide.)
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.TZ = 'Europe/Paris';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'montreuil-lock-unit-'));

const { run, get } = require('../../db');

let n = 0;
const now = () => Date.now() + n++; // horodatages strictement croissants

function createUser(pseudo, extra = {}) {
  const r = run(
    'INSERT INTO users(name, pseudo, pseudo_key, email, password_hash, role, created_at, penalty_left) VALUES(?,?,?,?,?,?,?,?)',
    `Nom ${pseudo}`, pseudo, pseudo.toLowerCase(), `${pseudo.toLowerCase()}@test.local`, 'x:y', extra.role || 'player', now(), extra.penalty_left || 0
  );
  return Number(r.lastInsertRowid);
}
function createSeason(name = 'Saison test') {
  const r = run('INSERT INTO seasons(name, start_date, end_date, is_current, created_at) VALUES(?,?,?,1,?)', name, '2026-01-01', '2026-12-31', now());
  return Number(r.lastInsertRowid);
}
function createMatch(seasonId, extra = {}) {
  const id = now();
  const r = run(
    `INSERT INTO matches(season_id, date, time, location, slug, vote_slug, created_at, score_a, score_b, counted, mvp_id, dmvp_id)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
    seasonId, extra.date || '2026-06-06', '10:00', 'Stade', `m${id}`, `v${id}`, now(),
    extra.score_a ?? null, extra.score_b ?? null, extra.counted ?? null, extra.mvp_id ?? null, extra.dmvp_id ?? null
  );
  return Number(r.lastInsertRowid);
}
function addMember(seasonId, userId) {
  run('INSERT INTO season_members(season_id, user_id, joined_at) VALUES(?,?,?)', seasonId, userId, now());
}
function cleanup() {
  try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch (e) { /* Windows : base encore ouverte */ }
}

module.exports = { createUser, createSeason, createMatch, addMember, cleanup, run, get };
