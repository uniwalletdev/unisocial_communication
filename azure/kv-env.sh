# Read values from Azure Key Vault by the specs in azure/env-map.env.
# Sourced by the GitHub workflows. Needs AZURE_KV and a signed-in az CLI.
#
# A spec is   name[,name2,…][:KEY][#N]
#   name,name2  Key Vault secrets (as azure/import-env.sh wrote them), joined
#               in order; for .env text, a later one wins on the same key
#   :KEY        just that variable's value from the .env text
#   #N          a Redis database number to put on the end of a URL
# Example: env-railway-lovely-beauty-redis:REDIS_PUBLIC_URL#1

kv_get() {
  local spec="$1" idx="" key="" out="" n v
  local -a names
  if [[ "$spec" == *#* ]]; then idx="${spec##*#}"; spec="${spec%#*}"; fi
  if [[ "$spec" == *:* ]]; then key="${spec##*:}"; spec="${spec%%:*}"; fi
  IFS=',' read -ra names <<< "$spec"
  for n in "${names[@]}"; do
    n="${n// /}"; [ -n "$n" ] || continue
    v=$(az keyvault secret show --vault-name "$AZURE_KV" -n "$n" --query value -o json | jq -r .) \
      || { echo "::warning::Key Vault secret $n not found" >&2; continue; }
    out+="$v"$'\n'
  done
  if [ -n "$key" ]; then
    out=$(printf '%s' "$out" | sed -n "s/^$key=//p" | tail -1)
    out="${out#\"}"; out="${out%\"}"
  fi
  out="${out%$'\n'}"
  if [ -n "$idx" ] && [ -n "$out" ]; then
    out="$(printf '%s' "$out" | sed -E 's#/[0-9]+$##')/$idx"
  fi
  printf '%s' "$out"
}

# Mask every value in .env text (or a single value) in the GitHub log.
kv_mask() {
  local line v
  while IFS= read -r line; do
    v="${line#*=}"; v="${v#\"}"; v="${v%\"}"
    if [ ${#v} -ge 6 ]; then echo "::add-mask::$v"; fi
  done <<< "$1"
  if [ ${#1} -ge 6 ] && [[ "$1" != *$'\n'* ]]; then echo "::add-mask::$1"; fi
}

# A Postgres URL from a Key Vault entry plus a public address (host:port).
# Spec: name@host:port. The entry is either a URL (its host is replaced) or a
# Railway .env (PGUSER, PGPASSWORD, PGDATABASE).
kv_pg_at() {
  local name="${1%@*}" addr="${1##*@}" v u p d
  v=$(az keyvault secret show --vault-name "$AZURE_KV" -n "$name" --query value -o json | jq -r .) || return 1
  if [[ "$v" == postgres* ]]; then
    printf '%s' "$v" | sed -E "s#^(.*)@[^@/]+/#\1@$addr/#"
  else
    u=$(printf '%s\n' "$v" | sed -n 's/^PGUSER=//p' | head -1); u="${u#\"}"; u="${u%\"}"
    p=$(printf '%s\n' "$v" | sed -n 's/^PGPASSWORD=//p' | head -1); p="${p#\"}"; p="${p%\"}"
    d=$(printf '%s\n' "$v" | sed -n 's/^PGDATABASE=//p' | head -1); d="${d#\"}"; d="${d%\"}"
    python3 -c 'import sys, urllib.parse as q
u, p, a, d = sys.argv[1:]
print("postgresql://%s:%s@%s/%s" % (q.quote(u, safe=""), q.quote(p, safe=""), a, d or "railway"), end="")' "$u" "$p" "$addr" "$d"
  fi
}
