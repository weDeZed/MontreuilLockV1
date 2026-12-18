# shellcheck shell=bash
# Fonctions communes pour appeler l'API Pterodactyl depuis la CI (à inclure avec `source`).
# Variables attendues : PANEL (adresse du panel), KEY (clé client ptlc_), APP_KEY (clé application ptla_).
#
#   client GET  /api/client/servers/xxxx           → API client (clé ptlc_)
#   app    PATCH /api/application/servers/3 '{...}' → API application (clé ptla_)
#
# En cas de limite de requêtes (HTTP 429), on attend et on réessaie (10 fois 60 s au plus).
# En cas d'erreur, la réponse du panel est affichée : elle donne la vraie raison (droits, valeur refusée…).

_ptero() {
  local key=$1 method=$2 path=$3 data=${4:-}
  local args=(-sS -o "$_PTERO_BODY" -w '%{http_code}' -X "$method"
    -H "Authorization: Bearer $key" -H "Accept: Application/vnd.pterodactyl.v1+json" -H "Content-Type: application/json")
  [ -n "$data" ] && args+=(-d "$data")
  local code tries=0
  while :; do
    if ! code=$(curl "${args[@]}" "$PANEL$path"); then
      echo "::error::Panel Pterodactyl injoignable ($method $path)." >&2
      return 1
    fi
    if [ "$code" = 429 ] && [ "$tries" -lt 10 ]; then
      tries=$((tries + 1))
      echo "Le panel limite les requêtes (HTTP 429) : nouvel essai dans ${PTERO_RETRY_DELAY:-60} s ($tries/10)…" >&2
      sleep "${PTERO_RETRY_DELAY:-60}"
      continue
    fi
    if [ "$code" -ge 400 ]; then
      echo "::error::$method $path → HTTP $code : $(head -c 600 "$_PTERO_BODY")" >&2
      return 1
    fi
    cat "$_PTERO_BODY"
    return 0
  done
}
_PTERO_BODY=$(mktemp)
trap 'rm -f "$_PTERO_BODY"' EXIT

client() { _ptero "$KEY" "$@"; }
app() { _ptero "$APP_KEY" "$@"; }
