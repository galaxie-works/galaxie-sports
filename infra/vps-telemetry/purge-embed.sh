#!/usr/bin/env bash
# Purga na Cloudflare o script do embed dos widgets (/embed.js) depois de um deploy que trocou o `site` (#2417). A URL é
# fixa e a borda guarda o script; sem o purge, uma correção do widget só chega aos portais quando o cache vence.
#
#   SWAPPED="<grupos trocados>" SITE_URL=https://… CLOUDFLARE_ZONE_ID=… CLOUDFLARE_PURGE_TOKEN=… bash purge-embed.sh
#
# SWAPPED é a saída `swapped` do deploy-gh.sh (nomes de serviço separados por espaço). Purga quando ela tem `site` (ou
# `demo`, numa volta para antes da divisão em site e console) ou com FORCE=1: um redeploy forçado do mesmo SHA não troca
# nada, mas é o jeito de refazer um purge que falhou ou ficou para trás num deploy parcial. Sem nada disso, não faz nada. O
# token só precisa de Zone › Cache Purge. Sem token, zona ou SITE_URL: avisa e sai 0 (o deploy não falha por isso). Um
# purge recusado também só avisa: o script vence sozinho em horas, e o deploy já está no ar.
set -uo pipefail

case " ${SWAPPED:-} " in
  *" site "* | *" demo "*) ;;
  *)
    if [ "${FORCE:-}" != 1 ]; then
      echo "purge do embed.js: o site não trocou neste deploy"
      exit 0
    fi
    echo "purge do embed.js: deploy forçado, purga mesmo sem troca do site"
    ;;
esac
if [ -z "${CLOUDFLARE_PURGE_TOKEN:-}" ] || [ -z "${CLOUDFLARE_ZONE_ID:-}" ] || [ -z "${SITE_URL:-}" ]; then
  echo "::warning::sem CLOUDFLARE_PURGE_TOKEN, CLOUDFLARE_ZONE_ID ou SITE_URL: o /embed.js não foi purgado na Cloudflare (#2417)"
  exit 0
fi

url="${SITE_URL%/}/embed.js"
resp="$(curl -sS -m 30 -X POST "${CLOUDFLARE_API:-https://api.cloudflare.com/client/v4}/zones/$CLOUDFLARE_ZONE_ID/purge_cache" \
  -H "Authorization: Bearer $CLOUDFLARE_PURGE_TOKEN" -H 'Content-Type: application/json' \
  --data "{\"files\":[\"$url\"]}" 2>&1)" || true
if printf '%s' "$resp" | grep -q '"success": *true'; then
  echo "purge do embed.js: ok ($url)"
else
  echo "::warning::purge do embed.js na Cloudflare falhou; purgue à mão no painel (Caching › Purge Cache › $url)"
  # o motivo da Cloudflare; sem ele (curl falhou: DNS, timeout), a primeira linha do erro do curl. Nenhum dos dois tem o token
  why="$(printf '%s\n' "$resp" | grep -o '"message": *"[^"]*"' | head -n 3)"
  printf '%s\n' "${why:-$(printf '%s\n' "$resp" | head -n 1)}"
fi
exit 0
