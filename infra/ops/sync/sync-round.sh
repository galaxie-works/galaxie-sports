#!/bin/bash
# Rodada NAS → produção: exporta core/multisport do NAS, monta sync_* na produção, reaponta ids, aplica (com backup antes),
# limpa órfãos, copia objetos do S3 e limpa o cache. Mesmas regras do sync-upsert.sql (curadoria e resultados da produção prevalecem).
# O lado remoto para no primeiro erro (#2233): o backup pre-sync é conferido antes do apply e os SQL de escrita rodam com
# ON_ERROR_STOP. Regras e roteiro em infra/ops/README.md (Regras da sincronização NAS → produção).
set -euo pipefail
S="$(dirname "$0")"; . "$S/hosts.sh"; SSHO="-o ServerAliveInterval=30"
scp -q "$S/sync-upsert.sql" "$S/sync-apply.sql" "$S/sync-remap.sql" "$S/sync-orphans.sql" "$VPS:/tmp/"
echo "== exporta do NAS"; bash "$S/nas-export.sh"

# shellcheck disable=SC2087,SC2086
ssh $SSHO "$VPS" bash -s -- "$(printf %q "$VPS_DIR")" <<'REMOTE'
set -euo pipefail
# O script chega pela stdin do bash -s: tudo dentro de main, que o bash lê inteira antes de rodar, e com stdin em
# /dev/null, senão o primeiro docker compose exec engoliria o resto do script.
main() {
cd "$1"
# usuário do banco vem do .env da produção (o mesmo do compose), não fixo no script
U=$(grep -E '^POSTGRES_USER=' .env | tail -1 | cut -d= -f2- | tr -d "\"'" || true)
U=${U:-galaxie}
C=$(docker compose -f compose.dados.yml ps -q postgres)
[ -n "$C" ] || { echo "postgres da produção não está de pé" >&2; exit 1; }
P() { docker compose -f compose.dados.yml exec -T postgres "$@"; }
psqlq() { P psql -U "$U" -v ON_ERROR_STOP=1 "$@"; }

# Roda o comando guardando a saída: mostra só as linhas do filtro e, se o comando falhar, a saída e para.
step() {
  local filter="$1"; shift
  local log; log=$(mktemp)
  if ! "$@" >"$log" 2>&1; then
    echo "!! falhou: $*" >&2; tail -40 "$log" >&2; rm -f "$log"; exit 1
  fi
  if [ -n "$filter" ]; then grep -E "$filter" "$log" || true; fi
  rm -f "$log"
}

for f in sync-upsert sync-apply sync-remap sync-orphans; do docker cp "/tmp/$f.sql" "$C:/tmp/"; done

# o dump do NAS precisa ser legível antes de qualquer coisa
step '' P pg_restore --list < backups/nas-core.dump

step '' psqlq -d postgres -Atc "drop database if exists galaxie_sync" -c "create database galaxie_sync"
# esquema public no banco de passagem: "already exists" é esperado, o resto aparece
copy_public() { P pg_dump -U "$U" -d galaxie_sports -s -n public --no-owner | P psql -U "$U" -d galaxie_sync -q; }
step '[Ee][Rr][Rr][Oo][Rr]' copy_public
# o pg_restore do NAS tolera erro de objeto já existente (sai 1 com "errors ignored"); quem decide é a conferência abaixo
restore_nas() { P pg_restore -U "$U" -d galaxie_sync --no-owner --no-privileges < backups/nas-core.dump || true; }
step '^pg_restore: error' restore_nas
n=$(psqlq -d galaxie_sync -Atc "select count(*) from information_schema.tables where table_schema = 'core'")
[ "$n" -gt 0 ] || { echo "restauração do NAS veio vazia (core sem tabelas)" >&2; exit 1; }
step '' psqlq -d galaxie_sync -Atc "alter schema core rename to sync_core" -c "alter schema multisport rename to sync_multisport"
step '' psqlq -d galaxie_sports -Atc "drop schema if exists sync_core cascade" -c "drop schema if exists sync_multisport cascade"
copy_sync() { P pg_dump -U "$U" -d galaxie_sync -n sync_core -n sync_multisport --no-owner | psqlq -d galaxie_sports -q; }
step '[Ee][Rr][Rr][Oo][Rr]' copy_sync

echo "== reaponta ids"; step '.' psqlq -d galaxie_sports -At -f /tmp/sync-remap.sql

T=$(date -u +%Y%m%dT%H%M)
P pg_dump -U "$U" -d galaxie_sports -Fc -n core -n multisport > "backups/pre-sync-$T.dump"
# backup conferido antes de escrever na produção: não vazio e legível pelo pg_restore
[ -s "backups/pre-sync-$T.dump" ] || { echo "backup pre-sync-$T.dump vazio" >&2; exit 1; }
step '' P pg_restore --list < "backups/pre-sync-$T.dump"
echo "== backup pre-sync-$T.dump ($(du -h "backups/pre-sync-$T.dump" | cut -f1)) conferido"

echo "== aplica"; step '.' psqlq -d galaxie_sports -At -f /tmp/sync-apply.sql
echo "== órfãos"; step '.' psqlq -d galaxie_sports -At -f /tmp/sync-orphans.sql
step '' psqlq -d galaxie_sports -Atc "delete from core.event_participant c where not exists (select 1 from core.event e where e.id=c.event_id)" -c "delete from core.event_state_log c where not exists (select 1 from core.event e where e.id=c.event_id)"
step '' psqlq -d galaxie_sports -Atc "drop schema sync_core cascade" -c "drop schema sync_multisport cascade"
step '' psqlq -d postgres -Atc "drop database galaxie_sync"
echo "== jogos por esporte"; psqlq -d galaxie_sports -Atc "select sport, count(*) from core.event group by 1 order by 2 desc" | tr "\n" " "; echo
}
main "$@" </dev/null
REMOTE

echo "== S3"; bash "$S/s3copy.sh" 2>&1 | grep -v "command not found" | tail -2

# shellcheck disable=SC2087,SC2086
ssh $SSHO "$VPS" bash -s -- "$(printf %q "$VPS_DIR")" <<'REMOTE'
set -euo pipefail
main() {
cd "$1"
for p in "gs:cache:*" "gs:tag:*"; do
  docker compose -f compose.dados.yml exec -T valkey sh -c "valkey-cli --scan --pattern \"$p\" | xargs -r -n 500 valkey-cli del" >/dev/null
done
# a demo virou site + console (stack em três projetos); só eles leem o cache limpo
docker compose restart site console >/dev/null
echo "== cache limpo, site e console reiniciados"
}
main "$@" </dev/null
REMOTE
