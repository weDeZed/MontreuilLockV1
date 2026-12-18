#!/usr/bin/env bash
# Sauvegarde le serveur Pterodactyl (fichiers et base de données) avant un déploiement.
# - Limite de sauvegardes atteinte : supprime la plus ancienne sauvegarde automatique (« ci-… », non verrouillée).
# - Attend la fin de la sauvegarde (10 min max). Si elle échoue, le déploiement s'arrête.
# Variables : PANEL, KEY, SERVER.
set -euo pipefail
source "$(dirname "$0")/pterodactyl-api.sh"
base="/api/client/servers/$SERVER"

limit=$(client GET "$base" | jq '.attributes.feature_limits.backups')
if [ "$limit" = "0" ]; then
  echo "::warning::Ce serveur n'autorise aucune sauvegarde Pterodactyl : déploiement sans sauvegarde."
  exit 0
fi

backups=$(client GET "$base/backups")
count=$(echo "$backups" | jq '.data | length')
echo "Sauvegardes : $count / $limit"
if [ "$count" -ge "$limit" ]; then
  oldest=$(echo "$backups" | jq -r '[.data[].attributes | select((.name | startswith("ci-")) and (.is_locked | not))] | sort_by(.created_at) | .[0].uuid // empty')
  if [ -z "$oldest" ]; then
    echo "::error::Limite de $limit sauvegarde(s) atteinte et aucune sauvegarde « ci-… » à supprimer. Supprime une sauvegarde dans le panel."
    exit 1
  fi
  echo "Limite atteinte : suppression de l'ancienne sauvegarde $oldest"
  client DELETE "$base/backups/$oldest" > /dev/null
fi

name="ci-$(date -u +%Y%m%d-%H%M%S)-${GITHUB_SHA:0:7}"
uuid=$(client POST "$base/backups" "{\"name\":\"$name\"}" | jq -r '.attributes.uuid')
echo "Sauvegarde $name lancée ($uuid)"
for _ in $(seq 1 120); do
  b=$(client GET "$base/backups/$uuid")
  if [ "$(echo "$b" | jq -r '.attributes.completed_at')" != "null" ]; then
    if [ "$(echo "$b" | jq -r '.attributes.is_successful')" = "true" ]; then
      echo "Sauvegarde terminée."
      echo "Sauvegarde : \`$name\`" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
      exit 0
    fi
    echo "::error::La sauvegarde a échoué : déploiement annulé."
    exit 1
  fi
  sleep "${DEPLOY_POLL:-5}"
done
echo "::error::La sauvegarde ne s'est pas terminée en 10 minutes : déploiement annulé."
exit 1
