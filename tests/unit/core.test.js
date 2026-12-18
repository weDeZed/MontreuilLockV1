// Règles du club (lib/core.js) : résultat, liste des inscrits, pénalités et points du classement.
const h = require('./helpers');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const core = require('../../lib/core');

after(h.cleanup);

test('barème des points', () => {
  assert.deepEqual(core.POINTS, { win: 1, goal: 2, assist: 1, mvp: 3, dmvp: 3 });
  assert.equal(core.MAX_PLAYERS, 22);
});

test('match joué et vainqueur', () => {
  assert.equal(core.isPlayed({ score_a: null, score_b: null }), false);
  assert.equal(core.isPlayed({ score_a: 0, score_b: 0 }), true);
  assert.equal(core.winnerTeam({ score_a: 3, score_b: 1 }), 'A');
  assert.equal(core.winnerTeam({ score_a: 0, score_b: 2 }), 'B');
  assert.equal(core.winnerTeam({ score_a: 2, score_b: 2 }), 'N');
  assert.equal(core.winnerTeam({ score_a: null, score_b: null }), null);
});

test('inscriptions : 22 retenus, puis liste d’attente dans l’ordre', () => {
  const season = h.createSeason('Inscriptions');
  const match = h.createMatch(season);
  const ids = Array.from({ length: 25 }, (_, i) => h.createUser(`Insc${i + 1}`));
  ids.forEach((id) => assert.equal(core.registerPlayer(match, id), true));
  assert.equal(core.registerPlayer(match, ids[0]), false, 'pas de double inscription');
  const regs = core.registrations(match);
  assert.equal(regs.retained.length, 22);
  assert.equal(regs.waitlist.length, 3);
  assert.deepEqual(regs.waitlist.map((r) => r.pseudo), ['Insc23', 'Insc24', 'Insc25']);
  assert.equal(regs.waitlist[0].waitPos, 1);
});

test('pénalité : inscrit en premier mais placé après les autres, et pénalité consommée', () => {
  const season = h.createSeason('Pénalités');
  const match = h.createMatch(season);
  const late = h.createUser('Retard', { penalty_left: 2 });
  const a = h.createUser('Ponctuel1');
  const b = h.createUser('Ponctuel2');
  core.registerPlayer(match, late);
  core.registerPlayer(match, a);
  core.registerPlayer(match, b);
  assert.deepEqual(core.registrations(match).all.map((r) => r.pseudo), ['Ponctuel1', 'Ponctuel2', 'Retard']);
  assert.equal(h.get('SELECT penalty_left FROM users WHERE id = ?', late).penalty_left, 1);
});

test('classement : victoire, buts, passes et MVP ; seuls les matchs comptabilisés comptent', () => {
  const season = h.createSeason('Classement');
  const buteur = h.createUser('Buteur');
  const adverse = h.createUser('Adverse');
  const absent = h.createUser('Absent');
  [buteur, adverse, absent].forEach((u) => h.addMember(season, u));
  const played = h.createMatch(season, { score_a: 2, score_b: 1, counted: 1, mvp_id: buteur });
  const notCounted = h.createMatch(season, { score_a: 9, score_b: 0, counted: 0 });
  const reg = 'INSERT INTO registrations(match_id, user_id, registered_at, team, present, goals, assists) VALUES(?,?,?,?,?,?,?)';
  h.run(reg, played, buteur, Date.now(), 'A', 1, 2, 1);
  h.run(reg, played, adverse, Date.now(), 'B', 1, 1, 0);
  h.run(reg, played, absent, Date.now(), 'A', 0, 0, 0);
  h.run(reg, notCounted, adverse, Date.now(), 'A', 1, 9, 0);

  const table = core.standings(season);
  const row = (id) => table.find((r) => r.id === id);
  // Buteur : 1 victoire + 2 buts ×2 + 1 passe + 1 MVP ×3 = 9
  assert.equal(row(buteur).points, 9);
  assert.equal(row(buteur).rank, 1);
  // Adverse : 1 but ×2 ; les 9 buts du match non comptabilisé sont ignorés
  assert.equal(row(adverse).points, 2);
  assert.equal(row(adverse).goals, 1);
  // Absent : inscrit mais pas présent → rien
  assert.equal(row(absent).points, 0);
  assert.equal(row(absent).played, 0);
});
