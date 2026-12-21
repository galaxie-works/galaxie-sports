#!/usr/bin/env bash
# Deploy da produção pelo GitHub Actions (.github/workflows/deploy.yml): as imagens do SHA já estão no GHCR (docker.yml)
# e a VPS só as baixa. Mesmo roteiro do deploy.sh (que segue como plano B, da máquina de dev), sem build e sem
# docker save | ssh. Roda no runner, a partir do checkout no SHA:
#
#   SHA=<sha> infra/vps-telemetry/deploy-gh.sh                  # apps (compose.yml), o deploy automático
#   SHA=<sha> infra/vps-telemetry/deploy-gh.sh --project obs    # observabilidade (compose.obs.yml); o deploy.yml roda depois de apps
#
# A stack é três projetos na mesma rede (docs/runbooks/stack-em-tres-projetos.md). Dados (compose.dados.yml) não passam por
# aqui, só por runbook (docs/runbooks/stack-dados-e-observabilidade.md). VPS ainda num projeto só: recusa.
#
# Ambiente: SHA, VPS e VPS_DIR (obrigatórios; o deploy.yml passa as vars VPS_SSH_TARGET e VPS_DIR do ambiente producao); IMAGE_PREFIX (padrão
# ghcr.io/galaxie-works/galaxie-sports); GHCR_USER e GHCR_TOKEN (token que lê os pacotes; vazio = pacotes públicos);
# FORCE=1 publica de novo um SHA que já está no ar; ON_SKIP=fail faz o SHA já no ar sem FORCE sair com 1 em vez de 0
# (disparo manual: nunca verde sem publicar). SWAP_HEALTH_TIMEOUT (padrão 240 s) é o teto para um serviço trocado ficar
# healthy. SSH_TRIES (padrão 8) e SSH_RETRY_S (padrão 20) regem as novas tentativas quando a VPS não responde ao SSH;
# ON_UNREACHABLE=pass sai com 0 e result=unreachable quando elas acabam, para o workflow tentar em outro executor (#2807);
# STOP_IF_PUBLISHED_SINCE=<época> para sem publicar se outro deploy deste projeto trocou a versão depois dessa hora;
# EGRESS_IP_URL (padrão: o /cdn-cgi/trace da Cloudflare; vazio desliga) diz o IP de saída do executor na primeira falha
# antes da trava (#2418). A chave SSH e o known_hosts vêm do workflow.
#
# Só troca o que mudou. Cada imagem tem a própria tag no .env da VPS (TAG_API, TAG_DEMO, TAG_INGESTOR, TAG_COMMUNITY, TAG_BACKUP,
# TAG_PROMETHEUS, TAG_GRAFANA), sempre o in-<hash> da entrada dela no SHA (infra/ops/image-hash.sh, a mesma fórmula do
# docker.yml). DEPLOY_SHA, no mesmo .env, só registra o SHA publicado: não vai para o env de nenhum serviço (env novo
# recriaria o contêiner). Um SHA anterior aos três projetos continua publicável, para voltar versão: o compose dele tem o
# Postgres e os outros dados, e subir isso daria dois Postgres no mesmo volume. Então publica as imagens dele (tag <sha>) com
# o compose.yml de apps deste checkout, e o smoke dele.
#
# Passos:
#   1. as imagens do SHA (tags <sha> e in-<hash>) existem no GHCR (antes de tocar a VPS)
#   2. trava na VPS ($DIR/.deploy.lock): a mesma do deploy.sh, então os dois nunca rodam juntos
#   3. SHA já no ar → sai sem fazer nada (o workflow pode disparar duas vezes para o mesmo commit)
#   4. login no GHCR num DOCKER_CONFIG temporário da VPS (o token chega pelo stdin, nunca na linha de comando, e o
#      arquivo sai no fim): a VPS não guarda credencial do GitHub
#   5. compose.yml do SHA e tags no .env, validados; docker compose pull só dos serviços com imagem nossa (os de
#      terceiros, como o postgres, ficam na imagem que já está na VPS)
#   6. plano (deploy-plan.sh): quem troca, por digest da imagem e por configuração; o log diz serviço a serviço
#   7. com migration nova no journal do SHA, dump do banco (pre-migrate-dump.sh; falhou = para sem trocar nada). Com
#      DUMP_MODE=nas (vars.DUMP_MODE no Actions; padrão vps), em vez do pg_dump na VPS confere a prova de um dump feito
#      fora dela (nas-dump-check.sh: o recibo .nas_last_dump da réplica do NAS ou um dump local, com até
#      NAS_DUMP_MAX_AGE_MIN min, padrão 120; docs/runbooks/replica-no-nas.md); sem prova, deixa o pedido de dump na VPS
#      e espera o NAS atender (até NAS_DUMP_WAIT_MIN, padrão 30); sem recibo no prazo, para sem tocar no banco.
#      SKIP_PRE_MIGRATE_DUMP=1 pula os dois. Depois o migrate com saída 0 antes de qualquer
#      troca (a versão no ar segue, sobre o schema novo), só se a imagem ou a configuração dele mudou, se há migration
#      nova ou com FORCE
#   7b. com a api ou o app web (site e console; num SHA de antes da divisão, a demo) na lista: os candidatos sobem ao lado
#      dos que estão no ar, sem tráfego (candidate.sh), e o smoke roda em cada um web. Smoke com FAIL = para aqui, sem troca
#   8. backup do compose e do .env e troca dos dois. Lista vazia (sem FORCE): sem pós-deploy nem smoke, termina SKIP
#      nada a publicar. Senão, a troca, só da lista: live (antes, sozinho, cópia a cópia e a líder primeiro pelo
#      rolling-swap.sh: o ao vivo não para) → ingestor/agents (recriação simples) → worker da fila (lado a lado, drenando
#      o antigo: o lote em andamento fecha e a tarefa volta à fila, onde o novo a retoma); os quatro são da TAG_INGESTOR
#      e voltam juntos → api, webhooks → site, console (ou demo) (rolling-swap.sh, sem página de manutenção: o contêiner
#      novo sobe ao lado do antigo, e o antigo só sai com o novo healthy) → o resto. Sempre com --no-deps: quem não está
#      na lista não é recriado. Serviço que saiu do compose (SAI do plano: a demo, quando virou site e console) sai depois
#      que os da mesma imagem trocaram (rolling-swap.sh --retire); na volta do grupo, ele sobe de novo antes de os novos
#      saírem
#   9. pós-deploy (post-deploy.sh: seed semântico, nomes, importância, cache, conta da IA; sem a limpeza do cache quando
#      API, webhooks, live, ingestor e agents ficaram), smoke test (smoke.mjs em cada contêiner web no ar, com a versão
#      esperada de API e demo) e conferência de cada serviço trocado (deploy-verify.sh: digest, rótulo da imagem e a
#      versão que o processo expõe)
#  10. falhou a troca de um serviço ou ele está na versão errada: volta só ele (e os da mesma tag), com a TAG_* e a
#      configuração de antes; os outros ficam, o deploy segue e termina vermelho, sem gravar o SHA (o deploy seguinte tenta de novo). Falhou
#      em mais de um, ou o pós-deploy ou o smoke com mais de um trocado: volta a stack inteira para o SHA anterior quando
#      é garantidamente o estado de antes (nenhuma migration nova aplicada, backups na VPS, imagens antigas na VPS ou
#      no GHCR); senão imprime o rollback manual
#  11. lineup-render (perfil render): baixa a imagem da versão do Playwright quando a pasta mudou (nunca falha);
#      LINEUP_RENDER=off no .env da VPS desliga
#  12. guarda só a cópia mais nova do .env e dos compose na VPS; das outras ficam as tags, sem segredo (prune-backups.sh)
#  13. poda as imagens de versões antigas (prune-images.sh: ficam a no ar e as DEPLOY_KEEP_IMAGES anteriores, padrão 1; também antes do pull, para a imagem nova caber)
# As notas de versão são publicadas pelo workflow depois deste script, só com sucesso.
# Em obs, sem os passos do banco (7), do candidato (7b), do pós-deploy e do smoke (9) e o de apps (11), sem notas de
# versão, e com o SHA em DEPLOY_SHA_OBS. O espelho de assets não é mais religado aqui: roda só como job do scheduler
# (assets-mirror, com cursor), e job manual longo é contêiner avulso (docs/runbooks/on-call.md), que o deploy não toca.
# Saída: 0 = publicado, já estava no ar, nada a publicar ou VPS fora de alcance com ON_UNREACHABLE=pass; 1 = falhou (a mensagem diz o que voltou e o que ficou).
set -euo pipefail

PROJECT="${PROJECT:-apps}"
ONLY_SERVICES=""
while [ $# -gt 0 ]; do
  case "$1" in
    --project)
      PROJECT="${2:?--project apps|obs}"
      shift 2
      ;;
    --services)
      ONLY_SERVICES=1
      shift
      ;;
    *)
      echo "uso: deploy-gh.sh [--project apps|obs] [--services]" >&2
      exit 2
      ;;
  esac
done
case "$PROJECT:$ONLY_SERVICES" in
  apps:*)
    CF=compose.yml
    SHA_KEY=DEPLOY_SHA
    BAK_SUFFIX=""
    ;;
  obs:*)
    CF=compose.obs.yml
    SHA_KEY=DEPLOY_SHA_OBS
    BAK_SUFFIX="obs-"
    ;;
  dados:1)
    # só a lista (o CI confere as imagens dos três); publicar dados é por runbook
    CF=compose.dados.yml
    ;;
  *)
    echo "FAIL  projeto '$PROJECT' não se publica por aqui (apps, obs; dados só por runbook)"
    exit 1
    ;;
esac
DC="docker compose -f $CF"

: "${SHA:?defina SHA}"
case "${FORCE:-}" in 1 | true | sim | yes) FORCE=1 ;; *) FORCE="" ;; esac
# alvo e pasta da VPS vêm do ambiente (vars VPS_SSH_TARGET e VPS_DIR do ambiente producao); sem IP no código (#1429)
# (--services só lista os serviços e não fala com a VPS: dispensa as duas)
if [ -z "$ONLY_SERVICES" ]; then
  : "${VPS:?defina VPS (var VPS_SSH_TARGET do ambiente producao)}"
  : "${VPS_DIR:?defina VPS_DIR (var VPS_DIR do ambiente producao)}"
fi
DIR="${VPS_DIR:-}"
REG="${IMAGE_PREFIX:-ghcr.io/galaxie-works/galaxie-sports}"
# Este script e os seus vêm do checkout atual (ROOT, a main); o que descreve a versão publicada (compose.yml,
# env.example, smoke.mjs) vem do checkout do SHA (TARGET_DIR; padrão: o mesmo). Assim, voltar para um SHA anterior a
# este roteiro também funciona. O post-deploy.sh vem do SHA quando ele já o tem.
ROOT="$(git rev-parse --show-toplevel)"
HERE="$ROOT/infra/vps-telemetry"
TARGET="${TARGET_DIR:-$ROOT}"
STACK="$TARGET/infra/vps-telemetry"
POST="$STACK/post-deploy.sh"
# SHA anterior aos três projetos: o compose e o pós-deploy vêm deste checkout (acima, no cabeçalho)
PRESPLIT=""
COMPOSE_SRC="$STACK"
if [ ! -f "$STACK/compose.dados.yml" ]; then
  if [ "$PROJECT" != apps ]; then
    echo "FAIL  o SHA ${SHA:0:7} é anterior aos três projetos: não tem $CF"
    exit 1
  fi
  PRESPLIT=1
  COMPOSE_SRC="$HERE"
  POST="$HERE/post-deploy.sh"
fi
if [ "$(git -C "$TARGET" rev-parse HEAD)" != "$(git -C "$ROOT" rev-parse "$SHA^{commit}")" ]; then
  echo "FAIL  o checkout em $TARGET não está no SHA ${SHA:0:7}"
  exit 1
fi
LOCK="$DIR/.deploy.lock"
# a mesma idade do deploy.sh (teto padrão 80 min + 10): trava mais velha é de deploy morto
LOCK_STALE_MIN="${LOCK_STALE_MIN:-90}"
TREE_LABEL="works.galaxie.context-tree"
RUN_ID="${GITHUB_RUN_ID:-local}-${GITHUB_RUN_ATTEMPT:-1}"
CFG="$DIR/.ghcr-$RUN_ID" # DOCKER_CONFIG temporário na VPS
CD="cd $DIR && export PULL_POLICY=missing"
DADOS_DC="docker compose -f compose.dados.yml"
MIGRATIONS_SQL="cd $DIR && $DADOS_DC exec -T postgres sh -c 'psql -X -q -t -A -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -c \"select count(*) from drizzle.__drizzle_migrations\"' </dev/null"

# ConnectionAttempts refaz só a conexão (o comando roda uma vez): um soluço de rede no meio do deploy não o derruba (#2418)
ssh() { command ssh -o BatchMode=yes -o ConnectTimeout=20 -o ConnectionAttempts=3 -o ServerAliveInterval=30 -o ServerAliveCountMax=4 "$@"; }

echo "deploy ${SHA:0:7} (GitHub Actions)"

# ── serviços com imagem nossa ───────────────────────────────────────────────────────────────────────────────
# os que têm a tag de zeros do env.example no compose do SHA; fora de perfil, como o lineup-render, não
ZERO="$(sed -n 's/^TAG_API=//p' "$COMPOSE_SRC/env.example")"
config_json="$(docker compose -f "$COMPOSE_SRC/$CF" --env-file "$COMPOSE_SRC/env.example" config --format json)"
mapfile -t SERVICES < <(jq -r --arg z ":$ZERO" '.services | to_entries[] | select(.value.image | endswith($z)) | .key' <<< "$config_json" | sort)
mapfile -t NAMES < <(jq -r --arg z ":$ZERO" '.services[].image | select(endswith($z)) | rtrimstr($z) | sub(".*-"; "")' <<< "$config_json" | sort -u)
[ "${#SERVICES[@]}" -gt 0 ] || {
  echo "FAIL  nenhum serviço com a tag de imagem no $CF"
  exit 1
}
echo "serviços: ${SERVICES[*]} · imagens: ${NAMES[*]}"
# serviço → imagem, e os que rodam uma vez (migrate, s3-init): com --wait o compose os daria por falhos ao terminar
declare -A SVC_IMAGE=() ONE_SHOT=()
while IFS='=' read -r svc name; do SVC_IMAGE[$svc]="$name"; done < <(jq -r --arg z ":$ZERO" \
  '.services | to_entries[] | select(.value.image | endswith($z)) | "\(.key)=\(.value.image | rtrimstr($z) | sub(".*-"; ""))"' <<< "$config_json")
while IFS= read -r svc; do ONE_SHOT[$svc]=1; done < <(jq -r '.services | to_entries[] | select(.value.restart == "no") | .key' <<< "$config_json")
# o app web do SHA: site e console (issue #546) ou, antes da divisão, a demo; a troca, o smoke e a conferência valem
# para cada um
WEB=()
for svc in site console demo; do
  [ -z "${SVC_IMAGE[$svc]:-}" ] || WEB+=("$svc")
done
# o compose do SHA tem os candidatos (api e um por serviço web)? (um SHA anterior a eles publica sem o candidato)
candidates="$(docker compose -f "$COMPOSE_SRC/$CF" --env-file "$COMPOSE_SRC/env.example" --profile candidate config --services)"
HAS_CANDIDATE=1
for svc in api "${WEB[@]}"; do
  grep -qx -- "$svc-candidate" <<< "$candidates" || HAS_CANDIDATE=""
done
# a lista vai ao candidate.sh em cada chamada: ele a confere contra o compose.yml.new da VPS em vez de descobrir sozinho
# a cada invocação (em 18/11/2026 o `up` listou dois e o `smoke` três)
CAND_LIST="api ${WEB[*]}"
# --services: só a lista acima (o CI confere que ela, nos três projetos, bate com as imagens que o docker.yml publica)
[ -z "$ONLY_SERVICES" ] || exit 0

# a tag de cada imagem neste SHA: o in-<hash> da entrada dela (o que o docker.yml publicou), calculado no checkout do SHA
declare -A IMAGE_TAG_OF=()
for name in "${NAMES[@]}"; do
  if [ -n "$PRESPLIT" ]; then
    IMAGE_TAG_OF[$name]="$SHA"
  elif hash="$(bash "$TARGET/infra/ops/image-hash.sh" "$name" 2>/dev/null)" && [ -n "$hash" ]; then
    IMAGE_TAG_OF[$name]="in-$hash"
  else
    echo "FAIL  não deu para calcular a entrada da imagem $name no checkout do SHA; nada foi tocado na VPS"
    exit 1
  fi
  for tag in "$SHA" "${IMAGE_TAG_OF[$name]}"; do
    if ! docker buildx imagetools inspect "$REG-$name:$tag" >/dev/null 2>&1; then
      echo "FAIL  $REG-$name:$tag não está no GHCR (o workflow de imagens terminou com sucesso neste SHA?); nada foi tocado na VPS"
      exit 1
    fi
  done
done
echo "imagens do SHA no GHCR: ok"

# o que o .env.next leva: a tag de cada imagem deste projeto e o SHA publicado. As tags dos outros projetos ficam
ENV_LINES="$SHA_KEY=$SHA"
ENV_TAG_KEYS="IMAGE_TAG|$SHA_KEY"
for name in "${NAMES[@]}"; do
  ENV_LINES+=$'\n'"TAG_${name^^}=${IMAGE_TAG_OF[$name]}"
  ENV_TAG_KEYS+="|TAG_${name^^}"
done
# os processos deste SHA expõem a versão? (um SHA anterior só se confere pelo digest e pelo rótulo)
HAS_VERSION=""
if [ -z "$PRESPLIT" ] && grep -q GALAXIE_IMAGE_HASH "$TARGET/apps/api/Dockerfile"; then HAS_VERSION=1; fi

# ── saída: limpa a credencial, libera a trava e, se parou com a versão nova no ar, diz como voltar ───────────────
STAGE=start # start → up → finished; restored = já tratado
OLD=""
SCALE=""
MIG_BEFORE=""
MIG_AFTER=""
PRE_DUMP="" # dump de antes do migrate (só com migration nova)
NAS_DUMP="" # com DUMP_MODE=nas: a prova de backup aceita (dump no NAS ou local), para a mensagem de volta
DUMP_MODE="${DUMP_MODE:-vps}"
case "$DUMP_MODE" in
  vps | nas) ;;
  *)
    echo "FAIL  DUMP_MODE='$DUMP_MODE' inválido: vps (pg_dump na VPS antes do migrate) ou nas (prova do dump da réplica do NAS)"
    exit 1
    ;;
esac
EARLY_MIG="" # migrations aplicadas antes da troca
CAND_UP=""
VPS_REACHED="" # 1 depois que o SSH da VPS respondeu (sem isso, a limpeza do fim não tenta)
TROCA="" # serviços que trocam neste deploy (deploy-plan.sh)
LOCK_ID="gha-$RUN_ID-$(date +%s)"

# --scale do up do projeto inteiro: o ingestor na escala de antes e, com ela 0, o live também (a mesma chave da
# api-sports). Roda na VPS: o live só entra se o compose em uso ($1) o tiver
scale_flags() {
  printf -- '--scale ingestor=%s' "${SCALE:-1}"
  [ "${SCALE:-1}" != 0 ] || printf " \$(grep -q '^  live:' %s && echo --scale live=0)" "$1"
}

rollback_help() {
  local o="${OLD:0:7}" live_flag=""
  [ "${SCALE:-1}" != 0 ] || live_flag=" --scale live=0"
  if [[ "$MIG_BEFORE" =~ ^[0-9]+$ && "$MIG_AFTER" =~ ^[0-9]+$ && "$MIG_AFTER" = "$MIG_BEFORE" ]]; then
    echo "FAIL  voltar para ${o}: ssh \"\$VPS\" '$CD && cp $CF.bak-$o $CF && cp .env.bak-$BAK_SUFFIX$o .env && $DC up -d --remove-orphans --scale ingestor=${SCALE:-1}$live_flag'"
    echo "FAIL  ou rode o workflow Deploy com sha=${OLD} (as imagens dele seguem no GHCR)"
  else
    if [[ "$MIG_BEFORE" =~ ^[0-9]+$ && "$MIG_AFTER" =~ ^[0-9]+$ ]]; then
      echo "FAIL  $((MIG_AFTER - MIG_BEFORE)) migration(s) nova(s) já aplicada(s): não volte só a imagem para ${o} (o código antigo pode quebrar com o schema novo)"
    else
      echo "FAIL  não deu para contar as migrations aplicadas (antes: '${MIG_BEFORE}', depois: '${MIG_AFTER}'): confira drizzle.__drizzle_migrations antes de voltar a imagem para ${o}"
    fi
    echo "FAIL  prefira corrigir para frente (deploy de um fix); voltar exige restaurar também o banco (infra/backup/restore.sh), perdendo o que foi gravado depois do dump"
    [ -z "$PRE_DUMP" ] || echo "FAIL  dump de antes do migrate: ssh \"\$VPS\" 'cd $DIR && $DADOS_DC exec backup restore.sh --yes $PRE_DUMP' (com API e ingestor parados)"
    [ -z "$NAS_DUMP" ] || echo "FAIL  prova de backup aceita antes do migrate: $NAS_DUMP. Dump no NAS: copie-o com o .sha256 para o volume backups da VPS e rode restore.sh --yes <arquivo> (docs/runbooks/replica-no-nas.md › Restaurar)"
  fi
  echo "FAIL  conferir: ssh \"\$VPS\" 'cd $DIR && $DC ps -a && $DC logs --tail 50'"
}

on_exit() {
  local code=$?
  if [ "$code" -ne 0 ] && [ "$STAGE" = up ]; then
    echo "FAIL  deploy parou no meio (código $code): parte da ${SHA:0:7} está no ar, sem o resto do roteiro"
    rollback_help
  fi
  # candidato que ficou no ar (job cancelado no meio do smoke)
  if [ -n "$CAND_UP" ]; then
    ssh -o ConnectTimeout=20 "$VPS" "cd $DIR && bash -s -- down ${CAND_LIST:-}" < "$HERE/candidate.sh" ||
      echo "WARN  candidato não foi removido; confira: ssh \"\$VPS\" 'cd $DIR && docker compose --profile candidate ps -a'"
  fi
  # sem nunca ter falado com a VPS (SSH fora do ar), não há o que limpar lá
  [ -n "$VPS_REACHED" ] || return 0
  # credencial, trava, .env da versão nova (tem os segredos) e o smoke copiado: saem mesmo com o job cancelado (o
  # runner manda INT/TERM antes de matar)
  # A conexão pode cair também aqui (#2807): tenta de novo, senão a trava fica e segura o próximo deploy. Apagar de novo
  # não faz mal, e a trava só sai se ainda for deste deploy.
  local clean_try=1 clean_rc
  while :; do
    clean_rc=0
    ssh -o ConnectTimeout=20 "$VPS" "rm -rf $CFG $DIR/.env.next $DIR/.smoke-$RUN_ID.mjs; if [ \"\$(cut -d' ' -f1 $LOCK/owner 2>/dev/null)\" = '$LOCK_ID' ]; then rm -rf $LOCK; fi" || clean_rc=$?
    [ "$clean_rc" != 0 ] || break
    if [ "$clean_rc" = 255 ] && [ "$clean_try" -lt 3 ]; then
      echo "WARN  a conexão SSH caiu durante a limpeza (tentativa $clean_try de 3); de novo em $((${ssh_retry_s:-20} * clean_try))s"
      sleep "$((${ssh_retry_s:-20} * clean_try))"
      clean_try=$((clean_try + 1))
      continue
    fi
    echo "WARN  limpeza na VPS não rodou; confira: ssh \"\$VPS\" 'ls -d $CFG $LOCK'"
    break
  done
}
trap on_exit EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
trap 'exit 129' HUP

# ── a VPS responde ao SSH? (#2418) ─────────────────────────────────────────────────────────────────────────
# Timeout na porta 22 acontece (10 e 11/12, três vezes, cada uma num executor inteiro; o descarte é antes da VPS, #2445):
# antes da trava, tenta de novo com espera dobrando (SSH_RETRY_S, 2×, 4×... até SSH_RETRY_MAX_S) até SSH_TRIES vezes.
# Nada foi tocado até aqui, então desistir é seguro. Em 18/12 o padrão antigo (5 tentativas, ~8,5 min) não bastou duas
# vezes (#2807): agora são 8, com 20, 40, 80, 160 e depois 180 s de espera, ~22 min no pior caso contando as conexões
# de 20 s (ConnectionAttempts=3) de cada tentativa.
ssh_tries="${SSH_TRIES:-8}"
ssh_retry_max_s="${SSH_RETRY_MAX_S:-180}"
ssh_retry_s="${SSH_RETRY_S:-20}"
[[ "$ssh_tries" =~ ^[1-9][0-9]*$ && "$ssh_retry_s" =~ ^[0-9]+$ && "$ssh_retry_max_s" =~ ^[0-9]+$ ]] ||
  { echo "FAIL  SSH_TRIES='$ssh_tries', SSH_RETRY_S='$ssh_retry_s' ou SSH_RETRY_MAX_S='$ssh_retry_max_s' inválido (número)"; exit 1; }
ssh_try=1
ssh_since="$(date +%s)" # antes da 1ª tentativa: o que trocar a versão enquanto este executor insiste também conta
until ssh "$VPS" true; do
  if [ "$ssh_try" = 1 ] && [ -n "${EGRESS_IP_URL-https://cloudflare.com/cdn-cgi/trace}" ]; then
    # o timeout costuma ser o IP de saída deste executor descartado na borda do provedor ou na rota (#2445): o IP vai
    # para o log, para cruzar com o provedor. É o IP do executor (do GitHub ou do PC), nunca o da VPS
    egress=$(curl -fsS -m 5 "${EGRESS_IP_URL-https://cloudflare.com/cdn-cgi/trace}" 2>/dev/null | sed -n 's/^ip=//p' | head -n 1 || true)
    echo "WARN  IP de saída deste executor: ${egress:-desconhecido} (para cruzar com o provedor da VPS, #2445)"
  fi
  if [ "$ssh_try" -ge "$ssh_tries" ]; then
    if [ "${ON_UNREACHABLE:-fail}" = pass ]; then
      echo "WARN  a VPS não respondeu ao SSH em $ssh_tries tentativas neste executor; nada foi tocado, o próximo job tenta de outro"
      printf 'result=unreachable\nunreachable_at=%s\n' "$ssh_since" >> "${GITHUB_OUTPUT:-/dev/null}"
      exit 0
    fi
    echo "FAIL  a VPS não respondeu ao SSH em $ssh_tries tentativas; nada foi tocado. Rode o workflow de novo mais tarde"
    exit 1
  fi
  ssh_shift=$((ssh_try - 1)); [ "$ssh_shift" -le 16 ] || ssh_shift=16
  ssh_wait=$((ssh_retry_s * (1 << ssh_shift)))
  [ "$ssh_wait" -le "$ssh_retry_max_s" ] || ssh_wait="$ssh_retry_max_s"
  echo "WARN  SSH da VPS não respondeu (tentativa $ssh_try de $ssh_tries); de novo em ${ssh_wait}s"
  sleep "$ssh_wait"
  ssh_try=$((ssh_try + 1))
done
VPS_REACHED=1

# ── trava na VPS (a mesma do deploy.sh) ─────────────────────────────────────────────────────────────────────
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
    echo "FAIL  espere ele terminar e rode o workflow de novo. Se ele morreu: confira ssh \"\$VPS\" 'cd $DIR && docker compose ps -a' e libere com ssh \"\$VPS\" 'rm -rf $LOCK'"
    exit 1
    ;;
esac

# a VPS já está em três projetos? Sem isso, o compose novo deixaria os dados sem dono
if ! ssh "$VPS" "test -f $DIR/compose.dados.yml"; then
  echo "FAIL  a VPS ainda está num projeto só: rode a transição antes (docs/runbooks/stack-em-tres-projetos.md); nada foi tocado"
  exit 1
fi

# o SHA publicado: DEPLOY_SHA; antes das tags por serviço, IMAGE_TAG
OLD="$(ssh "$VPS" "sed -n 's/^$SHA_KEY=//p' $DIR/.env | tail -n 1")"
[ -n "$OLD" ] || [ "$PROJECT" != apps ] || OLD="$(ssh "$VPS" "sed -n 's/^IMAGE_TAG=//p' $DIR/.env | tail -n 1")"
# o primeiro deploy de obs: o SHA de apps não diz o que obs tem no ar
OLD="${OLD:-sem-registro}"
if [ "$OLD" = "$SHA" ] && [ -z "$FORCE" ]; then
  if [ "${ON_SKIP:-pass}" = fail ]; then
    echo "FAIL  ${SHA:0:7} já está no ar e nada foi publicado; para publicar de novo, dispare com force=1 e a chave de disparo (-f chave=...)"
    exit 1
  fi
  echo "SKIP  ${SHA:0:7} já está no ar; nada a fazer (FORCE=1 publica de novo)"
  echo "result=skip" >> "${GITHUB_OUTPUT:-/dev/null}"
  exit 0
fi
# Ao trocar de executor, o deploy volta para a fila e outro pode passar na frente (#2807). Toda troca grava a cópia
# $CF.bak-<sha7>: uma mais nova que a 1ª tentativa do primeiro executor diz que alguém mexeu na versão no meio, para a
# frente ou de volta (também o deploy que trocou, falhou e voltou sozinho). Publicar agora desfaria o pedido mais novo.
if [ -n "${STOP_IF_PUBLISHED_SINCE:-}" ]; then
  [[ "$STOP_IF_PUBLISHED_SINCE" =~ ^[0-9]+$ ]] || { echo "FAIL  STOP_IF_PUBLISHED_SINCE='$STOP_IF_PUBLISHED_SINCE' inválido (época em segundos)"; exit 1; }
  later="$(ssh "$VPS" "find $DIR -maxdepth 1 -name '$CF.bak-*' -newermt '@$STOP_IF_PUBLISHED_SINCE'")"
  if [ -n "$later" ]; then
    if [ "${ON_SKIP:-pass}" = fail ]; then
      echo "FAIL  outro deploy mexeu na versão enquanto este trocava de executor (no ar: ${OLD:0:7}); ${SHA:0:7} não foi publicado. Se ainda o quer no ar, dispare de novo"
      exit 1
    fi
    echo "SKIP  outro deploy mexeu na versão enquanto este trocava de executor (no ar: ${OLD:0:7}); nada a fazer"
    echo "result=skip" >> "${GITHUB_OUTPUT:-/dev/null}"
    exit 0
  fi
fi
echo "na VPS: ${OLD:0:7} → ${SHA:0:7}${FORCE:+ (force: publica de novo)}"

# ── credencial temporária do GHCR na VPS ────────────────────────────────────────────────────────────────────
if [ -n "${GHCR_TOKEN:-}" ]; then
  printf '%s' "$GHCR_TOKEN" | ssh "$VPS" "umask 077 && mkdir -p $CFG && DOCKER_CONFIG=$CFG docker login ghcr.io -u '${GHCR_USER:-github-actions}' --password-stdin >/dev/null" ||
    {
      echo "FAIL  login no GHCR na VPS falhou; nada foi trocado"
      exit 1
    }
else
  ssh "$VPS" "umask 077 && mkdir -p $CFG"
fi
PULL="DOCKER_CONFIG=$CFG docker compose"

# ── compose.yml e .env novos, imagens novas ─────────────────────────────────────────────────────────────────
ssh "$VPS" "cat > $DIR/$CF.new" < "$COMPOSE_SRC/$CF"
# script do diagnóstico só leitura (a única coisa que a chave VPS_DIAG_SSH_KEY roda): sempre o do SHA publicado
if [ "$PROJECT" = apps ] && [ -f "$STACK/diagnostico.sh" ] && [ -z "$PRESPLIT" ]; then
  ssh "$VPS" "cat > $DIR/diagnostico.sh.new && chmod 755 $DIR/diagnostico.sh.new && mv $DIR/diagnostico.sh.new $DIR/diagnostico.sh"     < "$STACK/diagnostico.sh" || echo "WARN  não consegui gravar o diagnostico.sh na VPS (o diagnóstico de alerta fica na versão anterior)"
fi
# escala atual do ingestor (0 enquanto a ingestão roda em outro ambiente; o live acompanha); falha do ps não pode virar 0
SCALE=0
if [ "$PROJECT" = apps ]; then
  SCALE="$(ssh "$VPS" "cd $DIR && ids=\$(docker compose ps -q ingestor) && { printf '%s\n' \"\$ids\" | grep -c . ; true; }")" ||
    SCALE=""
fi
case "$SCALE" in
  '' | *[!0-9]*)
    echo "FAIL  não deu para ler a escala atual do ingestor (\"$SCALE\"); nada foi trocado na VPS"
    exit 1
    ;;
esac
# segredos internos vazios (FAN_TOKEN_SECRET, STREAM_TOKEN_SECRET, BETTER_AUTH_SECRET, SETTINGS_KEK, SITE_SETTINGS_KEK, WEBHOOK_SIGNING_SECRET, GUARDIAN_CONTACT_KEY) são gerados no .env antes do
# .env.next; o que já existe nunca muda. Só no projeto apps: obs e dados não usam esses segredos
if [ "$PROJECT" = apps ] && [ -f "$HERE/ensure-secrets.sh" ]; then
  ssh "$VPS" "cd $DIR && bash -s" < "$HERE/ensure-secrets.sh" ||
    {
      echo "FAIL  não deu para conferir os segredos internos no .env; nada foi trocado na VPS"
      exit 1
    }
fi
# antes do pull, a mesma poda do fim: com vários deploys no dia, a imagem nova pode não caber no disco (#1918). Ficam a
# no ar e a anterior (a da volta); a deste SHA ainda não está na VPS. Nunca falha o deploy.
ssh "$VPS" "cd $DIR && bash -s -- ${DEPLOY_KEEP_IMAGES:-1}" < "$HERE/prune-images.sh" ||
  echo "WARN  imagens antigas não foram podadas antes do pull"
echo "baixando as imagens (${SERVICES[*]})"
# .env.next: o .env com a versão nova, para validar, baixar e planejar; vira o .env na troca (ou sai na limpeza da saída).
# É remontado na hora da troca, a partir do .env daquele momento: segredo gravado à mão com o deploy rodando não se perde.
ENV_NEXT_BUILD="(umask 077 && { grep -vE '^($ENV_TAG_KEYS)=' .env | sed -e 's|^IMAGE_PREFIX=.*|IMAGE_PREFIX=$REG|'; printf '%s\n' '$ENV_LINES'; } > .env.next)"
# O SSH pode cair no meio do pull (#2807): exit 255 é a conexão, não o compose nem o GHCR. Nada foi trocado e o pull
# com --policy missing retoma do que já baixou, então tenta de novo (PULL_TRIES, espera de 30 s, 60 s...).
pull_tries="${PULL_TRIES:-3}"
[[ "$pull_tries" =~ ^[1-9][0-9]*$ ]] || { echo "FAIL  PULL_TRIES='$pull_tries' inválido (número)"; exit 1; }
pull_try=1
while :; do
  pull_rc=0
  ssh "$VPS" "$CD && $ENV_NEXT_BUILD \
    && docker compose -f $CF.new --env-file .env.next config -q \
    && $PULL -f $CF.new --env-file .env.next pull --policy missing --quiet ${SERVICES[*]} </dev/null" || pull_rc=$?
  [ "$pull_rc" != 0 ] || break
  if [ "$pull_rc" = 255 ] && [ "$pull_try" -lt "$pull_tries" ]; then
    echo "WARN  a conexão SSH caiu durante o pull (tentativa $pull_try de $pull_tries); de novo em $((ssh_retry_s * 3 / 2 * pull_try))s"
    sleep "$((ssh_retry_s * 3 / 2 * pull_try))"
    pull_try=$((pull_try + 1))
    continue
  fi
  [ "$pull_rc" != 255 ] || echo "WARN  a conexão SSH caiu nas $pull_tries tentativas do pull"
  echo "FAIL  compose.yml/.env novos inválidos ou pull do GHCR falhou; nada foi trocado na VPS"
  exit 1
done

# ── plano: quem troca ───────────────────────────────────────────────────────────────────────────────────────
plan_args=("$SCALE")
for svc in "${SERVICES[@]}"; do
  name="${SVC_IMAGE[$svc]}"
  plan_args+=("$svc=$REG-$name:${IMAGE_TAG_OF[$name]}")
done
# Só lê, então também roda de novo quando a conexão cai (#2807: foi aqui que o deploy das 22:58 de 18/12 parou)
plan_try=1
while :; do
  plan_rc=0
  plan="$(ssh "$VPS" "cd $DIR && PLAN_FILE=$CF.new bash -s -- ${plan_args[*]}" < "$HERE/deploy-plan.sh")" || plan_rc=$?
  [ "$plan_rc" != 0 ] || break
  if [ "$plan_rc" = 255 ] && [ "$plan_try" -lt "$pull_tries" ]; then
    echo "WARN  a conexão SSH caiu durante a comparação (tentativa $plan_try de $pull_tries); de novo em $((ssh_retry_s * 3 / 2 * plan_try))s"
    sleep "$((ssh_retry_s * 3 / 2 * plan_try))"
    plan_try=$((plan_try + 1))
    continue
  fi
  printf '%s\n' "$plan"
  echo "FAIL  não deu para comparar o que está no ar com o que o SHA pede; nada foi trocado na VPS"
  exit 1
done
TROCA="$(sed -n 's/^TROCA=//p' <<< "$plan")"
echo "plano: $(grep -vE '^(TROCA|SAI)=' <<< "$plan" | paste -sd '|' | sed 's/|/ · /g')"
in_troca() { case " $TROCA " in *" $1 "*) return 0 ;; esac; return 1; }
# serviços no ar que o compose novo não tem (serviço → imagem): saem quando os da mesma imagem trocam (swap_group)
declare -A GONE=() RETIRED=()
for entry in $(sed -n 's/^SAI=//p' <<< "$plan"); do GONE[${entry%%:*}]="${entry#*:}"; done
# Worker de um SHA anterior à versão exposta não tem o /health que o compose daqui espera: os webhooks ficam como estão
if [ -n "$PRESPLIT" ] && ! grep -q GALAXIE_IMAGE_HASH "$TARGET/apps/api/Dockerfile" && in_troca webhooks; then
  echo "WARN  webhooks ficam: a ${SHA:0:7} é anterior ao /health do worker"
  TROCA="$(for s in $TROCA; do [ "$s" = webhooks ] || printf '%s ' "$s"; done)"
  TROCA="${TROCA% }"
fi

# ── o banco, só em apps ─────────────────────────────────────────────────────────────────────────────────────
if [ "$PROJECT" = apps ]; then

# migrations aplicadas antes de qualquer troca: a base da volta automática (restore_previous)
MIG_BEFORE="$(ssh "$VPS" "$MIGRATIONS_SQL" 2>/dev/null)" || MIG_BEFORE=""
journal="$(grep -c '"idx"' "$TARGET/packages/db/drizzle/meta/_journal.json")" || journal=""

# ── dump antes do migrate ───────────────────────────────────────────────────────────────────────────────────
# Migration nova não tem volta automática (restore_previous recusa): o dump é a volta. Só quando o journal do SHA tem
# mais migrations que o banco; sem espaço ou com o pg_dump falhando, para aqui, sem ter trocado nada.
if [ "${SKIP_PRE_MIGRATE_DUMP:-}" = 1 ]; then
  echo "WARN  SKIP_PRE_MIGRATE_DUMP=1: sem dump antes do migrate"
elif [ "$DUMP_MODE" = nas ]; then
  # sem pg_dump na VPS: a prova é o dump feito na réplica do NAS (recibo .nas_last_dump) ou um dump local recente
  # (sem recibo recente nem dump local, o nas-dump-check.sh deixa o pedido na VPS e espera o NAS dumpar: até
  # NAS_DUMP_WAIT_MIN, dentro do teto do passo do deploy no workflow)
  NAS_MAX_AGE="${NAS_DUMP_MAX_AGE_MIN:-120}"
  NAS_WAIT="${NAS_DUMP_WAIT_MIN:-30}"
  [[ "$NAS_MAX_AGE" =~ ^[0-9]+$ && "$NAS_WAIT" =~ ^[0-9]+$ ]] || { echo "FAIL  NAS_DUMP_MAX_AGE_MIN='$NAS_MAX_AGE' ou NAS_DUMP_WAIT_MIN='$NAS_WAIT' inválido (minutos)"; exit 1; }
  if out="$(ssh "$VPS" "cd $DIR && NAS_DUMP_MAX_AGE_MIN='$NAS_MAX_AGE' NAS_DUMP_WAIT_MIN='$NAS_WAIT' bash -s -- '$journal' 'gha-$RUN_ID-${OLD:0:7}-${SHA:0:7}'" < "$HERE/nas-dump-check.sh")"; then
    printf '%s\n' "$out" | grep -v '^NAS_DUMP=' || true
    NAS_DUMP="$(sed -n 's/^NAS_DUMP=//p' <<< "$out")"
    [ -z "$NAS_DUMP" ] || echo "prova de backup antes do migrate (DUMP_MODE=nas): $NAS_DUMP"
  else
    printf '%s\n' "$out"
    echo "FAIL  sem prova de backup para o migrate (DUMP_MODE=nas); nada foi trocado na VPS. Confira o NAS (acima) ou publique uma vez com DUMP_MODE=vps"
    exit 1
  fi
elif out="$(ssh "$VPS" "cd $DIR && bash -s -- '$journal' '${OLD:0:7}-${SHA:0:7}'" < "$HERE/pre-migrate-dump.sh")"; then
  printf '%s\n' "$out" | grep -v '^PRE_DUMP=' || true
  PRE_DUMP="$(sed -n 's/^PRE_DUMP=//p' <<< "$out")"
else
  printf '%s\n' "$out"
  echo "FAIL  dump antes do migrate não foi feito; nada foi trocado na VPS (SKIP_PRE_MIGRATE_DUMP=1 publica sem ele)"
  exit 1
fi

# ── migrate: antes de qualquer troca ────────────────────────────────────────────────────────────────────────
# Numa transação (falhou = nada aplicado); a versão no ar segue sobre o schema novo até a troca. O candidato precisa do
# schema novo: sem contagem confiável, para aqui. Sem nada para trocar, não há o que migrar.
NEW_MIG=""
if [[ "$journal" =~ ^[0-9]+$ && "$MIG_BEFORE" =~ ^[0-9]+$ ]]; then
  [ "$journal" -le "$MIG_BEFORE" ] || NEW_MIG=$((journal - MIG_BEFORE))
elif [ -n "$TROCA" ] || [ -n "$FORCE" ]; then
  echo "FAIL  não deu para contar as migrations (journal: '$journal', banco: '$MIG_BEFORE'); nada foi trocado na VPS"
  exit 1
fi
if [ -n "$FORCE" ] || [ -n "$NEW_MIG" ] || in_troca migrate; then
  echo "migrate da ${SHA:0:7}${NEW_MIG:+ ($NEW_MIG migration(s) nova(s))}"
  COMPOSE_NEW="docker compose -f $CF.new --env-file .env.next"
  if migrate="$(ssh "$VPS" "$CD && $COMPOSE_NEW up -d --no-deps --quiet-pull migrate </dev/null 2>/dev/null && docker wait \$($COMPOSE_NEW ps -aq migrate </dev/null)")"; then
    :
  else
    migrate="não rodou (código $?)"
  fi
  ssh "$VPS" "cd $DIR && $COMPOSE_NEW logs migrate </dev/null 2>&1 | tail -1" || true
  if [ "$migrate" != 0 ]; then
    echo "FAIL  migrate da ${SHA:0:7} falhou (saída: $migrate); a ${OLD:0:7} segue no ar e nada foi trocado"
    exit 1
  fi
  EARLY_MIG="$NEW_MIG"
fi
TROCA="$(for s in $TROCA; do [ "$s" = migrate ] || printf '%s ' "$s"; done)"
TROCA="${TROCA% }"
MIG_AFTER="$(ssh "$VPS" "$MIGRATIONS_SQL" 2>/dev/null)" || MIG_AFTER=""

# ── candidato: smoke na versão nova antes da troca ──────────────────────────────────────────────────────────
web_in_troca() {
  local s
  for s in "${WEB[@]}"; do in_troca "$s" && return 0; done
  return 1
}
if [ -z "$HAS_CANDIDATE" ] && { in_troca api || web_in_troca; }; then
  echo "WARN  compose.yml da ${SHA:0:7} sem os candidatos (api-candidate e ${WEB[*]/%/-candidate}): publica sem o candidato"
elif in_troca api || web_in_troca; then
  echo "candidato: api e ${WEB[*]} da ${SHA:0:7} ao lado dos que estão no ar (sem tráfego)"
  CAND_UP=1
  ssh "$VPS" "cat > $DIR/.smoke-$RUN_ID.mjs" < "$STACK/smoke.mjs"
  cand_smoke=""
  [ -z "$HAS_VERSION" ] || cand_smoke="SMOKE_API_IMAGE=${IMAGE_TAG_OF[api]} SMOKE_DEMO_IMAGE=${IMAGE_TAG_OF[demo]}"
  if ! ssh "$VPS" "cd $DIR && bash -s -- up $CAND_LIST" < "$HERE/candidate.sh" ||
    ! ssh "$VPS" "cd $DIR && bash -s -- smoke .smoke-$RUN_ID.mjs $CAND_LIST $cand_smoke" < "$HERE/candidate.sh"; then
    ssh "$VPS" "cd $DIR && bash -s -- down $CAND_LIST" < "$HERE/candidate.sh" || true
    CAND_UP=""
    echo "FAIL  candidato da ${SHA:0:7} reprovado (acima): sem troca, a ${OLD:0:7} segue no ar"
    if [ -n "$EARLY_MIG" ]; then
      echo "FAIL  $EARLY_MIG migration(s) da ${SHA:0:7} já aplicada(s): a ${OLD:0:7} roda sobre o schema novo. Corrija para frente; voltar o banco é o dump de antes do migrate${PRE_DUMP:+ ($PRE_DUMP)}"
    fi
    exit 1
  fi
  ssh "$VPS" "cd $DIR && bash -s -- down $CAND_LIST" < "$HERE/candidate.sh"
  CAND_UP=""
  echo "candidato aprovado no smoke: trocando"
fi

fi # apps

OLD_COMPOSE="$CF.bak-${OLD:0:7}"
OLD_ENV=".env.bak-$BAK_SUFFIX${OLD:0:7}"
ssh "$VPS" "$CD && cp $CF $OLD_COMPOSE && cp .env $OLD_ENV && $ENV_NEXT_BUILD \
  && docker compose -f $CF.new --env-file .env.next config -q && mv $CF.new $CF && mv .env.next .env"

# Do .env só voltam as tags e o IMAGE_PREFIX, o que o deploy mexe: o resto segue como está, com o que foi gravado à mão.
# Volta compose.yml e .env do deploy anterior e sobe de novo com as imagens antigas, que continuam na VPS ou no GHCR. Só
# quando é garantidamente o estado de antes: nenhuma migration nova aplicada, SHA anterior diferente e backups no lugar.
# Depois limpa o cache de novo (a versão nova pode ter gravado respostas). Nunca sai com 0.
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
  elif ! ssh "$VPS" "$CD && test -f $OLD_COMPOSE && test -f $OLD_ENV \
    && $PULL -f $OLD_COMPOSE --env-file $OLD_ENV pull --policy missing --quiet </dev/null \
    && p=\$(grep '^IMAGE_PREFIX=' $OLD_ENV | tail -n 1) \
    && (umask 077 && { grep -vE '^($ENV_TAG_KEYS)=' .env | sed -e \"s|^IMAGE_PREFIX=.*|\$p|\"; grep -E '^($ENV_TAG_KEYS)=' $OLD_ENV; } > .env.restored) \
    && cp $OLD_COMPOSE $CF && mv .env.restored .env \
    && $DC up -d --remove-orphans $( [ "$PROJECT" != apps ] || scale_flags "$CF" ) --quiet-pull </dev/null"; then
    why="backup ou imagem antiga faltando, ou o up de volta na ${o} falhou"
  fi
  if [ -z "$why" ]; then
    if [ "$PROJECT" = apps ]; then
      # a base semântica volta para a da versão anterior (a imagem dela traz o data/knowledge dela)
      ssh "$VPS" "cd $DIR && GIT_SHA=$OLD bash -s -- seed" < "$HERE/post-deploy.sh" ||
        echo "WARN  seed semântico da ${o} não rodou depois de voltar"
      ssh "$VPS" "cd $DIR && bash -s -- cache" < "$HERE/post-deploy.sh" || echo "WARN  cache não foi limpo depois de voltar"
    fi
    echo "FAIL  deploy desfeito: $CF e .env de ${o} de volta e o projeto subiu de novo nela; investigue antes de repetir"
    ssh "$VPS" "cd $DIR && $DC ps -a --format '{{.Service}}: {{.Status}}'" || true
  else
    echo "FAIL  sem restauração automática ($why); a stack pode estar com contêineres das duas versões"
    rollback_help
  fi
  exit 1
}

# Quem saiu do compose e segue no ar sem o grupo da imagem dele ter trocado neste deploy (a retirada falhou num deploy
# anterior, por exemplo): sai agora. Só imagem nossa que um serviço do compose novo usa (os substitutos já estão no ar,
# no plano como "igual, fica") e fora dos grupos que falharam (argumentos: as imagens deles). Falhou: avisa, e o
# deploy seguinte tenta de novo. Exceção: imagem de app sem substituto (STANDALONE: o App da Comunidade, #1780), que
# sai também quando nenhum serviço do compose novo a usa (volta para um SHA de antes dele: o app não fica no ar falando
# com uma API que não o conhece).
STANDALONE=" community "
retire_leftovers() {
  local gone ours=" " s
  for s in "${!SVC_IMAGE[@]}"; do ours+="${SVC_IMAGE[$s]} "; done
  for gone in "${!GONE[@]}"; do
    case "$ours$STANDALONE" in *" ${GONE[$gone]} "*) ;; *) continue ;; esac
    case " $* " in *" ${GONE[$gone]} "*) continue ;; esac
    if ssh "$VPS" "cd $DIR && bash -s -- --retire $gone" < "$HERE/rolling-swap.sh"; then
      unset "GONE[$gone]"
    else
      echo "WARN  $gone saiu do compose e não foi tirado do ar; o próximo deploy tenta de novo"
    fi
  done
}

prune_backups() {
  ssh "$VPS" "cd $DIR && bash -s" < "$HERE/prune-backups.sh" || echo "WARN  cópias antigas do .env e dos compose não foram podadas"
}

# Nada mudou (docs, workflow, comentário no compose): compose.yml e .env do SHA gravados acima, e só. Sem pós-deploy
# (o cache continua valendo) e sem smoke: não há versão nova para conferir.
if [ -z "$TROCA" ] && [ -z "$FORCE" ]; then
  retire_leftovers
  prune_backups
  echo "result=skip" >> "${GITHUB_OUTPUT:-/dev/null}"
  echo "SKIP  nada a publicar: ${SHA:0:7} não muda nenhum serviço no ar"
  exit 0
fi

STAGE=up
COMPOSE_BAK="COMPOSE_FILE=$OLD_COMPOSE COMPOSE_ENV_FILES=$OLD_ENV"

# sobe os serviços e espera ficarem healthy; quem roda uma vez, espera terminar com saída 0
up_wait() {
  local s scale="" rc long=() once=()
  for s in "$@"; do
    [ "$s" != ingestor ] || scale+=" --scale ingestor=$SCALE"
    if [ -n "${ONE_SHOT[$s]:-}" ]; then once+=("$s"); else long+=("$s"); fi
  done
  if [ "${#long[@]}" -gt 0 ]; then
    ssh "$VPS" "$CD && $DC up -d --no-deps --wait --wait-timeout ${SWAP_HEALTH_TIMEOUT:-240} $scale --quiet-pull ${long[*]} </dev/null" || return $?
  fi
  for s in "${once[@]}"; do
    rc="$(ssh "$VPS" "$CD && $DC up -d --no-deps --quiet-pull $s </dev/null 2>/dev/null && timeout ${SWAP_HEALTH_TIMEOUT:-240} docker wait \$($DC ps -aq $s </dev/null)")" || return $?
    if [ "$rc" != 0 ]; then
      echo "FAIL  $s terminou com código $rc"
      return 1
    fi
  done
}

# Troca lado a lado (rolling-swap.sh): o antigo só sai com o novo healthy. O worker da fila drena antes de sair.
side_by_side() { case "$1" in api | webhooks | site | console | demo | community | worker) return 0 ;; esac; return 1; }

# Troca um grupo (os serviços da mesma tag), nesta ordem: o live primeiro e sozinho, cópia a cópia (a líder primeiro; a
# reserva assume enquanto a nova sobe); depois os de recriação simples (ingestor, agents), juntos; por último os lado a
# lado, um por vez na ordem dada (o worker depois do ingestor, drenando o antigo; api, webhooks, site, console e demo).
# TOUCHED = os que saíram da configuração de antes (o live entra antes da troca: falhou no meio, uma cópia já pode estar
# na versão nova). Com o grupo no ar, sai quem deixou o compose e tinha a mesma imagem (GONE: a demo, quando site e
# console sobem); RETIRED[grupo] guarda quem saiu, para a volta do grupo subi-lo de novo.
TOUCHED=()
swap_group() {
  local s plain=() rolling=() images=" " gone
  TOUCHED=()
  for s in "$@"; do
    if [ "$s" = live ]; then
      TOUCHED+=("$s")
      ssh "$VPS" "cd $DIR && bash -s -- $s" < "$HERE/rolling-swap.sh" || return $?
    elif side_by_side "$s"; then
      rolling+=("$s")
    else
      plain+=("$s")
    fi
  done
  if [ "${#plain[@]}" -gt 0 ]; then
    TOUCHED+=("${plain[@]}")
    up_wait "${plain[@]}" || return $?
    drop_orphan_live "${plain[@]}"
  fi
  for s in "${rolling[@]}"; do
    ssh "$VPS" "cd $DIR && bash -s -- $s" < "$HERE/rolling-swap.sh" || return $?
    TOUCHED+=("$s")
  done
  for s in "$@"; do images+="${SVC_IMAGE[$s]:-} "; done
  for gone in "${!GONE[@]}"; do
    case "$images" in *" ${GONE[$gone]} "*) ;; *) continue ;; esac
    if ssh "$VPS" "cd $DIR && bash -s -- --retire $gone" < "$HERE/rolling-swap.sh"; then
      RETIRED["$*"]+="$gone "
      unset "GONE[$gone]"
    else
      echo "WARN  $gone saiu do compose e não foi tirado do ar; confira: ssh \"\$VPS\" 'cd $DIR && docker ps -a | grep $gone'"
    fi
  done
}

# Volta para uma versão sem o serviço `live` (o ao vivo dentro do ingestor): com o ingestor dela no ar, o `live` que
# ficou da versão de depois sai, senão os dois acompanhariam os jogos. Só quando o ingestor foi trocado agora.
drop_orphan_live() {
  [ "$PROJECT" = apps ] && [ -z "${SVC_IMAGE[live]:-}" ] || return 0
  case " $* " in *" ingestor "*) ;; *) return 0 ;; esac
  # o projeto vem do rótulo do ingestor no ar (sem ingestor, escala 0, o live também não devia estar no ar)
  ssh "$VPS" "cd $DIR && c=\$(docker compose ps -q ingestor </dev/null | head -n 1) && if [ -n \"\$c\" ]; then \
    p=\$(docker inspect -f '{{index .Config.Labels \"com.docker.compose.project\"}}' \$c) \
    && ids=\$(docker ps -aq --filter label=com.docker.compose.project=\$p --filter label=com.docker.compose.service=live) \
    && if [ -n \"\$ids\" ]; then docker stop -t 40 \$ids >/dev/null && docker rm \$ids >/dev/null \
      && echo 'live: removido (a versão publicada roda o ao vivo no ingestor)'; fi; fi" ||
    echo "WARN  não deu para remover o live que sobrou; confira: ssh \"\$VPS\" 'cd $DIR && docker ps --filter label=com.docker.compose.service=live'"
}

# Volta só os serviços em TOUCHED para o compose.yml e o .env de antes, e a tag do grupo no .env (quem não tem imagem
# nossa fica sem isso). A configuração nova do serviço só entra no próximo deploy, que compara e tenta de novo. Quem
# saiu na troca do grupo (RETIRED) sobe de novo primeiro; serviço que o compose de antes não tem (site e console na
# volta para a demo) sai depois.
rollback_group() {
  local s scale var="" name tag="" key="$*" gone
  for gone in ${RETIRED[$key]:-}; do
    ssh "$VPS" "cd $DIR && $COMPOSE_BAK bash -s -- $gone" < "$HERE/rolling-swap.sh" ||
      echo "FAIL  $gone: não voltou ao ar com a configuração anterior"
  done
  unset "RETIRED[$key]"
  for s in "$@"; do
    name="${SVC_IMAGE[$s]:-}"
    [ -z "$name" ] || var="TAG_${name^^}"
  done
  if [ -n "$var" ]; then
    tag="$(ssh "$VPS" "cd $DIR && t=\$(sed -n 's/^$var=//p' $OLD_ENV | tail -n 1); [ -n \"\$t\" ] || t=\$(sed -n 's/^IMAGE_TAG=//p' $OLD_ENV | tail -n 1); printf '%s' \"\$t\"")" || tag=""
    if [ -n "$tag" ]; then
      ssh "$VPS" "cd $DIR && sed -i 's|^$var=.*|$var=$tag|' .env"
    else
      echo "WARN  $var anterior não encontrada em $OLD_ENV; o .env segue com a nova"
    fi
  fi
  for s in "${TOUCHED[@]}"; do
    # o live da configuração anterior: cópia a cópia, como na ida; sem ele (versão de antes do serviço), sai
    if [ "$s" = live ] && ! ssh "$VPS" "cd $DIR && grep -q '^  live:' $OLD_COMPOSE"; then
      ssh "$VPS" "$CD && $DC rm -sf live </dev/null" || echo "FAIL  live: a volta para a configuração anterior falhou"
      continue
    fi
    case "$s" in
      live | api | webhooks | site | console | demo | community | worker)
        ssh "$VPS" "cd $DIR && export $COMPOSE_BAK && if docker compose config --services </dev/null | grep -qx $s; then \
          bash -s -- $s; else bash -s -- --retire $s; fi" < "$HERE/rolling-swap.sh" ||
          echo "FAIL  $s: a volta para a configuração anterior falhou"
        ;;
      *)
        scale=""
        [ "$s" != ingestor ] || scale="--scale ingestor=$SCALE"
        ssh "$VPS" "$CD && export $COMPOSE_BAK && if docker compose config --services </dev/null | grep -qx $s; then \
          docker compose up -d --no-deps $scale --quiet-pull $s </dev/null; else $DC rm -sf $s </dev/null; fi" ||
          echo "FAIL  $s: a volta para a configuração anterior falhou"
        ;;
    esac
  done
  echo "FAIL  $*: de volta na versão anterior${tag:+ ($(printf '%.10s' "$tag"))}; os outros serviços seguem como estão"
}

# o .env fica com o SHA anterior: o deploy seguinte, mesmo do mesmo SHA, compara e tenta de novo o que voltou
mark_not_published() {
  ssh "$VPS" "cd $DIR && sed -i 's|^$SHA_KEY=.*|$SHA_KEY=$OLD|' .env" || echo "WARN  $SHA_KEY não voltou no .env"
}

# live → ingestor/agents → worker (o mesmo grupo: a TAG_INGESTOR, nesta ordem dentro dele) → api/webhooks →
# site/console (ou demo) → o App da Comunidade → cada imagem do resto → o que não tem imagem nossa
GROUPS_ORDER=("live ingestor agents worker" "api webhooks" "site console demo" "community" "backup" "prometheus" "grafana")
others=""
for s in $TROCA; do
  case " ${GROUPS_ORDER[*]} " in *" $s "*) ;; *) others+=" $s" ;; esac
done
GROUPS_ORDER+=("$others")
FAILED=()
SWAPPED_GROUPS=()
for group in "${GROUPS_ORDER[@]}"; do
  members=()
  for s in $group; do
    if in_troca "$s"; then members+=("$s"); fi
  done
  [ "${#members[@]}" -gt 0 ] || continue
  echo "trocando: ${members[*]}"
  if swap_group "${members[@]}"; then
    SWAPPED_GROUPS+=("${members[*]}")
  else
    rc=$?
    if [ "$rc" = 255 ]; then
      echo "FAIL  conexão com a VPS caiu durante a troca de ${members[*]}; estado da stack desconhecido"
      exit 1
    fi
    echo "FAIL  ${members[*]}: a troca falhou"
    rollback_group "${members[@]}"
    FAILED+=("${members[*]}")
  fi
done
[ "${#FAILED[@]}" -lt 2 ] || restore_previous "a troca falhou em mais de um serviço (${FAILED[*]})"
failed_images=""
for group in "${FAILED[@]:-}"; do
  for s in $group; do failed_images+="${SVC_IMAGE[$s]:-} "; done
done
# shellcheck disable=SC2086 # uma imagem por argumento
retire_leftovers $failed_images

# Pós-deploy ou smoke vermelho: com um grupo trocado, é dele; com mais, não dá para saber de quem
after_swap_failed() {
  local group
  if [ "${#SWAPPED_GROUPS[@]}" = 1 ]; then
    STAGE=restored
    read -ra group <<< "${SWAPPED_GROUPS[0]}"
    TOUCHED=("${group[@]}")
    echo "FAIL  deploy da ${SHA:0:7}: $1"
    rollback_group "${group[@]}"
    mark_not_published
    if [ "${MIG_AFTER:-}" != "${MIG_BEFORE:-}" ]; then
      echo "WARN  migration(s) nova(s) já aplicada(s): ${group[*]} anterior roda sobre o schema novo"
    fi
    ssh "$VPS" "cd $DIR && bash -s -- cache" < "$HERE/post-deploy.sh" || echo "WARN  cache não foi limpo depois de voltar"
    exit 1
  fi
  restore_previous "$1"
}

if [ "$PROJECT" = apps ]; then

# a limpeza do cache só faz sentido com API, webhooks, live, ingestor ou agents novos; um SHA sem o passo sem-cache limpa sempre
POST_STEP=all
if grep -q 'sem-cache)' "$POST" && ! in_troca api && ! in_troca webhooks && ! in_troca live && ! in_troca ingestor && ! in_troca agents; then
  POST_STEP=sem-cache
fi
if ! ssh "$VPS" "cd $DIR && GIT_SHA=$SHA bash -s -- $POST_STEP" < "$POST"; then
  after_swap_failed "pós-deploy falhou (nomes, importância ou limpeza do cache)"
fi

echo "smoke test"
# as tags do .env, não as do SHA: um grupo que voltou acima tem de expor a anterior
smoke_env=""
if [ -n "$HAS_VERSION" ]; then
  smoke_env="-e SMOKE_API_IMAGE=\$(sed -n 's/^TAG_API=//p' .env) -e SMOKE_DEMO_IMAGE=\$(sed -n 's/^TAG_DEMO=//p' .env)"
fi
# em cada contêiner web no ar (site e console; a demo, num SHA de antes da divisão ou depois da volta do grupo), pelo
# rótulo do projeto e não pelo compose: o serviço que voltou pode não estar no compose.yml novo. Cada um confere o que o
# papel dele atende (APP_ROLE do contêiner). Contêiner avulso (docker compose run) não conta
ssh "$VPS" "cat > $DIR/.smoke-$RUN_ID.mjs" < "$STACK/smoke.mjs"
if ! ssh "$VPS" "cd $DIR && p=\$(docker compose config </dev/null | sed -n 's/^name: //p') && rc=0 && n=0 && \
  for s in site console demo; do \
    id=\$(docker ps -q --filter label=com.docker.compose.project=\$p --filter label=com.docker.compose.service=\$s \
      --filter label=com.docker.compose.oneoff=False </dev/null | head -n 1); \
    [ -n \"\$id\" ] || continue; n=\$((n + 1)); echo \"smoke no \$s\"; \
    docker exec -i $smoke_env \$id node - < .smoke-$RUN_ID.mjs || rc=1; \
  done; [ \$n -gt 0 ] || { echo 'FAIL  nenhum contêiner web (site, console ou demo) no ar para o smoke'; rc=1; }; exit \$rc"; then
  after_swap_failed "smoke test com falha"
fi

fi # apps

# ── confere: cada serviço trocado está na versão pedida ─────────────────────────────────────────────────────
# Digest e rótulo da imagem do contêiner, e o que o processo expõe. Serviço na versão errada: FAIL, e volta só ele. Com
# FORCE, confere todos os nossos, porque a lista pode estar vazia.
verify_args=()
to_verify=("${SWAPPED_GROUPS[@]:-}")
[ -z "$FORCE" ] || to_verify+=("${SERVICES[*]}")
declare -A VERIFIED=()
for group in "${to_verify[@]}"; do
  for s in $group; do
    name="${SVC_IMAGE[$s]:-}"
    [ -n "$name" ] && [ -z "${ONE_SHOT[$s]:-}" ] && [ -z "${VERIFIED[$s]:-}" ] || continue
    { [ "$s" != ingestor ] && [ "$s" != live ]; } || [ "$SCALE" != 0 ] || continue
    VERIFIED[$s]=1
    port=""
    if [ -n "$HAS_VERSION" ]; then
      case "$s" in
        api | webhooks | worker) port=8080 ;;
        site | console | demo) port=3000 ;;
        live | ingestor | agents) port=9464 ;;
      esac
    fi
    tag="${IMAGE_TAG_OF[$name]}"
    [ -z "$PRESPLIT" ] || tag=""
    verify_args+=("$s=$REG-$name:${IMAGE_TAG_OF[$name]}=$tag=$port")
  done
done
if [ "${#verify_args[@]}" -gt 0 ]; then
  echo "conferindo a versão de cada serviço"
  if verify_out="$(ssh "$VPS" "cd $DIR && COMPOSE_FILE=$CF bash -s -- ${verify_args[*]}" < "$HERE/deploy-verify.sh")"; then
    grep -v '^DIVERGENTE=' <<< "$verify_out"
  else
    rc=$?
    grep -v '^DIVERGENTE=' <<< "$verify_out" || true
    if [ "$rc" = 255 ]; then
      echo "FAIL  sem conexão com a VPS para conferir as versões; o deploy não foi conferido"
      exit 1
    fi
    divergent="$(sed -n 's/^DIVERGENTE=//p' <<< "$verify_out")"
    [ -n "$divergent" ] || divergent="(a conferência não terminou: código $rc)"
    kept=()
    for group in "${SWAPPED_GROUPS[@]:-}"; do
      hit=""
      for s in $group; do
        case " $divergent " in *" $s "*) hit=1 ;; esac
      done
      if [ -n "$hit" ]; then
        read -ra members <<< "$group"
        TOUCHED=("${members[@]}")
        rollback_group "${members[@]}"
        FAILED+=("$group")
      elif [ -n "$group" ]; then
        kept+=("$group")
      fi
    done
    SWAPPED_GROUPS=("${kept[@]:-}")
    # divergência fora da lista (FORCE) não tem o que voltar: fica o FAIL acima e o vermelho abaixo
    [ "${#FAILED[@]}" -gt 0 ] || FAILED+=("$divergent")
    [ "${#FAILED[@]}" -lt 2 ] || restore_previous "mais de um serviço na versão errada (${FAILED[*]})"
  fi
fi

if [ "${#FAILED[@]}" -gt 0 ]; then
  STAGE=restored
  mark_not_published
  echo "FAIL  deploy parcial da ${SHA:0:7}: ${FAILED[*]} na versão anterior; da ${SHA:0:7} no ar: ${SWAPPED_GROUPS[*]:-nada}"
  exit 1
fi
STAGE=finished

# ── lineup-render (perfil render, não sobe no deploy) ────────────────────────────────────────────────────────
# A tag é a versão do Playwright (a do compose.yml), não o SHA; o docker.yml a publica quando a pasta muda, com o hash
# da pasta no rótulo. Só baixa quando a VPS não tem essa versão da pasta. Nada aqui falha o deploy.
lr_pull() {
  [ "$PROJECT" = apps ] || return 0
  local tree version image have
  # LINEUP_RENDER=off no .env da VPS (#2700): o perfil render não está em uso, e a imagem ocupa ~3,6 GB
  if [ "$(ssh "$VPS" "sed -n 's/^LINEUP_RENDER=//p' $DIR/.env | tail -n 1")" = off ]; then
    echo "INFO  lineup-render: perfil render desligado (LINEUP_RENDER=off); imagem não baixada nem construída"
    return 0
  fi
  tree="$(git -C "$ROOT" rev-parse -q --verify "$SHA:infra/lineup-render")" || return 0
  version="$(git -C "$ROOT" show "$SHA:infra/lineup-render/package.json" |
    sed -n 's/^ *"playwright": *"\([0-9][0-9.]*\)".*/\1/p')"
  [ -n "$version" ] || {
    echo "WARN  lineup-render: versão do playwright não encontrada; imagem não conferida"
    return 0
  }
  image="$REG-lineup-render:$version"
  [ -z "$(ssh "$VPS" "docker images -q --filter label=$TREE_LABEL=$tree $image")" ] || return 0
  echo "lineup-render: baixando $image (a VPS não tem esta versão da pasta)"
  if ! ssh "$VPS" "DOCKER_CONFIG=$CFG timeout 15m docker pull -q $image >/dev/null"; then
    echo "WARN  lineup-render: pull de $image falhou; o perfil render segue com a imagem que já estiver na VPS"
    return 0
  fi
  have="$(ssh "$VPS" "docker image inspect -f '{{index .Config.Labels \"$TREE_LABEL\"}}' $image" 2>/dev/null)" || have=""
  [ "$have" = "$tree" ] || echo "WARN  lineup-render: $image no GHCR é de outra versão da pasta (${have:-sem rótulo}); o docker.yml publica quando a pasta muda"
}
lr_pull

# ── cópias do .env e dos compose: só a mais nova de cada tipo (#2300) ──────────────────────────────────────────────
prune_backups

# ── imagens de versões antigas: ficam a no ar e as DEPLOY_KEEP_IMAGES anteriores (padrão 1, a da volta) ───────────
ssh "$VPS" "cd $DIR && bash -s -- ${DEPLOY_KEEP_IMAGES:-1}" < "$HERE/prune-images.sh" ||
  echo "WARN  imagens antigas não foram podadas"

# para as notas de versão: o hash de cada imagem no ar e o que este deploy trocou
versions=""
for name in "${NAMES[@]}"; do versions+="$name=${IMAGE_TAG_OF[$name]} "; done
if [ "$PROJECT" = apps ]; then
  {
    echo "versions=${versions% }"
    echo "swapped=${SWAPPED_GROUPS[*]:-}"
    echo "result=deployed"
  } >> "${GITHUB_OUTPUT:-/dev/null}"
else
  echo "result=$PROJECT" >> "${GITHUB_OUTPUT:-/dev/null}"
fi
echo "PASS  ${SHA:0:7} no ar"
