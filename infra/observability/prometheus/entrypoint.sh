#!/bin/sh
# Grava o token de /metrics (METRICS_TOKEN do Portainer) onde o prometheus.yml espera e inicia o Prometheus.
# Retenção: 35 dias, para a janela de 28 dias dos SLOs valer inteira, e teto de 2 GB no disco como proteção
# (docs/14-slos-e-error-budget.md › Retenção do Prometheus).
set -eu
umask 077
printf '%s' "${METRICS_TOKEN:-}" >/tmp/metrics-token
# Serviços parados por ordem do dono (#2247): ALERT_PAUSED_SERVICES (nomes separados por espaço, ex.: "live worker
# webhooks") vira a série galaxie_service_paused{service=...}, que cala o ServiceDown e o LiveDown deles. Religou o
# serviço: tire-o da lista e publique o obs. Nome fora de [a-z0-9_-] é ignorado.
mkdir -p /tmp/rules
{
  echo 'groups:'
  echo '  - name: galaxie-pausados'
  echo '    rules:'
  n=0
  for s in ${ALERT_PAUSED_SERVICES:-}; do
    case "$s" in *[!a-z0-9_-]*) continue ;; esac
    printf '      - record: galaxie_service_paused\n        expr: vector(1)\n        labels:\n          service: %s\n' "$s"
    n=$((n + 1))
  done
  [ "$n" -gt 0 ] || echo '      []'
} >/tmp/rules/pausados.yml
exec /bin/prometheus \
  --config.file=/etc/prometheus/prometheus.yml \
  --storage.tsdb.path=/prometheus \
  --storage.tsdb.retention.time="${PROMETHEUS_RETENTION:-35d}" \
  --storage.tsdb.retention.size="${PROMETHEUS_RETENTION_SIZE:-2GB}" \
  "$@"
