#!/usr/bin/env bash
# Envio do Grafana com vários alertas vira uma issue por alerta, num run só (#1976). O contato issue-github agrupa por
# nome de alerta (infra/observability/grafana/entrypoint.sh), então o payload traz {"url": …, "alerts": [ … ]}; este
# script passa cada alerta, com o link da regra, para o infra/ops/alerta-issue.sh, que segue tratando um alerta por vez.
# Payload de um alerta só (formato antigo, teste à mão pelo runbook, producao-atrasada.yml) vai direto.
#
#   ALERTA_PAYLOAD='{"url":"…","alerts":[{…},{…}]}' infra/ops/alerta-lote.sh   # gh autenticado; GH_REPO
#
# Um alerta que falha não para os outros: o script segue e sai com erro no fim, listando quantos falharam.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ISSUE_SH="${ALERTA_ISSUE_SH:-$HERE/alerta-issue.sh}"
P="${ALERTA_PAYLOAD:?defina ALERTA_PAYLOAD com o JSON do envio do Grafana}"

if ! jq -e 'type == "object"' >/dev/null 2>&1 <<<"$P"; then
  echo "::error::payload não é um objeto JSON"
  exit 1
fi
if ! jq -e 'has("alerts")' >/dev/null <<<"$P"; then
  exec bash "$ISSUE_SH"
fi

total="$(jq '.alerts | length' <<<"$P")"
falhas=0
for i in $(seq 0 $((total - 1))); do
  um="$(jq -c --argjson i "$i" '.url as $u | .alerts[$i] | if (.url // "") == "" then . + {url: ($u // "")} else . end' <<<"$P")"
  if ! ALERTA_PAYLOAD="$um" bash "$ISSUE_SH"; then
    falhas=$((falhas + 1))
    echo "::warning::alerta $((i + 1)) de $total falhou ($(jq -r '.name // "sem nome"' <<<"$um"))"
  fi
done
echo "::notice::$total alerta(s) no envio, $falhas com falha"
[ "$falhas" -eq 0 ]
