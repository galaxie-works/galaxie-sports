#!/usr/bin/env bash
# Teste do diagnostico.sh (#2227) com um `docker` falso: o relatório completo (SQL, logs, trava, versão) vai só para o
# arquivo em DIAGNOSTICO_DIR (600, pasta 700, os 30 mais recentes) e a saída padrão traz só o resumo chave=valor, que
# passa inteiro pelo filtro do workflow (infra/ops/diagnostico-resumo.sh) quando o caminho é o de produção.
#
#   bash infra/vps-telemetry/diagnostico.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
fail() { echo "FALHOU: $*" >&2; exit 1; }

mkdir -p "$T/bin" "$T/stack/.deploy.lock" "$T/diag"
cp "$HERE/diagnostico.sh" "$T/stack/"
touch "$T/stack/compose.yml" "$T/stack/compose.dados.yml" "$T/stack/compose.obs.yml"
echo 'DEPLOY_SHA=abcdef1234567890' > "$T/stack/.env"
echo 'deploy-99 abcdef1234567890 2026-12-16T20:00Z' > "$T/stack/.deploy.lock/owner"
# python3 do host (no Windows do dev só existe `python`)
if ! python3 -c 1 >/dev/null 2>&1; then printf '#!/bin/sh\nexec python "$@"\n' > "$T/bin/python3"; chmod +x "$T/bin/python3"; fi

cat > "$T/bin/docker" <<'FAKE'
#!/usr/bin/env bash
a="$*"
case "$a" in
  *" ps --format "*'{{.Health}}'*) printf '%s\n' 'api|running|healthy' 'live|restarting|' 'worker|running|unhealthy' ;;
  *" ps --format "*) printf '%s\n' 'api: Up 2 hours (healthy)' ;;
  *"api/v1/alerts"*) echo '{"data":{"alerts":[{"state":"firing","labels":{"alertname":"BackupStale","instance":"SEGREDO-host:9100"}},{"state":"firing","labels":{"alertname":"DiskAlmostFull"}},{"state":"pending","labels":{"alertname":"X"}}]}}' ;;
  *"api/v1/query"*) echo '{"data":{"result":[{"value":[0,"3600.25"]}]}}' ;;
  *"exec -T postgres"*) cat >/dev/null; echo 'SEGREDO-SQL: senha recusada para o usuário' ;;
  *" logs "*) echo '{"level":"error","msg":"SEGREDO-log"}' ;;
  run*) echo 'SEGREDO-dump-20261216.sql.gz' ;;
  *) echo 'SEGREDO-outro' ;;
esac
FAKE
chmod +x "$T/bin/docker"

# 35 arquivos antigos: depois da rodada ficam 30, o novo entre eles
for i in $(seq -w 1 35); do
  f="$T/diag/202612${i}T000000Z.txt"
  [ "$i" -le 31 ] || f="$T/diag/202611${i}T000000Z.txt"
  echo velho > "$f"
  touch -d "2026-11-01 00:00:${i}" "$f"
done

out="$(PATH="$T/bin:$PATH" DIAGNOSTICO_DIR="$T/diag" SSH_ORIGINAL_COMMAND='BackupStale' bash "$T/stack/diagnostico.sh")"

# saída padrão: só as 7 chaves, nesta ordem, e nada do relatório
keys="$(cut -d= -f1 <<<"$out" | paste -sd' ' -)"
[ "$keys" = 'disco_pct alertas_ativos servicos_com_erro servicos_com_erro_nomes trava_deploy backup arquivo' ] ||
  fail "chaves do resumo: $keys"
grep -q 'SEGREDO\|abcdef\|deploy-99\|== ' <<<"$out" && fail "o resumo vazou o relatório: $out"
grep -qx 'alertas_ativos=2' <<<"$out" || fail "alertas_ativos: $out"
grep -qx 'servicos_com_erro=2' <<<"$out" || fail "servicos_com_erro: $out"
grep -qx 'servicos_com_erro_nomes=live,worker' <<<"$out" || fail "nomes: $out"
grep -qx 'trava_deploy=ocupada' <<<"$out" || fail "trava: $out"
grep -qx 'backup=ok' <<<"$out" || fail "backup: $out"
grep -Eqx 'disco_pct=([0-9]{1,3}|\?)' <<<"$out" || fail "disco: $out"

arq="$(sed -n 's/^arquivo=//p' <<<"$out")"
[[ "$arq" =~ ^$T/diag/[0-9]{8}T[0-9]{6}Z(-[0-9]+)?\.txt$ ]] || fail "arquivo fora do padrão: $arq"
[ -f "$arq" ] || fail "arquivo não gravado: $arq"
# o relatório completo está no arquivo
grep -q "== fim do diagnóstico" "$arq" && grep -q "versão abcdef12" "$arq" && grep -q "SEGREDO-dump" "$arq" && grep -q "SEGREDO-log" "$arq" || { cat "$arq" >&2; fail "relatório incompleto"; }
[ "$(find "$T/diag" -name '*.txt' | wc -l | tr -d ' ')" = 30 ] || fail "retenção: $(ls "$T/diag" | wc -l) arquivos"
if [ "$(uname -s)" = Linux ]; then
  [ "$(stat -c %a "$arq")" = 600 ] || fail "permissão do arquivo: $(stat -c %a "$arq")"
  [ "$(stat -c %a "$T/diag")" = 700 ] || fail "permissão da pasta: $(stat -c %a "$T/diag")"
fi

# o mesmo resumo com o caminho de produção passa inteiro pelo filtro do workflow
prod="$(sed "s|^arquivo=.*|arquivo=/root/diag/20261216T210000Z.txt|" <<<"$out")"
[ "$(bash "$HERE/../ops/diagnostico-resumo.sh" filtrar <<<"$prod")" = "$prod" ] || fail "filtro cortou o resumo"

# alertas-json segue igual: JSON na saída, nenhum arquivo novo
before="$(ls "$T/diag" | wc -l)"
json="$(PATH="$T/bin:$PATH" DIAGNOSTICO_DIR="$T/diag" SSH_ORIGINAL_COMMAND='alertas-json' bash "$T/stack/diagnostico.sh")"
[[ "$json" == '{"ok": '* ]] || fail "alertas-json: $json"
[ "$(ls "$T/diag" | wc -l)" = "$before" ] || fail "alertas-json gravou arquivo"

# pasta que não dá para criar: resumo com arquivo=nao_gravado (o filtro recusa e o workflow avisa)
touch "$T/arquivo-no-lugar"
out="$(PATH="$T/bin:$PATH" DIAGNOSTICO_DIR="$T/arquivo-no-lugar/diag" SSH_ORIGINAL_COMMAND='geral' bash "$T/stack/diagnostico.sh")"
grep -qx 'arquivo=nao_gravado' <<<"$out" || fail "sem pasta: $out"
grep -q 'SEGREDO' <<<"$out" && fail "sem pasta, o relatório saiu na saída: $out"

# escrita que falha no meio (disco sem espaço, simulado com limite de tamanho de arquivo = 0, só no Linux) e mv que
# falha: resumo com arquivo=nao_gravado, nenhum arquivo novo nem temporário largado na pasta
before="$(ls -A "$T/diag" | wc -l)"
if [ "$(uname -s)" = Linux ]; then
  out="$(trap '' XFSZ; ulimit -f 0; PATH="$T/bin:$PATH" DIAGNOSTICO_DIR="$T/diag" SSH_ORIGINAL_COMMAND='DiskAlmostFull' \
    bash "$T/stack/diagnostico.sh")"
  grep -qx 'arquivo=nao_gravado' <<<"$out" || fail "disco cheio: $out"
  [ "$(ls -A "$T/diag" | wc -l)" = "$before" ] || fail "disco cheio deixou arquivo: $(ls -A "$T/diag")"
fi
mkdir -p "$T/bin-mv"
printf '#!/bin/sh\nexit 1\n' > "$T/bin-mv/mv"
chmod +x "$T/bin-mv/mv"
out="$(PATH="$T/bin-mv:$T/bin:$PATH" DIAGNOSTICO_DIR="$T/diag" SSH_ORIGINAL_COMMAND='geral' bash "$T/stack/diagnostico.sh")"
grep -qx 'arquivo=nao_gravado' <<<"$out" || fail "mv falhou: $out"
[ "$(ls -A "$T/diag" | wc -l)" = "$before" ] || fail "mv falho deixou arquivo: $(ls -A "$T/diag")"

echo "ok: diagnostico.sh"
