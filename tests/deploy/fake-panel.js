// Faux panel Pterodactyl pour tester les scripts de déploiement (lancé par tests/deploy/run.sh).
// Imite l'API client (sauvegardes, alimentation, état) et l'API application (lecture du serveur, changement
// d'image). Scénario choisi par SCENARIO : ok (démarre normalement) ou starting (l'egg ne détecte jamais la fin
// du démarrage). Une image dont le nom contient « bad » ne démarre jamais. La 1ʳᵉ création de sauvegarde
// répond 429. GET /_state renvoie l'état interne pour les vérifications ; GET /site imite le site public.
const http = require('http');
const S = process.env.SCENARIO || 'ok';
const st = {
  image: 'ghcr.io/pelican-eggs/yolks:nodejs_22', patches: [], power: 0, backupPosts: 0, deleted: [],
  backups: [
    { uuid: 'old-ci', name: 'ci-20260101', is_locked: false, created_at: '2026-01-01', completed_at: 'x', is_successful: true },
    { uuid: 'manual', name: 'avant maj', is_locked: false, created_at: '2025-12-01', completed_at: 'x', is_successful: true },
  ],
};
const send = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body ?? {})); };
http.createServer((req, res) => {
  let body = ''; req.on('data', (d) => (body += d));
  req.on('end', () => {
    const u = new URL(req.url, 'http://x'); const p = u.pathname; const auth = req.headers.authorization || '';
    if (p === '/_state') return send(res, 200, st);
    if (p === '/site') return send(res, (S === 'ok' || S === 'starting') && !st.image.includes('bad') ? 200 : 503, {});
    if (p.startsWith('/api/application/')) {
      if (auth !== 'Bearer ptla_test') return send(res, 403, { errors: [{ code: 'AccessDeniedHttpException', detail: 'This action is unauthorized.' }] });
      if (req.method === 'GET' && p === '/api/application/servers/42') return send(res, 200, { attributes: {
        id: 42, egg: 15, container: { startup_command: 'npm start', image: st.image, environment: { X: 1 } },
        relationships: { variables: { data: [
          { attributes: { env_variable: 'AUTO_UPDATE', default_value: '0', server_value: '1' } },
          { attributes: { env_variable: 'NODE_ARGS', default_value: null, server_value: null } } ] } } } });
      if (req.method === 'PATCH' && p === '/api/application/servers/42/startup') { const b = JSON.parse(body); st.patches.push(b); st.image = b.image; return send(res, 200, {}); }
      return send(res, 404, {});
    }
    if (auth !== 'Bearer ptlc_test') return send(res, 401, {});
    const base = '/api/client/servers/abcd1234';
    if (req.method === 'GET' && p === base) return send(res, 200, { attributes: { internal_id: 42, feature_limits: { backups: 2 } } });
    if (req.method === 'GET' && p === base + '/backups') return send(res, 200, { data: st.backups.map((b) => ({ attributes: b })) });
    if (req.method === 'DELETE' && p.startsWith(base + '/backups/')) { const id = p.split('/').pop(); st.deleted.push(id); st.backups = st.backups.filter((b) => b.uuid !== id); return send(res, 204); }
    if (req.method === 'POST' && p === base + '/backups') {
      st.backupPosts++;
      if (st.backupPosts === 1) return send(res, 429, { errors: [{ detail: 'Too Many Attempts.' }] });
      const b = { uuid: 'new-ci', name: JSON.parse(body).name, is_locked: false, created_at: '2026-12-18', completed_at: null, is_successful: false };
      st.backups.push(b); setTimeout(() => { b.completed_at = 'now'; b.is_successful = true; }, 1500);
      return send(res, 200, { attributes: b });
    }
    if (req.method === 'GET' && p.startsWith(base + '/backups/')) { const b = st.backups.find((x) => x.uuid === p.split('/').pop()); return send(res, 200, { attributes: b }); }
    if (req.method === 'POST' && p === base + '/power') { st.power++; return send(res, 204); }
    if (req.method === 'GET' && p === base + '/resources') {
      const state = st.image.includes('bad') ? 'offline' : S === 'starting' && !st.image.includes('yolks') ? 'starting' : 'running';
      return send(res, 200, { attributes: { current_state: state } });
    }
    send(res, 404, {});
  });
}).listen(8099, () => console.log('panel prêt'));
