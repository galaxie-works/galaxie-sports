#!/usr/bin/env bash
# Nenhum IP público como alvo de SSH, scp ou conexão no repositório (código, workflows, runbooks): o alvo da produção
# vem de `vars.VPS_SSH_TARGET` (`VPS="$(gh variable get VPS_SSH_TARGET --env producao)"`). Na troca de máquina, um
# runbook com o IP escrito leva quem o segue à máquina velha (#1650, épico #1427). Faixas privadas, loopback e as de
# documentação (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24) podem aparecer.
#   bash infra/ops/sem-ip-publico.test.sh            # na raiz do repositório
set -euo pipefail
cd "$(dirname "$0")/../.."

ip='([0-9]{1,3}\.){3}[0-9]{1,3}'
# `usuario@IP`, `ssh IP`, `ssh-keyscan … IP` e `scp … IP:`
hits="$(git grep -nIE "(@$ip\b|\bssh(-keyscan)?( -[A-Za-z0-9]+( [^ ]+)?)* $ip\b|\bscp .* $ip:)" -- . ':!pnpm-lock.yaml' || true)"
bad="$(printf '%s\n' "$hits" | sed '/^$/d' | while IFS= read -r line; do
  for addr in $(printf '%s\n' "$line" | grep -oE "$ip"); do
    case "$addr" in
      10.* | 127.* | 0.* | 192.168.* | 192.0.2.* | 198.51.100.* | 203.0.113.* | 169.254.*) ;;
      172.1[6-9].* | 172.2[0-9].* | 172.3[01].*) ;;
      *) printf '%s\n' "$line"; break ;;
    esac
  done
done)"

if [ -n "$bad" ]; then
  echo "FALHA: IP público como alvo de conexão (use \"\$VPS\" ou uma variável):" >&2
  printf '  %s\n' "$bad" >&2
  exit 1
fi
echo "ok: nenhum IP público como alvo de SSH/scp/conexão"
