// Discord : liaison des comptes (OAuth2) et rôle « Samedi » donné automatiquement aux retenus du prochain match.
// Configuration par variables d'environnement (voir le README) :
//   DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET  application Discord (liaison des comptes)
//   DISCORD_BOT_TOKEN                         bot de l'application, invité sur le serveur avec « Gérer les rôles »
//   DISCORD_GUILD_ID, DISCORD_ROLE_ID         serveur Discord et rôle à synchroniser
// Sans ces variables, la liaison et la synchronisation sont simplement désactivées.
const { get, all, getSetting, setSetting } = require('../db');

const env = (k) => String(process.env[k] || '').trim();
const API = () => env('DISCORD_API_BASE') || 'https://discord.com/api/v10';          // remplaçable pour les tests
const OAUTH = () => env('DISCORD_OAUTH_BASE') || 'https://discord.com/oauth2/authorize';

const oauthEnabled = () => !!(env('DISCORD_CLIENT_ID') && env('DISCORD_CLIENT_SECRET'));
const syncEnabled = () => !!(env('DISCORD_BOT_TOKEN') && env('DISCORD_GUILD_ID') && env('DISCORD_ROLE_ID'));

// ---------- Liaison du compte (OAuth2, scope « identify ») ----------
function authorizeUrl(state, redirectUri) {
  const q = new URLSearchParams({ client_id: env('DISCORD_CLIENT_ID'), response_type: 'code', scope: 'identify', redirect_uri: redirectUri, state, prompt: 'none' });
  return `${OAUTH()}?${q}`;
}

// Échange le code reçu contre l'identité Discord : { id, name }.
async function identify(code, redirectUri) {
  const body = new URLSearchParams({
    client_id: env('DISCORD_CLIENT_ID'), client_secret: env('DISCORD_CLIENT_SECRET'),
    grant_type: 'authorization_code', code, redirect_uri: redirectUri,
  });
  const t = await fetch(`${API()}/oauth2/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  if (!t.ok) throw new Error(`Discord a refusé la connexion (${t.status}).`);
  const { access_token: token } = await t.json();
  const u = await fetch(`${API()}/users/@me`, { headers: { Authorization: `Bearer ${token}` } });
  if (!u.ok) throw new Error(`Impossible de lire le compte Discord (${u.status}).`);
  const me = await u.json();
  return { id: String(me.id), name: me.global_name ? `${me.global_name} (@${me.username})` : `@${me.username}` };
}

// ---------- API du bot ----------
async function bot(method, path) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch(`${API()}${path}`, {
      method,
      headers: { Authorization: `Bot ${env('DISCORD_BOT_TOKEN')}`, 'X-Audit-Log-Reason': encodeURIComponent('Site Montreuil Lock : retenus du prochain match') },
    });
    if (r.status === 429) { // limite de débit : on attend ce que Discord demande
      const wait = Number((await r.json().catch(() => ({}))).retry_after || 1);
      await new Promise((res) => setTimeout(res, Math.min(wait, 10) * 1000 + 100));
      continue;
    }
    return r;
  }
  throw new Error('Discord limite les requêtes, réessaie dans un instant.');
}

// Membres du serveur qui ont le rôle (nécessite l'intent « Server Members » du bot).
async function roleHolders() {
  const role = env('DISCORD_ROLE_ID');
  const out = new Set();
  let after = '0';
  for (;;) {
    const r = await bot('GET', `/guilds/${env('DISCORD_GUILD_ID')}/members?limit=1000&after=${after}`);
    if (r.status === 403) throw new Error('Le bot ne peut pas lister les membres : active « Server Members Intent » dans le portail développeur Discord.');
    if (!r.ok) throw new Error(`Liste des membres impossible (${r.status}).`);
    const page = await r.json();
    for (const m of page) if ((m.roles || []).includes(role)) out.add(String(m.user.id));
    if (page.length < 1000) return out;
    after = page[page.length - 1].user.id;
  }
}

// ---------- Qui doit avoir le rôle ----------
// Le prochain match : saison en cours, pas annulé, pas encore terminé, aujourd'hui ou plus tard.
function targetMatch(today) {
  return get(
    `SELECT m.* FROM matches m JOIN seasons s ON s.id = m.season_id AND s.is_current = 1
     WHERE m.cancelled = 0 AND m.score_a IS NULL AND m.ended_at IS NULL AND m.date >= ?
     ORDER BY m.date, m.time LIMIT 1`, today
  );
}
function wanted(core, today) {
  const m = targetMatch(today);
  if (!m) return { match: null, players: [] };
  const ids = core.registrations(m.id).retained.filter((r) => r.user_id).map((r) => r.user_id);
  const players = ids.length
    ? all(`SELECT id, pseudo, discord_id FROM users WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids)
    : [];
  return { match: m, players };
}

// ---------- Synchronisation ----------
let running = null, again = false, timer = null;

// Donne le rôle aux retenus liés et le retire aux autres comptes liés au site.
// Les membres Discord non liés (orgas, joueurs pas encore liés, rôle donné à la main) ne sont jamais touchés.
// Résultat gardé pour la page orga.
async function sync(core, today) {
  if (!syncEnabled()) return { skipped: true };
  if (running) { again = true; return running; }
  running = (async () => {
    const res = { at: Date.now(), added: [], removed: [], missing: [], unlinked: [], error: null, match: null };
    try {
      const { match, players } = wanted(core, today());
      res.match = match ? { id: match.id, date: match.date } : null;
      const want = new Map(players.filter((p) => p.discord_id).map((p) => [p.discord_id, p.pseudo]));
      res.unlinked = players.filter((p) => !p.discord_id).map((p) => p.pseudo);
      const have = await roleHolders();
      const linked = new Map(all('SELECT discord_id, pseudo FROM users WHERE discord_id IS NOT NULL').map((u) => [u.discord_id, u.pseudo]));
      const base = `/guilds/${env('DISCORD_GUILD_ID')}/members`;
      for (const [id, pseudo] of want) {
        if (have.has(id)) continue;
        const r = await bot('PUT', `${base}/${id}/roles/${env('DISCORD_ROLE_ID')}`);
        if (r.status === 404) res.missing.push(pseudo);                 // pas (ou plus) sur le serveur Discord
        else if (!r.ok) throw new Error(r.status === 403 ? 'Le bot n’a pas le droit de donner ce rôle : place le rôle du bot au-dessus de « Samedi » et donne-lui « Gérer les rôles ».' : `Ajout du rôle impossible (${r.status}).`);
        else res.added.push(pseudo);
      }
      for (const id of have) {
        if (want.has(id) || !linked.has(id)) continue;
        const r = await bot('DELETE', `${base}/${id}/roles/${env('DISCORD_ROLE_ID')}`);
        if (!r.ok && r.status !== 404) throw new Error(r.status === 403 ? 'Le bot n’a pas le droit de retirer ce rôle : place le rôle du bot au-dessus de « Samedi ».' : `Retrait du rôle impossible (${r.status}).`);
        res.removed.push(linked.get(id));
      }
    } catch (e) {
      res.error = e.message;
      console.error('[discord]', e.message);
    }
    setSetting('discord_last_sync', JSON.stringify(res));
    return res;
  })();
  try { return await running; } finally {
    running = null;
    if (again) { again = false; schedule(core, today); }
  }
}

// Synchronisation différée : plusieurs changements rapprochés (inscriptions en rafale) n'en font qu'une.
function schedule(core, today, delay = 3000) {
  if (!syncEnabled()) return;
  clearTimeout(timer);
  timer = setTimeout(() => { sync(core, today).catch(() => {}); }, delay);
  if (timer.unref) timer.unref();
}

// Retire le rôle à un compte qui se délie (il ne serait plus géré par le site ensuite).
async function removeRole(discordId) {
  if (!syncEnabled() || !discordId) return;
  try {
    await bot('DELETE', `/guilds/${env('DISCORD_GUILD_ID')}/members/${discordId}/roles/${env('DISCORD_ROLE_ID')}`);
  } catch (e) { console.error('[discord]', e.message); }
}

function lastSync() {
  try { return JSON.parse(getSetting('discord_last_sync', '') || 'null'); } catch (e) { return null; }
}

module.exports = { oauthEnabled, syncEnabled, authorizeUrl, identify, sync, schedule, removeRole, lastSync, targetMatch, wanted };
