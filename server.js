// Point d'entrée du site de l'association.
process.env.TZ = process.env.TZ || 'Europe/Paris';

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
app.listen(PORT, () => console.log(`Site lancé sur http://localhost:${PORT}`));

// Arrêt propre (bouton Stop de Pterodactyl, docker stop) : dans un conteneur, Node est le processus
// n° 1 et ignore ces signaux s'il ne les gère pas lui-même.
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => { console.log('Arrêt du site.'); process.exit(0); });
}
