// Base de données SQLite (module intégré à Node 22) : schéma, migrations et petits utilitaires.
const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'asso.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  pseudo TEXT NOT NULL,
  pseudo_key TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'player',
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  csrf TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS password_resets (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  expires_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS seasons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  is_current INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS season_members (
  season_id INTEGER NOT NULL REFERENCES seasons(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (season_id, user_id)
);
CREATE TABLE IF NOT EXISTS stadiums (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  season_id INTEGER NOT NULL REFERENCES seasons(id),
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  location TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  slug TEXT NOT NULL UNIQUE,
  opens_at INTEGER,
  reg_closed INTEGER NOT NULL DEFAULT 0,
  teams_published INTEGER NOT NULL DEFAULT 0,
  score_a INTEGER,
  score_b INTEGER,
  vote_slug TEXT NOT NULL UNIQUE,
  vote_status TEXT NOT NULL DEFAULT 'none',
  mvp_id INTEGER REFERENCES users(id),
  dmvp_id INTEGER REFERENCES users(id),
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS registrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id),
  guest_name TEXT,
  registered_at INTEGER NOT NULL,
  priority INTEGER NOT NULL DEFAULT 0,
  penalized INTEGER NOT NULL DEFAULT 0,
  replacement INTEGER NOT NULL DEFAULT 0,
  team TEXT,
  present INTEGER NOT NULL DEFAULT 1,
  gk_order INTEGER,
  goals INTEGER NOT NULL DEFAULT 0,
  assists INTEGER NOT NULL DEFAULT 0,
  UNIQUE (match_id, user_id)
);
CREATE TABLE IF NOT EXISTS goals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  team TEXT NOT NULL,
  scorer_reg INTEGER REFERENCES registrations(id) ON DELETE SET NULL,
  assist_reg INTEGER REFERENCES registrations(id) ON DELETE SET NULL,
  own_goal INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS mvp_candidates (
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  PRIMARY KEY (match_id, category, user_id)
);
CREATE TABLE IF NOT EXISTS votes (
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  voter_id INTEGER NOT NULL REFERENCES users(id),
  candidate_id INTEGER NOT NULL REFERENCES users(id),
  voted_at INTEGER NOT NULL,
  PRIMARY KEY (match_id, category, voter_id)
);
CREATE TABLE IF NOT EXISTS incidents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  type TEXT NOT NULL,
  penalty INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE (match_id, user_id, type)
);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER REFERENCES users(id),
  match_id INTEGER,
  action TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

// ---------- Migrations des bases créées avec la première version ----------
const columns = (table) => db.prepare(`PRAGMA table_info(${table})`).all();
const hasColumn = (table, col) => columns(table).some((c) => c.name === col);
function addColumn(table, col, def) {
  if (!hasColumn(table, col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}

addColumn('users', 'positions', "TEXT NOT NULL DEFAULT ''");
addColumn('users', 'penalty_left', 'INTEGER NOT NULL DEFAULT 0');
addColumn('matches', 'stadium_id', 'INTEGER REFERENCES stadiums(id)');
addColumn('matches', 'cancelled', 'INTEGER NOT NULL DEFAULT 0');
addColumn('matches', 'cancel_reason', "TEXT NOT NULL DEFAULT ''");
addColumn('matches', 'counted', 'INTEGER');

// La v1 imposait un compte pour chaque inscription : on reconstruit la table pour accepter les invités.
if (columns('registrations').find((c) => c.name === 'user_id').notnull) {
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN');
  db.exec(`
    CREATE TABLE registrations_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      user_id INTEGER REFERENCES users(id),
      guest_name TEXT,
      registered_at INTEGER NOT NULL,
      priority INTEGER NOT NULL DEFAULT 0,
      penalized INTEGER NOT NULL DEFAULT 0,
      replacement INTEGER NOT NULL DEFAULT 0,
      team TEXT,
      present INTEGER NOT NULL DEFAULT 1,
      gk_order INTEGER,
      goals INTEGER NOT NULL DEFAULT 0,
      assists INTEGER NOT NULL DEFAULT 0,
      UNIQUE (match_id, user_id)
    );
    INSERT INTO registrations_new (id, match_id, user_id, registered_at, priority, team, goals, assists)
      SELECT id, match_id, user_id, registered_at, priority, team, goals, assists FROM registrations;
    DROP TABLE registrations;
    ALTER TABLE registrations_new RENAME TO registrations;
  `);
  db.exec('COMMIT');
  db.exec('PRAGMA foreign_keys = ON');
}
// Outil de composition : poste occupé sur le terrain et schéma tactique de chaque équipe.
addColumn('registrations', 'slot', 'INTEGER');
addColumn('registrations', 'pos_x', 'REAL');
// Succès débloqués (badges) et badges mis en avant par le joueur.
db.exec(`CREATE TABLE IF NOT EXISTS user_badges (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  earned_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, key)
)`);
addColumn('users', 'featured_badges', "TEXT NOT NULL DEFAULT ''");
// Badge déjà présenté au joueur (modale de déblocage). Les badges existants sont considérés comme vus.
addColumn('user_badges', 'seen', 'INTEGER NOT NULL DEFAULT 1');
// Fin de match déclarée par un organisateur (ouvre la feuille de match et le vote MVP).
addColumn('matches', 'ended_at', 'INTEGER');
db.exec('UPDATE matches SET ended_at = created_at WHERE ended_at IS NULL AND score_a IS NOT NULL AND score_b IS NOT NULL');
addColumn('registrations', 'pos_y', 'REAL');
addColumn('matches', 'formation_a', "TEXT NOT NULL DEFAULT '4-4-2'");
addColumn('matches', 'formation_b', "TEXT NOT NULL DEFAULT '4-4-2'");
// Buts : une ligne par but. team = équipe créditée au score (CSC compris), scorer_reg = auteur (obligatoire,
// y compris pour un CSC ; inscription plutôt qu'utilisateur pour couvrir les invités), assist_reg = passeur
// (toujours vide pour un CSC), own_goal = contre son camp, minute facultative.
addColumn('goals', 'minute', 'INTEGER');
// Les CSC enregistrés avant cette version n'ont pas d'auteur : il reste vide, à renseigner par un organisateur.
db.exec('UPDATE goals SET assist_reg = NULL WHERE own_goal = 1 AND assist_reg IS NOT NULL');
// Compteur informatif de CSC par joueur et par match (n'entre dans aucun calcul).
addColumn('registrations', 'own_goals', 'INTEGER NOT NULL DEFAULT 0');
// Passes décisives : une ligne par passe, saisies comme les buts mais sans lien avec un but précis
// (on ne retient jamais qui a fait la passe à qui). reg_id = passeur (inscription, pour couvrir les invités).
if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'assists'").get()) {
  db.exec(`CREATE TABLE assists (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    team TEXT NOT NULL,
    reg_id INTEGER REFERENCES registrations(id) ON DELETE SET NULL,
    minute INTEGER
  )`);
  // Reprise de l'existant : le compteur de passes de chaque inscription fait foi (il inclut les passes
  // importées sans but correspondant). Les liens passeur → but sont abandonnés.
  db.exec('BEGIN');
  const ins = db.prepare('INSERT INTO assists(match_id, team, reg_id) VALUES(?,?,?)');
  for (const r of db.prepare('SELECT id, match_id, team FROM registrations WHERE assists > 0 AND team IS NOT NULL').all()) {
    const n = db.prepare('SELECT assists FROM registrations WHERE id = ?').get(r.id).assists;
    for (let i = 0; i < n; i++) ins.run(r.match_id, r.team, r.id);
  }
  db.exec('UPDATE goals SET assist_reg = NULL');
  db.exec('COMMIT');
}
db.exec('CREATE INDEX IF NOT EXISTS idx_assists_match ON assists(match_id)');
// Changement d'équipe en cours de match (rééquilibrage) : team = équipe de départ (composition, format 11 contre 11),
// team_end = équipe de fin de match si le joueur a changé de camp (NULL sinon). La victoire suit l'équipe de fin ;
// chaque but et chaque passe garde l'équipe pour laquelle il a compté.
addColumn('registrations', 'team_end', 'TEXT');

// Les matchs joués avant la v2 comptent (pas de notion de présence à l'époque).
db.exec('UPDATE matches SET counted = 1 WHERE counted IS NULL AND score_a IS NOT NULL AND score_b IS NOT NULL');

db.exec(`
CREATE INDEX IF NOT EXISTS idx_reg_match ON registrations(match_id, priority, penalized, registered_at, id);
CREATE INDEX IF NOT EXISTS idx_reg_user ON registrations(user_id);
CREATE INDEX IF NOT EXISTS idx_matches_season ON matches(season_id, date);
CREATE INDEX IF NOT EXISTS idx_goals_match ON goals(match_id);
CREATE INDEX IF NOT EXISTS idx_audit_match ON audit(match_id, id);
`);

const get = (sql, ...p) => db.prepare(sql).get(...p);
const all = (sql, ...p) => db.prepare(sql).all(...p);
const run = (sql, ...p) => db.prepare(sql).run(...p);

// Exécute fn dans une transaction exclusive : garantit l'ordre « premier arrivé, premier servi ».
// Réentrante : un appel imbriqué s'exécute dans la transaction déjà ouverte.
let depth = 0;
function tx(fn) {
  if (depth > 0) return fn();
  db.exec('BEGIN IMMEDIATE');
  depth++;
  try {
    const r = fn();
    depth--;
    db.exec('COMMIT');
    return r;
  } catch (e) {
    depth--;
    db.exec('ROLLBACK');
    throw e;
  }
}

function getSetting(key, def) {
  const row = get('SELECT value FROM settings WHERE key = ?', key);
  return row ? row.value : def;
}
function setSetting(key, value) {
  run('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, String(value));
}

// Journal des actions (qui a fait quoi, quand).
function audit(actorId, matchId, action) {
  run('INSERT INTO audit(actor_id, match_id, action, created_at) VALUES(?,?,?,?)', actorId || null, matchId || null, action, Date.now());
}

module.exports = { db, get, all, run, tx, getSetting, setSetting, audit };
