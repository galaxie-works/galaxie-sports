#!/usr/bin/env bash
# Teste do purge-embed.sh (#2417) com um curl falso: só purga quando o site trocou, manda a URL certa com o token, e
# nunca falha o deploy (sem segredo ou com a Cloudflare recusando, só avisa).
#   bash infra/vps-telemetry/purge-embed.test.sh
# shellcheck disable=SC2034 # rc é lido nas condições de `confere` (eval)
set -u
here="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/bin"
cat >"$work/bin/curl" <<'FAKE'
#!/bin/sh
printf '%s\n' "$@" >"$CURL_ARGS"
cat "$CURL_RESP"
FAKE
chmod +x "$work/bin/curl"

fails=0
run() { # resposta-da-cloudflare, variáveis extras
  local resp="$1"
  shift
  printf '%s' "$resp" >"$work/resp"
  : >"$work/args"
  rc=0
  env PATH="$work/bin:$PATH" CURL_ARGS="$work/args" CURL_RESP="$work/resp" \
    SITE_URL=https://site.test/ CLOUDFLARE_ZONE_ID=zona1 CLOUDFLARE_PURGE_TOKEN=tok "$@" \
    bash "$here/purge-embed.sh" >"$work/out" 2>&1 || rc=$?
}
confere() {
  if eval "$2"; then echo "ok   $1"; else
    echo "FALHA $1"
    sed 's/^/      /' "$work/out"
    fails=$((fails + 1))
  fi
}

run '{"success":true}' SWAPPED="api site console"
confere "site trocado: purga a URL do embed.js na zona, com o token" \
  '[ "$rc" = 0 ] && grep -q "purge do embed.js: ok (https://site.test/embed.js)" "$work/out" &&
   grep -q "/zones/zona1/purge_cache" "$work/args" && grep -qx "Authorization: Bearer tok" "$work/args" &&
   grep -q "\"files\":\[\"https://site.test/embed.js\"\]" "$work/args"'

run '{"success":true}' SWAPPED="api community"
confere "site não trocou: não chama a Cloudflare" '[ "$rc" = 0 ] && [ ! -s "$work/args" ] && grep -q "não trocou" "$work/out"'

run '{"success":true}' SWAPPED="site" CLOUDFLARE_PURGE_TOKEN=
confere "sem token: avisa e sai 0 sem chamar" '[ "$rc" = 0 ] && [ ! -s "$work/args" ] && grep -q "::warning::sem CLOUDFLARE_PURGE_TOKEN" "$work/out"'

run '{"success":false,"errors":[{"code":10000,"message":"Authentication error"}]}' SWAPPED="site"
confere "Cloudflare recusa: avisa com o motivo, sai 0 e não imprime o token" \
  '[ "$rc" = 0 ] && grep -q "::warning::purge do embed.js na Cloudflare falhou" "$work/out" &&
   grep -q "Authentication error" "$work/out" && ! grep -q tok "$work/out"'

run '{"success":true}' SWAPPED="demo console"
confere "volta para antes da divisão (demo trocada): purga" '[ "$rc" = 0 ] && grep -q "purge do embed.js: ok" "$work/out"'

run '{"success":true}' SWAPPED="" FORCE=1
confere "deploy forçado sem troca: purga (refaz um purge perdido)" '[ "$rc" = 0 ] && grep -q "deploy forçado" "$work/out" && grep -q "purge do embed.js: ok" "$work/out"'

run 'curl: (28) Operation timed out after 30001 milliseconds' SWAPPED="site"
confere "curl falha sem resposta da Cloudflare: avisa com o erro do curl" \
  '[ "$rc" = 0 ] && grep -q "::warning::purge do embed.js na Cloudflare falhou" "$work/out" && grep -q "curl: (28)" "$work/out"'

if [ "$fails" != 0 ]; then
  echo "$fails falha(s)"
  exit 1
fi
echo "OK: purge-embed.sh"
