#!/usr/bin/env bash
# Teste do infra/ops/alerta-lote.sh (#1976) com um alerta-issue.sh falso: um envio com vários alertas vira uma chamada
# por alerta, com o link da regra; o formato antigo (um alerta) passa direto; uma falha não para os outros.
#
#   bash infra/ops/alerta-lote.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
LOG="$T/log"
cat >"$T/issue.sh" <<'FAKE'
#!/usr/bin/env bash
jq -c '{status, fingerprint, url}' <<<"$ALERTA_PAYLOAD" >>"$LOG"
[ "$(jq -r .fingerprint <<<"$ALERTA_PAYLOAD")" != bad ]
FAKE
export ALERTA_ISSUE_SH="$T/issue.sh" LOG
fail=0
check() { if [ "$1" = "$2" ]; then echo "ok   $3"; else echo "FALHOU $3: esperado [$2], veio [$1]"; fail=1; fi; }

: >"$LOG"
ALERTA_PAYLOAD='{"url":"http://g/r","alerts":[{"status":"resolved","fingerprint":"aa"},{"status":"firing","fingerprint":"bb"}]}' \
  bash "$HERE/alerta-lote.sh" >/dev/null
check "$(wc -l <"$LOG" | tr -d ' ')" 2 "dois alertas, duas chamadas"
check "$(sed -n 1p "$LOG")" '{"status":"resolved","fingerprint":"aa","url":"http://g/r"}' "o link da regra vai em cada alerta"

: >"$LOG"
ALERTA_PAYLOAD='{"status":"firing","fingerprint":"cc","url":"http://x"}' bash "$HERE/alerta-lote.sh" >/dev/null
check "$(cat "$LOG")" '{"status":"firing","fingerprint":"cc","url":"http://x"}' "formato antigo passa direto"

: >"$LOG"
rc=0
ALERTA_PAYLOAD='{"url":"u","alerts":[{"status":"firing","fingerprint":"bad"},{"status":"firing","fingerprint":"dd"}]}' \
  bash "$HERE/alerta-lote.sh" >/dev/null 2>&1 || rc=$?
check "$(wc -l <"$LOG" | tr -d ' ')" 2 "a falha do primeiro não para o segundo"
check "$rc" 1 "sai com erro quando algum falhou"

: >"$LOG"
ALERTA_PAYLOAD='{"url":"u","alerts":[]}' bash "$HERE/alerta-lote.sh" >/dev/null
check "$(wc -l <"$LOG" | tr -d ' ')" 0 "envio vazio não chama nada"

exit "$fail"
