#!/usr/bin/env bash
# Démarre l'image comme Wings (Pterodactyl) et vérifie qu'elle fonctionne :
# utilisateur imposé (988), disque du serveur monté sur /home/container, port fourni par SERVER_PORT.
# Contrôles : le site répond, la base est créée sur le disque monté, l'arrêt est propre.
# Usage : docker-smoke-test.sh <image>
set -euo pipefail
IMAGE=${1:?image à tester}
PORT=${SMOKE_PORT:-8080}
NAME="smoke-$$"
disk=$(mktemp -d)
chmod 777 "$disk"
cleanup() { docker rm -f "$NAME" > /dev/null 2>&1 || true; rm -rf "$disk" 2> /dev/null || true; }
trap cleanup EXIT
fail() { echo "::error::$1"; docker logs "$NAME" 2>&1 | tail -30; exit 1; }

docker run -d --name "$NAME" --user 988:988 -v "$disk:/home/container" -e SERVER_PORT="$PORT" -p "$PORT:$PORT" "$IMAGE" > /dev/null

page=""
for _ in $(seq 1 30); do
  if page=$(curl -sf "http://localhost:$PORT/"); then break; fi
  sleep 1
done
grep -q "Montreuil Lock" <<< "$page" || fail "Le site ne répond pas dans le conteneur."
echo "ok - le site répond sur le port $PORT (SERVER_PORT)"

docker exec "$NAME" test -f /home/container/data/asso.db || fail "La base n'a pas été créée sur le disque du serveur."
echo "ok - base créée sur le disque monté (/home/container/data)"

docker stop -t 10 "$NAME" > /dev/null
logs=$(docker logs "$NAME" 2>&1)
grep -q "Arrêt du site" <<< "$logs" || fail "Le site ne s'arrête pas proprement (signal ignoré)."
echo "ok - arrêt propre"
echo "Image OK : $IMAGE"
