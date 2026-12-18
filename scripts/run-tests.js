// Lance les tests de bout en bout en une commande (`npm test`) :
// démarre le site sur une base vide temporaire, attend qu'il réponde, exécute test-e2e.js, puis arrête tout.
// Utilisé en local et par GitHub Actions. Le code de sortie est celui des tests (0 = tout passe).
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const port = process.env.TEST_PORT || '3999';
const base = `http://localhost:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'montreuil-lock-test-'));

let server = null, fake = null;
let serverLog = '';

const cleanup = () => {
  if (fake) fake.server.close();
  if (server && !server.killed) server.kill();
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (e) { /* Windows : fichier encore ouvert */ }
};
const fail = (msg) => {
  console.error(msg);
  if (serverLog) console.error('--- Journal du serveur ---\n' + serverLog);
  cleanup();
  process.exit(1);
};
let finished = false;

(async () => {
  // Faux Discord (liaison des comptes et rôle « Samedi ») : aucun appel au vrai Discord pendant les tests.
  fake = await require('./fake-discord').start();
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js'], {
    cwd: root,
    env: { ...process.env, PORT: port, DATA_DIR: dataDir, BASE_URL: base, SMTP_HOST: '', ...fake.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (d) => { serverLog += d; });
  server.stderr.on('data', (d) => { serverLog += d; });
  server.on('exit', (code) => { if (!finished) fail(`Le serveur s'est arrêté (code ${code}) avant la fin des tests.`); });

  // Attend que notre serveur ait démarré (« Site lancé ») puis qu'il réponde, 30 s maximum.
  // Si le port est déjà pris, le serveur s'arrête et le test échoue au lieu de viser un autre site.
  const deadline = Date.now() + 30000;
  for (;;) {
    if (serverLog.includes('Site lancé')) {
      try { await fetch(base + '/'); break; } catch (e) { /* pas encore prêt */ }
    }
    if (Date.now() > deadline) return fail(`Le site ne répond pas sur ${base} après 30 s.`);
    await new Promise((r) => setTimeout(r, 300));
  }
  const tests = spawn(process.execPath, ['test-e2e.js'], { cwd: root, env: { ...process.env, BASE: base, DISCORD_FAKE: fake.base }, stdio: 'inherit' });
  tests.on('exit', (code) => {
    finished = true;
    if (code !== 0 && serverLog.match(/error/i)) console.error('--- Journal du serveur ---\n' + serverLog);
    cleanup();
    process.exit(code ?? 1);
  });
})();
