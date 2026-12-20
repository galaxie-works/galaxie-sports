#!/usr/bin/env bash
# Diagnóstico de alerta, SÓ LEITURA. É o único comando que a chave de diagnóstico (VPS_DIAG_SSH_KEY, ambiente
# `producao` do GitHub) pode rodar na VPS: o authorized_keys força este script (command="…/diagnostico.sh",restrict).
# O deploy grava a versão do SHA publicado em $VPS_DIR/diagnostico.sh (a pasta da stack). Quem chama é o workflow
# .github/workflows/diagnostico.yml, disparado quando um alerta abre ou reabre a issue (infra/ops/alerta-issue.sh).
#
# O pedido chega em SSH_ORIGINAL_COMMAND (ou nos argumentos, rodando à mão): o nome do alerta e rótulos opcionais,
# ex. "LiveEventStale sport=football" ou "JobFailingRepeatedly job=recap-run". Nada do pedido é executado: o nome
# escolhe um bloco de consultas fixas (case abaixo) e os valores só entram como texto já validado.
#
# Saída (#2227, decisão de 16/12/2026): o texto completo vai SÓ para /root/diag/<AAAAMMDDTHHMMSSZ>.txt na VPS (pasta
# 700, arquivo 600, os 30 mais recentes); a saída padrão leva só um resumo em linhas chave=valor (função resumo, no
# fim), que o workflow manda por push. O repositório é público: nada do relatório vai ao log do job nem à issue.
# O pedido "alertas-json" (alertas-sobras.yml) é a exceção: imprime o JSON dos alertas vivos e não grava arquivo.
#
# Regras do script (não afrouxar):
# - SQL sempre como o papel `galaxie_diag` (só leitura em ops e core, pg_monitor), em transação somente leitura
#   (`set default_transaction_read_only = on`), com timeout; cada docker compose, docker run e du tem teto de 120 s;
# - nunca imprime o .env nem segredo: só o que as consultas e os logs mostram;
# - nada de docker compose up/restart/exec que escreva; o exec só roda psql de leitura e wget no Prometheus.
set -uo pipefail
# roda na pasta da stack, onde o deploy grava este script (#1429)
cd "$(dirname "$(readlink -f "$0")")" || exit 1

REQ="${SSH_ORIGINAL_COMMAND:-$*}"
# só letras, números, espaço, = - _ . : (sem aspas, $, ;, |, crase…)
if ! [[ "$REQ" =~ ^[A-Za-z0-9\ =_.:-]{0,200}$ ]]; then
  echo "pedido recusado: caracteres fora do permitido"
  exit 2
fi
read -r ALERT REST <<<"$REQ"
ALERT="${ALERT:-geral}"
label() { sed -n "s/.*\b$1=\([A-Za-z0-9_.:-]*\).*/\1/p" <<<" $REST"; }
JOB="$(label job)"
SPORT="$(label sport)"
[ -n "$SPORT" ] || SPORT="$(label esporte)"
SLO="$(label slo)"

# sem stdin (o exec do docker compose consumiria o resto); o sql() abaixo usa o stdin de propósito
# teto de 120 s por comando (e SIGKILL 10 s depois, se o compose segurar o SIGTERM): quando o cliente da chave de
# diagnóstico cai, nada fica órfão segurando conexão (#2271)
t() { timeout -k 10 120 "$@"; }
dc() { t docker compose "$@" </dev/null; }
# Postgres e Prometheus estão nos projetos `dados` e `obs`; antes da transição, neste
dados() { if [ -f compose.dados.yml ]; then dc -f compose.dados.yml "$@"; else dc "$@"; fi; }
obs() { if [ -f compose.obs.yml ]; then dc -f compose.obs.yml "$@"; else dc "$@"; fi; }
# o psql lê o SQL do stdin, então aqui NÃO passa pelo dc(): o </dev/null dele deixava o psql sem entrada e todo bloco
# sql <<SQL saía vazio (defeito desde #574, achado na revisão do #2271)
dados_stdin() { if [ -f compose.dados.yml ]; then t docker compose -f compose.dados.yml "$@"; else t docker compose "$@"; fi; }
sql() {
  # set role galaxie_diag: leitura em ops e core e pg_monitor, nunca superusuário (packages/db/src/roles.ts, #2271)
  { echo "set role galaxie_diag; set default_transaction_read_only = on; set statement_timeout = '20s';"; cat; } |
    dados_stdin exec -T postgres sh -c 'psql -X -q -P pager=off -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f -' 2>&1 | head -80
}
# PromQL instantânea: imprime "rótulos = valor" por série
prom() {
  local q
  q="$(python3 -c 'import sys,urllib.parse;print(urllib.parse.quote(sys.argv[1]))' "$1")"
  obs exec -T prometheus wget -qO- "http://localhost:9090/api/v1/query?query=$q" 2>/dev/null |
    python3 -c 'import json,sys
try:
  r=json.load(sys.stdin)["data"]["result"]
except Exception as e:
  print("  (sem resposta do Prometheus)"); sys.exit()
for s in r[:30]:
  m={k:v for k,v in s["metric"].items() if k not in ("__name__","instance","job","service")}
  print("  ", m or "", "=", s["value"][1][:10])
if not r: print("   (vazio)")'
}
logs() { dc logs --no-log-prefix --since "$2" "$1" 2>/dev/null; }
section() { printf '\n== %s\n' "$*"; }

# pedido "alertas-json": só os alertas vivos (disparando ou pendentes) do Prometheus, em JSON, para o
# .github/workflows/alertas-sobras.yml fechar as issues de alerta que sobraram (#1941). Sem resposta: {"ok": false}
if [ "$ALERT" = alertas-json ]; then
  # Prometheus recém-reiniciado devolve a lista vazia até a primeira avaliação: só vale com ele no ar há
  # 10 min e todos os grupos de regras já avaliados; senão {"ok": false} e nada é fechado
  prom() { obs exec -T prometheus wget -qO- "http://localhost:9090/api/v1/$1" 2>/dev/null || true; }
  ALERTS_JSON="$(prom alerts)" RULES_JSON="$(prom rules)" RUNTIME_JSON="$(prom status/runtimeinfo)" python3 -c 'import json,os
from datetime import datetime, timezone, timedelta
try:
  a=json.loads(os.environ["ALERTS_JSON"])["data"]["alerts"]
  groups=json.loads(os.environ["RULES_JSON"])["data"]["groups"]
  start=json.loads(os.environ["RUNTIME_JSON"])["data"]["startTime"]
  assert datetime.now(timezone.utc) - datetime.fromisoformat(start[:19]).replace(tzinfo=timezone.utc) >= timedelta(minutes=10)
  assert groups and all(not str(g.get("lastEvaluation","0001")).startswith("0001") for g in groups)
except Exception:
  print(json.dumps({"ok": False})); raise SystemExit
print(json.dumps({"ok": True, "alerts": [x["labels"] for x in a if x.get("state") in ("firing","pending")]}))'
  exit 0
fi

live_block() {
  section "Plano do ao vivo (últimas linhas do dia; serviço live, ou o ingestor com SCHEDULER_LIVE=internal)"
  { logs live 30m; logs ingestor 30m; } | grep '"msg":"plano ao vivo do dia"' | tail -2 |
    python3 -c 'import json,sys
for l in sys.stdin:
  d=json.loads(l); print("  ", {k:d.get(k) for k in ("day","live_budget","daily_protected","included","relevant","window_minutes","interval_s","ticks_left")})'
  section "Ao vivo: cópias do live-run e a líder (trava live:leader)"
  sql <<'SQL'
select a.application_name, a.backend_start::timestamp(0), l.pid is not null as lider
  from pg_stat_activity a
  left join pg_locks l on l.pid = a.pid and l.locktype = 'advisory' and l.granted
 where a.application_name like 'galaxie-live-leader:%';
select cursor->>'instance' as lider_do_mandato, cursor->>'epoch' as epoca, updated_at::timestamp(0) as desde
  from ops.sync_cursor where endpoint = 'live:leader_epoch';
SQL
  section "Ao vivo: jogos e atraso máx por cobertura"
  prom 'galaxie_live_events'
  prom 'galaxie_live_event_max_staleness_seconds'
  prom 'galaxie_live_poll_interval_seconds'
  section "Jogos em andamento sem atualização há mais de 10 min (todos os esportes; os de relógio fecham no pós-jogo)"
  sql <<'SQL'
select c.name as competicao, c.live_priority, e.status, e.starts_at::time(0) as inicio,
       (now() - e.updated_at)::interval(0) as sem_atualizar
from core.event e join core.competition c on c.id = e.competition_id
where e.status in ('live','break','starting') and e.starts_at > now() - interval '6 hours'
  and e.updated_at < now() - interval '10 minutes'
order by e.updated_at limit 15;
SQL
  section "Configuração do ao vivo e do pós-jogo (sobrescritas do painel)"
  sql <<'SQL'
select key, value, updated_at::timestamp(0) from ops.runtime_setting where key like 'LIVE_%' or key like 'POSTGAME_%' order by key;
SQL
}

slo_block() {
  section "SLO ${SLO:-todos}: erro por janela (meta: 1 - objetivo)"
  for w in 30m 6h 1d 3d; do
    printf '   %s:' "$w"; prom "slo:sli_error:ratio_rate$w${SLO:+{slo=\"$SLO\"\}}" | tr -d '\n'; echo
  done
  prom "slo:sli_error:ratio_28d${SLO:+{slo=\"$SLO\"\}}"
}

job_block() {
  section "Execuções recentes ${JOB:+do job $JOB }(ops.job_run, 24 h)"
  # o nome do job do scheduler usa hífen (recap-run) e o do job_run, dois-pontos (recap:run): as duas formas
  local j="${JOB:-}"
  sql <<SQL
select job, status, started_at::timestamp(0), (finished_at - started_at)::interval(0) as duracao,
       left(coalesce(error, stats->>'reason', ''), 160) as erro
from ops.job_run
where started_at > now() - interval '24 hours'
  and ('$j' = '' or job in ('$j', replace('$j', '-', ':')))
  and ('$j' <> '' or status not in ('ok', 'running'))
order by started_at desc limit 15;
SQL
  section "Log do ingestor, do ao vivo e dos agentes: erros na última hora"
  for s in ingestor live agents; do
    logs "$s" 60m | grep -E '"level":"(error|fatal)"' | grep -oE '"msg":"[^"]{0,120}"' | sort | uniq -c | sort -rn | head -6 | sed "s/^/   $s /"
  done
}

api_block() {
  section "API: p95 por rota (15 min) e tráfego"
  prom 'topk(8, histogram_quantile(0.95, sum by (le, route) (rate(galaxie_http_request_duration_seconds_bucket{route!~"/metrics|/health.*"}[15m]))))'
  prom 'topk(8, sum by (route) (rate(galaxie_http_request_duration_seconds_count{route!~"/metrics|/health.*"}[15m])))'
  section "Postgres: consultas ativas há mais de 2 s e locks esperando"
  sql <<'SQL'
select application_name, state, (now()-query_start)::interval(0) as dur, wait_event_type,
       left(regexp_replace(query, '\s+', ' ', 'g'), 120) as q
from pg_stat_activity where state = 'active' and now()-query_start > interval '2 seconds' and datname = current_database();
select count(*) as locks_esperando from pg_locks where not granted;
SQL
  section "Log da API: erros na última hora"
  logs api 60m | grep -E '"level":"(error|fatal)"' | grep -oE '"msg":"[^"]{0,120}"' | sort | uniq -c | sort -rn | head -8 | sed 's/^/   /'
}

ai_block() {
  section "IA: gasto e falhas de hoje (ops.llm_usage)"
  sql <<'SQL'
select agent, count(*) as chamadas, round(sum(cost_usd)::numeric, 3) as usd,
       count(*) filter (where error is not null) as com_erro, max(left(error, 80)) as um_erro
from ops.llm_usage where day_utc = current_date group by 1 order by 3 desc nulls last limit 12;
SQL
}

disk_block() {
  section "Disco: uso do Docker e maiores volumes"
  t docker system df 2>/dev/null | sed 's/^/   /'
  t du -xsh /var/lib/docker/volumes/galaxie-sports_* 2>/dev/null | sort -h | tail -6 | sed 's/^/   /'
  t du -xsh /var/log /root /tmp 2>/dev/null | sed 's/^/   /'
  # o volume de backups por pasta (dumps diários na raiz, pre-migrate/, cópia dos assets em s3/) e os maiores arquivos:
  # mostra o que a retenção (BACKUP_KEEP_DAILY, PRE_MIGRATE_KEEP) e o sync dos assets ocupam (#1229)
  section "Disco: volume de backups por pasta e maiores arquivos"
  # no alpine só o du e o find (BusyBox); a ordenação é a do host (GNU sort). timeout: o du da cópia dos assets pode
  # demorar num disco cheio, justo quando este bloco roda
  timeout 60 docker run --rm -v galaxie-sports_backups:/b:ro alpine:3 sh -c 'du -xsh /b/* /b/.[!.]* 2>/dev/null' |
    sort -h | tail -8 | sed 's/^/   /'
  echo
  # tamanho em GB com uma casa (do ls -l em bytes), para ordenar por número; até 3 níveis (s3/<prefixo>/<arquivo>)
  timeout 60 docker run --rm -v galaxie-sports_backups:/b:ro alpine:3 sh -c \
    'find /b -maxdepth 3 -type f -size +524288000c -exec ls -l {} + 2>/dev/null' |
    awk '{ printf "%.1fG %s %s %s %s\n", $5 / 1073741824, $6, $7, $8, $9 }' | sort -n | tail -12 | sed 's/^/   /'
}

backup_block() {
  section "Backup: dumps mais recentes e serviço"
  t docker run --rm -v galaxie-sports_backups:/b:ro alpine:3 ls -lt /b 2>/dev/null | head -6 | sed 's/^/   /'
  logs backup 26h | grep -E '"level":"(error|warn)"|FAIL|falh' | tail -5 | cut -c1-200 | sed 's/^/   /'
}

quota_block() {
  section "Cota da api-sports hoje por API e prioridade (ops.quota_ledger)"
  sql <<'SQL'
select api, priority, count(*) as chamadas, count(*) filter (where outcome <> 'ok') as falhas
from ops.quota_ledger where day_utc = current_date group by 1, 2 order by 1, 3 desc;
SQL
}

# ProducaoAtrasada: por que o deploy não chegou aqui. A trava do deploy (mesma do deploy.sh e do deploy-gh.sh) e a imagem
# que cada serviço roda de fato
deploy_block() {
  section "Trava do deploy na VPS"
  if [ -d .deploy.lock ]; then
    echo "   trava ocupada há $(( ($(date +%s) - $(stat -c %Y .deploy.lock)) / 60 )) min (mais de 90 min = deploy morto, o próximo a toma); dono (id, SHA, hora):"
    sed 's/^/   /' .deploy.lock/owner 2>/dev/null | head -5
  else
    echo "   livre"
  fi
  section "Imagem de cada serviço no ar"
  dc ps --format '{{.Service}}: {{.Image}} ({{.Status}})' | sed 's/^/   /'
}

# O relatório completo (resultado de SQL, logs, backups, trava do deploy, versão no ar). Vai só para o arquivo em
# $DIAG_DIR, nunca para a saída padrão: o repositório é público (#2227)
relatorio() {
  echo "Diagnóstico de \"$ALERT\"${REST:+ ($REST)} em $(date -u +%FT%TZ) · versão $(sed -n 's/^\(DEPLOY_SHA\|IMAGE_TAG\)=//p' .env | head -n 1 | cut -c1-8)"
  echo "arquivo: $ARQ"

  section "Alertas disparando agora (Prometheus)"
  obs exec -T prometheus wget -qO- http://localhost:9090/api/v1/alerts 2>/dev/null |
    python3 -c 'import json,sys
a=[x for x in json.load(sys.stdin)["data"]["alerts"] if x["state"]=="firing"]
for x in a[:20]:
  l=x["labels"]; extra={k:v for k,v in l.items() if k not in ("alertname","severity","instance","job","service")}
  print("  ", l.get("alertname"), l.get("severity",""), extra or "", "desde", x.get("activeAt","")[:16])
if not a: print("   nenhum")'

  section "Contêineres e máquina"
  dc ps --format '{{.Service}}: {{.Status}}' | sed 's/^/   /'
  uptime | sed 's/^/   /'
  df -h / | tail -1 | sed 's/^/   disco: /'

  case "$ALERT" in
    ProducaoAtrasada) deploy_block ;;
    LiveEventStale | FootballRawStale) live_block; quota_block ;;
    SloBurnRateFast | SloBurnRateSlow | ErrorBudgetExhausted)
      slo_block
      case "$SLO" in
        ao-vivo) live_block ;;
        api-*) api_block ;;
        backup) backup_block ;;
        frescor-diario) job_block ;;
      esac
      ;;
    ApiDown | ApiLatencyP95High | ApiRouteLatencyP99High | SseProcessLimitReached | ChangeFeedStalled | ChangeFeedGapAbandoned)
      api_block
      ;;
    JobFailingRepeatedly | JobOverdue | SchedulerHeartbeatStale) job_block ;;
    AiCreditExhausted | AiCreditCheckStale | AiSpendNearDailyBudget) ai_block; job_block ;;
    DiskAlmostFull | DiskFillingUp | DatabaseGrowingFast) disk_block ;;
    BackupStale | BackupCheckFailed | RestoreDrillFailed | RestoreDrillStale) backup_block ;;
    QuotaBelow20Percent) quota_block ;;
    RawEndpointOverdue) job_block; quota_block ;;
    *) job_block; api_block ;;
  esac
}

# PromQL instantânea com um valor só: imprime o número inteiro (sem casas) ou nada
prom_valor() {
  local q
  q="$(python3 -c 'import sys,urllib.parse;print(urllib.parse.quote(sys.argv[1]))' "$1")"
  obs exec -T prometheus wget -qO- "http://localhost:9090/api/v1/query?query=$q" 2>/dev/null |
    python3 -c 'import json,sys
try: print(int(float(json.load(sys.stdin)["data"]["result"][0]["value"][1])))
except Exception: pass' 2>/dev/null
}

# Resumo em linhas chave=valor estáveis, o ÚNICO texto que sai na saída padrão (o workflow manda por push). Só números,
# estados fixos, nomes de serviço e o caminho do arquivo: nada de SQL, mensagem de erro, endereço, SHA, dono da trava
# nem nome de arquivo de backup. Valor que não deu para ler sai como `?`. O workflow ainda filtra cada linha pelo
# infra/ops/diagnostico-resumo.sh antes de usar.
resumo() {
  local disco alertas ps_out nomes n backup idade fmt='{{.Service}}|{{.State}}|{{.Health}}'
  disco="$(df -P / 2>/dev/null | awk 'NR == 2 { sub("%", "", $(NF - 1)); print $(NF - 1) }')"
  [[ "$disco" =~ ^[0-9]{1,3}$ ]] || disco='?'
  alertas="$(obs exec -T prometheus wget -qO- http://localhost:9090/api/v1/alerts 2>/dev/null | python3 -c 'import json,sys
try: print(sum(1 for x in json.load(sys.stdin)["data"]["alerts"] if x.get("state") == "firing"))
except Exception: print("?")' 2>/dev/null)"
  [[ "$alertas" =~ ^[0-9]{1,4}$ ]] || alertas='?'
  # serviço com erro = reiniciando ou com healthcheck reprovado, nos três projetos (apps, dados, obs). O `ps` vai sem -a:
  # serviço parado de propósito (docker compose stop) não aparece, então não conta (e por isso não há critério para
  # `exited`/`dead`). Se qualquer um dos três `ps` falhar, a contagem fica `?`: um projeto sem leitura não é "sem erro"
  local ok=1 out
  ps_out=''
  out="$(dc ps --format "$fmt" 2>/dev/null)" || ok=0
  ps_out+="$out"$'\n'
  if [ -f compose.dados.yml ]; then
    out="$(dc -f compose.dados.yml ps --format "$fmt" 2>/dev/null)" || ok=0
    ps_out+="$out"$'\n'
  fi
  if [ -f compose.obs.yml ]; then
    out="$(dc -f compose.obs.yml ps --format "$fmt" 2>/dev/null)" || ok=0
    ps_out+="$out"$'\n'
  fi
  if [ "$ok" = 1 ]; then
    nomes="$(awk -F'|' '$2 == "restarting" || $3 == "unhealthy" { print $1 }' <<<"$ps_out" |
      grep -E '^[a-z0-9_-]{1,40}$' | sort -u | paste -sd, -)"
    n=0
    [ -z "$nomes" ] || n="$(tr ',' '\n' <<<"$nomes" | wc -l | tr -d ' ')"
  else
    nomes=''
    n='?'
  fi
  # backup em dia = pg-backup com sucesso nas últimas 26 h ou dump do NAS nas últimas 32 h (a conta do BackupStale: o
  # recibo do NAS só vira job na verificação seguinte, até 6 h depois do dump, #2806)
  backup='?'
  for par in pg-backup:26 nas-dump:32; do
    idade="$(prom_valor "time() - max(galaxie_job_last_success_timestamp_seconds{job_name=\"${par%%:*}\"})")"
    [[ "$idade" =~ ^-?[0-9]+$ ]] || continue
    if [ "$idade" -le $((${par##*:} * 3600)) ]; then
      backup=ok
      break
    fi
    backup=falha
  done
  printf 'disco_pct=%s\n' "$disco"
  printf 'alertas_ativos=%s\n' "$alertas"
  printf 'servicos_com_erro=%s\n' "$n"
  printf 'servicos_com_erro_nomes=%s\n' "$nomes"
  if [ -d .deploy.lock ]; then echo 'trava_deploy=ocupada'; else echo 'trava_deploy=livre'; fi
  printf 'backup=%s\n' "$backup"
  printf 'arquivo=%s\n' "$1"
}

# O texto completo fica em /root/diag/<AAAAMMDDTHHMMSSZ>.txt (pasta 700, arquivo 600: só o root lê, por SSH), com os 30
# mais recentes; a saída padrão leva só o resumo. A cópia antiga em diagnosticos/ na pasta da stack (antes da decisão
# de 16/12 na #2227) não é mais escrita.
# DIAGNOSTICO_DIR só serve ao teste (diagnostico.test.sh), que passa o pedido como argumento; chamado pelo ssh (com
# SSH_ORIGINAL_COMMAND), é sempre /root/diag
if [ -n "${SSH_ORIGINAL_COMMAND:-}" ]; then DIAG_DIR=/root/diag; else DIAG_DIR="${DIAGNOSTICO_DIR:-/root/diag}"; fi
umask 077
# DIAGNOSTICO_AGORA (só o teste, como DIAGNOSTICO_DIR) fixa o carimbo do nome para provar a colisão sem depender do relógio
if [ -n "${SSH_ORIGINAL_COMMAND:-}" ] || [ -z "${DIAGNOSTICO_AGORA:-}" ]; then AGORA="$(date -u +%Y%m%dT%H%M%SZ)"; else AGORA="$DIAGNOSTICO_AGORA"; fi
ARQ="$DIAG_DIR/$AGORA.txt"
# Grava num temporário da mesma pasta e só então cria o arquivo final (atômico): com o disco sem espaço ou sem inodes
# (justo o caso dos alertas de disco), a escrita falha ou trunca, e aí o resumo diz arquivo=nao_gravado em vez de apontar
# para um arquivo pela metade. A última linha do relatório é um marcador; sem ele, a gravação não terminou.
FIM='== fim do diagnóstico'
gravado=
if mkdir -p "$DIAG_DIR" 2>/dev/null && chmod 700 "$DIAG_DIR" 2>/dev/null &&
  TMP="$(mktemp "$DIAG_DIR/.gravando.XXXXXX" 2>/dev/null)"; then
  # o arquivo final nasce por hard link do temporário (ln falha se o nome já existe, sem sobrescrever): dois diagnósticos
  # no mesmo segundo (alertas diferentes) não se atropelam, e o segundo ganha o PID no nome
  if { relatorio; printf '\n%s\n' "$FIM"; } >"$TMP" 2>&1 </dev/null &&
    [ -s "$TMP" ] && [ "$(tail -n 1 "$TMP" 2>/dev/null)" = "$FIM" ] && chmod 600 "$TMP"; then
    if ln "$TMP" "$ARQ" 2>/dev/null || { ARQ="${ARQ%.txt}-$$.txt" && ln "$TMP" "$ARQ" 2>/dev/null; }; then
      [ -s "$ARQ" ] && gravado=1
    fi
  fi
  rm -f "$TMP"
  # retenção: só os arquivos do diagnóstico (<AAAAMMDD>T<HHMMSS>Z[-pid].txt); o resto da pasta fica
  # shellcheck disable=SC2012 # nomes só com dígitos, T, Z e hífen
  [ -z "$gravado" ] || ls -1t "$DIAG_DIR"/[0-9]*T[0-9]*Z*.txt 2>/dev/null | tail -n +31 | xargs -r rm -f --
fi
[ -n "$gravado" ] || ARQ=nao_gravado
resumo "$ARQ"
