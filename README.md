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

## Test automatique

Une seule commande : elle démarre le site sur une base vide temporaire (port 3999), lance
`test-e2e.js`, puis arrête tout. Elle renvoie une erreur si un test échoue.

```powershell
npm test
```

Le test simule un organisateur et 25 joueurs : inscriptions simultanées, liste d'attente,
désistement, équipes, feuille de match, vote MVP, classement et ouverture programmée.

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

Le fichier `.github/workflows/ci.yml` s'exécute sur GitHub, en trois étapes :
1. **Tests** (chaque push et pull request) : `npm ci` puis `npm test`. Un test qui échoue arrête
   tout.
2. **Image Docker** (après les tests) : construit l'image et la démarre comme Pterodactyl
   (utilisateur imposé, disque monté, `SERVER_PORT`) pour vérifier que le site répond, crée sa
   base sur le disque et s'arrête proprement. Sur `main` uniquement, l'image est publiée sur
   Docker Hub (`<utilisateur>/montreuil-lock`), étiquetée avec le commit et `latest`.
3. **Déploiement** (sur `main`, si tout passe) : sauvegarde du serveur Pterodactyl (base
   comprise), passage du serveur sur la nouvelle image, redémarrage (Pterodactyl télécharge
   l'image), puis vérification. Si le serveur ne repart pas, la CI remet l'image précédente.

Les sauvegardes automatiques s'appellent `ci-…`. Quand la limite de sauvegardes du serveur est
atteinte, la plus ancienne `ci-…` non verrouillée est supprimée ; verrouille dans le panel celles à
garder. Si la sauvegarde échoue, rien n'est déployé.

Docker Hub : crée un jeton sur hub.docker.com → **Account settings → Personal access tokens**
(droits **Read & Write**), puis dans GitHub (Settings → Secrets and variables → Actions) :
- onglet **Variables** : `DOCKERHUB_USERNAME`, ton nom d'utilisateur Docker Hub ;
- onglet **Secrets** : `DOCKERHUB_TOKEN`, le jeton.

Secrets Pterodactyl à créer dans GitHub (même page, onglet **Secrets** → New repository secret) :
- `PTERODACTYL_URL` : adresse du panel, sans `/` à la fin ;
- `PTERODACTYL_API_KEY` : clé API client `ptlc_…` (panel → compte → API Credentials) ;
- `PTERODACTYL_APP_API_KEY` : clé API application `ptla_…` (panel admin → Application API),
  avec **Servers : Read & Write** (le reste sur *None*) : elle sert à changer l'image du serveur ;
- `PTERODACTYL_SERVER_ID` : les 8 caractères après `/server/` dans l'URL du serveur.

Pterodactyl télécharge l'image sans identifiants : le dépôt Docker Hub `montreuil-lock` doit
être **public** (c'est le cas par défaut quand la CI le crée ; sinon hub.docker.com →
Repositories → montreuil-lock → Settings → Visibility). S'il est privé, le déploiement s'arrête
avec un message clair, sans toucher au serveur.

Pour revenir manuellement à une version : panel admin → Servers → le serveur → **Startup** →
**Docker Image**, mets l'étiquette du commit voulu, puis redémarre.
