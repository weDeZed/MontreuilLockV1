#!/usr/bin/env bash
# Tests des scripts de déploiement (scripts/ci/pterodactyl-*.sh) contre un faux panel Pterodactyl
# (tests/deploy/fake-panel.js) : sauvegarde avec limite atteinte et erreur 429, déploiement réussi,
# egg bloqué sur « starting », image cassée avec retour arrière, clé refusée.
# Usage : npm run test:deploy (Linux ou macOS ; nécessite bash, curl, jq et node).
cd "$(dirname "$0")/../.." || exit 1
for tool in curl jq node; do
  command -v "$tool" > /dev/null || { echo "$tool est nécessaire pour ces tests."; exit 1; }
done

export PANEL=http://localhost:8099 KEY=ptlc_test APP_KEY=ptla_test SERVER=abcd1234 GITHUB_SHA=0123456789abcdef
export SITE_URL=http://localhost:8099/site
# Attentes raccourcies : le test dure quelques secondes au lieu de plusieurs minutes.
export PTERO_RETRY_DELAY=1 DEPLOY_FIRST_WAIT=0 DEPLOY_POLL=0.3

passed=0 failed=0
# ok_if "description" commande… : la commande doit réussir.
ok_if() {
  local msg=$1; shift
  if "$@"; then echo "  ok - $msg"; passed=$((passed + 1)); else echo "  ÉCHEC - $msg"; failed=$((failed + 1)); fi
}
panel_start() {
  SCENARIO=$1 node tests/deploy/fake-panel.js > /dev/null 2>&1 &
  PANEL_PID=$!
  for _ in $(seq 1 50); do curl -s "$PANEL/_state" > /dev/null && return; sleep 0.1; done
  echo "Le faux panel ne démarre pas."; exit 1
}
panel_stop() { kill "$PANEL_PID"; wait "$PANEL_PID" 2> /dev/null; }
panel() { curl -s "$PANEL/_state" | jq -c "$1"; }
# Lance un script, garde sa sortie dans $out et son code dans $code, et l'affiche (sans les attentes répétées).
play() {
  out=$("$@" 2>&1); code=$?
  grep -v '^État du serveur : offline' <<< "$out" | sed 's/^/    /'
}
says() { grep -q "$1" <<< "$out"; }

echo "== 1. Sauvegarde : limite atteinte, 429 puis succès"
panel_start ok
play bash scripts/ci/pterodactyl-backup.sh
ok_if "termine en succès" test "$code" = 0
ok_if "ancienne sauvegarde ci- supprimée, pas la manuelle" test "$(panel .deleted)" = '["old-ci"]'
ok_if "429 réessayé" says 'HTTP 429'
ok_if "nom ci-…-0123456" says 'Sauvegarde ci-.*-0123456 lancée'
panel_stop

echo "== 2. Déploiement réussi (état running)"
panel_start ok
play bash scripts/ci/pterodactyl-deploy.sh docker.io/moi/montreuil-lock:abc
ok_if "succès" test "$code" = 0
ok_if "corps PATCH : image, egg, commande, variables" test "$(panel '.patches[0]')" = \
  '{"startup":"npm start","egg":15,"image":"docker.io/moi/montreuil-lock:abc","skip_scripts":true,"environment":{"AUTO_UPDATE":"1","NODE_ARGS":""}}'
ok_if "un seul redémarrage" test "$(panel .power)" = 1
panel_stop

echo "== 3. Déploiement, egg bloqué sur « starting » mais site qui répond"
panel_start starting
play bash scripts/ci/pterodactyl-deploy.sh docker.io/moi/montreuil-lock:abc
ok_if "succès grâce à la vérification du site" test "$code" = 0
ok_if "avertissement sur la ligne « done » de l'egg" says 'le site répond'
ok_if "pas de retour arrière" test "$(panel '.patches | length')" = 1
panel_stop

echo "== 4. Image cassée : retour arrière automatique"
panel_start ok
play bash scripts/ci/pterodactyl-deploy.sh docker.io/moi/montreuil-lock:bad
ok_if "échoue" test "$code" != 0
ok_if "image précédente remise" test "$(panel .image)" = '"ghcr.io/pelican-eggs/yolks:nodejs_22"'
ok_if "message de retour arrière" says 'Retour arrière effectué'
panel_stop

echo "== 5. Clé application refusée : erreur claire, serveur intact"
panel_start ok
APP_KEY=ptla_mauvaise play bash scripts/ci/pterodactyl-deploy.sh docker.io/moi/montreuil-lock:abc
ok_if "échoue" test "$code" != 0
ok_if "affiche la réponse du panel" says 'HTTP 403.*unauthorized'
ok_if "aucun redémarrage" test "$(panel .power)" = 0
panel_stop

echo
echo "$passed ok, $failed échec(s)"
[ "$failed" = 0 ]
