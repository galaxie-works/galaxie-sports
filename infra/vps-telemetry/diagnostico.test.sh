#!/usr/bin/env bash
# Teste do diagnostico.sh (#2227) com um `docker` falso: o relatório completo (SQL, logs, trava, versão) vai só para o
# arquivo em DIAGNOSTICO_DIR (600, pasta 700, os 30 mais recentes) e a saída padrão traz só o resumo chave=valor, que
# passa inteiro pelo filtro do workflow (infra/ops/diagnostico-resumo.sh) quando o caminho é o de produção. O pedido vai
# como argumento: com SSH_ORIGINAL_COMMAND o script ignora DIAGNOSTICO_DIR e grava em /root/diag.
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

# docker falso. O `ps` com -a/--all falha de propósito: parado de propósito não pode entrar na conta (o script usa o
# `ps` sem -a). FALHA_PS_APPS=1 faz o `ps` do projeto apps (sem -f) falhar
cat > "$T/bin/docker" <<'FAKE'
#!/usr/bin/env bash
a=" $* "
case "$a" in
  *" ps "*" -a "* | *" ps "*" --all "*) echo "ps com -a" >&2; exit 1 ;;
esac
case "$a" in
  *" compose ps "*'{{.Health}}'*) [ -z "${FALHA_PS_APPS:-}" ] || exit 1
    printf '%s\n' 'api|running|healthy' 'live|restarting|' 'worker|running|unhealthy' ;;
  *" ps --format "*'{{.Health}}'*) printf '%s\n' 'postgres|running|healthy' 'prometheus|running|' ;;
  *" ps --format "*) printf '%s\n' 'api: Up 2 hours (healthy)' ;;
  *"api/v1/alerts"*) echo '{"data":{"alerts":[{"state":"firing","labels":{"alertname":"BackupStale","instance":"SEGREDO-host:9100"}},{"state":"firing","labels":{"alertname":"DiskAlmostFull"}},{"state":"pending","labels":{"alertname":"X"}}]}}' ;;
  *"api/v1/query"*) echo '{"data":{"result":[{"value":[0,"3600.25"]}]}}' ;;
  *"exec -T postgres"*) cat >/dev/null; echo 'SEGREDO-SQL: senha recusada para o usuário' ;;
  *" logs "*) echo '{"level":"error","msg":"SEGREDO-log"}' ;;
  " run"*) echo 'SEGREDO-dump-20261216.sql.gz' ;;
  *) echo 'SEGREDO-outro' ;;
esac
FAKE
chmod +x "$T/bin/docker"

diag() { # pasta pedido... → saída padrão do diagnostico.sh
  local d="$1"
  shift
  env -u SSH_ORIGINAL_COMMAND PATH="$T/bin:$PATH" DIAGNOSTICO_DIR="$d" bash "$T/stack/diagnostico.sh" "$@"
}
conta() { find "$1" -maxdepth 1 -type f -name '[0-9]*T[0-9]*Z*.txt' | wc -l | tr -d ' '; }

# 35 arquivos antigos do diagnóstico, mais dois que não são dele: depois da rodada ficam 30 do diagnóstico, o novo
# entre eles, e os outros dois intactos
for i in $(seq -w 1 35); do
  f="$T/diag/202612${i}T000000Z.txt"
  [ "$i" -le 31 ] || f="$T/diag/202611${i}T000000Z.txt"
  echo velho > "$f"
  touch -d "2026-11-01 00:00:${i}" "$f"
done
echo nota > "$T/diag/notas.md"
echo nota > "$T/diag/leia-me.txt"
touch -d '2026-01-01 00:00:00' "$T/diag/notas.md" "$T/diag/leia-me.txt"

out="$(diag "$T/diag" BackupStale)"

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
for s in '== fim do diagnóstico' 'versão abcdef12' 'SEGREDO-dump' 'SEGREDO-log'; do
  grep -q "$s" "$arq" || { cat "$arq" >&2; fail "relatório sem \"$s\""; }
done
[ "$(conta "$T/diag")" = 30 ] || fail "retenção: $(conta "$T/diag") arquivos do diagnóstico"
[ -f "$T/diag/notas.md" ] && [ -f "$T/diag/leia-me.txt" ] || fail "a retenção apagou arquivo que não é do diagnóstico"
[ -z "$(find "$T/diag" -name '.gravando.*')" ] || fail "temporário largado"
if [ "$(uname -s)" = Linux ]; then
  [ "$(stat -c %a "$arq")" = 600 ] || fail "permissão do arquivo: $(stat -c %a "$arq")"
  [ "$(stat -c %a "$T/diag")" = 700 ] || fail "permissão da pasta: $(stat -c %a "$T/diag")"
fi

# o mesmo resumo com o caminho de produção passa inteiro pelo filtro do workflow
prod="$(sed "s|^arquivo=.*|arquivo=/root/diag/20261216T210000Z.txt|" <<<"$out")"
[ "$(bash "$HERE/../ops/diagnostico-resumo.sh" filtrar <<<"$prod")" = "$prod" ] || fail "filtro cortou o resumo"

# o `ps` de um projeto falha (apps) e o dos outros passa: a contagem fica `?`, não 0
out="$(FALHA_PS_APPS=1 diag "$T/diag" geral)"
grep -qx 'servicos_com_erro=?' <<<"$out" || fail "ps do apps falhou e a contagem não ficou ?: $out"
grep -qx 'servicos_com_erro_nomes=' <<<"$out" || fail "ps do apps falhou e sobraram nomes: $out"

# alertas-json segue igual: JSON na saída, nenhum arquivo novo
before="$(ls -A "$T/diag" | wc -l)"
json="$(diag "$T/diag" alertas-json)"
[[ "$json" == '{"ok": '* ]] || fail "alertas-json: $json"
[ "$(ls -A "$T/diag" | wc -l)" = "$before" ] || fail "alertas-json gravou arquivo"

# dois diagnósticos no mesmo segundo: o nome já existe, o segundo ganha o PID e o primeiro fica intacto. O carimbo vem
# fixo (DIAGNOSTICO_AGORA): com o relógio, o teste falhava de vez em quando no CI
mkdir -p "$T/diag2"
echo ocupado > "$T/diag2/20261216T210000Z.txt"
out="$(DIAGNOSTICO_AGORA=20261216T210000Z diag "$T/diag2" geral)"
arq="$(sed -n 's/^arquivo=//p' <<<"$out")"
[[ "$arq" =~ ^$T/diag2/[0-9]{8}T[0-9]{6}Z-[0-9]+\.txt$ ]] || fail "colisão sem sufixo: $out"
[ "$(cat "$T/diag2/20261216T210000Z.txt")" = ocupado ] || fail "a colisão sobrescreveu o arquivo"

# pasta que não dá para criar: resumo com arquivo=nao_gravado (o filtro recusa e o workflow avisa)
touch "$T/arquivo-no-lugar"
out="$(diag "$T/arquivo-no-lugar/diag" geral)"
grep -qx 'arquivo=nao_gravado' <<<"$out" || fail "sem pasta: $out"
grep -q 'SEGREDO' <<<"$out" && fail "sem pasta, o relatório saiu na saída: $out"

# escrita que falha no meio (disco sem espaço, simulado com limite de tamanho de arquivo = 0, só no Linux) e ln que
# falha: resumo com arquivo=nao_gravado, nenhum arquivo novo nem temporário largado na pasta
before="$(ls -A "$T/diag" | wc -l)"
if [ "$(uname -s)" = Linux ]; then
  out="$(trap '' XFSZ; ulimit -f 0; diag "$T/diag" DiskAlmostFull)"
  grep -qx 'arquivo=nao_gravado' <<<"$out" || fail "disco cheio: $out"
  [ "$(ls -A "$T/diag" | wc -l)" = "$before" ] || fail "disco cheio deixou arquivo: $(ls -A "$T/diag")"
fi
mkdir -p "$T/bin-ln"
printf '#!/bin/sh\nexit 1\n' > "$T/bin-ln/ln"
chmod +x "$T/bin-ln/ln"
out="$(env -u SSH_ORIGINAL_COMMAND PATH="$T/bin-ln:$T/bin:$PATH" DIAGNOSTICO_DIR="$T/diag" bash "$T/stack/diagnostico.sh" geral)"
grep -qx 'arquivo=nao_gravado' <<<"$out" || fail "ln falhou: $out"
[ "$(ls -A "$T/diag" | wc -l)" = "$before" ] || fail "ln falho deixou arquivo: $(ls -A "$T/diag")"

# chamado pelo ssh (SSH_ORIGINAL_COMMAND), DIAGNOSTICO_DIR é ignorado. Só no Linux sem root, onde /root/diag não grava
if [ "$(uname -s)" = Linux ] && [ "$(id -u)" != 0 ]; then
  mkdir -p "$T/diag3"
  out="$(PATH="$T/bin:$PATH" DIAGNOSTICO_DIR="$T/diag3" SSH_ORIGINAL_COMMAND=geral bash "$T/stack/diagnostico.sh")"
  [ -z "$(ls -A "$T/diag3")" ] || fail "com SSH_ORIGINAL_COMMAND, gravou em DIAGNOSTICO_DIR"
  grep -q "^arquivo=$T" <<<"$out" && fail "com SSH_ORIGINAL_COMMAND, apontou para DIAGNOSTICO_DIR: $out"
fi

echo "ok: diagnostico.sh"
