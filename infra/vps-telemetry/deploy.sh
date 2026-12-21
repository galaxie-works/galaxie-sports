#!/usr/bin/env bash
# PLANO B: o caminho normal é o deploy pelo GitHub Actions (.github/workflows/deploy.yml + deploy-gh.sh), que sobe as
# imagens do GHCR. Este script constrói na máquina de dev (Docker Desktop) e envia por docker save | ssh — para quando
# o Actions ou o GHCR estiverem fora (docs/runbooks/deploy-pelo-github.md). Os dois usam a mesma trava na VPS.
#
# Publica a main na VPS com o mesmo roteiro de sempre — e termina com o smoke test, para nada que
# funciona local ficar quebrado em silêncio na produção.
#
#   infra/vps-telemetry/deploy.sh                 # constrói api/ingestor/demo/community do origin/main e publica
#   infra/vps-telemetry/deploy.sh <sha>           # um commit específico
#   SKIP_BUILD=1 infra/vps-telemetry/deploy.sh    # reaproveita imagens já construídas para o SHA
#   SKIP_CI_CHECK=1 infra/vps-telemetry/deploy.sh # publica sem conferir o CI do SHA (emergência, SHA antigo)
#
# Passos:
#   1. CI do SHA (execuções do GitHub Actions, via gh): vermelho ou cancelado → para antes de tudo; ainda rodando →
#      espera, depois do build, até CI_WAIT_MIN minutos (padrão 20)
#   2. worktree temporária no SHA → docker build de api, ingestor, demo e community (tag = SHA); backup, prometheus e grafana
#      levam no rótulo o hash git da própria pasta: a VPS já tem a imagem com esse hash → só ganha a tag do SHA;
#      senão é construída aqui e vai junto
#   3. trava na VPS ($DIR/.deploy.lock): um deploy por vez, de qualquer máquina, até o fim do script. Só é pedida
#      com menos de PRELOCK_MAX_MIN minutos de script (padrão: teto do deploy-safe.sh, DEPLOY_TIMEOUT ou 80 min,
#      menos 30), para o resto caber no teto; trava mais velha que LOCK_STALE_MIN (padrão: teto + 10 min, no
#      mínimo 60) é de deploy morto e é tomada, com WARN
#   4. docker save | ssh docker load
#   5. com migration nova no journal do SHA, dump do banco (pre-migrate-dump.sh; falhou = para sem trocar nada);
#      compose.yml do SHA e as tags das imagens no .env (o SHA em cada TAG_*, em IMAGE_TAG num SHA anterior a elas, e em
#      DEPLOY_SHA), validados antes de trocar (com backup dos dois); a imagem da página de
#      manutenção (caddy fixo do Docker Hub) é baixada antes, só se faltar
#   6. docker compose up -d --remove-orphans (ingestor continua com a escala atual; PULL_POLICY=missing: nada vem do
#      registry; o serviço que saiu do compose, como a demo quando virou site e console, sai junto). A
#      página de manutenção não é recriada: enquanto site, console e API sobem, o Traefik responde 503 por ela, não 404
#      → o migrate tem de sair com 0. Falha aqui sem migration nova aplicada → volta compose.yml/.env anteriores e
#      sobe de novo; com migration nova (ou sem como saber) → rollback manual. Sempre sai com 1
#   7. pós-deploy idempotente (post-deploy.sh, o mesmo do deploy pelo GitHub Actions): seed da base semântica (falha
#      só avisa), nomes curados de estádios e importância
#   8. limpa o cache de respostas da API (senão a versão anterior segue servida por até 24 h) e confere a conta da IA
#      (só avisa)
#   9. smoke test (infra/vps-telemetry/smoke.mjs); falha → código de saída 1
#  10. notas de versão: tag deploy-AAAA-MM-DD.N e release no GitHub com os PRs desde o deploy anterior
#  11. lineup-render (perfil render): construída na própria VPS quando a pasta muda, com a tag da versão do
#      Playwright, em até LR_BUILD_MIN minutos (padrão 15) e só se couber no teto; nunca falha o deploy. LINEUP_RENDER=off no .env da
#      VPS desliga
#  12. guarda só a cópia mais nova do .env e dos compose na VPS (prune-backups.sh)
#  13. poda as imagens de versões antigas (prune-images.sh: ficam a no ar e as DEPLOY_KEEP_IMAGES anteriores, padrão 1)
# Falha depois do passo 6 deixa a versão nova no ar e imprime o comando para voltar à anterior.
set -euo pipefail

# alvo e pasta da VPS: do ambiente ou das vars do ambiente producao do GitHub (as mesmas do deploy.yml); sem IP no
# código (#1429). Registry: IMAGE_PREFIX, como no deploy-gh.sh.
VPS="${VPS:-$(gh -R galaxie-works/galaxie-sports variable get VPS_SSH_TARGET --env producao 2>/dev/null || true)}"
VPS_DIR="${VPS_DIR:-$(gh -R galaxie-works/galaxie-sports variable get VPS_DIR --env producao 2>/dev/null || true)}"
: "${VPS:?defina VPS ou entre no gh com acesso à var VPS_SSH_TARGET do ambiente producao}"
: "${VPS_DIR:?defina VPS_DIR ou entre no gh com acesso à var VPS_DIR do ambiente producao}"
DIR="$VPS_DIR"
REG="${IMAGE_PREFIX:-ghcr.io/galaxie-works/galaxie-sports}"
ROOT="$(git rev-parse --show-toplevel)"
LOCK="$DIR/.deploy.lock"
CI_WAIT_MIN="${CI_WAIT_MIN:-20}"
# teto do deploy-safe.sh em minutos: DEPLOY_TIMEOUT no formato do timeout (80m, 1h, 4800s, 4800); padrão 80 min
# (fração, formato desconhecido ou 0, que no timeout é "sem teto": vale o padrão)
deploy_ceiling_min() {
  local t="${DEPLOY_TIMEOUT:-80m}" n m
  n="${t%[smhd]}"
  case "$n" in '' | *[!0-9]*)
    echo 80
    return
    ;;
  esac
  case "${t#"$n"}" in
    m) m="$n" ;;
    h) m=$((n * 60)) ;;
    d) m=$((n * 1440)) ;;
    *) m=$((n / 60)) ;;
  esac
  [ "$m" -gt 0 ] || m=80
  echo "$m"
}
CEILING_MIN="$(deploy_ceiling_min)"
# depois da trava (envio, up, pós-deploy, smoke) ficam ao menos 30 min, ou metade de um teto curto
PRELOCK_MAX_MIN="${PRELOCK_MAX_MIN:-$((CEILING_MIN > 60 ? CEILING_MIN - 30 : CEILING_MIN / 2))}"
# um deploy vivo segura a trava no máximo até o teto; mais velha que isso é de deploy morto
LOCK_STALE_MIN="${LOCK_STALE_MIN:-$((CEILING_MIN + 10 > 60 ? CEILING_MIN + 10 : 60))}"
TREE_LABEL="works.galaxie.context-tree"
# comandos do compose na VPS: as imagens chegam por docker load; o registry nunca é consultado
CD="cd $DIR && export PULL_POLICY=missing"
# migrations aplicadas no banco (o migrator do drizzle registra cada uma em drizzle.__drizzle_migrations)
MIGRATIONS_SQL="cd $DIR && docker compose -f compose.dados.yml exec -T postgres sh -c 'psql -X -q -t -A -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -c \"select count(*) from drizzle.__drizzle_migrations\"'"

# conexão morta (queda do SSH no meio do envio das imagens) vira erro em ~2 min, em vez de travar o deploy
ssh() { command ssh -o ServerAliveInterval=30 -o ServerAliveCountMax=4 "$@"; }

git -C "$ROOT" fetch -q origin
SHA="$(git -C "$ROOT" rev-parse "${1:-origin/main}")"
echo "deploy ${SHA:0:7}"

# ── saída: libera a trava, remove a worktree e, se parou com a versão nova no ar, diz como voltar ──────────────
STAGE=start # start → up (compose.yml/.env trocados, stack na versão nova) → finished; restored = já tratado
WT=""
OLD=""
SCALE=""
LOCKED=""
MIG_BEFORE="" # migrations aplicadas antes do up e depois do migrate; vazio = não deu para contar
MIG_AFTER=""
PRE_DUMP="" # dump de antes do migrate (só com migration nova)
LOCK_ID="$(hostname 2>/dev/null || echo dev)-$$-$(date +%s)"

# Como voltar. O comando de voltar a imagem só aparece sem migration nova aplicada (contagem igual antes e depois):
# com schema novo, o código antigo pode quebrar, e a saída é corrigir para frente ou restaurar também o banco.
rollback_help() {
  local o="${OLD:0:7}" live_flag=""
  [ "${SCALE:-1}" != 0 ] || live_flag=" --scale live=0"
  if [[ "$MIG_BEFORE" =~ ^[0-9]+$ && "$MIG_AFTER" =~ ^[0-9]+$ && "$MIG_AFTER" = "$MIG_BEFORE" ]]; then
    echo "FAIL  voltar para ${o}: ssh \"\$VPS\" '$CD && cp compose.yml.bak-$o compose.yml && cp .env.bak-$o .env && docker compose up -d --remove-orphans --scale ingestor=${SCALE:-1}$live_flag'"
  else
    if [[ "$MIG_BEFORE" =~ ^[0-9]+$ && "$MIG_AFTER" =~ ^[0-9]+$ ]]; then
      echo "FAIL  $((MIG_AFTER - MIG_BEFORE)) migration(s) nova(s) já aplicada(s): não volte só a imagem para ${o} (o código antigo pode quebrar com o schema novo)"
    else
      echo "FAIL  não deu para contar as migrations aplicadas (antes: '${MIG_BEFORE}', depois: '${MIG_AFTER}'): confira drizzle.__drizzle_migrations antes de voltar a imagem para ${o}"
    fi
    echo "FAIL  prefira corrigir para frente (deploy de um fix); voltar exige restaurar também o banco (infra/backup/restore.sh), perdendo o que foi gravado depois do dump"
    [ -z "$PRE_DUMP" ] || echo "FAIL  dump de antes do migrate: ssh \"\$VPS\" 'cd $DIR && docker compose -f compose.dados.yml exec backup restore.sh --yes $PRE_DUMP' (com API e ingestor parados)"
  fi
  echo "FAIL  conferir: ssh \"\$VPS\" 'cd $DIR && docker compose ps -a && docker compose logs --tail 50 migrate api'"
}

on_exit() {
  local code=$?
  if [ "$code" -ne 0 ] && [ "$STAGE" = up ]; then
    echo "FAIL  deploy parou no meio (código $code): a ${SHA:0:7} está no ar, sem o resto do roteiro"
    rollback_help
  fi
  if [ -n "$LOCKED" ]; then
    ssh -o ConnectTimeout=20 "$VPS" \
      "rm -f $DIR/.env.next; if [ \"\$(cut -d' ' -f1 $LOCK/owner 2>/dev/null)\" = '$LOCK_ID' ]; then rm -rf $LOCK; fi" ||
      echo "WARN  trava da VPS não liberada; libere com: ssh \"\$VPS\" 'rm -rf $LOCK'"
  fi
  if [ -n "$WT" ]; then git -C "$ROOT" worktree remove --force "$WT" >/dev/null 2>&1 || true; fi
}
trap on_exit EXIT
# sinal (o timeout do deploy-safe.sh manda TERM) vira código de saída ≠ 0; sem isso o trap EXIT vê $? = 0
trap 'exit 143' TERM
trap 'exit 130' INT
trap 'exit 129' HUP

# ── CI do SHA ───────────────────────────────────────────────────────────────────────────────────────────────
# Execuções do GitHub Actions no commit (enxergam também o que está na fila, antes de existir check-run), menos as do
# próprio deploy e do trem de merge, que não testam o commit
# → "pass", "pending <n>", "fail <nomes>", "cancelled <nomes>" ou "erro" (gh sem acesso depois de 3 tentativas)
ci_state() {
  local runs try
  for try in 1 2 3; do
    if runs="$(cd "$ROOT" && gh api --paginate "repos/{owner}/{repo}/actions/runs?head_sha=$SHA&per_page=100" \
      --jq '.workflow_runs[] | select(.name != "Deploy" and .name != "Trem de merge")
        | [.status, (.conclusion // ""), .name] | @tsv' 2>/dev/null)"; then
      break
    fi
    [ "$try" = 3 ] || sleep 5
    runs="__erro__"
  done
  if [ "$runs" = "__erro__" ]; then
    echo erro
    return 0
  fi
  printf '%s\n' "$runs" | awk -F'\t' '
    NF < 3 { next }
    { total++ }
    $1 != "completed" { pending++; next }
    $2 == "cancelled" { cancelled = cancelled (cancelled ? ", " : "") $3; next }
    $2 != "success" && $2 != "skipped" && $2 != "neutral" { bad = bad (bad ? ", " : "") $3 " (" $2 ")" }
    END {
      if (bad) print "fail " bad
      else if (cancelled) print "cancelled " cancelled
      else if (pending || !total) print "pending " pending + 0
      else print "pass"
    }'
}

# $1 = minutos de espera pelo que ainda roda; 0 = só barra o CI vermelho ou cancelado
ci_gate() {
  local wait_min="$1" deadline state
  if [ -n "${SKIP_CI_CHECK:-}" ]; then
    [ "$wait_min" = 0 ] || echo "WARN  CI: conferência pulada (SKIP_CI_CHECK)"
    return 0
  fi
  deadline=$((SECONDS + wait_min * 60))
  while :; do
    state="$(ci_state)"
    case "$state" in
      pass)
        echo "CI ok em ${SHA:0:7}"
        return 0
        ;;
      fail*)
        echo "FAIL  CI vermelho em ${SHA:0:7}: ${state#fail }"
        exit 1
        ;;
      cancelled*)
        echo "FAIL  CI cancelado em ${SHA:0:7} (${state#cancelled }): publique o origin/main atual, com o CI completo," \
          "ou SKIP_CI_CHECK=1 se este SHA precisa ir assim mesmo"
        exit 1
        ;;
      erro)
        echo "FAIL  CI: não deu para ler as execuções de ${SHA:0:7} no GitHub (gh instalado e autenticado?);" \
          "SKIP_CI_CHECK=1 publica sem conferir"
        exit 1
        ;;
    esac
    [ "$wait_min" != 0 ] || return 0
    if [ "$SECONDS" -ge "$deadline" ] || [ "$SECONDS" -ge $((PRELOCK_MAX_MIN * 60)) ]; then
      echo "FAIL  CI ainda rodando em ${SHA:0:7} (${state#pending } execução(ões) pendentes) com $((SECONDS / 60)) min" \
        "de deploy; rode de novo quando terminar"
      exit 1
    fi
    sleep 30
  done
}
ci_gate 0

# ── build ───────────────────────────────────────────────────────────────────────────────────────────────────
WT="$(mktemp -d)/galaxie-deploy"
git -C "$ROOT" worktree add -q --detach "$WT" "$SHA"

# as do Node; o App da Comunidade (#1780) só num SHA que já tem o serviço
NODE_SPECS=(api:apps/api ingestor:services/ingestor demo:apps/demo)
NODE_TAGS=(API DEMO INGESTOR)
if [ -f "$WT/apps/community/Dockerfile" ] && grep -q '^  community:$' "$WT/infra/vps-telemetry/compose.yml"; then
  NODE_SPECS+=(community:apps/community)
  NODE_TAGS+=(COMMUNITY)
fi
if [ -z "${SKIP_BUILD:-}" ]; then
  for spec in "${NODE_SPECS[@]}"; do
    name="${spec%%:*}"
    echo "build $name"
    docker build -q --build-arg "IMAGE_HASH=$SHA" -f "$WT/${spec#*:}/Dockerfile" -t "$REG-$name:$SHA" "$WT" >/dev/null
  done
fi

# backup, prometheus e grafana: contexto do build é a própria pasta, cujo hash git vai no rótulo da imagem
IMAGES=()
for spec in "${NODE_SPECS[@]}"; do IMAGES+=("$REG-${spec%%:*}:$SHA"); done
RETAG="true"
for spec in backup:infra/backup prometheus:infra/observability/prometheus grafana:infra/observability/grafana; do
  name="${spec%%:*}"
  ctx="${spec#*:}"
  tree="$(git -C "$WT" rev-parse "HEAD:$ctx")"
  have="$(ssh "$VPS" "docker images -q --filter label=$TREE_LABEL=$tree $REG-$name | head -n 1")"
  if [ -n "$have" ]; then
    RETAG="$RETAG && docker tag $have $REG-$name:$SHA"
    continue
  fi
  if [ -z "${SKIP_BUILD:-}" ] || ! docker image inspect "$REG-$name:$SHA" >/dev/null 2>&1; then
    echo "build $name (a VPS não tem imagem desta versão da pasta)"
    docker build -q --label "$TREE_LABEL=$tree" -t "$REG-$name:$SHA" "$WT/$ctx" >/dev/null
  fi
  IMAGES+=("$REG-$name:$SHA")
done

ci_gate "$CI_WAIT_MIN"

# o que vem depois da trava (envio, up, pós-deploy, smoke) precisa caber no teto do deploy-safe.sh ($CEILING_MIN min):
# morrer pelo timeout no meio do compose up é pior do que não começar
if [ "$SECONDS" -ge $((PRELOCK_MAX_MIN * 60)) ]; then
  echo "FAIL  já são $((SECONDS / 60)) min de deploy antes de tocar a VPS (limite PRELOCK_MAX_MIN=$PRELOCK_MAX_MIN);" \
    "rode de novo (SKIP_BUILD=1 reaproveita as imagens)"
  exit 1
fi

# ── trava na VPS ────────────────────────────────────────────────────────────────────────────────────────────
# Dois deploys (de máquinas diferentes) leriam o mesmo SHA anterior, disputariam compose.yml.new, o .env e o
# compose up, e calculariam a mesma tag da release. mkdir é atômico; o dono fica em owner e a trava sai no fim
# (trap EXIT, que também roda quando o deploy-safe.sh mata o deploy pelo teto de tempo). Trava mais velha que
# LOCK_STALE_MIN é de um deploy que morreu sem liberar (máquina desligada, ssh perdido no fim): é tomada.
owner="$LOCK_ID ${SHA:0:7} $(date -u +%FT%TZ)"
lock="$(ssh "$VPS" "if mkdir $LOCK 2>/dev/null; then echo '$owner' > $LOCK/owner && echo ok; \
  elif [ -n \"\$(find $LOCK -maxdepth 0 -mmin +$LOCK_STALE_MIN 2>/dev/null)\" ]; then \
    old=\$(cat $LOCK/owner 2>/dev/null || echo '(sem dono)'); \
    rm -rf $LOCK && mkdir $LOCK && echo '$owner' > $LOCK/owner && echo \"tomada \$old\"; \
  else cat $LOCK/owner 2>/dev/null || echo '(sem dono)'; fi")"
case "$lock" in
  ok) ;;
  tomada*) echo "WARN  trava da VPS com mais de $LOCK_STALE_MIN min tomada (era: ${lock#tomada })" ;;
  *)
    echo "FAIL  outro deploy em andamento na VPS: ${lock:-(trava disputada agora)}"
    echo "FAIL  espere ele terminar. Se ele morreu: confira ssh \"\$VPS\" 'cd $DIR && docker compose ps -a' e libere com ssh \"\$VPS\" 'rm -rf $LOCK'"
    exit 1
    ;;
esac
LOCKED=1

# o SHA publicado: DEPLOY_SHA; antes das tags por serviço, IMAGE_TAG
OLD="$(ssh "$VPS" "sed -n 's/^DEPLOY_SHA=//p' $DIR/.env | tail -n 1")"
[ -n "$OLD" ] || OLD="$(ssh "$VPS" "sed -n 's/^IMAGE_TAG=//p' $DIR/.env | tail -n 1")"
echo "na VPS: ${OLD:0:7} → ${SHA:0:7}"

echo "enviando imagens"
docker save "${IMAGES[@]}" | gzip -1 | ssh "$VPS" 'gunzip | docker load' >/dev/null
ssh "$VPS" "$RETAG"

# compose.yml e .env novos validados juntos antes de trocar: config inválido para aqui, com a stack intocada
scp -q "$WT/infra/vps-telemetry/compose.yml" "$VPS:$DIR/compose.yml.new"
# script do diagnóstico só leitura (a única coisa que a chave VPS_DIAG_SSH_KEY roda): o do SHA publicado, como no
# deploy-gh.sh; sem isso, um deploy por aqui deixava o diagnóstico na versão anterior (#1375)
if [ -f "$WT/infra/vps-telemetry/diagnostico.sh" ]; then
  ssh "$VPS" "cat > $DIR/diagnostico.sh.new && chmod 755 $DIR/diagnostico.sh.new && mv $DIR/diagnostico.sh.new $DIR/diagnostico.sh" \
    <"$WT/infra/vps-telemetry/diagnostico.sh" ||
    echo "WARN  não consegui gravar o diagnostico.sh na VPS (o diagnóstico de alerta fica na versão anterior)"
fi
# escala atual do ingestor (0 enquanto a ingestão roda em outro ambiente; o live, com a mesma chave, acompanha); falha
# do ps não pode virar 0
SCALE="$(ssh "$VPS" "cd $DIR && ids=\$(docker compose ps -q ingestor) && { printf '%s\n' \"\$ids\" | grep -c . ; true; }")" ||
  SCALE=""
case "$SCALE" in
  '' | *[!0-9]*)
    echo "FAIL  não deu para ler a escala atual do ingestor (\"$SCALE\"); nada foi trocado na VPS"
    exit 1
    ;;
esac
# com o ingestor em 0, o live também (avaliado na VPS: só se o compose em uso tiver o serviço)
LIVE_SCALE_REMOTE=""
[ "$SCALE" != 0 ] || LIVE_SCALE_REMOTE="\$(grep -q '^  live:' compose.yml && echo --scale live=0)"
# as imagens construídas aqui têm a tag do SHA: ele vai nas TAG_* de apps. Dados e obs não passam por este roteiro
env_lines="DEPLOY_SHA=$SHA"
for t in "${NODE_TAGS[@]}"; do env_lines+=$'\n'"TAG_$t=$SHA"; done
# segredos internos vazios gerados no .env antes do .env.next (ensure-secrets.sh); o que já existe nunca muda
if [ -f "$WT/infra/vps-telemetry/ensure-secrets.sh" ]; then
  ssh "$VPS" "cd $DIR && bash -s" < "$WT/infra/vps-telemetry/ensure-secrets.sh" ||
    {
      echo "FAIL  não deu para conferir os segredos internos no .env; nada foi trocado na VPS"
      exit 1
    }
fi
# .env.next: o .env com as tags novas. Vem antes de qualquer comando no compose novo: o .env de antes das tags por serviço
# não tem as TAG_*, e o compose novo não interpola sem elas. Vira o .env na troca (ou sai na limpeza da saída)
ssh "$VPS" "$CD && (umask 077 && { grep -vE '^(IMAGE_TAG|DEPLOY_SHA|TAG_API|TAG_DEMO|TAG_INGESTOR|TAG_COMMUNITY)=' .env; printf '%s\n' '$env_lines'; } > .env.next)"
# página de manutenção (serviço maintenance: imagem upstream fixa, sem tag de deploy): baixa a imagem só se ainda não
# estiver na VPS, antes de trocar qualquer coisa. O up não recria o serviço (o hash dele não muda de um deploy para o
# outro); só quando o compose dele muda (rótulo works.galaxie.maintenance-rev), e aí em ~1 s, com demo e API no ar.
if ! ssh "$VPS" "$CD && docker compose -f compose.yml.new --env-file .env.next pull --policy missing --quiet maintenance"; then
  echo "FAIL  não deu para baixar a imagem da página de manutenção (Docker Hub fora? docker compose < 2.23?); nada foi trocado na VPS"
  exit 1
fi
# dump antes do migrate, só com migration nova no journal do SHA (a volta que o rollback automático não dá); falhou
# → para aqui, sem ter trocado nada (o mesmo passo do deploy-gh.sh)
journal="$(grep -c '"idx"' "$WT/packages/db/drizzle/meta/_journal.json")" || journal=""
if [ "${SKIP_PRE_MIGRATE_DUMP:-}" = 1 ]; then
  echo "WARN  SKIP_PRE_MIGRATE_DUMP=1: sem dump antes do migrate"
elif [ "${DUMP_MODE:-vps}" = nas ]; then
  # sem pg_dump na VPS: a prova é o dump da réplica do NAS ou um dump local recente (docs/runbooks/replica-no-nas.md)
  if out="$(ssh "$VPS" "cd $DIR && NAS_DUMP_MAX_AGE_MIN='${NAS_DUMP_MAX_AGE_MIN:-120}' NAS_DUMP_WAIT_MIN='${NAS_DUMP_WAIT_MIN:-30}' bash -s -- '$journal' 'dev-${OLD:0:7}-${SHA:0:7}'" < "$ROOT/infra/vps-telemetry/nas-dump-check.sh")"; then
    printf '%s\n' "$out"
  else
    printf '%s\n' "$out"
    echo "FAIL  sem prova de backup para o migrate (DUMP_MODE=nas); nada foi trocado na VPS. Confira o NAS (acima) ou publique uma vez com DUMP_MODE=vps"
    exit 1
  fi
elif out="$(ssh "$VPS" "cd $DIR && bash -s -- '$journal' '${OLD:0:7}-${SHA:0:7}'" < "$ROOT/infra/vps-telemetry/pre-migrate-dump.sh")"; then
  printf '%s\n' "$out" | grep -v '^PRE_DUMP=' || true
  PRE_DUMP="$(sed -n 's/^PRE_DUMP=//p' <<< "$out")"
else
  printf '%s\n' "$out"
  echo "FAIL  dump antes do migrate não foi feito; nada foi trocado na VPS (SKIP_PRE_MIGRATE_DUMP=1 publica sem ele)"
  exit 1
fi
ssh "$VPS" "$CD && docker compose -f compose.yml.new --env-file .env.next config -q \
  && cp compose.yml compose.yml.bak-${OLD:0:7} && cp .env .env.bak-${OLD:0:7} \
  && mv compose.yml.new compose.yml && mv .env.next .env"
# contagem de migrations antes do up: o rollback automático só vale se nenhuma nova foi aplicada (o código antigo
# não foi escrito para o schema novo); sem a contagem, rollback só manual
MIG_BEFORE="$(ssh "$VPS" "$MIGRATIONS_SQL" 2>/dev/null)" || MIG_BEFORE=""

# Volta compose.yml e .env do deploy anterior e sobe de novo com as imagens antigas, que continuam na VPS. Só tenta
# quando é garantidamente o estado de antes: nenhuma migration nova aplicada (contagem igual antes e depois), SHA
# anterior diferente (redeploy do mesmo SHA sobrescreveu as imagens), backups no lugar e as seis imagens antigas
# presentes. Senão, FAIL com o rollback manual. Nunca sai com sucesso.
restore_previous() {
  local o="${OLD:0:7}" why=""
  STAGE=restored
  echo "FAIL  deploy da ${SHA:0:7}: $1"
  MIG_AFTER="$(ssh "$VPS" "$MIGRATIONS_SQL" 2>/dev/null)" || MIG_AFTER=""
  if [ -z "$OLD" ] || [ "$OLD" = "$SHA" ]; then
    why="redeploy do mesmo SHA: não há versão anterior para onde voltar"
  elif ! [[ "$MIG_BEFORE" =~ ^[0-9]+$ && "$MIG_AFTER" =~ ^[0-9]+$ ]]; then
    why="não deu para contar as migrations aplicadas (antes: '${MIG_BEFORE}', depois: '${MIG_AFTER}')"
  elif [ "$MIG_AFTER" != "$MIG_BEFORE" ]; then
    why="$((MIG_AFTER - MIG_BEFORE)) migration(s) nova(s) aplicada(s): a ${o} pode não funcionar com o schema novo"
  elif ! ssh "$VPS" "$CD && test -f compose.yml.bak-$o && test -f .env.bak-$o \
    && for img in \$(docker compose -f compose.yml.bak-$o --env-file .env.bak-$o config --images); do docker image inspect \$img >/dev/null || exit 1; done \
    && cp compose.yml.bak-$o compose.yml && cp .env.bak-$o .env \
    && docker compose up -d --remove-orphans --scale ingestor=$SCALE $LIVE_SCALE_REMOTE --quiet-pull"; then
    why="backup ou imagem antiga faltando, ou o up de volta na ${o} falhou"
  fi
  if [ -z "$why" ]; then
    echo "FAIL  deploy desfeito: compose.yml e .env de ${o} de volta e a stack subiu de novo nela; investigue antes de repetir"
    ssh "$VPS" "cd $DIR && docker compose ps -a --format '{{.Service}}: {{.Status}}'" || true
  else
    echo "FAIL  sem restauração automática ($why); a stack pode estar com contêineres das duas versões"
    rollback_help
  fi
  exit 1
}

STAGE=up
echo "subindo a stack"
if out="$(ssh "$VPS" "$CD && docker compose up -d --remove-orphans --scale ingestor=$SCALE $LIVE_SCALE_REMOTE --quiet-pull 2>&1")"; then
  :
else
  rc=$?
  printf '%s\n' "$out" | tail -n 20
  # 255 = o ssh caiu: o up pode ter parado no meio ou terminado; sem saber o estado, nada de agir sozinho
  if [ "$rc" = 255 ]; then
    echo "FAIL  conexão com a VPS caiu durante o docker compose up; estado da stack desconhecido"
    exit 1
  fi
  restore_previous "docker compose up falhou"
fi
ssh "$VPS" "cd $DIR && docker compose logs migrate 2>&1 | tail -1"
if migrate="$(ssh "$VPS" "cd $DIR && docker inspect -f '{{.State.Status}} {{.State.ExitCode}}' \$(docker compose ps -aq migrate)")"; then
  :
else
  rc=$?
  if [ "$rc" = 255 ]; then
    echo "FAIL  sem conexão com a VPS para conferir o migrate; a ${SHA:0:7} subiu, mas o deploy não foi conferido"
    exit 1
  fi
  migrate="contêiner não encontrado (código $rc)"
fi
[ "$migrate" = "exited 0" ] || restore_previous "migrate não terminou com sucesso ($migrate)"
# a partir daqui uma falha deixa a versão nova no ar: a dica de rollback depende de ter entrado migration nova
MIG_AFTER="$(ssh "$VPS" "$MIGRATIONS_SQL" 2>/dev/null)" || MIG_AFTER=""

# pós-deploy (seed, nomes, importância, cache de respostas, conta da IA): o mesmo script do deploy pelo GitHub
# Actions, rodado na VPS; falha nos nomes, na importância ou no cache derruba o deploy; o seed semântico e a checagem
# da IA só avisam
ssh "$VPS" "cd $DIR && GIT_SHA=$SHA bash -s -- all" < "$WT/infra/vps-telemetry/post-deploy.sh"

echo "smoke test"
# no site e no console: cada um confere o que o papel dele atende (APP_ROLE do contêiner)
for svc in site console; do
  echo "smoke no $svc"
  ssh "$VPS" "cd $DIR && docker compose exec -T $svc node -" < "$WT/infra/vps-telemetry/smoke.mjs"
done
STAGE=finished

# notas de versão: tag deploy-AAAA-MM-DD.N no commit publicado e release no GitHub com os PRs desde o deploy
# anterior (infra/vps-telemetry/release-notes.mjs) — só depois do smoke ok; falha aqui não desfaz o deploy
echo "notas de versão"
(cd "$ROOT" && node "$WT/infra/vps-telemetry/release-notes.mjs" --to "$SHA") || echo "WARN  release: não publicada"

# lineup-render (perfil render, não sobe no deploy): a base do Playwright tem ~2 GB, então em vez de enviar a imagem
# a VPS a constrói da pasta (poucos KB) quando não tem a tag da versão com o hash desta pasta no rótulo. A tag é a
# versão do Playwright (a do compose.yml) e não segue o SHA. Por último, depois do smoke: o serviço opcional não
# consome o teto do deploy (o build tem LR_BUILD_MIN minutos, padrão 15, e só começa se couber no teto). Nada aqui
# falha o deploy; o WARN diz se o perfil render ainda sobe.
LR_BUILD_MIN="${LR_BUILD_MIN:-15}"
lr_not_built() {
  local image="$1" why="$2"
  if ssh "$VPS" "docker image inspect $image >/dev/null 2>&1"; then
    echo "WARN  lineup-render: $why; o perfil render segue com a $image que já está na VPS (outra versão da pasta)"
  else
    echo "WARN  lineup-render: $why e não há $image na VPS: o perfil render NÃO sobe (sem imagem anterior e sem" \
      "credencial do GHCR na VPS). Fallback: imagem oficial com npx (infra/vps-telemetry/README.md, lineup-render)"
  fi
  echo "WARN  para construir à mão: tar -C infra/lineup-render -c . | ssh \"\$VPS\" 'docker build --label $TREE_LABEL=$3 -t $image -'"
}
lr_build() {
  local tree version image
  # LINEUP_RENDER=off no .env da VPS (#2700): o perfil render não está em uso, e a imagem ocupa ~3,6 GB
  if [ "$(ssh "$VPS" "sed -n 's/^LINEUP_RENDER=//p' $DIR/.env | tail -n 1")" = off ]; then
    echo "INFO  lineup-render: perfil render desligado (LINEUP_RENDER=off); imagem não baixada nem construída"
    return 0
  fi
  # SHA anterior à pasta (deploy de um commit antigo): nada a fazer
  tree="$(git -C "$WT" rev-parse -q --verify "HEAD:infra/lineup-render")" || return 0
  version="$(sed -n 's/^ *"playwright": *"\([0-9][0-9.]*\)".*/\1/p' "$WT/infra/lineup-render/package.json")"
  if [ -z "$version" ]; then
    echo "WARN  lineup-render: versão do playwright não encontrada em infra/lineup-render/package.json; imagem não conferida"
    return 0
  fi
  image="$REG-lineup-render:$version"
  [ -z "$(ssh "$VPS" "docker images -q --filter label=$TREE_LABEL=$tree $image")" ] || return 0
  if [ $((CEILING_MIN * 60 - SECONDS)) -lt $(((LR_BUILD_MIN + 2) * 60)) ]; then
    lr_not_built "$image" "sem tempo no teto do deploy para construir na VPS" "$tree"
    return 0
  fi
  echo "build lineup-render na VPS (não tem a imagem desta versão da pasta; até $LR_BUILD_MIN min)"
  if ! tar -C "$WT/infra/lineup-render" -c . |
    ssh "$VPS" "timeout ${LR_BUILD_MIN}m docker build -q --label $TREE_LABEL=$tree -t $image - >/dev/null"; then
    lr_not_built "$image" "build na VPS falhou" "$tree"
  fi
}
lr_build

# cópias do .env e dos compose: só a mais nova de cada tipo (#2300)
ssh "$VPS" "cd $DIR && bash -s" < "$ROOT/infra/vps-telemetry/prune-backups.sh" ||
  echo "WARN  cópias antigas do .env e dos compose não foram podadas"

# imagens de versões antigas: ficam a no ar e as DEPLOY_KEEP_IMAGES anteriores (padrão 1, a da volta). O roteiro vem deste checkout
# (o SHA publicado pode ser anterior a ele); nada aqui falha o deploy.
ssh "$VPS" "cd $DIR && bash -s -- ${DEPLOY_KEEP_IMAGES:-1}" < "$ROOT/infra/vps-telemetry/prune-images.sh" ||
  echo "WARN  imagens antigas não foram podadas"
