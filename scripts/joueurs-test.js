// Ajoute (ou retire) des joueurs fictifs pour tester : comptes, inscription à la saison en cours
// et inscription au prochain match jusqu'à 22 retenus + 2 en liste d'attente.
//   node scripts/joueurs-test.js           → ajoute
//   node scripts/joueurs-test.js --retirer → supprime tous les joueurs de test (e-mails @test.local)
// Mot de passe des comptes de test : testtest
process.env.DATA_DIR = process.env.DATA_DIR || require('path').join(__dirname, '..', 'data');
const { get, all, run, tx } = require('../db');
const { hashPassword } = require('../lib/auth');

const NAMES = [
  ['Karim', 'D'], ['Moussa', 'DM'], ['Yanis', 'A'], ['Lucas', 'M'], ['Sofiane', 'MA'], ['Hugo', 'G'],
  ['Mehdi', 'D'], ['Théo', 'M'], ['Ibrahim', 'A'], ['Nathan', 'GD'], ['Bilal', 'DM'], ['Enzo', 'MA'],
  ['Samir', 'D'], ['Adam', 'M'], ['Kylian', 'A'], ['Rayane', 'D'], ['Mathis', 'M'], ['Ismaël', 'A'],
  ['Louis', 'DM'], ['Omar', 'G'], ['Jules', 'M'], ['Wassim', 'A'], ['Noah', 'D'], ['Amine', 'MA'],
];
const key = (p) => p.toLocaleLowerCase('fr');

if (process.argv.includes('--retirer')) {
  const ids = all(`SELECT id FROM users WHERE email LIKE '%@test.local'`).map((u) => u.id);
  tx(() => {
    for (const id of ids) {
      run('UPDATE goals SET scorer_reg = NULL WHERE scorer_reg IN (SELECT id FROM registrations WHERE user_id = ?)', id);
      run('UPDATE goals SET assist_reg = NULL WHERE assist_reg IN (SELECT id FROM registrations WHERE user_id = ?)', id);
      for (const t of ['registrations', 'season_members', 'sessions', 'password_resets', 'votes', 'mvp_candidates', 'incidents']) {
        try { run(`DELETE FROM ${t} WHERE user_id = ?`, id); } catch (e) { /* colonne absente */ }
      }
      try { run('DELETE FROM votes WHERE voter_id = ? OR candidate_id = ?', id, id); } catch (e) { /* idem */ }
      run('DELETE FROM users WHERE id = ?', id);
    }
  });
  console.log(`${ids.length} joueur(s) de test supprimé(s).`);
  process.exit(0);
}

const season = get('SELECT * FROM seasons WHERE is_current = 1');
const match = season && get(`SELECT * FROM matches WHERE season_id = ? AND score_a IS NULL AND cancelled = 0 AND date >= date('now','localtime') ORDER BY date, time LIMIT 1`, season.id);
const hash = hashPassword('testtest');
let created = 0, registered = 0;
tx(() => {
  NAMES.forEach(([pseudo, pos], i) => {
    const email = `${key(pseudo).normalize('NFD').replace(/[̀-ͯ]/g, '')}@test.local`;
    let u = get('SELECT id FROM users WHERE email = ?', email);
    if (!u) {
      if (get('SELECT 1 FROM users WHERE pseudo_key = ?', key(pseudo))) return;
      const r = run('INSERT INTO users(name, pseudo, pseudo_key, email, password_hash, role, positions, created_at) VALUES(?,?,?,?,?,?,?,?)',
        pseudo + ' Test', pseudo, key(pseudo), email, hash, 'player', pos, Date.now());
      u = { id: Number(r.lastInsertRowid) };
      created++;
    }
    if (season) run('INSERT OR IGNORE INTO season_members(season_id, user_id, joined_at) VALUES(?,?,?)', season.id, u.id, Date.now());
    if (match) {
      const n = get('SELECT COUNT(*) AS n FROM registrations WHERE match_id = ?', match.id).n;
      if (n < 24 && !get('SELECT 1 FROM registrations WHERE match_id = ? AND user_id = ?', match.id, u.id)) {
        run('INSERT INTO registrations(match_id, user_id, registered_at) VALUES(?,?,?)', match.id, u.id, Date.now() + i);
        registered++;
      }
    }
  });
});
console.log(`${created} compte(s) créé(s), inscrits à la saison${season ? ' « ' + season.name + ' »' : ' (aucune saison en cours)'}.`);
console.log(match ? `${registered} inscription(s) ajoutée(s) au match du ${match.date} (${get('SELECT COUNT(*) AS n FROM registrations WHERE match_id = ?', match.id).n} inscrits au total).` : 'Aucun match à venir : crée un match puis relance le script pour remplir les inscriptions.');
