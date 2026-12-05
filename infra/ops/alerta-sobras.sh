#!/usr/bin/env bash
# Fecha as issues de alerta que sobraram (#1941): abertas pelo alerta-issue.sh, de um alerta do Prometheus que já não
# dispara, porque o aviso de resolvido do Grafana não chegou (a série sumiu em vez de voltar ao normal, NoData) ou não
# casou. Roda no .github/workflows/alertas-sobras.yml, com a lista dos alertas vivos que o diagnostico.sh devolve no
# pedido "alertas-json" (disparando ou pendentes).
#
#   infra/ops/alerta-sobras.sh vivos.json   # gh autenticado; GH_REPO
#
# Casa por rótulos: a issue continua aberta se algum alerta vivo com o mesmo nome (`prometheus_alert` da tabela da
# issue) tem todos os seus rótulos iguais aos da tabela (a tabela tem a mais os do Grafana: alertstate, grafana_folder…).
# Fica de fora: issue sem `prometheus_alert` (ProducaoAtrasada e outros que não vêm do Prometheus) e issue mexida nas
# últimas MIN_IDLE_MIN min (padrão 120: o alerta pode ter acabado de abrir e ainda não estar na lista). Lista inválida
# ou {"ok": false} (Prometheus fora ou recém-reiniciado): não fecha nada e sai com erro. Mais de MAX_CLOSE (padrão 10)
# para fechar numa rodada também não fecha nada e sai com erro: é mais provável a lista estar errada que tantos sobrarem.
set -euo pipefail

REPO="${GH_REPO:-$(gh repo view --json nameWithOwner --jq .nameWithOwner)}"
LIVE="${1:?arquivo com a saída do diagnostico.sh alertas-json}"
MIN_IDLE_MIN="${MIN_IDLE_MIN:-120}"
MAX_CLOSE="${MAX_CLOSE:-10}"
NOW="${NOW:-$(date -u +%FT%TZ)}"

gh issue list -R "$REPO" --label alerta --state open --limit 1000 --json number,body,updatedAt >"$LIVE.issues"

to_close="$(python3 - "$LIVE" "$LIVE.issues" "$MIN_IDLE_MIN" "$NOW" <<'PY'
import json, re, sys
from datetime import datetime, timedelta

live_path, issues_path, idle_min, now = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4]
try:
    live = json.load(open(live_path))
    assert live.get("ok") is True and isinstance(live.get("alerts"), list)
except Exception:
    print("lista de alertas vivos inválida ou Prometheus sem resposta; nada fechado", file=sys.stderr)
    sys.exit(3)
# o alerta-issue.sh troca | e crase por espaço no valor; o mesmo aqui, para casar
clean = lambda v: re.sub(r"[|`]", " ", str(v))
alive = [{k: clean(v) for k, v in a.items()} for a in live["alerts"]]
cutoff = datetime.fromisoformat(now.replace("Z", "+00:00")) - timedelta(minutes=idle_min)
row = re.compile(r"^\| `([^`]+)` \| `([^`]*)` \|$", re.M)
for issue in json.load(open(issues_path)):
    labels = dict(row.findall(issue.get("body") or ""))
    name = labels.get("prometheus_alert")
    if not name:
        continue
    if datetime.fromisoformat(issue["updatedAt"].replace("Z", "+00:00")) > cutoff:
        continue
    still = any(
        a.get("alertname") == name
        and all(labels.get(k) == v for k, v in a.items() if k != "alertname")
        for a in alive
    )
    if not still:
        print(issue["number"], name)
PY
)" || exit $?

if [ -z "$to_close" ]; then
  echo "nenhuma issue de alerta sobrando"
  exit 0
fi
count="$(grep -c . <<<"$to_close")"
if [ "$count" -gt "$MAX_CLOSE" ]; then
  echo "$count issues de alerta para fechar, acima do limite MAX_CLOSE=$MAX_CLOSE; nada fechado (confira a lista de alertas vivos):" >&2
  echo "$to_close" >&2
  exit 4
fi
closed=0
while read -r n name; do
  gh issue comment "$n" -R "$REPO" --body "O alerta $name não está mais disparando nem pendente no Prometheus ($NOW), mas o aviso de resolvido não chegou. Fechando (alertas-sobras.yml, #1941). Se ele voltar, o alerta-issue.sh reabre esta issue ou abre outra." >/dev/null
  gh issue close "$n" -R "$REPO" --reason completed >/dev/null
  echo "fechada #$n ($name)"
  closed=$((closed + 1))
done <<<"$to_close"
echo "$closed issue(s) de alerta fechada(s)"
