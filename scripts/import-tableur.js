// Importe le tableur de suivi (onglet « Matchs ») : saison, comptes joueurs, matchs, équipes, buts, passes, MVP.
//   node scripts/import-tableur.js "<fichier.xlsx>" --essai           → simule et affiche le rapport, n'écrit rien
//   node scripts/import-tableur.js "<fichier.xlsx>"                   → importe pour de bon
// Options :
//   --saison "Saison 3"     nom de la saison à créer (ou à compléter si elle existe déjà)
//   --lier Juba=DeZed       rattache un prénom du tableur à un compte existant (répétable)
// Les comptes créés ont un e-mail provisoire prenom.matchday@gmail.fr et un mot de passe aléatoire :
// l'organisateur génère ensuite un lien de réinitialisation (Organisation → Membres) et peut changer l'e-mail
// sans rien perdre (les stats sont rattachées au compte, pas à l'e-mail).
// Relancer le script est sans risque : un match déjà présent à la même date dans la saison est ignoré.
process.env.DATA_DIR = process.env.DATA_DIR || require('path').join(__dirname, '..', 'data');
const fs = require('fs');
const zlib = require('zlib');
const { get, all, run, tx, audit } = require('../db');
const auth = require('../lib/auth');
const core = require('../lib/core');

// ---------- Réglages propres au tableur ----------
const TEAM_OF = { rouges: 'A', jaunes: 'B' };              // Rouges = équipe A, Jaunes = équipe B
const ALIASES = { 'Shaams': 'Shams', 'Rayan B': 'Rayan B.', 'Lucinao': 'Luciano' };
const IS_GUEST = (n) => /\bpote\b/i.test(n) || /^l['’]ancien$/i.test(n);
const DEFAULT_TIME = '10:00';

// ---------- Arguments ----------
const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--') && !args[args.indexOf(a) - 1]?.match(/^--(saison|lier)$/));
const dryRun = args.includes('--essai');
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const seasonName = opt('--saison') || 'Saison 3';
const links = {};
args.forEach((a, i) => { if (a === '--lier' && args[i + 1]) { const [n, p] = args[i + 1].split('='); links[n.trim()] = p.trim(); } });
if (!file || !fs.existsSync(file)) {
  console.error('Usage : node scripts/import-tableur.js "<fichier.xlsx>" [--essai] [--saison "Saison 3"] [--lier Prénom=Pseudo]');
  process.exit(1);
}

// ---------- Lecture du .xlsx (archive zip de fichiers XML), sans dépendance ----------
function unzip(buf) {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('Fichier .xlsx illisible.');
  const files = {};
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = buf.readUInt16LE(eocd + 10); n > 0; n--) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extra = buf.readUInt16LE(p + 30), comment = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    files[name] = method === 8 ? zlib.inflateRawSync(raw) : raw;
    p += 46 + nameLen + extra + comment;
  }
  return files;
}
const unxml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
function readSheet(path, sheetName) {
  const z = unzip(fs.readFileSync(path));
  const text = (n) => (z[n] ? z[n].toString('utf8') : '');
  const shared = [...text('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)]
    .map((m) => unxml([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
  const sheet = [...text('xl/workbook.xml').matchAll(/<sheet [^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g)].find((m) => unxml(m[1]) === sheetName);
  if (!sheet) throw new Error(`Onglet « ${sheetName} » introuvable.`);
  const rel = text('xl/_rels/workbook.xml.rels').match(new RegExp(`Id="${sheet[2]}"[^>]*Target="([^"]+)"|Target="([^"]+)"[^>]*Id="${sheet[2]}"`));
  const target = 'xl/' + (rel[1] || rel[2]).replace(/^\/?(xl\/)?/, '');
  const rows = {};
  for (const c of text(target).matchAll(/<c r="([A-Z]+)(\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const [, col, row, attrs, inner = ''] = c;
    const v = inner.match(/<v>([\s\S]*?)<\/v>/);
    let val = null;
    if (/t="s"/.test(attrs) && v) val = shared[Number(v[1])];
    else if (/t="inlineStr"/.test(attrs)) val = unxml([...inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''));
    else if (v) val = unxml(v[1]);
    (rows[row] = rows[row] || {})[col] = val;
  }
  return Object.keys(rows).map(Number).sort((a, b) => a - b).map((r) => ({ line: r, ...rows[r] }));
}
const excelDate = (n) => new Date(Date.UTC(1899, 11, 30) + Math.round(Number(n)) * 86400000).toISOString().slice(0, 10);
const num = (v) => (v == null || v === '' ? 0 : Math.round(Number(v)) || 0);

// ---------- Lecture des matchs ----------
const warnings = [];
const matches = new Map();
let date = null, blanks = 0;
for (const r of readSheet(file, 'Matchs').slice(1)) {
  if (r.A) date = excelDate(r.A);
  let name = String(r.C || '').trim().replace(/\s+/g, ' ');
  const team = TEAM_OF[String(r.D || '').trim().toLowerCase()];
  if (!date || !team) continue;
  if (!name) { blanks++; continue; }
  name = ALIASES[name] || name;
  const m = matches.get(date) || { date, players: [] };
  matches.set(date, m);
  const dup = m.players.find((p) => p.name.toLocaleLowerCase('fr') === name.toLocaleLowerCase('fr'));
  if (dup) { warnings.push(`${date} : ${name} apparaît deux fois (ligne ${r.line}), lignes fusionnées.`); dup.goals += num(r.F); dup.assists += num(r.G); continue; }
  m.players.push({
    name, team, guest: IS_GUEST(name), line: r.line,
    win: r.E == null || r.E === '' ? null : num(r.E), goals: num(r.F), assists: num(r.G), mvp: num(r.H) > 0, dmvp: num(r.I) > 0,
  });
}

// ---------- Préparation (avant écriture) ----------
const pseudoKey = (p) => p.trim().toLocaleLowerCase('fr');
const slugMail = (n) => n.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '');
const members = [...new Set([...matches.values()].flatMap((m) => m.players.filter((p) => !p.guest).map((p) => p.name)))];
const guests = [...new Set([...matches.values()].flatMap((m) => m.players.filter((p) => p.guest).map((p) => p.name)))];

const report = { created: [], reused: [], matches: [], skipped: [] };
const firstYear = (() => { const d = [...matches.keys()].sort()[0]; const y = Number(d.slice(0, 4)); return Number(d.slice(5, 7)) >= 8 ? y : y - 1; })();
const stadium = get('SELECT * FROM stadiums WHERE active = 1 ORDER BY id LIMIT 1');
const lastMatch = get('SELECT time FROM matches ORDER BY date DESC, id DESC LIMIT 1');
const time = lastMatch ? lastMatch.time : DEFAULT_TIME;
const ROLLBACK = new Error('essai');

try {
  tx(() => {
    // Saison : réutilisée si elle existe, sinon créée et mise « en cours » (la précédente est archivée).
    let season = get('SELECT * FROM seasons WHERE name = ?', seasonName);
    if (!season) {
      run('UPDATE seasons SET is_current = 0 WHERE is_current = 1');
      const r = run('INSERT INTO seasons(name, start_date, end_date, is_current, created_at) VALUES(?,?,?,1,?)',
        seasonName, `${firstYear}-09-01`, `${firstYear + 1}-08-31`, Date.now());
      season = get('SELECT * FROM seasons WHERE id = ?', Number(r.lastInsertRowid));
      report.season = `« ${seasonName} » créée (${season.start_date} → ${season.end_date}) et mise en cours`;
    } else report.season = `« ${seasonName} » existante, complétée`;

    // Comptes : un compte existant au même pseudo (ou désigné par --lier) est réutilisé, sinon il est créé.
    const userOf = {};
    for (const name of members) {
      const target = links[name] || name;
      let u = get('SELECT id, pseudo, email FROM users WHERE pseudo_key = ?', pseudoKey(target));
      if (links[name] && !u) throw new Error(`--lier ${name}=${target} : aucun compte au pseudo « ${target} ».`);
      if (u) report.reused.push(`${name} → compte existant « ${u.pseudo} »`);
      else {
        let email = `${slugMail(name)}.matchday@gmail.fr`;
        for (let i = 2; get('SELECT 1 FROM users WHERE email = ?', email); i++) email = `${slugMail(name)}${i}.matchday@gmail.fr`;
        const r = run('INSERT INTO users(name, pseudo, pseudo_key, email, password_hash, role, created_at) VALUES(?,?,?,?,?,?,?)',
          name, name, pseudoKey(name), email, auth.hashPassword(auth.token(18)), 'player', Date.now());
        u = { id: Number(r.lastInsertRowid), pseudo: name, email };
        report.created.push(`${name} <${email}>`);
      }
      userOf[name] = u.id;
      run('INSERT OR IGNORE INTO season_members(season_id, user_id, joined_at) VALUES(?,?,?)', season.id, u.id, Date.now());
    }

    for (const m of [...matches.values()].sort((a, b) => a.date.localeCompare(b.date))) {
      if (get('SELECT 1 FROM matches WHERE season_id = ? AND date = ?', season.id, m.date)) { report.skipped.push(m.date); continue; }
      const ts = new Date(`${m.date}T${time}:00`).getTime();
      const winners = new Set(m.players.filter((p) => p.win === 1).map((p) => p.team));
      const losers = new Set(m.players.filter((p) => p.win === 0).map((p) => p.team));
      const played = m.players.some((p) => p.win !== null);
      let winner = played ? ([...winners][0] || ([...losers][0] === 'A' ? 'B' : 'A')) : null;
      if (played && (winners.size > 1 || losers.size > 1 || [...winners].some((t) => losers.has(t)))) {
        warnings.push(`${m.date} : colonne « Victoire » incohérente (les deux équipes ont la même valeur) → le score des buteurs fait foi.`);
        winner = null;
      }
      const r = run(
        `INSERT INTO matches(season_id, date, time, location, stadium_id, message, slug, opens_at, vote_slug, reg_closed, teams_published, vote_status, ended_at, created_at)
         VALUES(?,?,?,?,?,?,?,?,?,1,1,?,?,?)`,
        season.id, m.date, time, stadium ? stadium.name : 'Montreuil', stadium ? stadium.id : null, '', auth.token(9), null, auth.token(9),
        played ? 'closed' : 'none', ts, ts
      );
      const matchId = Number(r.lastInsertRowid);
      const regOf = {};
      m.players.forEach((p, i) => {
        const reg = run(
          'INSERT INTO registrations(match_id, user_id, guest_name, registered_at, team, present, goals, assists) VALUES(?,?,?,?,?,1,?,?)',
          matchId, p.guest ? null : userOf[p.name], p.guest ? p.name : null, ts - 86400000 + i, p.team, played ? p.goals : 0, played ? p.assists : 0
        );
        regOf[p.name] = Number(reg.lastInsertRowid);
      });
      const label = `${m.date} (${m.players.filter((p) => p.team === 'A').length} Rouges / ${m.players.filter((p) => p.team === 'B').length} Jaunes)`;
      if (!played) {
        const partial = m.players.filter((p) => p.goals || p.assists).map((p) => p.name);
        report.matches.push(`${label} : pas de résultat dans le tableur, équipes importées, feuille de match à saisir dans l'appli`);
        if (partial.length) warnings.push(`${m.date} : stats partielles non importées (${partial.join(', ')}), à saisir avec la feuille de match.`);
        continue;
      }

      // Une ligne par but. Les passes sont rattachées aux buts de la même équipe quand c'est possible ;
      // celles qui restent sans but correspondant comptent quand même dans les stats du passeur.
      const goalRows = [];
      for (const p of m.players) for (let k = 0; k < p.goals; k++) goalRows.push({ team: p.team, scorer: p.name, assist: null });
      const pool = m.players.filter((p) => p.assists).map((p) => ({ name: p.name, team: p.team, left: p.assists }));
      for (const g of goalRows) {
        const a = pool.filter((x) => x.team === g.team && x.name !== g.scorer && x.left > 0).sort((x, y) => y.left - x.left)[0];
        if (a) { g.assist = a.name; a.left--; }
      }
      const loose = pool.filter((x) => x.left > 0);
      if (loose.length) warnings.push(`${m.date} : ${loose.reduce((s, x) => s + x.left, 0)} passe(s) sans but correspondant dans le tableur (${loose.map((x) => x.name + ' ×' + x.left).join(', ')}) : comptées dans les stats, sans ligne de but.`);
      for (const g of goalRows) {
        run('INSERT INTO goals(match_id, team, scorer_reg, assist_reg, own_goal) VALUES(?,?,?,?,0)', matchId, g.team, regOf[g.scorer], g.assist ? regOf[g.assist] : null);
      }

      // Score = buts saisis. Si le tableur donne la victoire à l'équipe qui a moins marqué, la victoire fait foi.
      let sa = goalRows.filter((g) => g.team === 'A').length, sb = goalRows.filter((g) => g.team === 'B').length;
      const recorded = `${sa}-${sb}`;
      if (winner === 'A' && sa <= sb) sa = sb + 1;
      if (winner === 'B' && sb <= sa) sb = sa + 1;
      if (`${sa}-${sb}` !== recorded) warnings.push(`${m.date} : les buteurs du tableur donnent ${recorded} (Rouges-Jaunes) mais la victoire va aux ${winner === 'A' ? 'Rouges' : 'Jaunes'} → score provisoire ${sa}-${sb}, à corriger avec le vrai score.`);

      // MVP : un seul titre de chaque par match dans l'appli.
      const pick = (key, what) => {
        const list = m.players.filter((p) => p[key]);
        const ok = list.filter((p) => !p.guest);
        if (list.length > ok.length) warnings.push(`${m.date} : ${what} attribué à un invité (${list.filter((p) => p.guest).map((p) => p.name).join(', ')}), ignoré.`);
        if (ok.length > 1) warnings.push(`${m.date} : ${ok.length} ${what} dans le tableur (${ok.map((p) => p.name).join(', ')}), l'appli n'en garde qu'un : ${ok[0].name}.`);
        return ok.length ? userOf[ok[0].name] : null;
      };
      const mvp = pick('mvp', 'MVP'), dmvp = pick('dmvp', 'MVP défensif');
      const counted = 1; // le tableur comptait tous ses matchs, quel que soit l'effectif
      const sizes = ['A', 'B'].map((t) => m.players.filter((p) => p.team === t).length);
      if (sizes.some((n) => n !== core.TEAM_SIZE)) warnings.push(`${m.date} : ${sizes[0]} contre ${sizes[1]}, compté quand même comme dans le tableur (attention : réenregistrer sa feuille de match le passerait en « non comptabilisé »).`);
      run('UPDATE matches SET score_a = ?, score_b = ?, counted = ?, mvp_id = ?, dmvp_id = ? WHERE id = ?', sa, sb, counted, mvp, dmvp, matchId);
      report.matches.push(`${label} : ${sa}-${sb}, ${goalRows.length} but(s) détaillé(s)`);
    }
    audit(null, null, `Import du tableur « ${require('path').basename(file)} » : ${report.created.length} comptes créés, ${report.matches.length} matchs`);
    if (dryRun) throw ROLLBACK;
  });
} catch (e) {
  if (e !== ROLLBACK) { console.error('Import annulé, rien n\'a été écrit :', e.message); process.exit(1); }
}
if (!dryRun) core.syncAllBadges();

// ---------- Rapport ----------
const out = [];
out.push(dryRun ? '=== ESSAI : rien n\'a été écrit ===' : '=== Import terminé ===');
out.push(`Saison : ${report.season}`);
out.push(`Matchs importés (${report.matches.length}) :`, ...report.matches.map((s) => '  ' + s));
if (report.skipped.length) out.push(`Matchs déjà présents, ignorés : ${report.skipped.join(', ')}`);
out.push(`Comptes créés (${report.created.length}) :`, ...report.created.map((s) => '  ' + s));
if (report.reused.length) out.push(`Comptes existants réutilisés (${report.reused.length}) :`, ...report.reused.map((s) => '  ' + s));
out.push(`Invités (sans compte) : ${guests.join(', ') || 'aucun'}`);
if (blanks) out.push(`Lignes sans prénom ignorées : ${blanks}`);
if (warnings.length) out.push(`À vérifier (${warnings.length}) :`, ...warnings.map((s) => '  - ' + s));
console.log(out.join('\n'));
