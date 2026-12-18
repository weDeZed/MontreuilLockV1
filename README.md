# Montreuil Lock : site de l'association

Site pour gérer les matchs du samedi : inscriptions (22 places + liste d'attente), équipes,
feuille de match, votes MVP, classement et saisons. La communication reste sur Discord :
le site génère des liens et des textes à copier.

## Lancer en local

Prérequis : Node.js 22.13 ou plus récent.

```powershell
npm install
```

```powershell
npm start
```

Ensuite, ouvre http://localhost:3000. **Le premier compte créé devient organisateur.**
Commence par créer une saison (Organisation → Saisons), puis un match.

Les données sont dans `data/asso.db` (SQLite). Sauvegarde ce fichier régulièrement.

## Mettre en ligne

Le site a besoin d'un serveur Node qui reste allumé et d'un disque persistant pour `data/`.
Par exemple : un petit VPS, Railway, Render ou Fly.io (avec un volume monté).

Variables d'environnement :

| Variable | Rôle |
|---|---|
| `PORT` | Port d'écoute (3000 par défaut) |
| `DATA_DIR` | Dossier de la base (par défaut `./data`) : à placer sur le volume persistant |
| `BASE_URL` | Adresse publique, ex. `https://foot.mondomaine.fr` (utilisée dans les liens copiés) |
| `TZ` | Fuseau horaire (`Europe/Paris` par défaut) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Envoi de l'e-mail « mot de passe oublié » |

Sans SMTP configuré, le lien de réinitialisation s'affiche dans la console du serveur. Un
organisateur peut aussi générer un lien depuis **Organisation → Membres → Lien mot de passe**
et l'envoyer en message privé sur Discord.

Mets le site derrière HTTPS (le copier-coller du presse-papiers et les cookies sécurisés en
ont besoin).

## Règles appliquées

- Ordre d'inscription : heure du serveur, premier arrivé premier servi. Les 22 premiers sont
  retenus, les suivants sont en liste d'attente. Un désistement fait remonter le premier en attente.
- Barème : victoire 1 pt (par joueur de l'équipe gagnante), but 2, passe décisive 1, MVP 3,
  MVP défensif 3.
- Vote : seuls les joueurs présents dans une équipe (membres, pas les invités) peuvent voter, un
  vote par catégorie, non modifiable. Égalité → l'organisateur départage.
- Format : un match ne compte (stats, classement, vote MVP) que s'il se joue à 11 contre 11
  (joueurs cochés « présent » sur la feuille de match). Sinon il apparaît « non comptabilisé ».
- Feuille de match : les buts et les passes décisives sont saisis un par un, chacun sur sa ligne.
  « But » (équipe, buteur, minute facultative), « Passe décisive » (équipe, passeur, minute
  facultative) ou « Contre son camp » (équipe qui reçoit le but, auteur choisi dans l'équipe adverse).
  Une passe n'est rattachée à aucun but : on ne note pas qui a fait la passe à qui. Le score compte
  tous les buts, CSC compris ; les passes ne le changent pas (un message signale une équipe avec plus
  de passes que de buts). Un CSC ne donne ni but, ni passe, ni point : il n'apparaît que dans un
  compteur informatif sur la fiche du joueur. Le résultat affiche une ligne par but, puis les passeurs
  de chaque équipe. Les CSC saisis avant la version 1 n'ont pas d'auteur : un organisateur le
  renseigne en rouvrant la feuille.
- Absences et désistements : un retenu décoché « présent » est compté absent non prévenu. Il
  perd sa priorité sur ses 2 prochaines inscriptions (il passe derrière les inscrits sans
  pénalité). Un désistement après la clôture reste possible jusqu'au jour du match à 8h, mais
  coûte 1 inscription à priorité réduite ; le premier de la liste d'attente prend la place et
  les organisateurs voient une alerte. Ces trois valeurs se règlent dans Saisons & réglages.
- Invités : pour les personnes de passage, un organisateur peut ajouter un invité sans compte
  (aux retenus ou comme remplaçant dans une équipe). Il est signalé partout par une étiquette
  « invité » (listes, terrain, résultat, textes Discord). Ses buts et passes se saisissent sur la
  feuille de match et s'affichent dans le résultat du match, mais ne comptent ni au classement,
  ni dans les badges. Il ne vote pas et ne peut pas être MVP. Il compte bien
  comme joueur présent pour le 11 contre 11.
- Stades : ils se créent dans Organisation → Stades (nom, adresse, infos pratiques) et se
  choisissent à la création du match. La page du match affiche un lien « Itinéraire ».
- Composition : l'outil « Composer les équipes » (Organisation → match) affiche deux terrains.
  Sur ordinateur on glisse-dépose les joueurs sur les postes (schéma au choix par équipe :
  4-4-2, 4-3-3, 3-5-2…) ; sur téléphone on touche un joueur puis un poste. Le tirage au sort
  place chacun selon ses postes préférés. Une fois publiée, la compo s'affiche sur le terrain
  dans la page du match.
- Saisons : un joueur crée son compte, puis un organisateur l'inscrit à la saison
  (Organisation → Membres → Hors saison, inscription groupée possible).
- Fin du match : après la partie, un organisateur clique « Terminer le match » (page du match
  dans Organisation). Les inscriptions et désistements sont figés, puis la feuille de match
  (score, buteurs, présents) et le vote MVP se débloquent. « Rouvrir » annule une fin par erreur
  tant que la feuille n'est pas saisie.
- Badges (succès) : 28 badges (matchs joués, buts, triplé, quadruplé, MVP, séries, trophées…)
  se débloquent automatiquement et sont datés. Ils sont dessinés en SVG (composant
  `views/partials/badge.ejs`, dessin dans `lib/badge.js`, aucun emoji) : la forme du cadre donne la
  catégorie (cercle attaque, hexagone défense, blason leadership, losange assiduité), la couleur
  métal la rareté (bronze, argent, or, platine). Un badge verrouillé est gris, avec un cadenas et
  un anneau de progression. À la connexion suivante, chaque nouveau badge est présenté une fois
  dans une animation plein écran. Chaque joueur en affiche jusqu'à 3 à côté de son
  pseudo (choix dans Mon compte, sinon ses plus rares) ; ils n'apparaissent pas dans les listes
  d'inscrits. Organisation → Badges liste tous les badges, leur condition et qui les a.
- Gardiens : un tirage au sort donne, pour chaque équipe, l'ordre de passage dans les buts.
- Journal : chaque action des organisateurs (et chaque désistement tardif) est tracée dans
  Organisation → Journal.
- Fin de saison : terminer une saison attribue les trophées (champion, meilleur buteur,
  meilleur passeur, MVP, MVP défensif, plus régulier, meilleure moyenne) et ouvre la page
  bilan, avec un texte prêt à copier pour Discord.
- Classement : uniquement les membres inscrits à la saison, remis à zéro à chaque saison.
  Le tri « points par match » n'affiche que les joueurs ayant le nombre minimum de matchs
  (réglable dans Saisons & réglages, 3 par défaut).
- Un compte désactivé ne peut plus se connecter ; ses statistiques passées sont conservées.

## Tests

Trois suites, chacune dans son dossier :

| Commande | Dossier | Ce qu'elle vérifie |
|---|---|---|
| `npm run test:unit` | `tests/unit` | Fonctions du site prises une à une (`node:test`) : dates, échappement HTML, mots de passe, redirections, liste d'attente, pénalités, points du classement. Quelques secondes. |
| `npm run test:e2e` | `tests/e2e` | Démarre le vrai site sur une base vide (port 3999) et joue un scénario complet : un organisateur et 25 joueurs, inscriptions simultanées, liste d'attente, désistements, équipes, feuille de match, vote MVP, classement. |
| `npm run test:deploy` | `tests/deploy` | Scripts de sauvegarde et de déploiement joués contre un faux panel Pterodactyl : limite de sauvegardes, erreur 429, egg bloqué sur « starting », image cassée avec retour arrière, clé refusée. Linux ou macOS (bash, curl, jq). |

`npm test` lance les tests unitaires puis de bout en bout. Chaque commande renvoie une erreur si
un test échoue. Les tests utilisent toujours une base temporaire, jamais `data/`.

## Image Docker

Le `Dockerfile` construit une image du site, utilisable telle quelle comme image de serveur
Pterodactyl. Le code est dans `/app` ; la base et `config.env` restent sur le disque du serveur,
dans `/home/container/data`. Aucune donnée ni aucun secret n'entre dans l'image (`.dockerignore`).

```powershell
docker build -t montreuil-lock .
```
```powershell
docker run -p 3000:3000 -v montreuil-data:/home/container/data montreuil-lock
```

## Intégration et déploiement continus (GitHub Actions)

La pipeline est découpée en un fichier par étape, enchaînés par `ci.yml` :

```
push / pull request
  └─ ci.yml (CI/CD)
       ├─ tests.yml    Tests unitaires │ Tests de bout en bout │ Tests des scripts de déploiement   (en parallèle)
       ├─ docker.yml   Construire l'image → la tester comme Pterodactyl → la publier (main uniquement)
       └─ deploy.yml   Sauvegarde → nouvelle image → redémarrage → vérification          (main uniquement)
```

| Fichier | Quand | Rôle |
|---|---|---|
| `.github/workflows/ci.yml` | chaque push et pull request vers `main` | Enchaîne les étapes ; une étape ne démarre que si la précédente est verte. Un nouveau push sur une branche annule le run en cours de cette branche. |
| `.github/workflows/tests.yml` | appelé par `ci.yml` | Les trois suites de tests, en parallèle. |
| `.github/workflows/docker.yml` | appelé par `ci.yml` | Construit l'image et la démarre comme Pterodactyl (`scripts/ci/docker-smoke-test.sh`) : le site doit répondre, créer sa base sur le disque monté et s'arrêter proprement. Depuis `main`, la publie sur Docker Hub (`<utilisateur>/montreuil-lock`, étiquettes commit et `latest`). |
| `.github/workflows/deploy.yml` | appelé par `ci.yml` sur `main`, ou à la main | Vérifie que l'image est téléchargeable, sauvegarde le serveur (`scripts/ci/pterodactyl-backup.sh`), passe le serveur sur la nouvelle image et redémarre (`scripts/ci/pterodactyl-deploy.sh`). Si le serveur ne repart pas, remet l'image précédente. |

Sur une branche ou une pull request, l'image est construite et testée mais ni publiée ni
déployée : le job Déploiement apparaît « skipped ». Il ne tourne qu'après une fusion dans `main`.

**Revenir à une version précédente :** **Actions → Déploiement → Run workflow**, puis indique
l'image voulue, ex. `docker.io/<utilisateur>/montreuil-lock:<commit>` (les étiquettes sont
listées sur Docker Hub). La sauvegarde et la vérification se font comme d'habitude.

**Sauvegardes :** elles s'appellent `ci-…`. Quand la limite du serveur est atteinte, la plus
ancienne `ci-…` non verrouillée est supprimée ; verrouille dans le panel celles à garder. Si le
panel limite les requêtes (erreur 429, par défaut 2 sauvegardes par 10 minutes), la pipeline
attend et réessaie. Si la sauvegarde échoue, rien n'est déployé.

**Vérification après redémarrage :** le déploiement est réussi quand Pterodactyl affiche
« running ». Pterodactyl ne le fait que s'il reconnaît la ligne de fin de démarrage : règle la
*Start Configuration* de l'egg sur `{"done": "Site lancé"}` (Admin → Nests → l'egg →
Configuration). À défaut, si la variable `SITE_URL` est renseignée et que le site répond, le
déploiement est quand même jugé réussi, avec un avertissement.

### Réglages GitHub

Dans le dépôt : **Settings → Secrets and variables → Actions**.

Onglet **Variables** (visibles dans les journaux, pas secrètes) :
- `DOCKERHUB_USERNAME` : ton nom d'utilisateur Docker Hub ;
- `SITE_URL` : adresse publique du site, ex. `https://matchdaymontreuil.fr` (facultative,
  sert à vérifier que le site répond après un déploiement).

Onglet **Secrets** :
- `DOCKERHUB_TOKEN` : jeton Docker Hub (hub.docker.com → Account settings → Personal access
  tokens, droits **Read & Write**) ;
- `PTERODACTYL_URL` : adresse du panel, sans `/` à la fin ;
- `PTERODACTYL_API_KEY` : clé API client `ptlc_…` (panel → compte → API Credentials) ;
- `PTERODACTYL_APP_API_KEY` : clé API application `ptla_…` (panel admin → Application API),
  avec **Servers : Read & Write** et le reste sur *None* : elle sert à changer l'image du serveur ;
- `PTERODACTYL_SERVER_ID` : les 8 caractères après `/server/` dans l'URL du serveur.

Pterodactyl télécharge l'image sans identifiants : le dépôt Docker Hub `montreuil-lock` doit
être **public** (c'est le cas par défaut quand la CI le crée). S'il est privé, le déploiement
s'arrête avec un message clair, sans toucher au serveur.

Pour revenir manuellement à une version depuis le panel : Admin → Servers → le serveur →
**Startup** → **Docker Image**, mets l'étiquette voulue, puis redémarre.
