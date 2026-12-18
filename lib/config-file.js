// Réglages secrets lus depuis data/config.env (une ligne CLE=valeur, # pour un commentaire).
// Utile sur Pterodactyl, où l'on ne peut pas ajouter ses propres variables d'environnement.
// Le dossier data/ n'est pas versionné : les secrets ne partent jamais sur GitHub.
// Une variable d'environnement déjà définie garde la priorité.
const fs = require('fs');
const path = require('path');

function loadConfigFile() {
  const file = path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'config.env');
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return; }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i <= 0) continue;
    const key = line.slice(0, i).trim();
    let value = line.slice(i + 1).trim();
    if (/^(["']).*\1$/.test(value)) value = value.slice(1, -1);
    if (process.env[key] === undefined || process.env[key] === '') process.env[key] = value;
  }
  console.log('Réglages lus depuis data/config.env.');
}

module.exports = { loadConfigFile };
