#!/bin/sh
# Dump completo do Postgres (formato custom, comprimido), validado, com retenção local e cópia opcional para S3.
#   backup.sh                  # um backup agora
# Variáveis: BACKUP_DIR (/backups), BACKUP_KEEP_DAILY (7 dumps), BACKUP_COMPRESS (zstd:5),
#            BACKUP_S3_BUCKET / BACKUP_S3_PREFIX / BACKUP_S3_ENDPOINT + AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY
#            BACKUP_EXCLUDE_TABLE_DATA: tabelas que vão só com a estrutura (padrão: o que veio da API do YouTube, que a
#            política manda apagar em 30 dias e os dumps guardariam por meses; docs/12-conteudo-relacionado.md §2.1)
#            BACKUP_S3_SYNC_PREFIXES / BACKUP_S3_SYNC_TASKS_BUCKET=true: com elas, depois do dump o s3-sync.sh copia
#            esses prefixos do bucket de assets e o bucket das tarefas (RustFS) para o volume e para o bucket remoto
#            (cabeçalho do s3-sync.sh); sem elas, nada muda
set -eu
# shellcheck source=infra/backup/lib.sh
. "${BACKUP_LIB:-/usr/local/lib/galaxie-backup/lib.sh}"

mkdir -p "$BACKUP_DIR"
started=$(date -u +%s)
stamp=$(date -u +%Y%m%dT%H%M%SZ)
file="$BACKUP_DIR/${PGDATABASE}_${stamp}.dump"
tmp="$file.partial"
# cifrado: o dump em claro existe só durante esta execução (conferência do pg_restore) e sai como .dump.age
recipients=""
if age_enabled; then
  plain="$tmp"
  file="$file.age"
  tmp="$file.partial"
fi
run_id=$(job_start pg-backup)
# o dump em claro não fica no volume nem se a execução for interrompida (TERM/INT do docker stop); o que sobrou de
# uma execução morta sem aviso sai aqui (mais velho que 12 h) e na partida do agendador
clean_plaintext 720
trap 'rm -f "${plain:-}" "$tmp" "$recipients"' EXIT
trap 'exit 143' TERM
trap 'exit 130' INT

fail() {
  rm -f "$tmp" "${plain:-}" "$recipients"
  log error "backup falhou: $1"
  job_finish "$run_id" error "$1" '{}'
  exit 1
}

# BACKUP_REQUIRE_AGE=true (padrão do compose): sem as chaves, o backup falha em vez de gravar o banco em claro
# (#2252). Só `false` desliga: um valor errado não vira dump em claro
if [ "${BACKUP_REQUIRE_AGE:-false}" != false ] && ! age_enabled; then
  fail "BACKUP_AGE_RECIPIENTS vazio com BACKUP_REQUIRE_AGE ligada: o dump sairia em claro (docs/runbooks/exercicio-dr.md)"
fi
# destinatário inválido não vira dump em claro: o backup falha (e o alerta do job dispara)
if age_enabled; then
  recipients=$(age_recipients_file) || fail "BACKUP_AGE_RECIPIENTS inválido: use chaves públicas do age, todas age1pq1… ou todas age1… (o age não mistura)"
  # sem a chave do ensaio, o dump cifrado só se mostraria indecifrável no ensaio do mês seguinte
  [ -n "${BACKUP_AGE_IDENTITY:-}" ] ||
    fail "BACKUP_AGE_RECIPIENTS sem BACKUP_AGE_IDENTITY: a chave do ensaio confere cada dump cifrado (docs/runbooks/exercicio-dr.md)"
fi

# shellcheck disable=SC2046,SC2086 # uma opção por tabela da lista
set -- $(for t in ${BACKUP_EXCLUDE_TABLE_DATA-enrich.related_content enrich.youtube_channel enrich.related_playback_block enrich.related_playback_report}; do
  echo "--exclude-table-data=$t"
done)
log info "iniciando pg_dump para $file"
pg_dump --format=custom --compress="${BACKUP_COMPRESS:-zstd:5}" --no-owner --no-privileges "$@" --file="${plain:-$tmp}" ||
  fail "pg_dump retornou erro"
# Um dump que o pg_restore não consegue listar não é backup.
pg_restore --list "${plain:-$tmp}" >/dev/null || fail "arquivo gerado não é legível pelo pg_restore"
if [ -n "$recipients" ]; then
  age -R "$recipients" -o "$tmp" "$plain" || fail "age não cifrou o dump"
  rm -f "$plain" "$recipients"
  # a chave do ensaio confere já que o arquivo cifrado decifra num dump legível
  id=$(age_identity_file) || fail "não deu para gravar a chave do ensaio"
  age -d -i "$id" "$tmp" | pg_restore --list >/dev/null || {
    rm -f "$id"
    fail "o dump cifrado não decifra com a chave do ensaio (BACKUP_AGE_IDENTITY fora de BACKUP_AGE_RECIPIENTS?)"
  }
  rm -f "$id"
fi
mv "$tmp" "$file"
(cd "$BACKUP_DIR" && sha256sum "$(basename "$file")" >"$(basename "$file").sha256")
size=$(wc -c <"$file" | tr -d ' ')

uploaded=false
if s3_enabled; then
  dest="$(s3_uri)/$(basename "$file")"
  if aws_s3 cp --only-show-errors "$file" "$dest" && aws_s3 cp --only-show-errors "$file.sha256" "$dest.sha256"; then
    uploaded=true
    log info "cópia remota enviada para $dest"
  else
    fail "falha ao enviar a cópia remota para $dest"
  fi
fi

# Retenção local: os BACKUP_KEEP_DAILY dumps mais recentes (a remota guarda tudo, sem regra de ciclo de vida: decisão de 02/11/2026; o NAS, a
# rotação dele).
deleted=$(prune_dumps)

duration=$(($(date -u +%s) - started))
printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$file" >"$BACKUP_DIR/.last_success"
job_finish "$run_id" ok "" "{\"file\":\"$(basename "$file")\",\"bytes\":$size,\"duration_s\":$duration,\"uploaded\":$uploaded,\"deleted_old\":$deleted}"
log info "backup concluído: $(basename "$file") ($size bytes, ${duration}s, remota=$uploaded, removidos=$deleted)"

# Os assets vêm depois do dump, que já está guardado e registrado: um RustFS fora do ar não derruba o backup do banco. A
# falha do sync tem job próprio (s3-sync) e o backup-check.sh a acusa pelo recibo; aqui só sai com erro para o chamador ver.
if s3_sync_enabled; then
  s3-sync.sh || exit 1
fi
