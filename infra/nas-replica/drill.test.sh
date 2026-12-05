#!/usr/bin/env bash
# Teste do drill.sh (#1623) com um Postgres de verdade (initdb/pg_ctl da máquina, como no runner do CI) e ssh falso: o
# ensaio que passa e manda o recibo "ok", e cada conferência que reprova (dump velho, checksum, espaço, dump cifrado
# sem chave, tabela vazia, restaurado à frente da produção, última partida antiga) mandando o recibo "error". Confere
# também que a pasta do ensaio some no fim. Sem binários do Postgres na máquina, pula (sai 0 avisando; com
# DRILL_TEST_REQUIRE_PG=1, como no CI, sai 1).
#
#   bash infra/nas-replica/drill.test.sh          # PG_BIN=/caminho/bin para escolher a versão
# Como root, roda como o usuário postgres (o initdb recusa root).
# shellcheck disable=SC2034 # r é lido nas condições de `confere` (eval)
set -u
here="$(cd "$(dirname "$0")" && pwd)"

if [ -z "${PG_BIN:-}" ]; then
  PG_BIN=$(pg_config --bindir 2>/dev/null || true)
  [ -x "$PG_BIN/initdb" ] || PG_BIN=$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -n 1)
fi
if [ ! -x "${PG_BIN:-}/initdb" ]; then
  echo "SKIP: sem initdb (defina PG_BIN); drill.test.sh não rodou"
  # no CI o pulo é falha: o runner do Ubuntu traz o Postgres
  [ -z "${DRILL_TEST_REQUIRE_PG:-}" ] || exit 1
  exit 0
fi
if [ "$(id -u)" = 0 ]; then
  exec su postgres -s /bin/bash -c "PG_BIN='$PG_BIN' bash '$here/drill.test.sh'"
fi

work="$(mktemp -d)"
src="$work/src"
nas="$work/nas"
mkdir -p "$work/bin" "$nas/daily" "$nas/ssh" "$work/sock"
: >"$nas/ssh/receipt_ed25519"
: >"$nas/ssh/known_hosts"
stop_src() { "$PG_BIN/pg_ctl" -D "$src" -m immediate -w stop >/dev/null 2>&1 || true; }
trap 'stop_src; rm -rf "$work"' EXIT

# ssh falso: grava o comando do recibo e responde como o galaxie-nas-receipt.sh
cat >"$work/bin/ssh" <<'FAKE'
#!/bin/sh
for last; do :; done
echo "$last" >>"$RECEIPTS"
echo "recibo drill ok"
FAKE
chmod +x "$work/bin/ssh"

# a "produção" (a réplica, para o dumper): um cluster com o esquema mínimo que o ensaio confere
"$PG_BIN/initdb" -D "$src" -U postgres --auth=trust >/dev/null || exit 1
"$PG_BIN/pg_ctl" -D "$src" -w -l "$work/src.log" -o "-p 5498 -k $work/sock -c listen_addresses=''" start >/dev/null || exit 1
q() { "$PG_BIN/psql" -X -q -t -A -v ON_ERROR_STOP=1 -h "$work/sock" -p 5498 -U postgres -d galaxie "$@"; }
"$PG_BIN/psql" -X -q -h "$work/sock" -p 5498 -U postgres -d postgres -c "create database galaxie" || exit 1
q -c "
create schema drizzle; create schema core; create schema raw; create schema ops;
create table drizzle.__drizzle_migrations (id serial primary key, hash text);
insert into drizzle.__drizzle_migrations (hash) values ('a'), ('b'), ('c');
create table core.competition (id int); insert into core.competition values (1);
create table core.event (id int, updated_at timestamptz); insert into core.event values (1, now() - interval '2 hours');
create table raw.api_response (id int); insert into raw.api_response values (1);
create table ops.job_run (id int); insert into ops.job_run values (1);" || exit 1

dump_name=galaxie_sports_20261202T033000Z.dump
make_dump() {
  rm -f "$nas"/daily/*
  "$PG_BIN/pg_dump" -Fc -h "$work/sock" -p 5498 -U postgres -d galaxie -f "$nas/daily/$dump_name" || exit 1
  (cd "$nas/daily" && sha256sum "$dump_name" >"$dump_name.sha256")
}

fails=0
confere() { # nome, condição
  if eval "$2"; then echo "ok   $1"; else
    echo "FALHA $1"
    sed 's/^/      /' "$work/out.log"
    fails=$((fails + 1))
  fi
}
drill() { # variáveis extras como argumentos (VAR=valor)
  : >"$work/receipts"
  env PATH="$work/bin:$PATH" RECEIPTS="$work/receipts" NAS_DIR="$nas" PG_BIN="$PG_BIN" DRILL_AS="" \
    DRILL_MIN_FREE_GB=0 DRILL_PORT=5497 VPS_HOST=vps.test PGDATABASE=galaxie PGHOST="$work/sock" PGPORT=5498 \
    PGUSER=postgres "$@" sh "$here/drill.sh" >"$work/out.log" 2>&1
}
receipt() { cat "$work/receipts"; }
no_work_dir() { ! ls -d "$nas"/.drill-* >/dev/null 2>&1; }

make_dump
drill && r=0 || r=$?
confere "ensaio completo passa e manda o recibo ok com o nome do dump" \
  '[ "$r" = 0 ] && receipt | grep -Eq "^drill [0-9T:-]+Z ok [0-9]+ $dump_name$" && grep -q "ensaio de restauração OK" "$work/out.log"'
confere "pasta do ensaio e Postgres temporário somem no fim" 'no_work_dir && ! [ -S "$nas/.s.PGSQL.5497" ]'

mkdir -p "$nas/.drill-20200101000000/pgdata"
drill && r=0 || r=$?
confere "pasta de um ensaio interrompido é apagada" '[ "$r" = 0 ] && [ ! -d "$nas/.drill-20200101000000" ]'

touch -d '-30 hours' "$nas/daily/$dump_name"
drill && r=0 || r=$?
confere "dump com mais de 26 h reprova" '[ "$r" = 1 ] && receipt | grep -q " error .*26 h"'
touch "$nas/daily/$dump_name"

cp "$nas/daily/$dump_name.sha256" "$work/sha"
printf '%064d  %s\n' 0 "$dump_name" >"$nas/daily/$dump_name.sha256" # hash errado de certo (trocar só o 1º caractere falha quando ele já é 0)
drill && r=0 || r=$?
confere "checksum que não confere reprova" '[ "$r" = 1 ] && receipt | grep -q " error .*checksum"'
cp "$work/sha" "$nas/daily/$dump_name.sha256"

drill DRILL_MIN_FREE_GB=99999999 && r=0 || r=$?
confere "sem espaço livre reprova antes de restaurar" '[ "$r" = 1 ] && receipt | grep -q " error .*espa" && ! grep -q restaurando "$work/out.log"'

mv "$nas/daily/$dump_name" "$nas/daily/$dump_name.age"
(cd "$nas/daily" && sha256sum "$dump_name.age" >"$dump_name.age.sha256" && rm -f "$dump_name.sha256")
drill && r=0 || r=$?
confere "dump cifrado sem DRILL_AGE_IDENTITY reprova dizendo isso" '[ "$r" = 1 ] && receipt | grep -q " error .*DRILL_AGE_IDENTITY"'
if command -v age >/dev/null 2>&1 && command -v age-keygen >/dev/null 2>&1; then
  make_dump
  age-keygen -o "$work/key" 2>/dev/null
  age -r "$(age-keygen -y "$work/key")" -o "$nas/daily/$dump_name.age" "$nas/daily/$dump_name"
  rm -f "$nas/daily/$dump_name" "$nas/daily/$dump_name.sha256"
  (cd "$nas/daily" && sha256sum "$dump_name.age" >"$dump_name.age.sha256")
  drill DRILL_AGE_IDENTITY="$(grep AGE-SECRET-KEY "$work/key")" && r=0 || r=$?
  confere "dump cifrado com a chave do ensaio restaura, e a chave e o dump em claro somem" \
    '[ "$r" = 0 ] && receipt | grep -q " ok .*$dump_name.age$" && no_work_dir && [ -z "$(find "$nas" -name "*plain*" -o -name identity)" ]'
else
  echo "pula: sem age/age-keygen, o caso do dump cifrado com chave não rodou"
fi
make_dump

q -c "delete from drizzle.__drizzle_migrations where hash = 'c'"
drill && r=0 || r=$?
confere "restaurado com mais migrations que a produção reprova" '[ "$r" = 1 ] && receipt | grep -q " error .*mais migrations"'
q -c "insert into drizzle.__drizzle_migrations (hash) values ('c')"

q -c "update core.event set updated_at = now() - interval '5 days'"
make_dump
drill && r=0 || r=$?
confere "última partida mais antiga que DRILL_EVENT_MAX_AGE_H reprova" '[ "$r" = 1 ] && receipt | grep -q " error .*partida"'
drill DRILL_EVENT_MAX_AGE_H=0 && r=0 || r=$?
confere "DRILL_EVENT_MAX_AGE_H=0 desliga a conferência da partida" '[ "$r" = 0 ] && receipt | grep -q " ok "'

q -c "truncate raw.api_response"
make_dump
drill && r=0 || r=$?
confere "tabela vazia no restaurado reprova" '[ "$r" = 1 ] && receipt | grep -q " error .*raw.api_response vazia"'
confere "pasta do ensaio some também na falha" 'no_work_dir'

exec 8>"$nas/.drill.lock"
flock 8
drill && r=0 || r=$?
confere "com outro ensaio rodando (trava), sai sem mexer em nada e sem recibo" \
  '[ "$r" = 1 ] && [ ! -s "$work/receipts" ] && grep -q "outro ensaio" "$work/out.log"'
exec 8>&-

rm -f "$nas"/daily/*
drill && r=0 || r=$?
confere "sem dump nenhum reprova" '[ "$r" = 1 ] && receipt | grep -q " error .*nenhum dump"'

if [ "$fails" != 0 ]; then
  echo "$fails falha(s)"
  exit 1
fi
echo "OK: drill.sh"
