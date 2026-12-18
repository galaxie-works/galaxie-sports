#!/bin/sh
# Ensaio de restauração NO NAS (#1623): restaura o dump mais recente de daily/ num Postgres TEMPORÁRIO, criado e apagado
# aqui, confere a sanidade e manda o resultado à VPS pela chave de recibo ("drill …" → .nas_last_drill), de onde o
# backup-check.sh da VPS o registra em ops.job_run como o job pg-restore-drill (alertas RestoreDrillFailed/Stale).
# Por quê no NAS: o ensaio na VPS precisa de 2x o banco livre no disco (61 GB em 01/12, com 15 GB livres); o NAS tem
# terabytes. Roda no contêiner `dumper` da stack nas-replica (mesma imagem postgres:17.12-alpine), pelo cron DRILL_CRON
# (mensal) ou à mão:
#   docker exec nas-replica-dumper-1 /drill.sh
# Conferências (as mesmas do infra/backup/restore-drill.sh da VPS):
#   - o dump tem no máximo DRILL_MAX_DUMP_AGE_H horas (padrão 26) e o .sha256 confere;
#   - há espaço: livre em /data >= DRILL_MIN_FREE_GB (padrão 100);
#   - pg_restore sem erro, num cluster novo (initdb) que escuta só num socket da pasta do ensaio;
#   - migrations aplicadas no restaurado: > 0 e não mais que na réplica (= a produção);
#   - cada tabela de DRILL_TABLES tem linhas;
#   - a última atualização de partida está a no máximo DRILL_EVENT_MAX_AGE_H horas antes do dump (0 desliga).
# Dump cifrado (.age) só restaura com DRILL_AGE_IDENTITY (a chave PRIVADA do ensaio); sem ela, o ensaio falha dizendo isso.
# Saída 0 = ensaio OK e recibo na VPS; 1 = falhou (recibo de erro enviado quando dá).
set -eu

: "${NAS_DIR:=/data}"
: "${PGDATABASE:?defina PGDATABASE}"
: "${DRILL_MAX_DUMP_AGE_H:=26}"
: "${DRILL_MIN_FREE_GB:=100}"
: "${DRILL_TABLES:=core.competition core.event raw.api_response ops.job_run}"
: "${DRILL_EVENT_MAX_AGE_H:=72}"
: "${DRILL_JOBS:=2}"
: "${DRILL_PORT:=5499}"
# quem roda o Postgres temporário (o initdb recusa root): como root, o usuário postgres pelo gosu da imagem
# postgres:17.12-alpine (o su-exec ficou nas versões antigas; ver replica-entrypoint.sh) ou su-exec; fora de root (testes),
# o próprio usuário. DRILL_AS sobrepõe (vazio = o próprio usuário)
if [ -z "${DRILL_AS+x}" ]; then
  if [ "$(id -u)" != 0 ]; then DRILL_AS=""
  elif command -v gosu >/dev/null 2>&1; then DRILL_AS="gosu postgres"
  elif command -v su-exec >/dev/null 2>&1; then DRILL_AS="su-exec postgres"
  else
    echo "drill.sh: nem gosu nem su-exec na imagem: não dá para rodar o Postgres temporário como postgres" >&2
    exit 1
  fi
fi
: "${DRILL_AGE_IDENTITY:=}"
: "${VPS_HOST:=}"
: "${VPS_USER:=root}"
: "${VPS_PORT:=22}"
# binários do Postgres (padrão: os do PATH; nos testes, os da máquina)
: "${PG_BIN:=}"
bin() { if [ -n "$PG_BIN" ]; then printf '%s/%s' "$PG_BIN" "$1"; else printf '%s' "$1"; fi; }

log() {
  level="$1"
  shift
  msg=$(printf '%s' "$*" | sed 's/\\/\\\\/g; s/"/\\"/g')
  printf '{"level":"%s","time":"%s","service":"nas-replica-drill","msg":"%s"}\n' "$level" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$msg"
}

started=$(date -u +%s)
work="$NAS_DIR/.drill-$(date -u +%Y%m%d%H%M%S)"
sock="$work/sock"
plain=""
as() { if [ -n "$DRILL_AS" ]; then $DRILL_AS "$@"; else "$@"; fi; }
stop_pg() { [ -f "$work/pgdata/postmaster.pid" ] && as "$(bin pg_ctl)" -D "$work/pgdata" -m immediate -w stop >/dev/null 2>&1 || true; }
cleanup() {
  stop_pg
  rm -rf "$work"
  [ -z "$plain" ] || rm -f "$plain"
}
trap cleanup EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
trap 'exit 129' HUP

# recibo na VPS: "drill <quando> <ok|error> <segundos> [motivo]" (galaxie-nas-receipt.sh valida cada campo). Sem
# VPS_HOST (testes, uso à mão fora da stack), só o log
receipt() {
  [ -n "$VPS_HOST" ] || return 0
  # o recibo só aceita ASCII: tira os acentos das mensagens (um s/// por letra: [áé] quebra fora de locale UTF-8)
  reason=$(printf '%s' "${3:-}" |
    sed 's/á/a/g; s/à/a/g; s/â/a/g; s/ã/a/g; s/é/e/g; s/ê/e/g; s/í/i/g; s/ó/o/g; s/ô/o/g; s/õ/o/g; s/ú/u/g; s/ç/c/g; s/Á/A/g; s/À/A/g; s/Â/A/g; s/Ã/A/g; s/É/E/g; s/Ê/E/g; s/Í/I/g; s/Ó/O/g; s/Ô/O/g; s/Õ/O/g; s/Ú/U/g; s/Ç/C/g' |
    tr -c 'A-Za-z0-9 ._:/()-' ' ' | tr -s ' ' | cut -c1-200)
  out=$(ssh -T -p "$VPS_PORT" -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes \
    -o UserKnownHostsFile="$NAS_DIR/ssh/known_hosts" -o ConnectTimeout=30 -i "$NAS_DIR/ssh/receipt_ed25519" \
    "$VPS_USER@$VPS_HOST" "drill $(date -u +%Y-%m-%dT%H:%M:%SZ) $1 $2 $reason" 2>&1) || {
    log error "recibo do ensaio na VPS falhou: $out"
    return 1
  }
  case "$out" in *"recibo drill ok"*) ;; *)
    log error "a VPS não gravou o recibo do ensaio (a chave de recibo ainda tem o comando antigo? rode o preparar-replica.sh na VPS): $out"
    return 1
    ;;
  esac
}
fail() {
  log error "ensaio de restauração falhou: $*"
  receipt error "$(($(date -u +%s) - started))" "$*" || true
  exit 1
}

# trava contra engano: a pasta do ensaio é sempre um .drill-<data> dentro de NAS_DIR
case "$work" in "$NAS_DIR/.drill-"[0-9]*) ;; *) fail "pasta do ensaio inválida: $work" ;; esac
# um ensaio por vez (o do cron e um à mão): sem a trava, o segundo apagaria a pasta do primeiro, com o Postgres dele
# rodando. Sai sem recibo: o ensaio que está rodando manda o dele
exec 9>"$NAS_DIR/.drill.lock"
if ! flock -n 9; then
  log error "outro ensaio de restauração já está rodando ($NAS_DIR/.drill.lock); nada feito"
  trap - EXIT
  exit 1
fi
# pastas de um ensaio interrompido (contêiner reiniciado no meio) não ficam ocupando disco; com a trava, nenhuma é de
# um ensaio vivo. A chave e o dump decifrado ficam dentro da pasta do ensaio e vão junto
for old in "$NAS_DIR"/.drill-[0-9]*; do
  [ -d "$old" ] || continue
  log warn "apagando pasta de ensaio anterior que ficou para trás: $old"
  rm -rf "$old"
done

# o dump: o mais novo de daily/ (o nome leva a data, então a ordem do nome é a do tempo)
dump=$(ls -1 "$NAS_DIR"/daily/*.dump "$NAS_DIR"/daily/*.dump.age 2>/dev/null | sort | tail -n 1)
[ -n "$dump" ] || fail "nenhum dump em $NAS_DIR/daily"
name=$(basename "$dump")
age=$(($(date -u +%s) - $(stat -c %Y "$dump")))
[ "$age" -le $((DRILL_MAX_DUMP_AGE_H * 3600)) ] ||
  fail "dump mais recente ($name) tem $((age / 3600)) h (máximo ${DRILL_MAX_DUMP_AGE_H} h)"
[ -f "$dump.sha256" ] || fail "sem $name.sha256"
(cd "$(dirname "$dump")" && sha256sum -c "$name.sha256" >/dev/null 2>&1) || fail "checksum não confere: $name"

free_gb=$(($(df -Pk "$NAS_DIR" | awk 'NR == 2 { print $4 }') / 1048576))
[ "$free_gb" -ge "$DRILL_MIN_FREE_GB" ] ||
  fail "espaço insuficiente para o ensaio: livre $free_gb GB em $NAS_DIR, mínimo $DRILL_MIN_FREE_GB GB"

source_dump="$dump"
mkdir -p "$work/pgdata" "$sock"
case "$name" in *.age)
  [ -n "$DRILL_AGE_IDENTITY" ] || fail "dump cifrado ($name) e sem DRILL_AGE_IDENTITY: o ensaio no NAS precisa da chave privada do ensaio para decifrar"
  id="$work/identity"
  plain="$work/plain.dump"
  (umask 077 && printf '%s\n' "$DRILL_AGE_IDENTITY" >"$id")
  if ! age -d -i "$id" -o "$plain" "$dump"; then
    rm -f "$id"
    fail "o dump cifrado não decifra com DRILL_AGE_IDENTITY: $name"
  fi
  rm -f "$id"
  source_dump="$plain"
  ;;
esac

# o Postgres temporário: cluster novo, só socket na pasta do ensaio, memória pequena (o contêiner tem pouca)
[ -z "$DRILL_AS" ] || chown -R postgres:postgres "$work"
as "$(bin initdb)" -D "$work/pgdata" -U postgres --auth=trust -E UTF8 --locale=C >/dev/null || fail "initdb falhou"
as "$(bin pg_ctl)" -D "$work/pgdata" -w -t 120 -l "$work/postgres.log" \
  -o "-p $DRILL_PORT -k $sock -c listen_addresses='' -c shared_buffers=32MB -c maintenance_work_mem=64MB -c fsync=off -c full_page_writes=off -c synchronous_commit=off -c autovacuum=off -c max_parallel_maintenance_workers=0 -c max_parallel_workers_per_gather=0" \
  start >/dev/null 9>&- || fail "o Postgres temporário não subiu ($(tail -n 3 "$work/postgres.log" 2>/dev/null | tr '\n' ' '))"
tmpdb() { as "$(bin psql)" -X -q -t -A -v ON_ERROR_STOP=1 -h "$sock" -p "$DRILL_PORT" -U postgres "$@"; }
tmpdb -d postgres -c "create database \"$PGDATABASE\"" >/dev/null || fail "não deu para criar o banco no Postgres temporário"

log info "ensaio: restaurando $name num Postgres temporário em $work"
restore_started=$(date -u +%s)
as "$(bin pg_restore)" --no-owner --no-privileges --exit-on-error --jobs="$DRILL_JOBS" -h "$sock" -p "$DRILL_PORT" \
  -U postgres -d "$PGDATABASE" "$source_dump" || fail "pg_restore falhou"
restore_s=$(($(date -u +%s) - restore_started))
[ -z "$plain" ] || { rm -f "$plain"; plain=""; }

# ── sanidade ──────────────────────────────────────────────────────────────────────────────────────
in_work() { tmpdb -d "$PGDATABASE" -c "$1"; }
mig_work=$(in_work "select count(*) from drizzle.__drizzle_migrations" 2>/dev/null) ||
  fail "o restaurado não tem drizzle.__drizzle_migrations"
[ "$mig_work" -gt 0 ] || fail "nenhuma migration aplicada no restaurado"
# a réplica (PGHOST/PGUSER do dumper) é a produção: o restaurado não pode estar à frente dela
if mig_prod=$("$(bin psql)" -X -q -t -A -v ON_ERROR_STOP=1 -d "$PGDATABASE" -c "select count(*) from drizzle.__drizzle_migrations" 2>/dev/null); then
  [ "$mig_work" -le "$mig_prod" ] || fail "o restaurado tem mais migrations ($mig_work) que a produção ($mig_prod)"
else
  mig_prod="?"
  log warn "não deu para ler as migrations da réplica; conferido só que o restaurado tem migrations"
fi

counts=""
for t in $DRILL_TABLES; do
  n=$(in_work "select count(*) from $t" 2>/dev/null) || fail "tabela $t ausente no restaurado"
  [ "$n" -gt 0 ] || fail "tabela $t vazia no restaurado"
  counts="${counts:+$counts }$t=$n"
done

if [ "$DRILL_EVENT_MAX_AGE_H" -gt 0 ]; then
  last_event=$(in_work "select coalesce(extract(epoch from max(updated_at))::bigint, 0) from core.event" 2>/dev/null) ||
    last_event=0
  [ "$last_event" -gt 0 ] || fail "nenhuma partida no restaurado"
  dump_at=$(stat -c %Y "$dump")
  [ $((dump_at - last_event)) -le $((DRILL_EVENT_MAX_AGE_H * 3600)) ] ||
    fail "última atualização de partida $(((dump_at - last_event) / 3600)) h antes do dump (máximo ${DRILL_EVENT_MAX_AGE_H} h)"
fi

stop_pg
duration=$(($(date -u +%s) - started))
log info "ensaio de restauração OK: $name em ${restore_s}s; migrations $mig_work/$mig_prod; $counts"
receipt ok "$duration" "$name" || exit 1
