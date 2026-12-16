#!/usr/bin/env bash
# Teste do filtro do resumo do diagnóstico (infra/ops/diagnostico-resumo.sh, #2227): só chaves conhecidas, valores no
# formato esperado e o caminho em /root/diag; sem arquivo, código 1.
#
#   bash infra/ops/diagnostico-resumo.test.sh
set -euo pipefail

S="$(cd "$(dirname "$0")" && pwd)/diagnostico-resumo.sh"
fail() { echo "FALHOU: $*" >&2; exit 1; }

# 1. saída normal, com lixo em volta (linha de erro, chave desconhecida, CRLF, valor fora do formato, chave repetida)
out="$(printf '%s\n' \
  'Warning: Permanently added 203.0.113.9 (ED25519) to the list of known hosts.' \
  'disco_pct=71' \
  'alertas_ativos=2' \
  'servicos_com_erro=2' \
  'servicos_com_erro_nomes=live,worker' \
  $'trava_deploy=livre\r' \
  'backup=ok' \
  'backup=falha' \
  'sha=abcdef1234' \
  '=sem-chave' \
  '=arquivo=/root/diag/20261216T000000Z.txt' \
  'erro=password authentication failed' \
  'arquivo=/root/diag/20261216T210000Z.txt' | bash "$S" filtrar)"
want='disco_pct=71
alertas_ativos=2
servicos_com_erro=2
servicos_com_erro_nomes=live,worker
trava_deploy=livre
backup=ok
arquivo=/root/diag/20261216T210000Z.txt'
[ "$out" = "$want" ] || fail "filtro normal: $out"

# 2. valores fora do formato somem (disco com texto, nomes com espaço, caminho fora de /root/diag)
out="$(printf '%s\n' 'disco_pct=71% (/dev/sda1)' 'servicos_com_erro_nomes=api; rm -rf /' 'trava_deploy=ocupada por x' \
  'arquivo=/root/diag/20261216T210000Z-4242.txt' | bash "$S" filtrar)"
[ "$out" = 'arquivo=/root/diag/20261216T210000Z-4242.txt' ] || fail "valores inválidos passaram: $out"

# 3. sem arquivo (ssh caiu, pedido recusado, diretório não gravado): código 1 e nada na saída
for entrada in 'ssh: connect to host 203.0.113.9 port 22: Connection timed out' 'pedido recusado: caracteres fora do permitido' \
  $'disco_pct=10\narquivo=nao_gravado' $'arquivo=/tmp/x.txt' $'arquivo=/root/diag/../etc/shadow.txt'; do
  if out="$(printf '%s\n' "$entrada" | bash "$S" filtrar)"; then fail "aceitou sem arquivo válido: $entrada"; fi
  [ -z "$out" ] || fail "imprimiu algo sem arquivo: $out"
done

# 4. desconhecido (?) passa; texto legível
out="$(printf '%s\n' 'disco_pct=?' 'alertas_ativos=?' 'servicos_com_erro=?' 'servicos_com_erro_nomes=' 'trava_deploy=ocupada' \
  'backup=?' 'arquivo=/root/diag/20261216T210000Z.txt' | bash "$S" filtrar | bash "$S" texto)"
want='Disco: sem leitura
Alertas disparando: ?
Serviços com erro: ?
Trava do deploy: ocupada
Backup: sem leitura
Arquivo: /root/diag/20261216T210000Z.txt'
[ "$out" = "$want" ] || fail "texto com desconhecidos: $out"

out="$(printf '%s\n' 'servicos_com_erro=2' 'servicos_com_erro_nomes=live,worker' 'backup=falha' | bash "$S" texto)"
want='Serviços com erro: 2
  live, worker
Backup: falha (nenhum sucesso nas últimas 26 h)'
[ "$out" = "$want" ] || fail "texto com nomes: $out"

echo "ok: diagnostico-resumo.sh"
