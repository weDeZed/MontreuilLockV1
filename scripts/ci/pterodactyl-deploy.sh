#!/usr/bin/env bash
# Fait tourner le serveur Pterodactyl sur une nouvelle image Docker, puis vérifie qu'il repart.
# Usage : pterodactyl-deploy.sh <image>
# 1. Lit l'image actuelle (pour pouvoir revenir en arrière).
# 2. Change l'image du serveur (API application), en gardant la commande de démarrage, l'egg et les variables.
# 3. Redémarre : Pterodactyl télécharge l'image.
# 4. Vérifie : état « running », ou, si l'egg ne reconnaît pas la ligne de démarrage (état bloqué sur
#    « starting »), le site répond sur SITE_URL.
# 5. Si le serveur ne repart pas : remet l'image précédente et échoue.
# Variables : PANEL, KEY, APP_KEY, SERVER, SITE_URL (facultative).
# DEPLOY_FIRST_WAIT et DEPLOY_POLL (secondes) ne servent qu'à accélérer les tests du script.
set -euo pipefail
source "$(dirname "$0")/pterodactyl-api.sh"
IMAGE=${1:?image à déployer}

# L'API application identifie le serveur par son numéro interne.
id=$(client GET "/api/client/servers/$SERVER" | jq -r '.attributes.internal_id')
srv=$(app GET "/api/application/servers/$id?include=variables")
previous=$(echo "$srv" | jq -r '.attributes.container.image')
echo "Image actuelle : $previous"
echo "Nouvelle image : $IMAGE"

set_image() {
  local body
  body=$(echo "$srv" | jq --arg img "$1" '{
    startup: .attributes.container.startup_command,
    egg: .attributes.egg,
    image: $img,
    skip_scripts: true,
    environment: ([.attributes.relationships.variables.data[].attributes
      | {key: .env_variable, value: (.server_value // .default_value // "")}] | from_entries)
  }')
  app PATCH "/api/application/servers/$id/startup" "$body" > /dev/null
}

restart() {
  client POST "/api/client/servers/$SERVER/power" '{"signal":"restart"}' > /dev/null
  echo "Redémarrage demandé."
}

site_up() {
  [ -n "${SITE_URL:-}" ] && curl -sf -o /dev/null --max-time 10 "$SITE_URL"
}

# Attend que le serveur tourne (4 min max : le premier démarrage télécharge l'image).
wait_up() {
  local state
  sleep "${DEPLOY_FIRST_WAIT:-15}"
  for i in $(seq 1 45); do
    state=$(client GET "/api/client/servers/$SERVER/resources" | jq -r '.attributes.current_state')
    echo "État du serveur : $state"
    if [ "$state" = "running" ]; then
      site_up && echo "Le site répond : $SITE_URL"
      return 0
    fi
    # Conteneur démarré mais phrase de démarrage non reconnue par l'egg : on se fie au site lui-même.
    if [ "$state" = "starting" ] && [ "$i" -ge 3 ] && site_up; then
      echo "::warning::Pterodactyl affiche encore « starting », mais le site répond ($SITE_URL). Pense à régler la ligne « done » de l'egg sur « Site lancé »."
      return 0
    fi
    sleep "${DEPLOY_POLL:-5}"
  done
  return 1
}

set_image "$IMAGE"
restart
if wait_up; then
  echo "Déployé : $IMAGE"
  echo "### Déployé : \`$IMAGE\` (avant : \`$previous\`)" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
  exit 0
fi

echo "::error::Le serveur ne repart pas avec $IMAGE : retour à $previous."
set_image "$previous"
restart
if wait_up; then
  echo "::error::Retour arrière effectué : le site tourne de nouveau sur $previous. Regarde la console Pterodactyl."
else
  echo "::error::Le retour arrière n'a pas suffi. Regarde la console Pterodactyl, et restaure la sauvegarde si besoin."
fi
exit 1
