// Point d'entrée du site de l'association.
process.env.TZ = process.env.TZ || 'Europe/Paris';
require('./lib/config-file').loadConfigFile(); // data/config.env (secrets Discord, SMTP…)

const path = require('path');
const express = require('express');
const { loadUser, checkCsrf } = require('./lib/auth');
const fmt = require('./lib/format');
const badge = require('./lib/badge');
const core = require('./lib/core');

const app = express();
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(express.static(path.join(__dirname, 'public'), { maxAge: '7d' }));
app.use(express.urlencoded({ extended: false, limit: '100kb' }));
app.use((req, res, next) => {
  res.locals.fmt = fmt;
  res.locals.core = core;
  res.locals.badge = badge;
  res.locals.path = req.path;
  res.locals.baseUrl = process.env.BASE_URL || `${req.protocol}://${req.get('host')}`;
  res.locals.flash = req.query.ok || null;
  res.locals.flashErr = req.query.err || null;
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});
// Après les variables de page : la page « Session expirée » en a besoin.
app.use(loadUser);
app.use(checkCsrf);
// Badges fraîchement débloqués : présentés une fois dans la modale de déblocage (pied de page).
app.use((req, res, next) => {
  res.locals.unlocked = req.user && req.method === 'GET' ? core.unseenBadges(req.user.id) : [];
  next();
});

// Rôle Discord « Samedi » : resynchronisé après toute action sur les matchs (inscription, désistement,
// liste d'attente, ajout ou retrait par un orga, fin du match…). Plusieurs actions rapprochées = une seule synchro.
const discord = require('./lib/discord');
app.use((req, res, next) => {
  if (req.method === 'POST' && /^\/(m|orga)\//.test(req.path)) res.on('finish', () => discord.schedule(core, fmt.today));
  next();
});

app.use(require('./routes/auth'));
app.use(require('./routes/public'));
app.use(require('./routes/match'));
app.use('/orga', require('./routes/admin'));

app.use((req, res) => {
  res.status(404).render('message', { title: 'Page introuvable', text: 'Ce lien ne mène nulle part. Vérifie l’adresse ou repars de l’accueil.' });
});
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  console.error(err);
  res.status(500).render('message', { title: 'Oups', text: 'Une erreur est survenue. Réessaie dans un instant.' });
});

// SERVER_PORT : port attribué par Pterodactyl.
const PORT = process.env.PORT || process.env.SERVER_PORT || 3000;
app.listen(PORT, () => {
  console.log(`Site lancé sur http://localhost:${PORT}`);
  if (discord.syncEnabled()) {
    console.log('Rôle Discord « Samedi » : synchronisation activée.');
    discord.schedule(core, fmt.today, 5000);
    // Le lendemain du match, le rôle passe aux retenus du match suivant.
    setInterval(() => discord.schedule(core, fmt.today, 0), 30 * 60 * 1000).unref();
  }
});
