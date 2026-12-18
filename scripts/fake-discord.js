// Faux Discord pour les tests : imite l'OAuth2 (liaison des comptes) et l'API des rôles du bot.
// Le code OAuth « u-<id> » correspond à l'utilisateur Discord <id>. Membres du serveur : 1001 à 1030 et 9999
// (9999 a déjà le rôle, donné « à la main »). L'utilisateur 2000 existe mais n'est pas sur le serveur.
// GET /_state renvoie les membres qui ont le rôle.
const http = require('http');

const GUILD = 'guild1';
const ROLE = 'role-samedi';
const BOT = 'bot-token-test';

function start() {
  const members = new Map();
  for (let i = 1001; i <= 1030; i++) members.set(String(i), new Set());
  members.set('9999', new Set([ROLE]));

  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const send = (code, data) => {
        res.writeHead(code, { 'Content-Type': 'application/json' });
        res.end(data === undefined ? '' : JSON.stringify(data));
      };
      const p = url.pathname.replace(/^\/api/, '');
      if (p === '/_state') return send(200, { role: [...members].filter(([, r]) => r.has(ROLE)).map(([id]) => id).sort() });
      if (req.method === 'POST' && p === '/oauth2/token') {
        const f = new URLSearchParams(body);
        if (f.get('client_id') !== 'cid' || f.get('client_secret') !== 'csecret' || !/^u-\d+$/.test(f.get('code') || '')) return send(400, { error: 'invalid_grant' });
        return send(200, { access_token: 'tok-' + f.get('code').slice(2), token_type: 'Bearer' });
      }
      if (req.method === 'GET' && p === '/users/@me') {
        const m = /^Bearer tok-(\d+)$/.exec(req.headers.authorization || '');
        if (!m) return send(401, { message: '401: Unauthorized' });
        return send(200, { id: m[1], username: 'user' + m[1], global_name: m[1] === '1001' ? 'Joueur Discord' : null });
      }
      if (req.headers.authorization !== `Bot ${BOT}`) return send(401, { message: '401: Unauthorized' });
      if (req.method === 'GET' && p === `/guilds/${GUILD}/members`) {
        const after = BigInt(url.searchParams.get('after') || '0');
        const limit = Number(url.searchParams.get('limit') || 1);
        const list = [...members].filter(([id]) => BigInt(id) > after).sort((a, b) => (BigInt(a[0]) < BigInt(b[0]) ? -1 : 1)).slice(0, limit);
        return send(200, list.map(([id, roles]) => ({ user: { id }, roles: [...roles] })));
      }
      const m = new RegExp(`^/guilds/${GUILD}/members/(\\d+)/roles/(.+)$`).exec(p);
      if (m && (req.method === 'PUT' || req.method === 'DELETE')) {
        if (m[2] !== ROLE) return send(404, { message: 'Unknown Role' });
        const roles = members.get(m[1]);
        if (!roles) return send(404, { message: 'Unknown Member' });
        if (req.method === 'PUT') roles.add(ROLE); else roles.delete(ROLE);
        return send(204);
      }
      send(404, { message: 'Not found' });
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    const base = `http://127.0.0.1:${server.address().port}`;
    resolve({
      server,
      base,
      env: {
        DISCORD_API_BASE: base + '/api', DISCORD_OAUTH_BASE: base + '/oauth2/authorize',
        DISCORD_CLIENT_ID: 'cid', DISCORD_CLIENT_SECRET: 'csecret', DISCORD_BOT_TOKEN: BOT,
        DISCORD_GUILD_ID: GUILD, DISCORD_ROLE_ID: ROLE, DISCORD_FAKE: base,
      },
    });
  }));
}

module.exports = { start };
