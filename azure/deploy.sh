#!/usr/bin/env bash
# Build one service's image in Azure Container Registry and create or update its
# Azure Container App. Called by .github/workflows/azure-deploy.yml; you can
# also run it yourself after `az login`.
#
# Required env:
#   AZURE_RG, AZURE_ACR, AZURE_ENV   from the bootstrap (GitHub environment "azure")
#   APP          Container App name (lowercase, dashes), e.g. barber, unisocial-api
#   APP_ENV      the service's environment as .env text (KEY=value per line) —
#                paste it from Railway (Variables → Raw Editor) or Vercel
# Optional env:
#   DOCKERFILE   default Dockerfile (path from the repo root, not CONTEXT)
#   CONTEXT      default .
#   TARGET       Docker build stage          IMAGE     image name, default $APP
#   SKIP_BUILD   1 = reuse IMAGE:TAG (another service already built it)
#   TAG          image tag, default the git commit
#   PORT         container port (ingress); empty = no ingress (a worker)
#   INGRESS      external (default) or internal
#   MIN, MAX     replicas, default 0 and 1
#   CPU, MEMORY  default 0.5 and 1.0Gi
#   COMMAND, ARGS  override the image's start command (space-separated)
#   AZURE_DATABASE_URL  replaces each key in DB_KEYS (default DATABASE_URL)
#   AZURE_REDIS_URL     replaces REDIS_URL when set
#   OVERRIDES    extra KEY=value lines applied last (e.g. staging switches)
#   DROP_KEYS    keys to leave out (space-separated)

set -euo pipefail

: "${AZURE_RG:?}" "${AZURE_ACR:?}" "${AZURE_ENV:?}" "${APP:?}"
DOCKERFILE="${DOCKERFILE:-Dockerfile}"
CONTEXT="${CONTEXT:-.}"
IMAGE="${IMAGE:-$APP}"
TAG="${TAG:-$(git rev-parse --short=12 HEAD 2>/dev/null || date +%s)}"
INGRESS="${INGRESS:-external}"
MIN="${MIN:-0}"; MAX="${MAX:-1}"
CPU="${CPU:-0.5}"; MEMORY="${MEMORY:-1.0Gi}"
DB_KEYS="${DB_KEYS:-DATABASE_URL}"
REGISTRY="$AZURE_ACR.azurecr.io"
FULL_IMAGE="$REGISTRY/$IMAGE:$TAG"

# ── Parse the .env text into KEY -> value ────────────────────────────────────
declare -A VARS=()
declare -a ORDER=()
put() { [[ -v "VARS[$1]" ]] || ORDER+=("$1"); VARS[$1]="$2"; }
parse_env() {
  local line key val
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    [[ "$line" =~ ^[[:space:]]*(#|$) ]] && continue
    line="${line#export }"
    [[ "$line" == *=* ]] || continue
    key="${line%%=*}"; key="${key//[[:space:]]/}"
    val="${line#*=}"
    # strip one pair of matching surrounding quotes
    if [[ "$val" =~ ^\"(.*)\"$ ]] || [[ "$val" =~ ^\'(.*)\'$ ]]; then val="${BASH_REMATCH[1]}"; fi
    # Values pasted into Vercel often end in a line break, which arrives as a
    # literal \n and breaks keys like Clerk's. Trim it and trailing spaces.
    while [[ "$val" == *'\n' ]]; do val="${val%\\n}"; done
    # A value saved with its own quotation marks (KEY="…" pasted into a
    # dashboard's value box) arrives as \"…\": take the marks off.
    val="${val//\\\"/\"}"
    if [[ "$val" =~ ^\"(.*)\"$ ]] || [[ "$val" =~ ^\'(.*)\'$ ]]; then val="${BASH_REMATCH[1]}"; fi
    val="${val%"${val##*[![:space:]]}"}"
    [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
    put "$key" "$val"
  done <<< "$1"
}
parse_env "${APP_ENV:-}"
if [ -n "${AZURE_DATABASE_URL:-}" ]; then
  for k in $DB_KEYS; do put "$k" "$AZURE_DATABASE_URL"; done
fi
if [ -n "${AZURE_REDIS_URL:-}" ]; then put REDIS_URL "$AZURE_REDIS_URL"; fi
parse_env "${OVERRIDES:-}"
for k in ${DROP_KEYS:-}; do unset "VARS[$k]"; done
# Never use a value that is still Vercel-encrypted ({"v":"v2",…} in base64).
for k in "${ORDER[@]}"; do
  if [[ -v "VARS[$k]" && "${VARS[$k]}" == eyJ2Ijoi* ]]; then
    echo "::warning::$k is still encrypted from Vercel; left out. Re-run azure/import-env.sh."
    unset "VARS[$k]"
  fi
done
if [ -n "${PORT:-}" ]; then put PORT "$PORT"; fi

echo "Variables for $APP (names only): ${ORDER[*]:-none}"
# Public build values (they ship to every browser anyway): show their shape.
for k in "${ORDER[@]}"; do
  [[ -v "VARS[$k]" ]] || continue
  if [[ "$k" == NEXT_PUBLIC_*KEY* || "$k" == VITE_*KEY* || "$k" == CLERK_PUBLISHABLE_KEY ]]; then
    v="${VARS[$k]}"; echo "  $k: ${#v} chars, starts '${v:0:12}', ends '${v: -4}'"
  fi
done

# ── Build in ACR (no local Docker needed) ────────────────────────────────────
if [ "${SKIP_BUILD:-0}" != "1" ]; then
  build_args=()
  public_env=""
  for k in "${ORDER[@]}"; do
    [[ -v "VARS[$k]" ]] || continue
    if [[ "$k" == NEXT_PUBLIC_* || "$k" == VITE_* ]]; then
      build_args+=(--build-arg "$k=${VARS[$k]}")
      public_env+="$k=${VARS[$k]}"$'\n'
    fi
  done
  # Same public values as one base64 blob, for Dockerfiles that write .env.production.
  build_args+=(--build-arg "BUILD_ENV_B64=$(printf '%s' "$public_env" | base64 -w0)")
  target_args=()
  [ -n "${TARGET:-}" ] && target_args=(--target "$TARGET")
  echo "▶ Building $FULL_IMAGE ($DOCKERFILE${TARGET:+, target $TARGET})"
  az acr build -r "$AZURE_ACR" -t "$IMAGE:$TAG" -f "$DOCKERFILE" "${target_args[@]}" \
    "${build_args[@]}" "$CONTEXT" --only-show-errors -o none
fi

# ── Secrets + env vars (every value stored as a Container Apps secret) ───────
secrets=(); envs=()
for k in "${ORDER[@]}"; do
  [[ -v "VARS[$k]" ]] || continue
  v="${VARS[$k]}"
  [ -z "$v" ] && continue
  name="$(echo "$k" | tr 'A-Z_' 'a-z-' | sed 's/^-*//' | cut -c1-60)"
  secrets+=("$name=$v")
  envs+=("$k=secretref:$name")
done

cmd_args=()
[ -n "${COMMAND:-}" ] && cmd_args+=(--command $COMMAND)
[ -n "${ARGS:-}" ] && cmd_args+=(--args $ARGS)

# Use the registry's admin login: the deploy identity may not grant roles,
# so Azure can't give the app a managed identity with pull rights.
acr_user=$(az acr credential show -n "$AZURE_ACR" --query username -o tsv)
acr_pass=$(az acr credential show -n "$AZURE_ACR" --query "passwords[0].value" -o tsv)
if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::add-mask::$acr_pass"; fi

if az containerapp show -n "$APP" -g "$AZURE_RG" -o none 2>/dev/null; then
  echo "▶ Updating $APP"
  az containerapp registry set -n "$APP" -g "$AZURE_RG" --server "$REGISTRY" \
    --username "$acr_user" --password "$acr_pass" -o none
  if [ ${#secrets[@]} -gt 0 ]; then
    az containerapp secret set -n "$APP" -g "$AZURE_RG" --secrets "${secrets[@]}" -o none
  fi
  az containerapp update -n "$APP" -g "$AZURE_RG" --image "$FULL_IMAGE" \
    --min-replicas "$MIN" --max-replicas "$MAX" --cpu "$CPU" --memory "$MEMORY" \
    ${envs[@]:+--set-env-vars "${envs[@]}"} "${cmd_args[@]}" -o none
else
  echo "▶ Creating $APP"
  ingress_args=()
  [ -n "${PORT:-}" ] && ingress_args=(--ingress "$INGRESS" --target-port "$PORT")
  az containerapp create -n "$APP" -g "$AZURE_RG" --environment "$AZURE_ENV" \
    --image "$FULL_IMAGE" --registry-server "$REGISTRY" \
    --registry-username "$acr_user" --registry-password "$acr_pass" \
    --min-replicas "$MIN" --max-replicas "$MAX" --cpu "$CPU" --memory "$MEMORY" \
    "${ingress_args[@]}" \
    ${secrets[@]:+--secrets "${secrets[@]}"} ${envs[@]:+--env-vars "${envs[@]}"} \
    "${cmd_args[@]}" -o none
fi

if [ -n "${PORT:-}" ]; then
  fqdn=$(az containerapp show -n "$APP" -g "$AZURE_RG" --query properties.configuration.ingress.fqdn -o tsv)
  echo "✔ $APP → https://$fqdn"
  # Check it answers: give a new revision up to ~3 minutes to start.
  code=000
  for i in $(seq 1 18); do
    code=$(curl -s -o /dev/null -m 10 -w '%{http_code}' "https://$fqdn${HEALTH_PATH:-/}" || true)
    case "$code" in 2*|3*|401|403|404) break;; esac
    sleep 10
  done
  echo "HEALTH $APP ${HEALTH_PATH:-/} → HTTP $code"
  case "$code" in 2*|3*|401|403|404) ;; *)
    echo "::warning::$APP answered HTTP $code. Recent logs:"
    az containerapp logs show -n "$APP" -g "$AZURE_RG" --tail 40 --type console --format text 2>&1 | tail -40 || true;;
  esac
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then echo "- **$APP** → https://$fqdn" >> "$GITHUB_STEP_SUMMARY"; fi
else
  echo "✔ $APP (worker, no ingress)"
  sleep 30
  az containerapp logs show -n "$APP" -g "$AZURE_RG" --tail 15 --type console --format text 2>&1 | tail -15 || true
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then echo "- **$APP** (worker)" >> "$GITHUB_STEP_SUMMARY"; fi
fi
