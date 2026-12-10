#!/bin/sh
# Funções comuns dos scripts de backup/restore. Conexão via variáveis padrão do libpq:
# PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE.
#
# Na stack, usuário e senha vêm da URL do papel do backup (DB_URL_BACKUP=postgres://galaxie_backup:<senha>@host:porta/
# banco; packages/db/src/roles.ts): pg_read_all_data, CREATEDB para o ensaio e escrita só em ops.job_run. Sem a URL,
# valem PGUSER/PGPASSWORD (CI, máquina de dev). Senha só com letras e números (openssl rand -hex 32): a URL não é
# decodificada aqui. A restauração real (restore.sh) precisa do dono do banco: passe a URL dele em DB_URL_BACKUP.
if [ -n "${DB_URL_BACKUP:-}" ]; then
  _auth=$(printf '%s' "$DB_URL_BACKUP" | sed -E 's#^[A-Za-z][A-Za-z0-9+.-]*://##; s#@[^@]*$##')
  case "$_auth" in
  *%*)
    # o migrate decodifica a URL ao dar a senha ao papel; aqui ela iria codificada e nada autenticaria
    echo "DB_URL_BACKUP com caractere codificado (%): use senha só com letras e números (openssl rand -hex 32)" >&2
    exit 1
    ;;
  esac
  PGUSER="${_auth%%:*}"
  PGPASSWORD="${_auth#*:}"
  export PGUSER PGPASSWORD
  unset _auth
fi

: "${PGDATABASE:?Defina PGDATABASE}"
: "${BACKUP_DIR:=/backups}"
# Retenção na VPS por contagem: os N dumps diários mais recentes (a camada longa fica no NAS; ver
# docs/runbooks/exercicio-dr.md). Por contagem, e não por idade: com o backup parado, nada some.
: "${BACKUP_KEEP_DAILY:=7}"
[ "$BACKUP_KEEP_DAILY" -ge 1 ] 2>/dev/null || BACKUP_KEEP_DAILY=1
# Idade máxima do último dump antes de o verificador acusar (horas): um dia + folga.
: "${BACKUP_MAX_AGE_H:=26}"
# Sem NOTICEs do servidor ("does not exist, skipping") poluindo os logs.
export PGOPTIONS="${PGOPTIONS:--c client_min_messages=warning}"

# Log em JSON de uma linha (mesmo formato dos serviços Node), para o mesmo coletor de logs.
log() {
  level="$1"
  shift
  msg=$(printf '%s' "$*" | sed 's/\\/\\\\/g; s/"/\\"/g')
  printf '{"level":"%s","time":"%s","service":"backup","db":"%s","msg":"%s"}\n' \
    "$level" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$PGDATABASE" "$msg"
}

# Executa SQL no banco da aplicação sem ruído (falha silenciosa: o banco pode ainda não ter o schema ops).
sql_quiet() {
  psql -X -q -t -A -v ON_ERROR_STOP=1 -d "$PGDATABASE" -c "$1" 2>/dev/null || true
}

# Registro em ops.job_run → aparece nas métricas (galaxie_job_*{job="pg-backup"}) e nos alertas.
job_start() {
  sql_quiet "insert into ops.job_run (job, status) values ('$1', 'running') returning id"
}

job_finish() {
  id="$1"
  status="$2"
  error="$3"
  stats="$4"
  [ -n "$id" ] || return 0
  error_sql="null"
  [ -n "$error" ] && error_sql="'$(printf '%s' "$error" | sed "s/'/''/g")'"
  sql_quiet "update ops.job_run set status = '$status', finished_at = now(), error = $error_sql, stats = '$stats'::jsonb where id = '$id'"
}

# Registra em ops.job_run uma execução que aconteceu em outro lugar e em outra hora (o dump feito na réplica do NAS,
# pelo recibo .nas_last_dump; docs/runbooks/replica-no-nas.md): job_record <job> <quando ISO> <stats json>. Só grava se
# ainda não há execução desse job com esse started_at (o verificador roda a cada 6 h e lê o mesmo recibo), para a
# métrica galaxie_job_last_success_timestamp_seconds{job_name} marcar a hora real do dump.
job_record() {
  sql_quiet "insert into ops.job_run (job, status, started_at, finished_at, stats)
    select '$1', 'ok', '$2'::timestamptz, '$2'::timestamptz, '$3'::jsonb
    where not exists (select 1 from ops.job_run where job = '$1' and started_at = '$2'::timestamptz)"
}

# Como o job_record, com o resultado: job_record_result <job> <quando ISO> <ok|error> <erro> <stats json>. É o ensaio de
# restauração feito no NAS (recibo .nas_last_drill, #1623), que vira o job pg-restore-drill dos alertas
# RestoreDrillFailed/RestoreDrillStale; uma linha por recibo.
job_record_result() {
  rr_error="null"
  [ -n "$4" ] && rr_error="'$(printf '%s' "$4" | sed "s/'/''/g")'"
  sql_quiet "insert into ops.job_run (job, status, started_at, finished_at, error, stats)
    select '$1', '$3', '$2'::timestamptz, '$2'::timestamptz, $rr_error, '$5'::jsonb
    where not exists (select 1 from ops.job_run where job = '$1' and started_at = '$2'::timestamptz)"
}

# Dumps do banco em BACKUP_DIR, do mais antigo ao mais recente (o nome leva o horário UTC: ordem de nome = ordem de tempo).
# Cifrado (BACKUP_AGE_RECIPIENTS) o dump termina em .dump.age; os em claro de antes da cifragem continuam na lista.
list_dumps() {
  ls -1 "$BACKUP_DIR"/"${PGDATABASE}"_*.dump "$BACKUP_DIR"/"${PGDATABASE}"_*.dump.age 2>/dev/null | sort || true
}

latest_dump() {
  list_dumps | tail -n 1
}

# Idade de um arquivo em segundos (pela data de modificação).
file_age_s() {
  echo $(($(date -u +%s) - $(stat -c %Y "$1")))
}

# Mantém os BACKUP_KEEP_DAILY dumps mais recentes (com o .sha256 de cada); imprime quantos apagou.
prune_dumps() {
  total=$(list_dumps | wc -l | tr -d ' ')
  extra=$((total - BACKUP_KEEP_DAILY))
  if [ "$extra" -le 0 ]; then
    echo 0
    return 0
  fi
  list_dumps | head -n "$extra" | while read -r f; do rm -f "$f" "$f.sha256"; done
  echo "$extra"
}

# ── Cifragem dos dumps (age) ─────────────────────────────────────────────────────────────────────────────────────
# BACKUP_AGE_RECIPIENTS: chaves públicas do age (age1… ou age1pq1…, pós-quântica, padrão do age 1.4;
# todas do mesmo tipo), separadas por vírgula, espaço ou quebra de linha. Com ela, o
# dump sai do contêiner (volume, NAS, S3) só cifrado: a chave de recuperação do Wagner (privada fora da VPS) e a do
# ensaio. BACKUP_AGE_IDENTITY: a chave PRIVADA do ensaio (AGE-SECRET-KEY-1… ou AGE-SECRET-KEY-PQ-1…), que fica só no .env da VPS e decifra o
# dump no ensaio mensal e no restore. docs/runbooks/exercicio-dr.md › Dumps cifrados.
age_enabled() {
  [ -n "${BACKUP_AGE_RECIPIENTS:-}" ]
}

# Grava os destinatários num arquivo (um por linha) e imprime o caminho; falha se algum não for uma chave pública.
age_recipients_file() {
  f=$(mktemp)
  printf '%s\n' "$BACKUP_AGE_RECIPIENTS" | tr ', \t' '\n\n\n' | sed '/^$/d' >"$f"
  # o age recusa misturar chave pós-quântica (age1pq1…) com a antiga na mesma cifragem: barra aqui, com mensagem clara
  if [ ! -s "$f" ] || grep -qvE '^age1([02-9ac-hj-np-z]{58}|pq1[02-9ac-hj-np-z]+)$' "$f" ||
    { grep -q '^age1pq1' "$f" && grep -qv '^age1pq1' "$f"; }; then
    rm -f "$f"
    return 1
  fi
  echo "$f"
}

# Grava a chave privada do ensaio num arquivo só do dono (0600) e imprime o caminho; sem ela, falha.
age_identity_file() {
  [ -n "${BACKUP_AGE_IDENTITY:-}" ] || return 1
  f=$(umask 077 && mktemp)
  printf '%s\n' "$BACKUP_AGE_IDENTITY" >"$f"
  echo "$f"
}

# Sobras em claro de uma execução interrompida (contêiner morto, máquina reiniciada) no volume: o dump em claro do
# backup cifrado (.dump.partial) e as cópias decifradas do ensaio e do restore. Sem argumento, apaga todas (partida do
# agendador, antes de qualquer backup); com minutos, só as mais velhas que isso (outra execução pode estar no meio).
clean_plaintext() {
  older_than="${1:-}"
  # shellcheck disable=SC2086 # sem minutos, o filtro some de propósito
  find "$BACKUP_DIR" -maxdepth 1 -type f \( -name '*.dump.partial' -o -name '.drill-*.dump' -o -name '.restore-*.dump' \) \
    ${older_than:+-mmin +$older_than} -print 2>/dev/null | while read -r f; do
    rm -f "$f" && log warn "sobra em claro de uma execução interrompida apagada: $(basename "$f")"
  done
}

# Dump pronto para o pg_restore: em claro, o próprio arquivo; cifrado (.age), decifra em "$2" (o chamador apaga).
# Imprime o caminho do arquivo em claro; falha sem a chave do ensaio ou se o arquivo não decifra (age confere a
# autenticidade de cada bloco: arquivo trocado ou corrompido não passa).
plain_dump() {
  case "$1" in
  *.age) ;;
  *)
    echo "$1"
    return 0
    ;;
  esac
  id=$(age_identity_file) || {
    log error "dump cifrado sem BACKUP_AGE_IDENTITY (chave do ensaio) para decifrar: $(basename "$1")" >&2
    return 1
  }
  if ! age -d -i "$id" -o "$2" "$1"; then
    rm -f "$id" "$2"
    log error "não deu para decifrar $(basename "$1") com a chave do ensaio" >&2
    return 1
  fi
  rm -f "$id"
  echo "$2"
}

s3_enabled() {
  [ -n "${BACKUP_S3_BUCKET:-}" ]
}

aws_s3() {
  if [ -n "${BACKUP_S3_ENDPOINT:-}" ]; then
    aws --endpoint-url "$BACKUP_S3_ENDPOINT" s3 "$@"
  else
    aws s3 "$@"
  fi
}

s3_uri() {
  printf 's3://%s/%s' "$BACKUP_S3_BUCKET" "${BACKUP_S3_PREFIX:-postgres}"
}

# ── Cópia dos assets (bucket do RustFS da stack) ─────────────────────────────────────────────────────────────────
# BACKUP_S3_SYNC_PREFIXES: prefixos de primeiro nível do bucket de assets (S3_BUCKET) que valem cópia, separados por
# espaço ou vírgula (ex.: "broadcasters platforms"). Vazio = o passo não existe. s3-sync.sh espelha cada prefixo em
# $BACKUP_S3_SYNC_DIR (volume `backups`, de onde o NAS puxa) e dali para o bucket remoto, sem apagar nada por padrão.
: "${BACKUP_S3_SYNC_DIR:=$BACKUP_DIR/s3}"
# Num prefixo irmão do dos dumps (o bucket remoto guarda tudo, sem regra de ciclo de vida).
: "${BACKUP_S3_SYNC_DEST_PREFIX:=assets}"
: "${BACKUP_S3_SYNC_DELETE:=false}"

# Um prefixo por linha. Só nomes de pasta simples: letras, números, ponto, hífen e sublinhado, com barras entre níveis
# (sem "..", sem barra no começo ou no fim), porque o nome vira caminho no volume, no NAS e no bucket remoto.
s3_sync_prefixes() {
  printf '%s\n' "${BACKUP_S3_SYNC_PREFIXES:-}" | tr ', \t' '\n\n\n' | sed '/^$/d'
}

# Bucket privado das tarefas (S3_TASKS_BUCKET: pacotes do acervo, relatórios, tasks/<id>/; #587): com
# BACKUP_S3_SYNC_TASKS_BUCKET=true, o s3-sync.sh copia o bucket inteiro para s3/tasks-bucket/ do volume, ao lado dos
# prefixos do bucket de assets, de onde o NAS puxa como mais um prefixo (tasks-bucket em NAS_S3_PREFIXES), e, com bucket
# remoto, para <BACKUP_S3_SYNC_TASKS_DEST_PREFIX>/ dele. Por isso `tasks-bucket` não pode ser prefixo do bucket de assets.
: "${BACKUP_S3_SYNC_TASKS_BUCKET:=false}"
S3_SYNC_TASKS_NAME=tasks-bucket
: "${BACKUP_S3_SYNC_TASKS_DIR:=$BACKUP_S3_SYNC_DIR/$S3_SYNC_TASKS_NAME}"
: "${BACKUP_S3_SYNC_TASKS_DEST_PREFIX:=tasks}"

s3_sync_tasks_enabled() {
  [ "$BACKUP_S3_SYNC_TASKS_BUCKET" = true ]
}

# Ligado com prefixos do bucket de assets, com o bucket das tarefas, ou com os dois (o recibo é um só).
s3_sync_enabled() {
  [ -n "$(s3_sync_prefixes)" ] || s3_sync_tasks_enabled
}

s3_sync_prefix_valid() {
  case "$1" in
  *..* | /* | */) return 1 ;;
  esac
  printf '%s' "$1" | grep -q '^[A-Za-z0-9._-]\{1,\}\(/[A-Za-z0-9._-]\{1,\}\)*$'
}

# aws contra o RustFS da stack (credenciais S3_ACCESS_KEY/S3_SECRET_KEY, não as do bucket remoto).
aws_assets() {
  AWS_ACCESS_KEY_ID="${S3_ACCESS_KEY:-}" AWS_SECRET_ACCESS_KEY="${S3_SECRET_KEY:-}" \
    aws --endpoint-url "${S3_ENDPOINT:?defina S3_ENDPOINT}" s3 "$@"
}

# Recibo do último sync completo (todos os prefixos e, se ligado, o bucket das tarefas, no volume e no bucket remoto):
# backup-check.sh confere a idade.
s3_sync_receipt() {
  printf '%s' "$BACKUP_DIR/.s3_last_sync"
}
