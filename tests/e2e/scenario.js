// Scénario de bout en bout contre un serveur lancé sur BASE avec une base vide.
// Normalement lancé par `npm run test:e2e` (tests/e2e/run.js démarre et arrête le serveur).
// À la main : lancer le serveur (DATA_DIR vide, PORT=3999) puis `node tests/e2e/scenario.js`.
const BASE = process.env.BASE || 'http://localhost:3999';
let failures = 0;
const ok = (c, msg) => { if (!c) { failures++; console.log('ÉCHEC:', msg); } else console.log('ok  -', msg); };
const dec = (s) => decodeURIComponent(s || '');
// Dates relatives à aujourd'hui (AAAA-MM-JJ, heure locale) : le test ne se périme pas avec le temps.
const inDays = (n) => {
  const d = new Date(); d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

class Client {
  constructor(name) { this.jar = {}; this.name = name; }
  cookie() { return Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; '); }
  store(res) {
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(';'); const i = kv.indexOf('=');
      this.jar[kv.slice(0, i)] = kv.slice(i + 1);
    }
  }
  async get(path) {
    const r = await fetch(BASE + path, { headers: { cookie: this.cookie() }, redirect: 'manual' });
    this.store(r); const text = await r.text();
    const m = /name="_csrf" value="([^"]+)"/.exec(text); if (m) this.csrf = m[1];
    return { status: r.status, text, loc: r.headers.get('location'), cache: r.headers.get('cache-control') };
  }
  async post(path, data = {}) {
    if (!this.csrf) await this.get('/connexion');
    const body = new URLSearchParams();
    body.append('_csrf', this.csrf);
    for (const [k, v] of Object.entries(data)) [].concat(v).forEach((x) => body.append(k, String(x)));
    const r = await fetch(BASE + path, { method: 'POST', body, headers: { cookie: this.cookie(), 'content-type': 'application/x-www-form-urlencoded' }, redirect: 'manual' });
    this.store(r); const text = await r.text();
    return { status: r.status, text, loc: r.headers.get('location') };
  }
}

// Lit la feuille de match de l'espace orga : ids d'inscription par équipe.
function sheetPlayers(html) {
  const out = {};
  for (const k of ['A', 'B']) {
    const block = new RegExp(`class="presence" data-team="${k}">([\\s\\S]*?)(?=<h3|<p class="hint")`).exec(html)[1];
    out[k] = [...block.matchAll(/name="present_(\d+)"[^>]*>\s*<span>([^<]+)<\/span>(<span class="guest-tag")?/g)].map((x) => ({ id: x[1], name: x[2].trim(), guest: !!x[3] }));
  }
  return out;
}

(async () => {
  const orga = new Client('orga');
  let r = await orga.post('/inscription', { name: 'Orga Un', pseudo: 'Orga', email: 'orga@test.fr', password: 'motdepasse1' });
  ok(r.status === 302, 'premier compte créé');
  await orga.get('/compte'); // nouveau jeton CSRF lié à la session
  r = await orga.get('/orga');
  ok(r.text.includes('Aucune saison en cours'), 'premier compte = organisateur');
  await orga.post('/orga/saisons', { name: 'Saison 1', start_date: inDays(-90), end_date: inDays(200) });
  r = await orga.get('/orga/matchs/nouveau');
  ok(r.loc && r.loc.includes('/orga/stades'), 'sans stade : redirigé vers la gestion des stades');
  r = await orga.post('/orga/stades', { name: 'Stade Robert Barran', address: '64 rue de Saint-Antoine, 93100 Montreuil', notes: 'Crampons moulés uniquement' });
  ok(r.loc.includes('ok='), 'stade créé');
  r = await orga.get('/orga/matchs/nouveau');
  const stadiumId = /<option value="(\d+)" selected?[^>]*>Stade Robert Barran/.exec(r.text) || /<option value="(\d+)"[^>]*>Stade Robert Barran/.exec(r.text);
  ok(!!stadiumId, 'stade proposé à la création du match');
  r = await orga.post('/orga/matchs', { date: inDays(7), time: '10:00', stadium_id: stadiumId[1], message: 'Venez 15 min avant' });
  const matchId = /\/orga\/matchs\/(\d+)/.exec(r.loc)[1];
  r = await orga.get('/orga/matchs/' + matchId);
  const slug = /\/m\/([A-Za-z0-9_-]+)"/.exec(r.text)[1];
  ok(r.text.includes('64 rue de Saint-Antoine'), 'adresse du stade dans l’espace orga et les textes Discord');

  const anon = new Client('anon');
  r = await anon.get('/m/' + slug);
  ok(r.text.includes('Itinéraire') && r.text.includes('Crampons moulés'), 'page du match : stade, itinéraire et infos pratiques');

  // 25 joueurs créent leur compte ; l'inscription à la saison est faite par l'orga
  const players = [];
  for (let i = 1; i <= 25; i++) {
    const c = new Client('J' + i);
    await c.post('/inscription', { name: 'Joueur ' + i, pseudo: 'J' + i, email: `j${i}@test.fr`, password: 'motdepasse1', next: '/m/' + slug });
    await c.get('/compte'); // jeton CSRF de la session
    players.push(c);
  }
  r = await players[0].get('/m/' + slug);
  ok(r.text.includes('Un organisateur doit valider ton inscription') && !r.text.includes('Participer à la saison'), 'joueur hors saison : message, pas de bouton pour rejoindre seul');
  r = await players[0].post('/saison/participer', { next: '/' });
  ok(r.status === 404, 'un joueur ne peut plus s’inscrire seul à la saison');
  r = await players[0].post('/m/' + slug + '/participer');
  ok(r.loc.includes('err='), 'joueur hors saison : inscription au match refusée');
  r = await orga.get('/orga');
  ok(r.text.includes('26 comptes en attente d’inscription'), 'tableau de bord (25 joueurs + l’orga) : comptes en attente d’inscription à la saison');
  r = await orga.get('/orga/membres?filtre=hors-saison');
  const pendingIds = [...r.text.matchAll(/name="user_ids" value="(\d+)"/g)].map((x) => x[1]);
  ok(pendingIds.length === 26, `liste « Hors saison » : ${pendingIds.length} comptes`);
  r = await orga.post('/orga/membres/saison-groupe', { user_ids: pendingIds });
  ok(dec(r.loc).includes('26 membres inscrits à la saison'), 'inscription groupée à la saison par l’orga');
  r = await orga.get('/orga/membres?filtre=hors-saison');
  ok(r.text.includes('Tous les comptes actifs sont inscrits'), 'plus personne hors saison');
  for (const c of players) await c.get('/m/' + slug);
  await Promise.all(players.map((c) => c.post('/m/' + slug + '/participer')));
  // Un inscrit qui rouvre le lien ne voit plus « Je participe »
  r = await players[0].get('/m/' + slug);
  ok(!r.text.includes('/participer"') && r.text.includes('Me désister'), 'inscrit qui rouvre le lien : plus de bouton « Je participe »');
  ok(r.cache === 'no-store', 'page du match jamais servie depuis le cache');
  r = await players[0].post('/m/' + slug + '/participer');
  ok(dec(r.loc).includes('déjà inscrit'), 'double inscription refusée avec message');
  r = await players[0].get('/');
  ok(/Tu es retenu · n° \d+ \/ 22|Liste d’attente · position/.test(r.text) && !r.text.includes('>Je participe<'), 'accueil : position affichée à l’inscrit au lieu de « Je participe »');
  const pos = async (c) => {
    const p = await c.get('/m/' + slug);
    const ret = /Tu es <strong>retenu<\/strong> — n°(\d+)/.exec(p.text);
    const wait = /position (\d+)<\/strong>/.exec(p.text);
    return ret ? { retained: true, n: +ret[1] } : wait ? { retained: false, n: +wait[1] } : null;
  };
  const positions = [];
  for (const c of players) positions.push(await pos(c));
  ok(positions.filter((p) => p.retained).length === 22 && positions.filter((p) => !p.retained).length === 3, '22 retenus et 3 en attente');

  // Désistement avant clôture : pas de pénalité
  const early = players[positions.findIndex((p) => p.retained)];
  r = await early.post('/m/' + slug + '/desister');
  ok(dec(r.loc).includes('Tu t’es désisté'), 'désistement avant clôture sans pénalité');

  // Clôture puis désistement tardif d'un retenu
  await orga.get('/orga/matchs/' + matchId);
  await orga.post(`/orga/matchs/${matchId}/inscriptions`, { action: 'close' });
  const nowPos = [];
  for (const c of players) nowPos.push(await pos(c));
  const lateIdx = nowPos.findIndex((p, i) => p && p.retained && players[i] !== early);
  const lateUser = players[lateIdx];
  const firstWaitIdx = nowPos.findIndex((p) => p && !p.retained && p.n === 1);
  await lateUser.get('/m/' + slug);
  r = await lateUser.post('/m/' + slug + '/desister');
  ok(dec(r.loc).includes('priorité est réduite'), 'désistement après clôture accepté avec perte de priorité');
  ok((await pos(players[firstWaitIdx])).retained, 'le premier de la liste d’attente remonte après le désistement tardif');
  r = await orga.get('/orga/matchs/' + matchId);
  ok(r.text.includes('Désistement de dernière minute') && r.text.includes(lateUser.name), 'alerte « désistement de dernière minute » pour l’orga');
  r = await orga.get('/orga');
  ok(r.text.includes('désistement de dernière minute'), 'badge sur le tableau de bord orga');

  // Invité ajouté aux retenus
  r = await orga.post(`/orga/matchs/${matchId}/ajouter`, { guest_name: 'Karim', priority: '1' });
  ok(r.loc.includes('ok='), 'invité ajouté aux retenus');
  r = await anon.get('/m/' + slug);
  ok(/Karim <span class="guest-tag"[^>]*>invité<\/span>/.test(r.text), 'invité affiché avec l’étiquette « invité » sur la page du match');
  const waitingIdx = (await Promise.all(players.map(pos))).findIndex((p) => p && !p.retained);
  ok(waitingIdx >= 0, 'l’invité prioritaire repousse un joueur en liste d’attente');

  // Équipes et ordre des gardiens
  await orga.get('/orga/matchs/' + matchId);
  r = await orga.get('/orga/matchs/' + matchId);
  ok(r.text.includes(`/orga/matchs/${matchId}/compo`), 'bouton vers l’outil de composition');
  r = await orga.get('/orga');
  ok(r.text.includes('Complet : composer les équipes'), 'tableau de bord : match complet → composer');
  const compoData = async () => {
    const page = await orga.get(`/orga/matchs/${matchId}/compo`);
    const raw = page.text.match(/data-json="([^"]*)"/)[1].replace(/&#34;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    return JSON.parse(raw);
  };
  await orga.post(`/orga/matchs/${matchId}/compo`, { action: 'random' });
  let cd = await compoData();
  const inTeam = (k) => cd.players.filter((p) => p.team === k);
  ok(inTeam('A').length === 11 && inTeam('B').length === 11, `tirage : 11 contre 11 (${inTeam('A').length}/${inTeam('B').length})`);
  ok(['A', 'B'].every((k) => new Set(inTeam(k).map((p) => p.slot)).size === 11 && inTeam(k).every((p) => p.slot >= 0 && p.slot <= 10)), 'tirage : chaque joueur a un poste distinct sur le terrain');
  ok(cd.layouts['4-3-3'].length === 11 && cd.layouts['4-2-3-1'].length === 11, 'schémas à 11 postes');
  // Échange de deux joueurs, doublon de poste refusé, changement de schéma.
  const a0 = inTeam('A').find((p) => p.slot === 0), b5 = inTeam('B').find((p) => p.slot === 5);
  const layout = cd.players.map((p) => ({ id: p.id, team: p.team, slot: p.slot }));
  const L = (id) => layout.find((x) => x.id === id);
  Object.assign(L(a0.id), { team: 'B', slot: 5 });
  Object.assign(L(b5.id), { team: 'A', slot: 0 });
  r = await orga.post(`/orga/matchs/${matchId}/compo`, { action: 'publish', layout: JSON.stringify(layout), formation_a: '4-3-3', formation_b: '3-5-2' });
  ok(r.loc.includes('ok='), 'composition enregistrée et publiée');
  cd = await compoData();
  ok(cd.players.find((p) => p.id === a0.id).team === 'B' && cd.players.find((p) => p.id === a0.id).slot === 5, 'échange A ↔ B enregistré');
  ok(cd.formation.A === '4-3-3' && cd.formation.B === '3-5-2', 'schémas enregistrés');
  const dupLayout = [{ id: a0.id, team: 'B', slot: 7 }, { id: cd.players.find((p) => p.team === 'B' && p.slot === 8).id, team: 'B', slot: 7 }];
  await orga.post(`/orga/matchs/${matchId}/compo`, { action: 'save', layout: JSON.stringify(dupLayout), formation_a: 'xx', formation_b: '3-5-2' });
  cd = await compoData();
  const b7 = cd.players.filter((p) => p.team === 'B' && p.slot === 7);
  ok(b7.length === 1 && cd.formation.A === '4-3-3', 'poste en double et schéma inconnu refusés');
  // Remet un joueur sur le banc de son équipe puis au terrain.
  await orga.post(`/orga/matchs/${matchId}/compo`, { action: 'save', layout: JSON.stringify([{ id: b7[0].id, team: 'B', slot: null }]) });
  cd = await compoData();
  ok(cd.players.find((p) => p.id === b7[0].id).team === 'B' && cd.players.find((p) => p.id === b7[0].id).slot === null, 'joueur sur le banc de son équipe');
  await orga.post(`/orga/matchs/${matchId}/compo`, { action: 'save', layout: JSON.stringify([{ id: b7[0].id, team: 'B', slot: 7 }]) });
  cd = await compoData();
  ok(cd.players.filter((p) => p.team === 'B' && p.slot === null).length === 2, 'le joueur délogé de son poste passe sur le banc');
  await orga.post(`/orga/matchs/${matchId}/compo`, { action: 'random' }); // recompose 11 contre 11 pour la suite
  r = await orga.post(`/orga/matchs/${matchId}/gardiens`);
  ok(r.loc.includes('ok='), 'ordre des gardiens tiré');
  r = await anon.get('/m/' + slug);
  ok(r.text.includes('class="pitch ro"') && (r.text.match(/class="token t[AB]/g) || []).length === 22, 'page du match : 22 joueurs sur les terrains');
  ok((r.text.match(/>Gardiens :/g) || []).length === 2, 'ordre des gardiens visible pour les deux équipes');
  ok(r.text.includes('4-3-3') && r.text.includes('3-5-2'), 'schémas affichés sur la page du match');
  // Placement libre : coordonnées libres sur le terrain de l'équipe B.
  cd = await compoData();
  ok(cd.formations.includes('libre'), 'option « Libre » proposée');
  const fb0 = cd.players.find((p) => p.team === 'B' && p.slot === 0);
  r = await orga.post(`/orga/matchs/${matchId}/compo`, { action: 'save', formation_a: '4-3-3', formation_b: 'libre', layout: JSON.stringify([{ id: fb0.id, team: 'B', slot: 0, x: 33.3, y: 61.7 }]) });
  cd = await compoData();
  const fbNow = cd.players.find((p) => p.id === fb0.id);
  ok(cd.formation.B === 'libre' && fbNow.x === 33.3 && fbNow.y === 61.7, 'placement libre enregistré (x/y)');
  r = await anon.get('/m/' + slug);
  ok(r.text.includes('Placement libre') && r.text.includes('left:33.3%;top:61.7%') && (r.text.match(/class="token t[AB]/g) || []).length === 22, 'placement libre affiché sur la page du match');
  r = await orga.get('/orga/matchs/' + matchId);
  const ta = [...r.text.matchAll(/name="team_(\d+)" value="A"/g)].map((x) => x[1]);
  const tb = [...r.text.matchAll(/name="team_(\d+)" value="B"/g)].map((x) => x[1]);
  ok(ta.length === 11 && tb.length === 11, `équipes 11 contre 11 (${ta.length}/${tb.length})`);

  // Fin du match : la feuille et le vote ne sont accessibles qu'après « Terminer le match ».
  r = await orga.get('/orga/matchs/' + matchId);
  ok(r.text.includes('Terminer le match') && r.text.includes('Disponible quand le match est terminé'), 'feuille verrouillée avant la fin du match');
  r = await orga.post(`/orga/matchs/${matchId}/feuille`, {});
  ok(r.loc.includes('err='), 'feuille refusée tant que le match n’est pas terminé');
  r = await orga.post(`/orga/matchs/${matchId}/terminer`);
  ok(r.loc.includes('ok=') && r.loc.includes('#feuille'), 'match terminé par un organisateur');
  r = await anon.get('/m/' + slug);
  ok(r.text.includes('Match terminé'), 'page publique : match terminé, résultat à venir');
  r = await orga.post(`/orga/matchs/${matchId}/terminer`, { action: 'reopen' });
  ok(r.loc.includes('ok='), 'match rouvert (terminé par erreur)');
  await orga.post(`/orga/matchs/${matchId}/terminer`);
  r = await orga.get('/orga/matchs/' + matchId);
  ok(r.text.includes('1. Feuille de match') && r.text.includes('id="sheet"'), 'étapes de fin de match et feuille accessibles');

  // Feuille 1 : un absent sans remplaçant → 10 contre 11, non comptabilisé
  r = await orga.get('/orga/matchs/' + matchId);
  let sp = sheetPlayers(r.text);
  const absent = sp.A.find((p) => p.name.startsWith('J'));
  const sheet = (absentIds, extra = {}) => {
    const d = { ...extra };
    for (const k of ['A', 'B']) for (const p of sp[k]) if (!absentIds.includes(p.id)) d['present_' + p.id] = '1';
    return d;
  };
  r = await orga.post(`/orga/matchs/${matchId}/feuille`, sheet([absent.id]));
  ok(dec(r.loc).includes('10 contre 11') && dec(r.loc).includes('ne compte pas'), 'match à 10 contre 11 : non comptabilisé');
  r = await orga.post(`/orga/matchs/${matchId}/vote`, { action: 'open' });
  ok(dec(r.loc).includes('pas de vote MVP'), 'pas de vote MVP pour un match non comptabilisé');

  // Remplaçant au pied levé : le dernier joueur en attente rejoint l'équipe A
  const replacement = players[waitingIdx];
  r = await orga.get('/orga/matchs/' + matchId);
  const repUserId = new RegExp(`<option value="(\\d+)">${replacement.name} \\(Joueur`).exec(r.text);
  // Il est déjà inscrit (liste d'attente) : il est proposé en tête des remplaçants possibles.
  ok(!repUserId, 'un joueur déjà inscrit n’est pas proposé en double parmi les autres membres');
  const repOpt = new RegExp(`<option value="(\\d+)">${replacement.name} \\(en attente\\)`).exec(r.text);
  ok(!!repOpt, 'le joueur en liste d’attente est proposé comme remplaçant');
  r = await orga.post(`/orga/matchs/${matchId}/ajouter`, { from: 'sheet', user_id: repOpt[1], team: 'A' });
  ok(r.loc.includes('ok=') && r.loc.includes('#feuille'), 'remplaçant ajouté à l’équipe A depuis la feuille');

  // Feuille 2 : 11 contre 11 avec l'absent et le remplaçant, buts saisis un par un
  r = await orga.get('/orga/matchs/' + matchId);
  sp = sheetPlayers(r.text);
  ok(sp.A.length === 12, 'équipe A : 11 + 1 remplaçant sur la feuille');
  const A = sp.A.filter((p) => p.id !== absent.id && !p.guest);
  const scorer = A[0], passer = A[1];
  const guestTeam = sp.A.some((p) => p.guest) ? 'A' : 'B';
  const guest = sp[guestTeam].find((p) => p.guest);
  ok(guest && guest.name === 'Karim', 'l’invité est repéré sur la feuille de match');
  // Un CSC est accordé à l'équipe adverse de son auteur : ici un joueur de A marque contre son camp, but pour B.
  const ownGoalAuthor = A[2];
  r = await orga.post(`/orga/matchs/${matchId}/feuille`, sheet([absent.id], { g_mode: ['csc'], g_team: ['A'], g_scorer: [ownGoalAuthor.id], g_minute: [''] }));
  ok(r.loc.includes('err=') && dec(r.loc).includes('équipe B'), 'CSC refusé si son auteur est dans l’équipe créditée');
  r = await orga.post(`/orga/matchs/${matchId}/feuille`, sheet([absent.id], { g_mode: ['but'], g_team: ['A'], g_scorer: [''], g_minute: [''] }));
  ok(r.loc.includes('err=') && dec(r.loc).includes('buteur'), 'but refusé sans buteur');
  const goals = {
    // Les passes décisives sont des lignes à part, sans lien avec un but précis, et ne changent pas le score.
    g_mode: ['but', 'passe', 'but', 'but', 'csc', 'passe', 'but'],
    g_team: ['A', 'A', 'A', 'A', 'B', 'A', guestTeam],
    g_scorer: [scorer.id, passer.id, scorer.id, passer.id, ownGoalAuthor.id, passer.id, guest.id],
    g_minute: ['12', '', '30', '', '55', '', ''],
  };
  const expScore = guestTeam === 'A' ? 'A 4 – 1 B' : 'A 3 – 2 B';
  r = await orga.post(`/orga/matchs/${matchId}/feuille`, sheet([absent.id], goals));
  ok(dec(r.loc).includes(expScore) && !dec(r.loc).includes('ne compte pas'), `feuille : score ${expScore} calculé depuis les buts (CSC et but de l’invité compris), match comptabilisé`);
  ok(dec(r.loc).includes('1 absent non prévenu'), 'absence non prévenue enregistrée');
  r = await anon.get('/m/' + slug);
  ok(r.text.includes('Absents'), 'page du match : absents affichés');
  ok((r.text.match(/<div class="gl[ "]/g) || []).length === 5, 'résultat : une ligne par but (pas de regroupement ×2)');
  ok(new RegExp(`<div class="gl og">[^]*?>${ownGoalAuthor.name}</a> <span class="og-pill">CSC</span></div>[^]*?Joueur de l’équipe A`).test(r.text), 'résultat : CSC avec son auteur, la pilule et son équipe');
  ok(r.text.includes(`<span class="gl-min">12'</span>`), 'résultat : minute affichée');
  ok(new RegExp(`<div class="gl-passes">[^]*?>${passer.name}</a> ×2`).test(r.text), 'résultat : passes décisives listées sous les buts de l’équipe (×2)');
  ok(/<div class="gl-name"><span class="guest">Karim <span class="guest-tag"/.test(r.text), 'le but de l’invité s’affiche dans le résultat, avec l’étiquette');
  ok(r.text.includes('ne comptent pas au classement'), 'mention : stats des invités hors classement');
  r = await anon.get('/joueur/' + ownGoalAuthor.name);
  ok(r.text.includes('Contre son camp : 1'), 'fiche joueur : compteur CSC informatif');

  // Changement d'équipe en cours de match : un joueur de A passe en B, marque pour les deux équipes
  const migrant = A[3];
  r = await orga.post(`/orga/matchs/${matchId}/feuille`, sheet([absent.id], { g_mode: ['but'], g_team: ['B'], g_scorer: [migrant.id], g_minute: [''] }));
  ok(r.loc.includes('err=') && dec(r.loc).includes('a changé d’équipe'), 'but pour l’autre équipe refusé sans « a changé d’équipe », avec l’indication');
  r = await orga.post(`/orga/matchs/${matchId}/feuille`, sheet([absent.id], {
    ['switch_' + migrant.id]: '1',
    g_mode: ['but', 'but', 'passe', 'but'], g_team: ['A', 'A', 'A', 'B'], g_scorer: [migrant.id, migrant.id, migrant.id, migrant.id], g_minute: ['5', '20', '', '70'],
  }));
  ok(dec(r.loc).includes('A 2 – 1 B') && !dec(r.loc).includes('ne compte pas'), 'changement d’équipe : buts comptés pour ses deux équipes, format 11 contre 11 conservé');
  r = await orga.get('/orga/matchs/' + matchId);
  ok(new RegExp(`name="switch_${migrant.id}" value="1" data-switch="${migrant.id}" checked`).test(r.text) && r.text.includes(`${migrant.name} (A → B)`), 'feuille : case cochée et joueur proposé dans les deux équipes');
  r = await anon.get('/m/' + slug);
  ok(r.text.includes('⇄ finit en B'), 'compositions : changement d’équipe signalé');
  r = await anon.get('/joueur/' + migrant.name);
  ok(/<span class="pill-a"[^>]*>A<\/span> → <span class="pill-b">B<\/span>/.test(r.text) && r.text.includes('<span style="color:var(--red)">D</span>'), 'historique : A → B, et défaite puisque B a perdu');
  // Retour à la feuille du scénario (sans changement d'équipe)
  r = await orga.post(`/orga/matchs/${matchId}/feuille`, sheet([absent.id], goals));
  ok(dec(r.loc).includes(expScore), 'feuille rétablie sans changement d’équipe');
  r = await orga.get('/orga/matchs/' + matchId);
  ok(!new RegExp(`name="switch_${migrant.id}"[^>]*checked`).test(r.text), 'case « a changé d’équipe » décochée après la remise à jour');

  // Vote MVP
  r = await orga.get('/orga/matchs/' + matchId);
  const voteIds = [...r.text.matchAll(/name="mvp" value="(\d+)"/g)].map((x) => x[1]);
  ok(voteIds.length === 21, `21 votants possibles (membres présents, sans l’invité ni l’absent) : ${voteIds.length}`);
  const scorerUserId = (() => { const m = new RegExp(`name="mvp" value="(\\d+)"[^>]*> <span class="pill-a">A</span> ${scorer.name} `).exec(r.text); return m && m[1]; })();
  const mvpList = [scorerUserId, ...voteIds.filter((x) => x !== scorerUserId).slice(0, 3)];
  await orga.post(`/orga/matchs/${matchId}/candidats`, { mvp: mvpList, dmvp: mvpList });
  await orga.post(`/orga/matchs/${matchId}/vote`, { action: 'open' });
  r = await orga.get('/orga/matchs/' + matchId);
  const voteSlug = /\/v\/([A-Za-z0-9_-]+)/.exec(r.text)[1];
  let votes = 0, absentBlocked = false;
  for (const c of players) {
    const p = await c.get('/v/' + voteSlug);
    if (p.text.includes('Tu n’as pas joué')) { if (c.name === absent.name) absentBlocked = true; continue; }
    await c.post('/v/' + voteSlug, { mvp: scorerUserId, dmvp: scorerUserId });
    votes++;
  }
  ok(votes === 21, `21 votes (${votes})`);
  ok(absentBlocked, 'l’absent ne peut pas voter');
  await orga.post(`/orga/matchs/${matchId}/vote`, { action: 'close' });

  // Classement : buteur = 1 victoire + 2 buts ×2 + MVP + MVP déf = 11 ; passeur = 1 + 2 + 2 = 5
  r = await anon.get('/classement');
  const row = (name) => { const m = new RegExp(`>${name}</a>(?:<span class="leader">Leader</span>)?</td>\\s*<td class="pts">(\\d+)</td>\\s*<td>(\\d+)</td>`).exec(r.text); return m ? { pts: +m[1], played: +m[2] } : null; };
  ok(row(scorer.name) && row(scorer.name).pts === 11, `buteur à 11 points (${JSON.stringify(row(scorer.name))})`);
  ok(row(passer.name) && row(passer.name).pts === 5, `passeur à 5 points (${JSON.stringify(row(passer.name))})`);
  ok(row(absent.name) && row(absent.name).played === 0, 'l’absent n’a pas de match joué');
  ok(!r.text.includes('Karim'), 'l’invité n’apparaît pas au classement');
  ok(new RegExp(`<tr class="rk-top1[^"]*">\\s*<td class="rk"><span class="rk-n">01</span></td>\\s*<td class="l player"><a[^>]*>${scorer.name}</a><span class="leader">Leader</span>`).test(r.text), 'classement : 1er seul en « 01 » avec le label Leader');
  ok(/<span class="rk-n">\d{2}<\/span><span class="rk-eq"[^>]*>=<\/span>/.test(r.text), 'classement : égalité parfaite affichée « NN= »');
  ok((r.text.match(/<tr class="[^"]*\bcut\b/g) || []).length === 1, 'classement : un seul filet de séparation sous le top 5');
  r = await anon.get('/');
  ok(new RegExp(`<li class="rk-top1">\\s*<span class="t5-rk"><span class="rk-n">01</span></span>\\s*<span class="t5-who"><a[^>]*>${scorer.name}</a><span class="leader">Leader</span>`).test(r.text), 'accueil : top 5 avec le 1er en « 01 » et le label Leader');
  ok(!r.text.includes('class="medal'), 'accueil : plus de petits cercles dans le top 5');

  // Correction d'un match passé : l'orga remplace les MVP après le vote clos, puis les remet
  r = await orga.get('/orga/matchs/' + matchId);
  ok(r.text.includes('Corriger les MVP'), 'match passé : formulaire « Corriger les MVP »');
  const passerUserId = new RegExp(`<option value="(\\d+)"[^>]*>A · ${passer.name}</option>`).exec(r.text);
  ok(!!passerUserId, 'correction MVP : les présents sont proposés');
  r = await orga.post(`/orga/matchs/${matchId}/vote`, { action: 'override', mvp: passerUserId && passerUserId[1], dmvp: '' });
  ok(dec(r.loc).includes('MVP mis à jour'), 'MVP corrigés par l’orga après le vote');
  r = await anon.get('/classement');
  ok(row(passer.name) && row(passer.name).pts === 8 && row(scorer.name).pts === 5, `classement recalculé après correction (${JSON.stringify([row(passer.name), row(scorer.name)])})`);
  r = await orga.post(`/orga/matchs/${matchId}/vote`, { action: 'override', mvp: '999999', dmvp: '' });
  ok(r.loc.includes('err='), 'MVP refusé s’il n’est pas présent sur la feuille');
  await orga.post(`/orga/matchs/${matchId}/vote`, { action: 'override', mvp: scorerUserId, dmvp: scorerUserId });
  r = await anon.get('/classement');
  ok(row(scorer.name) && row(scorer.name).pts === 11, 'MVP remis : buteur de nouveau à 11 points');
  r = await orga.get('/orga/matchs/' + matchId);
  ok(r.text.includes(`/orga/matchs/${matchId}/retirer`) && r.text.includes('Match passé : tu peux encore corriger la liste'), 'match passé : inscrits encore modifiables');

  // Pénalités : match 2, l'absent et le désisté tardif s'inscrivent en premier
  await orga.get('/orga');
  r = await orga.post('/orga/matchs', { date: inDays(14), time: '10:00', stadium_id: stadiumId[1] });
  const m2 = /\/orga\/matchs\/(\d+)/.exec(r.loc)[1];
  r = await orga.get('/orga/matchs/' + m2);
  const slug2 = /\/m\/([A-Za-z0-9_-]+)"/.exec(r.text)[1];
  const absentClient = players.find((c) => c.name === absent.name);
  r = await absentClient.get('/m/' + slug2);
  ok(r.text.includes('Priorité réduite pour encore 2 inscriptions'), 'l’absent voit sa priorité réduite (2 inscriptions)');
  await absentClient.post('/m/' + slug2 + '/participer');
  await lateUser.get('/m/' + slug2);
  await lateUser.post('/m/' + slug2 + '/participer');
  const others = players.filter((c) => c !== absentClient && c !== lateUser).slice(0, 3);
  for (const c of others) { await c.get('/m/' + slug2); await c.post('/m/' + slug2 + '/participer'); }
  r = await absentClient.get('/m/' + slug2);
  const absPos = /n°(\d+)\/22/.exec(r.text);
  r = await lateUser.get('/m/' + slug2);
  const latePos = /n°(\d+)\/22/.exec(r.text);
  ok(absPos && latePos && +absPos[1] >= 4 && +latePos[1] >= 4, `inscrits pénalisés placés après les autres (positions ${absPos && absPos[1]}, ${latePos && latePos[1]} sur 5)`);
  r = await absentClient.get('/compte');
  ok(r.text.includes('Absence non prévenue') && r.text.includes('Priorité réduite pour tes 1 prochaine'), 'Mon compte : historique des incidents et pénalité restante');
  r = await orga.get('/orga/membres?filtre=penalites');
  ok(r.text.includes('1 absence non prévenue') && r.text.includes('Lever la pénalité'), 'membres : compteur d’absences et levée de pénalité');

  // Annulation
  await orga.get('/orga/matchs/' + m2);
  r = await orga.post(`/orga/matchs/${m2}/annuler`, { action: 'cancel', reason: 'Terrain impraticable' });
  r = await anon.get('/m/' + slug2);
  ok(r.text.includes('Match annulé') && r.text.includes('Terrain impraticable'), 'match annulé affiché sur le lien');
  r = await others[0].post('/m/' + slug2 + '/desister');
  ok(r.loc.includes('err='), 'aucune action possible sur un match annulé');

  // Badges (succès)
  r = await orga.get('/orga/badges');
  ok(r.text.includes('Triplé') && r.text.includes('Quadruplé') && r.text.includes('Buteur et passeur'), 'catalogue des badges pour les organisateurs');
  ok(/Buteur et passeur<\/strong><span class="badge open">1 joueur/.test(r.text), 'catalogue : nombre de détenteurs par badge');
  r = await players[0].get('/orga/badges');
  ok(r.status !== 200 || !r.text.includes('Quadruplé'), 'catalogue réservé aux organisateurs');
  const passerClient = [...players, ...others].find((c) => c.name === passer.name);
  r = await passerClient.get('/compte');
  ok(r.text.includes('Mes badges') && r.text.includes('Nouveau'), 'Mon compte : badges débloqués avec « Nouveau »');
  const unlockKeys = [...((/<div class="unlock"[\s\S]*?<script/.exec(r.text) || [''])[0]).matchAll(/class="unlock-item" data-key="([a-z0-9]+)"/g)].map((x) => x[1]);
  ok(unlockKeys.includes('both') && unlockKeys.includes('g1'), `modale de déblocage avec les nouveaux badges (${unlockKeys.join(', ')})`);
  r = await passerClient.post('/compte/badges/vus', { keys: unlockKeys });
  ok(r.status === 204, 'badges marqués comme vus');
  r = await passerClient.get('/compte');
  ok(!r.text.includes('class="unlock"'), 'la modale ne revient pas une fois les badges vus');
  r = await passerClient.post('/compte/badges', { featured: ['both', 'g1', 'hat'] });
  ok(r.loc.includes('ok='), 'choix des badges mis en avant');
  r = await anon.get('/joueur/' + passer.name);
  const hb = /<span class="hbadges">([\s\S]*?)<\/span>\s*<\/h1>/.exec(r.text);
  ok(hb && hb[1].includes('data-key="both"') && hb[1].includes('data-key="g1"') && !hb[1].includes('data-key="hat"'), 'badges choisis affichés à côté du pseudo (hors badges non débloqués)');
  ok(hb && hb[1].includes('<svg class="bdg-svg"'), 'badges dessinés en SVG');
  r = await anon.get('/m/' + slug);
  ok(!r.text.includes('hbadges'), 'pas de badges dans les listes du match');

  // Pages stats
  r = await anon.get('/joueur/' + scorer.name);
  ok(r.text.includes('Doublé') && !r.text.includes('Duos passeur'), 'fiche joueur : badges, plus de duos passeur → buteur');
  r = await anon.get(`/joueur/${scorer.name}?vs=${passer.name}`);
  ok(r.text.includes(`Avec ${passer.name} (1)`), 'face-à-face entre deux joueurs');
  await orga.get('/orga/saisons');
  r = await orga.post('/orga/saisons/1/terminer');
  ok(r.loc.includes('/saisons/1/bilan'), 'fin de saison → redirection vers le bilan');
  r = await anon.get('/saisons/1/bilan');
  ok(r.text.includes('Meilleur buteur') && r.text.includes(scorer.name) && r.text.includes('Copier pour Discord'), 'bilan de saison avec trophées et texte Discord');
  r = await anon.get('/joueur/' + scorer.name);
  ok(r.text.includes('Trophées') && r.text.includes('Champion de saison'), 'trophées et badge champion sur la fiche joueur');

  // Nouvelle saison avec réinscription d'office, puis retrait d'un joueur
  r = await orga.post('/orga/saisons', { name: 'Saison 2', start_date: inDays(201), end_date: inDays(566), carry_over: '1' });
  ok(dec(r.loc).includes('26 joueurs de la saison précédente réinscrits'), 'nouvelle saison : joueurs précédents réinscrits d’office');
  r = await orga.get('/orga?saison=1');
  ok(r.text.includes('Saison terminée') && r.text.includes(`/orga/matchs/${matchId}"`), 'espace orga : matchs d’une saison passée accessibles');
  r = await orga.get('/orga/membres');
  const someId = new RegExp(`/orga/membres/(\\d+)/saison"[^>]*data-confirm="Retirer ${players[2].name} de la saison`).exec(r.text);
  ok(!!someId, 'bouton « Retirer de la saison »');
  r = await orga.post(`/orga/membres/${someId[1]}/saison`, { action: 'remove' });
  ok(dec(r.loc).includes('retiré de la saison'), 'joueur retiré de la saison');
  r = await orga.get('/orga/membres?filtre=hors-saison');
  ok(r.text.includes(`>${players[2].name}</a>`), 'le joueur retiré apparaît dans « Hors saison »');

  // Création de compte par un organisateur, puis le joueur choisit son mot de passe via le lien
  r = await orga.get('/orga/membres');
  ok(r.text.includes('Créer un compte'), 'membres : formulaire de création de compte');
  r = await orga.post('/orga/membres/nouveau', { pseudo: 'Côme Neuf', name: '', email: '', season: '1' });
  const created = dec(r.loc);
  const resetUrl = /lien=([^&]+)/.exec(created);
  ok(!!resetUrl && created.includes('pour=Côme Neuf') && created.includes('nouveau=1'), 'compte créé par l’orga, lien de mot de passe fourni');
  r = await orga.get(r.loc);
  ok(r.text.includes('Compte créé pour Côme Neuf') && r.text.includes('come.neuf.matchday@gmail.fr') && />Côme Neuf<\/a>[\s\S]{0,400}En saison/.test(r.text), 'compte : e-mail provisoire et inscrit à la saison');
  r = await orga.post('/orga/membres/nouveau', { pseudo: 'côme neuf' });
  ok(dec(r.loc).includes('déjà pris'), 'création refusée si le pseudo existe déjà');
  r = await orga.post('/orga/membres/nouveau', { pseudo: 'Mail Faux', email: 'pas-un-mail' });
  ok(dec(r.loc).includes('e-mail invalide'), 'création refusée si l’e-mail est invalide');
  const newbie = new Client('newbie');
  const resetPath = new URL(resetUrl[1]).pathname;
  await newbie.get(resetPath);
  r = await newbie.post(resetPath, { password: 'nouveaumdp1', password2: 'nouveaumdp1', confirm: 'nouveaumdp1' });
  ok(r.status === 302 && dec(r.loc).includes('Mot de passe modifié'), 'le joueur choisit son mot de passe via le lien');
  const relog = new Client('relog');
  r = await relog.post('/connexion', { email: 'come.neuf.matchday@gmail.fr', password: 'nouveaumdp1' });
  ok(r.status === 302 && !r.loc.includes('connexion'), 'le joueur se connecte après avoir choisi son mot de passe');
  r = await anon.post('/orga/membres/nouveau', { pseudo: 'Intrus' });
  ok(r.status !== 302 || !dec(r.loc).includes('Compte créé'), 'un non-organisateur ne peut pas créer de compte');

  // Modification du pseudo, du nom et de l'e-mail par un organisateur (d'un autre membre et le sien)
  r = await orga.get('/orga/membres?q=come');
  const comeId = /<li id="membre-(\d+)">[\s\S]{0,800}>Côme Neuf<\/a>/.exec(r.text)[1];
  ok(r.text.includes(`action="/orga/membres/${comeId}/modifier"`), 'membres : formulaire de modification du compte');
  r = await orga.post(`/orga/membres/${comeId}/modifier`, { pseudo: 'Orga', name: 'Côme', email: 'come.neuf.matchday@gmail.fr' });
  ok(dec(r.loc).includes('déjà pris'), 'renommage refusé si le pseudo appartient à un autre membre');
  r = await orga.post(`/orga/membres/${comeId}/modifier`, { pseudo: 'Côme', name: 'Côme', email: 'orga@test.fr' });
  ok(dec(r.loc).includes('déjà cet e-mail'), 'changement d’e-mail refusé s’il est déjà utilisé');
  r = await orga.post(`/orga/membres/${comeId}/modifier`, { pseudo: 'Côme Le Grand', name: 'Côme Dupont', email: 'come@test.fr' });
  ok(dec(r.loc).includes('Compte de Côme Le Grand mis à jour'), 'pseudo, nom et e-mail modifiés par l’orga');
  r = await anon.get('/joueur/' + encodeURIComponent('Côme Le Grand'));
  ok(r.status === 200 && r.text.includes('Côme Le Grand'), 'la fiche joueur suit le nouveau pseudo');
  r = await new Client('relog2').post('/connexion', { email: 'côme le grand', password: 'nouveaumdp1' });
  ok(r.status === 302 && !r.loc.includes('connexion'), 'le joueur se connecte avec son nouveau pseudo');
  r = await orga.get('/orga/membres?q=orga');
  const orgaId = /<li id="membre-(\d+)">[\s\S]{0,800}>Orga<\/a>/.exec(r.text)[1];
  r = await orga.post(`/orga/membres/${orgaId}/modifier`, { pseudo: 'ORGA', name: 'Orga Un', email: 'orga@test.fr' });
  ok(dec(r.loc).includes('mis à jour'), 'l’orga peut changer son propre pseudo (même en changeant juste la casse)');
  await orga.post(`/orga/membres/${orgaId}/modifier`, { pseudo: 'Orga', name: 'Orga Un', email: 'orga@test.fr' });
  r = await orga.get('/orga/journal');
  ok(r.text.includes('pseudo « Côme Neuf » → « Côme Le Grand »'), 'renommage inscrit au journal');
  r = await anon.post(`/orga/membres/${comeId}/modifier`, { pseudo: 'Pirate', name: 'Pirate', email: 'p@test.fr' });
  ok(r.status !== 302 || !dec(r.loc).includes('mis à jour'), 'un non-organisateur ne peut pas modifier un compte');

  // Journal et réglages
  r = await orga.get('/orga/journal');
  ok(r.text.includes('Désistement après clôture') && r.text.includes('Ordre des gardiens tiré') && r.text.includes('Feuille de match'), 'journal des actions');
  await orga.get('/orga/saisons');
  r = await orga.post('/orga/reglages', { ppm_threshold: 2, penalty_absence: 3, penalty_late: 1, late_cutoff_hour: 9 });
  ok(r.loc.includes('ok='), 'réglages enregistrés');

  console.log(failures ? `\n${failures} échec(s)` : '\nTous les tests passent');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
