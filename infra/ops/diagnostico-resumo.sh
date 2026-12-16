#!/usr/bin/env bash
# Resumo do diagnóstico de alerta (#2227). O infra/vps-telemetry/diagnostico.sh imprime, na saída padrão, só linhas
# chave=valor; o .github/workflows/diagnostico.yml passa essa saída por aqui antes de mandar o push, para que nada fora
# da lista (mensagem de erro do ssh, endereço, texto inesperado de uma versão futura do script) saia da VPS.
#
#   diagnostico-resumo.sh filtrar < saída do ssh   → só as chaves conhecidas, com valor no formato esperado, na ordem
#                                                    fixa; código 1 se faltar o arquivo (o diagnóstico não rodou)
#   diagnostico-resumo.sh texto   < saída filtrada  → as mesmas chaves em linhas legíveis, para o corpo do push
set -euo pipefail

CHAVES=(disco_pct alertas_ativos servicos_com_erro servicos_com_erro_nomes trava_deploy backup arquivo)

valido() { # chave valor
  case "$1" in
    disco_pct) [[ "$2" =~ ^([0-9]{1,3}|\?)$ ]] ;;
    alertas_ativos) [[ "$2" =~ ^([0-9]{1,4}|\?)$ ]] ;;
    servicos_com_erro) [[ "$2" =~ ^([0-9]{1,3}|\?)$ ]] ;;
    servicos_com_erro_nomes) [[ "$2" =~ ^([a-z0-9_-]{1,40}(,[a-z0-9_-]{1,40}){0,29})?$ ]] ;;
    trava_deploy) [[ "$2" =~ ^(livre|ocupada)$ ]] ;;
    backup) [[ "$2" =~ ^(ok|falha|\?)$ ]] ;;
    arquivo) [[ "$2" =~ ^/root/diag/[0-9]{8}T[0-9]{6}Z(-[0-9]{1,7})?\.txt$ ]] ;;
    *) return 1 ;;
  esac
}

filtrar() {
  local -A v=()
  local linha k
  while IFS= read -r linha || [ -n "$linha" ]; do
    linha="${linha%$'\r'}"
    [[ "$linha" == *=* ]] || continue
    k="${linha%%=*}"
    # chave vazia ou desconhecida sai antes de tocar no array (linha "=x" derrubava o filtro com o set -e)
    case "$k" in
      disco_pct | alertas_ativos | servicos_com_erro | servicos_com_erro_nomes | trava_deploy | backup | arquivo) ;;
      *) continue ;;
    esac
    # a primeira ocorrência vale; chave repetida ou desconhecida é ignorada
    [ -z "${v[$k]+x}" ] || continue
    if valido "$k" "${linha#*=}"; then v[$k]="${linha#*=}"; fi
  done
  [ -n "${v[arquivo]+x}" ] || return 1
  for k in "${CHAVES[@]}"; do
    [ -z "${v[$k]+x}" ] || printf '%s=%s\n' "$k" "${v[$k]}"
  done
}

texto() {
  local linha k val
  while IFS= read -r linha || [ -n "$linha" ]; do
    k="${linha%%=*}"
    val="${linha#*=}"
    case "$k" in
      disco_pct) if [ "$val" = "?" ]; then echo "Disco: sem leitura"; else echo "Disco: ${val}% usado"; fi ;;
      alertas_ativos) echo "Alertas disparando: $val" ;;
      servicos_com_erro) echo "Serviços com erro: $val" ;;
      servicos_com_erro_nomes) [ -z "$val" ] || echo "  ${val//,/, }" ;;
      trava_deploy) echo "Trava do deploy: $val" ;;
      backup)
        case "$val" in
          ok) echo "Backup: ok (sucesso nas últimas 26 h)" ;;
          falha) echo "Backup: falha (nenhum sucesso nas últimas 26 h)" ;;
          *) echo "Backup: sem leitura" ;;
        esac
        ;;
      arquivo) echo "Arquivo: $val" ;;
    esac
  done
}

case "${1:-}" in
  filtrar) filtrar ;;
  texto) texto ;;
  *) echo "uso: $0 filtrar|texto < entrada" >&2; exit 2 ;;
esac
