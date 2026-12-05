#!/usr/bin/env bash
# Teste do infra/ops/alerta-sobras.sh com um `gh` falso (#1941): fecha só a issue de alerta que não está mais viva.
#
#   bash infra/ops/alerta-sobras.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin"

body() { # rótulos "k=v" → corpo como o do alerta-issue.sh
  local b='<!-- alerta-grafana fingerprint=ab -->\n**x** disparou.\n\n| Rótulo | Valor |\n|---|---|\n' kv
  for kv in "$@"; do b+="| \`${kv%%=*}\` | \`${kv#*=}\` |\n"; done
  printf '%b%s' "$b" 'rodapé'
}
OLD=2026-12-05T00:00:00Z
NEW=2026-12-05T11:30:00Z
jq -n \
  --arg b1 "$(body alertname='Alerta do Prometheus' prometheus_alert=RawEndpointOverdue sport=football endpoint=/leagues job_name=sync:daily severity=warning)" \
  --arg b2 "$(body alertname='Alerta do Prometheus' prometheus_alert=DiskAlmostFull device=/dev/sda1 severity=critical grafana_folder=x)" \
  --arg b3 "$(body origem=producao-atrasada.yml alertname=ProducaoAtrasada)" \
  --arg b4 "$(body prometheus_alert=RawEndpointOverdue sport=rugby endpoint=/leagues job_name=sync:mirror severity=warning)" \
  --arg b5 "$(body prometheus_alert=JobOverdue job_name=pg-backup severity=warning)" \
  --arg old "$OLD" --arg new "$NEW" '[
    {number: 1, body: $b1, updatedAt: $old},
    {number: 2, body: $b2, updatedAt: $old},
    {number: 3, body: $b3, updatedAt: $old},
    {number: 4, body: $b4, updatedAt: $new},
    {number: 5, body: $b5, updatedAt: $old}
  ]' >"$T/issues.json"

cat >"$T/bin/gh" <<'GH'
#!/usr/bin/env bash
case "$1 $2" in
  "issue list") cat "$ISSUES" ;;
  "issue comment" | "issue close") echo "$2 $3" >>"$GH_LOG" ;;
esac
GH
chmod +x "$T/bin/gh"

run() { # $1 = JSON dos vivos; devolve o log do gh
  printf '%s' "$1" >"$T/vivos.json"
  : >"$T/log"
  GH_LOG="$T/log" ISSUES="$T/issues.json" PATH="$T/bin:$PATH" GH_REPO=o/r NOW=2026-12-05T12:00:00Z \
    bash "$HERE/alerta-sobras.sh" "$T/vivos.json" >/dev/null 2>&1
}

fails=0
expect() {
  if [ "$2" = "$3" ]; then echo "ok    $1"; else
    echo "FAIL  $1: '$2', esperado '$3'"
    fails=$((fails + 1))
  fi
}

# o disco ainda dispara (todos os rótulos do alerta batem com a tabela, que tem a mais o grafana_folder); o
# RawEndpointOverdue do futebol e o JobOverdue sumiram; a #3 não é do Prometheus; a #4 foi mexida há 30 min
run '{"ok":true,"alerts":[{"alertname":"DiskAlmostFull","device":"/dev/sda1","severity":"critical"}]}'
expect "fecha só as que sumiram (#1 e #5)" "$(grep close "$T/log" | tr '\n' ' ')" "close 1 close 5 "
expect "comenta antes de fechar" "$(grep -c comment "$T/log")" "2"

# alerta vivo com um rótulo diferente do da issue não segura a issue
run '{"ok":true,"alerts":[{"alertname":"DiskAlmostFull","device":"/dev/sdb1","severity":"critical"}]}'
expect "rótulo diferente: fecha o disco também" "$(grep close "$T/log" | tr '\n' ' ')" "close 1 close 2 close 5 "

# pendente conta como vivo (a lista já vem com os pendentes)
run '{"ok":true,"alerts":[{"alertname":"JobOverdue","job_name":"pg-backup","severity":"warning"},{"alertname":"DiskAlmostFull","device":"/dev/sda1","severity":"critical"},{"alertname":"RawEndpointOverdue","sport":"football","endpoint":"/leagues","job_name":"sync:daily","severity":"warning"}]}'
expect "todas vivas: nada fechado" "$(cat "$T/log")" ""

# Prometheus fora: nada fechado e erro
set +e
run '{"ok":false}'
rc=$?
set -e
expect "lista inválida sai com erro" "$rc" "3"
expect "lista inválida não fecha nada" "$(cat "$T/log")" ""

[ "$fails" = 0 ] && echo "PASS  alerta-sobras.sh" || { echo "FAIL  $fails caso(s)"; exit 1; }
