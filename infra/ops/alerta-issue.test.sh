#!/usr/bin/env bash
# Teste do infra/ops/alerta-issue.sh com um `gh` falso: o pedido do diagnóstico leva o job certo (#1375).
#
#   bash infra/ops/alerta-issue.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin"
# gh falso: nenhuma issue aberta nem recente; grava o pedido do diagnóstico
cat >"$T/bin/gh" <<'GH'
#!/usr/bin/env bash
case "$1 $2" in
  "issue list") echo '[]' ;;
  "issue create") echo "https://github.com/o/r/issues/42" ;;
  "workflow run") printf '%s\n' "$@" >"$GH_LOG" ;;
esac
GH
chmod +x "$T/bin/gh"

fails=0
check() {
  local desc="$1" labels="$2" want="$3"
  : >"$T/log"
  GH_LOG="$T/log" PATH="$T/bin:$PATH" GH_REPO=o/r \
    ALERTA_PAYLOAD="{\"status\":\"firing\",\"fingerprint\":\"ab12\",\"name\":\"x\",\"labels\":$labels}" \
    bash "$HERE/alerta-issue.sh" >/dev/null
  got="$(sed -n 's/^alerta=//p' "$T/log")"
  if [ "$got" = "$want" ]; then
    echo "ok    $desc"
  else
    echo "FAIL  $desc: '$got', esperado '$want'"
    fails=$((fails + 1))
  fi
}

check "job do scheduler (job_name) no lugar do job do scrape" \
  '{"prometheus_alert":"JobFailingRepeatedly","job":"galaxie-api","job_name":"recap-run"}' \
  'JobFailingRepeatedly job=recap-run'
check "JobOverdue só com job_name" \
  '{"prometheus_alert":"JobOverdue","job_name":"pg-backup"}' \
  'JobOverdue job=pg-backup'
check "sem job_name, o job fica" \
  '{"alertname":"ApiDown","job":"galaxie-api"}' \
  'ApiDown job=galaxie-api'
check "outros rótulos seguem; o resto sai" \
  '{"prometheus_alert":"LiveEventStale","sport":"football","instance":"x:1"}' \
  'LiveEventStale sport=football'

[ "$fails" = 0 ] && echo "PASS  alerta-issue.sh" || { echo "FAIL  $fails caso(s)"; exit 1; }
