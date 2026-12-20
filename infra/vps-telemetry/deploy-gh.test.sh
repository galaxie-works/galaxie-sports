#!/usr/bin/env bash
# Teste do deploy só do que mudou e da transição para três projetos (deploy-gh.sh, deploy-plan.sh, deploy-verify.sh,
# rolling-swap.sh, candidate.sh, maintenance.sh, migrar-para-tres-projetos.sh) contra o Docker de verdade, no CI (docker.yml ›
# valida stack). Os roteiros rodam inteiros, sem tirar nada: o ssh é falso (roda o comando aqui), o GHCR é um registry local
# e o repositório é um git de brinquedo com o layout do de verdade, o mesmo image-inputs.mjs e imagens mínimas, em que a
# entrada de cada imagem muda como na vida real. O que ele prova, com docker inspect .Created:
#
#   - a VPS num projeto só recusa o deploy; a transição mantém volumes, rede e os contêineres de apps; falha nela desfaz;
#     ela é idempotente e tem reverso
#   - merge só na demo troca só a demo (o live, o ingestor e o resto ficam); merge que só muda o compose de um serviço
#     troca só ele
#   - imagem do ingestor nova: o live (duas cópias) troca antes do ingestor e dos agents, cópia a cópia e a líder
#     primeiro, e volta junto com eles; a volta para uma versão sem o live (o ao vivo dentro do ingestor) o tira do ar
#   - falha num serviço volta só ele e fica registrada; o deploy seguinte tenta de novo
#   - serviço de uma execução só que termina com erro reprova o deploy
#   - falha em mais de um volta o projeto inteiro
#   - o contêiner avulso de um job manual longo (docker compose run) sobrevive à troca do ingestor e à volta do projeto
#   - serviço que expõe outra versão termina vermelho, com o nome dele, e volta só ele
#   - webhooks trocam lado a lado, e a manutenção forçada fica de fora do deploy
#   - o worker da fila troca no grupo do ingestor, depois dele e antes da API, lado a lado e drenando o antigo
#   - --project obs troca só o que é dele, e o deploy de apps não toca em obs nem em dados
#   - um SHA anterior aos três projetos continua publicável, sem subir um segundo Postgres no mesmo volume
#   - a demo vira site e console (issue #546): os dois sobem lado a lado, a demo sai depois, o candidato e o smoke rodam
#     nos dois; só a configuração do console muda → troca só ele; volta para um SHA com a demo e de novo para a frente
#   - DUMP_MODE=nas (docs/runbooks/replica-no-nas.md): com migration nova e sem recibo do dump do NAS, deixa o pedido,
#     espera e para sem tocar em nada; com o recibo, segue sem pg_dump na VPS; DUMP_MODE inválido é recusado
#
#   bash infra/vps-telemetry/deploy-gh.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
WORK="$(mktemp -d)"
REPO_T="$WORK/repo"
PROJECT_T=galaxie-deploy-test
VPS_D="$WORK/$PROJECT_T"
BUILD="$WORK/build"
BIN="$WORK/bin"
PORT="${TEST_REGISTRY_PORT:-15055}"
REGISTRY_CT="$PROJECT_T-registry"
P="localhost:$PORT/$PROJECT_T/gs"
NAMES=(api demo ingestor backup prometheus grafana)
APPS=(agents api console demo ingestor live maintenance migrate site tarefa webhooks worker)
DADOS=(backup postgres s3 s3-init valkey)
OBS=(grafana node-exporter prometheus)
ZERO=0000000000000000000000000000000000000000
fail=0

export SWAP_SETTLE_S=1 SWAP_STOP_GRACE_S=2 SWAP_HEALTH_TIMEOUT=25 CANDIDATE_TIMEOUT=25 DEPLOY_KEEP_IMAGES=3 SWAP_DRAIN_TIMEOUT=10
# a líder do live de faz de conta é a cópia onde a pergunta roda: parada uma, a outra responde (a liderança passou)
export SWAP_LEADER_CMD=hostname SWAP_LEADER_TIMEOUT=20
export OLD_PROJECT="$PROJECT_T" NETWORK_SUBNET="" MOVE_TIMEOUT=25

cleanup() {
  docker ps -aq --filter "label=com.docker.compose.project=$PROJECT_T" | xargs -r docker rm -f >/dev/null 2>&1 || true
  docker ps -aq --filter "label=com.docker.compose.project=$PROJECT_T-dados" | xargs -r docker rm -f >/dev/null 2>&1 || true
  docker ps -aq --filter "label=com.docker.compose.project=$PROJECT_T-obs" | xargs -r docker rm -f >/dev/null 2>&1 || true
  docker rm -f "$REGISTRY_CT" >/dev/null 2>&1 || true
  docker network ls -q --filter "name=$PROJECT_T" | xargs -r docker network rm >/dev/null 2>&1 || true
  docker volume ls -q --filter "name=$PROJECT_T" | xargs -r docker volume rm >/dev/null 2>&1 || true
  docker images --format '{{.Repository}}:{{.Tag}}' | grep -E "^($P-|$PROJECT_T)" | xargs -r docker rmi -f >/dev/null 2>&1 || true
  git -C "$REPO_T" worktree prune >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

mkdir -p "$BIN" "$BUILD" "$VPS_D" "$REPO_T"
git -C "$REPO_T" init -q

# ssh falso: engole as opções e o host e roda o comando aqui, com a mesma entrada
cat > "$BIN/ssh" <<'SH'
#!/usr/bin/env bash
while [ $# -gt 0 ]; do
  case "$1" in
    -o) shift 2 ;;
    -*) shift ;;
    *) break ;;
  esac
done
shift
# SSH fora do ar (#2418): com SSH_FALHAS=<arquivo com um número N>, as N próximas conexões dão timeout (exit 255)
if [ -n "${SSH_FALHAS:-}" ] && [ -s "$SSH_FALHAS" ]; then
  n=$(cat "$SSH_FALHAS")
  if [ "$n" -gt 0 ]; then
    echo $((n - 1)) > "$SSH_FALHAS"
    echo "ssh: connect to host vps-falsa port 22: Connection timed out" >&2
    exit 255
  fi
fi
# SSH que cai no meio do pull (#2807): com SSH_FALHAS_PULL=<arquivo com N>, os N próximos pulls dão exit 255
if [ -n "${SSH_FALHAS_PULL:-}" ] && [ -s "$SSH_FALHAS_PULL" ] && [[ "$*" == *" pull --policy missing"* ]]; then
  n=$(cat "$SSH_FALHAS_PULL")
  if [ "$n" -gt 0 ]; then
    echo $((n - 1)) > "$SSH_FALHAS_PULL"
    echo "client_loop: send disconnect: Broken pipe" >&2
    exit 255
  fi
fi
# SSH que cai num comando qualquer (#2807): SSH_FALHAS_EM=<arquivo com N> e SSH_FALHAS_CMD=<trecho do comando>
if [ -n "${SSH_FALHAS_EM:-}" ] && [ -s "$SSH_FALHAS_EM" ] && [[ "$*" == *"$SSH_FALHAS_CMD"* ]]; then
  n=$(cat "$SSH_FALHAS_EM")
  if [ "$n" -gt 0 ]; then
    echo $((n - 1)) > "$SSH_FALHAS_EM"
    echo "client_loop: send disconnect: Broken pipe" >&2
    exit 255
  fi
fi
# segredo gravado à mão no .env durante o deploy: antes da troca (GRAVA_NO_DEPLOY) e depois dela (GRAVA_POS_TROCA)
if [ -n "${GRAVA_NO_DEPLOY:-}" ] && [ -e "$VPS_DIR/.env.next" ] && ! grep -q '^NO_DEPLOY=' "$VPS_DIR/.env"; then
  echo "NO_DEPLOY=$GRAVA_NO_DEPLOY" >> "$VPS_DIR/.env"
fi
if [ -n "${GRAVA_POS_TROCA:-}" ] && grep -q "^DEPLOY_SHA=${SHA:-}\$" "$VPS_DIR/.env" && ! grep -q '^POS_TROCA=' "$VPS_DIR/.env"; then
  echo "POS_TROCA=$GRAVA_POS_TROCA" >> "$VPS_DIR/.env"
fi
exec bash -c "$*"
SH
chmod +x "$BIN/ssh"

# ── o repositório de brinquedo ───────────────────────────────────────────────────────────────────────────────
pkg() {
  mkdir -p "$REPO_T/$1"
  printf '{"name":"%s","version":"0.0.0"}\n' "$2" > "$REPO_T/$1/package.json"
}
pkg apps/api @galaxie/api
# o que diz ao deploy que os processos deste SHA expõem a versão
echo 'ENV GALAXIE_IMAGE_HASH=x' > "$REPO_T/apps/api/Dockerfile"
pkg apps/demo @galaxie/demo
pkg services/ingestor @galaxie/ingestor
pkg services/ai-agents @galaxie/ai-agents
printf "packages:\n  - 'apps/*'\n  - 'services/*'\n" > "$REPO_T/pnpm-workspace.yaml"
for f in .dockerignore .nvmrc package.json pnpm-lock.yaml tsconfig.base.json turbo.json; do echo x > "$REPO_T/$f"; done
mkdir -p "$REPO_T/config/broadcasters" "$REPO_T/config/broadcast-rights" "$REPO_T/config/catalog" "$REPO_T/config/geo" "$REPO_T/data/knowledge" "$REPO_T/infra/healthcheck" \
  "$REPO_T/infra/backup" "$REPO_T/infra/observability/prometheus" "$REPO_T/infra/observability/grafana" \
  "$REPO_T/infra/ops" "$REPO_T/infra/vps-telemetry" "$REPO_T/packages/db/drizzle/meta"
echo x | tee "$REPO_T/config/broadcasters/a" "$REPO_T/config/broadcast-rights/a" "$REPO_T/config/catalog/a" "$REPO_T/config/geo/a" "$REPO_T/config/ai-policy.yaml" \
  "$REPO_T/data/knowledge/a" \
  "$REPO_T/infra/healthcheck/selfheal.mjs" "$REPO_T/infra/healthcheck/selfheal.sh" "$REPO_T/infra/backup/a" "$REPO_T/infra/observability/prometheus/a" \
  "$REPO_T/infra/observability/grafana/a" >/dev/null
printf '{"entries":[{"idx":0}]}\n' | sed 's/{"idx"/\n{"idx"/' > "$REPO_T/packages/db/drizzle/meta/_journal.json"
cp "$REPO/infra/ops/image-inputs.mjs" "$REPO/infra/ops/image-hash.sh" "$REPO_T/infra/ops/"
for f in deploy-gh.sh deploy-plan.sh deploy-verify.sh maintenance.sh migrar-para-tres-projetos.sh rolling-swap.sh candidate.sh \
  pre-migrate-dump.sh nas-dump-check.sh prune-images.sh prune-backups.sh ensure-secrets.sh; do
  cp "$HERE/$f" "$REPO_T/infra/vps-telemetry/"
done
# pós-deploy e smoke de faz de conta. O node do contêiner é um sh: o smoke.mjs daqui é shell.
cat > "$REPO_T/infra/vps-telemetry/post-deploy.sh" <<'SH'
#!/usr/bin/env bash
echo "${1:-} ${GIT_SHA:-}" >> post-deploy.log
case "${1:-}" in all | sem-cache) ;; esac
SH
cat > "$REPO_T/infra/vps-telemetry/smoke.mjs" <<'SH'
if [ -f /smoke-falha ] && [ -z "$CANDIDATO" ]; then echo "FAIL  smoke"; exit 1; fi
echo "1 ok · 0 aviso(s) · 0 falha(s)"
SH
cat > "$REPO_T/infra/vps-telemetry/env.example" <<ENV
IMAGE_PREFIX=$P
TAG_API=$ZERO
TAG_DEMO=$ZERO
TAG_INGESTOR=$ZERO
TAG_BACKUP=$ZERO
TAG_PROMETHEUS=$ZERO
TAG_GRAFANA=$ZERO
DEPLOY_SHA=$ZERO
ENV

# os serviços de cada projeto, em pedaços: o compose de um projeto só (como antes) é a soma dos três
tools_service() { # nome volume-opcional
  printf '  %s:\n    image: %s-tools:1\n    pull_policy: never\n    restart: unless-stopped\n    stop_grace_period: 1s\n' "$1" "$PROJECT_T"
  [ -z "${2:-}" ] || printf '    volumes:\n      - %s:/data\n' "$2"
}
own_service() { # nome imagem TAG volume-opcional
  # shellcheck disable=SC2016 # a interpolação é do compose
  printf '  %s:\n    <<: *app\n    image: ${IMAGE_PREFIX:?}-%s:${%s:?}\n' "$1" "$2" "$3"
  [ -z "${4:-}" ] || printf '    volumes:\n      - %s:/data\n' "$4"
}
APP_ANCHOR='x-app: &app
  pull_policy: ${PULL_POLICY:-always}
  restart: unless-stopped
  stop_grace_period: 2s
'
services_dados() {
  tools_service postgres pgdata
  tools_service valkey valkeydata
  tools_service s3 s3data
  printf "  s3-init:\n    image: %s-tools:1\n    pull_policy: never\n    command: ['true']\n    restart: 'no'\n" "$PROJECT_T"
  own_service backup backup TAG_BACKUP backups
}
services_obs() {
  own_service prometheus prometheus TAG_PROMETHEUS promdata
  own_service grafana grafana TAG_GRAFANA grafanadata
  tools_service node-exporter promdata
}
services_apps() {
  cat <<YML
  maintenance:
    image: $PROJECT_T-tools:1
    pull_policy: missing
    restart: unless-stopped
    stop_grace_period: 1s
    labels:
      - traefik.prioridade=\${MAINTENANCE_PRIORITY:-1}
  tarefa:
    image: $PROJECT_T-tools:1
    pull_policy: never
    command: ['sh', '-c', 'exit 0']
    restart: 'no'
  migrate:
    <<: *app
    image: \${IMAGE_PREFIX:?}-api:\${TAG_API:?}
    command: ['true']
    restart: 'no'
  api: &api
    <<: *app
    image: \${IMAGE_PREFIX:?}-api:\${TAG_API:?}
  webhooks:
    <<: *app
    image: \${IMAGE_PREFIX:?}-api:\${TAG_API:?}
  live:
    <<: *app
    image: \${IMAGE_PREFIX:?}-ingestor:\${TAG_INGESTOR:?}
    environment:
      SCHEDULER_PROFILE: live
    deploy:
      replicas: 2
  ingestor:
    <<: *app
    image: \${IMAGE_PREFIX:?}-ingestor:\${TAG_INGESTOR:?}
  agents:
    <<: *app
    image: \${IMAGE_PREFIX:?}-ingestor:\${TAG_INGESTOR:?}
    environment:
      AGENTE: um
  # o worker da fila: no SIGTERM, o lote em andamento leva 3 s para fechar (a drenagem espera)
  worker:
    <<: *app
    image: \${IMAGE_PREFIX:?}-ingestor:\${TAG_INGESTOR:?}
    command: ['sh', '-c', "trap 'sleep 3; exit 0' TERM; while :; do sleep 1 & wait \$\$!; done"]
    stop_grace_period: 10s
  api-candidate:
    <<: *api
    profiles: [candidate]
    restart: 'no'
    environment:
      CANDIDATO: '1'
YML
  web_services
}
# o app web: a demo num serviço só (antes da issue #546) ou, com SPLIT=1, site e console da mesma imagem
SPLIT=""
web_services() {
  if [ -z "$SPLIT" ]; then
    cat <<YML
  demo: &demo
    <<: *app
    image: \${IMAGE_PREFIX:?}-demo:\${TAG_DEMO:?}
  demo-candidate:
    <<: *demo
    profiles: [candidate]
    restart: 'no'
    environment:
      CANDIDATO: '1'
YML
    return
  fi
  cat <<YML
  site: &site
    <<: *app
    image: \${IMAGE_PREFIX:?}-demo:\${TAG_DEMO:?}
    environment:
      APP_ROLE: site
  console: &console
    <<: *site
    environment:
      APP_ROLE: console
      PAPEL: um
  site-candidate:
    <<: *site
    profiles: [candidate]
    restart: 'no'
    environment:
      APP_ROLE: site
      CANDIDATO: '1'
  console-candidate:
    <<: *console
    profiles: [candidate]
    restart: 'no'
    environment:
      APP_ROLE: console
      CANDIDATO: '1'
YML
}
external_net() { printf 'networks:\n  default:\n    name: %s_default\n    external: true\n' "$PROJECT_T"; }
external_vol() {
  printf 'volumes:\n'
  for v in "$@"; do printf '  %s:\n    name: %s_%s\n    external: true\n' "$v" "$PROJECT_T" "$v"; done
}
write_split_composes() {
  {
    printf 'name: %s\n%sservices:\n' "$PROJECT_T" "$APP_ANCHOR"
    services_apps
    external_net
  } > "$1/compose.yml"
  {
    printf 'name: %s-dados\n%sservices:\n' "$PROJECT_T" "$APP_ANCHOR"
    services_dados
    external_net
    external_vol pgdata valkeydata s3data backups
  } > "$1/compose.dados.yml"
  {
    printf 'name: %s-obs\n%sservices:\n' "$PROJECT_T" "$APP_ANCHOR"
    services_obs
    external_net
    external_vol promdata grafanadata
  } > "$1/compose.obs.yml"
}

# ferramentas de faz de conta: psql responde a contagem de migrations; valkey-cli e o node do smoke são de mentira
mkdir -p "$BUILD/rootfs"
printf '#!/bin/sh\necho 1\n' > "$BUILD/rootfs/psql"
printf '#!/bin/sh\nexit 0\n' > "$BUILD/rootfs/valkey-cli"
# o node de mentira: com -e (a conferência da versão) responde o que a imagem expõe; com - (o smoke) é um sh
printf '#!/bin/sh\n[ "$1" = -e ] && exec cat /exposto\nexec sh -s\n' > "$BUILD/rootfs/node"
chmod +x "$BUILD/rootfs/"*

# Dockerfile das imagens: conteúdo = o hash da entrada, para digest mudar só quando a entrada muda. Marcadores na raiz
# do repositório (fora da entrada; o commit muda também a pasta do app) fazem a versão ruim: QUEBRA_<imagem> nunca fica
# healthy fora do candidato, SMOKE_FALHA_<imagem> reprova o smoke fora do candidato, MENTE_<imagem> expõe outra versão.
image_dockerfile() {
  cat <<DOCKER
FROM busybox:1.37
COPY rootfs/ /usr/local/bin/
LABEL works.galaxie.context-tree=$1
RUN echo "$1" > /version && echo "in-$1" > /exposto
$2
HEALTHCHECK --interval=1s --timeout=2s --retries=2 --start-period=0s CMD test ! -f /quebrada -o -n "\$CANDIDATO"
CMD ["sh", "-c", "trap 'exit 0' TERM; while :; do sleep 1 & wait \$!; done"]
DOCKER
}
printf 'FROM busybox:1.37\nCOPY rootfs/ /usr/local/bin/\nCMD ["sh", "-c", "trap '"'"'exit 0'"'"' TERM; while :; do sleep 1 & wait $!; done"]\n' > "$BUILD/Dockerfile.tools"
docker build -q -f "$BUILD/Dockerfile.tools" -t "$PROJECT_T-tools:1" "$BUILD" >/dev/null

docker run -d --name "$REGISTRY_CT" -p "127.0.0.1:$PORT:5000" registry:2 >/dev/null
for _ in $(seq 30); do
  curl -fsS -m 2 "http://127.0.0.1:$PORT/v2/" >/dev/null 2>&1 && break
  sleep 1
done

# ── publica o HEAD do repositório de brinquedo, como o docker.yml: entrada igual só ganha a tag do SHA ───────────────
commit() {
  git -C "$REPO_T" add -A
  git -C "$REPO_T" -c user.name=t -c user.email=t@t.invalid commit -q --allow-empty -m "$1"
  git -C "$REPO_T" rev-parse HEAD
}
hash_of() { bash "$REPO_T/infra/ops/image-hash.sh" "$1" 2>/dev/null; }
publish() {
  local sha name h extra
  sha="$(git -C "$REPO_T" rev-parse HEAD)"
  for name in "${NAMES[@]}"; do
    h="$(hash_of "$name")"
    if ! docker image inspect "$P-$name:in-$h" >/dev/null 2>&1; then
      extra=""
      [ ! -f "$REPO_T/QUEBRA_$name" ] || extra+=$'RUN touch /quebrada\n'
      [ ! -f "$REPO_T/SMOKE_FALHA_$name" ] || extra+=$'RUN touch /smoke-falha\n'
      [ ! -f "$REPO_T/MENTE_$name" ] || extra+=$'RUN echo in-velho > /exposto\n'
      image_dockerfile "$h" "$extra" | docker build -q -f - -t "$P-$name:in-$h" "$BUILD" >/dev/null
      docker push -q "$P-$name:in-$h" >/dev/null
    fi
    docker tag "$P-$name:in-$h" "$P-$name:$sha"
    docker push -q "$P-$name:$sha" >/dev/null
  done
}

LAST_OUT="$WORK/last.out"
LAST_RC=0
deploy() { # deploy <sha> [VAR=valor...]: o roteiro de verdade, do checkout atual do repositório de brinquedo
  local sha="$1"
  shift
  LAST_RC=0
  : > "$WORK/github_output"
  (cd "$REPO_T" && env PATH="$BIN:$PATH" SHA="$sha" VPS=vps-falsa VPS_DIR="$VPS_D" IMAGE_PREFIX="$P" \
    GITHUB_OUTPUT="$WORK/github_output" "$@" bash infra/vps-telemetry/deploy-gh.sh) > "$LAST_OUT" 2>&1 || LAST_RC=$?
  sed 's/^/      /' "$LAST_OUT"
  # nenhuma mensagem do roteiro (FAIL/WARN/PASS/INFO) pode expandir o alvo: o log do Actions é público e a var não é
  # mascarada; as linhas devem escrever `ssh "$VPS"` literal (#2226). O que o ssh falso imprime sozinho não conta.
  if grep -E '^(FAIL|WARN|PASS|INFO) ' "$LAST_OUT" | grep -q 'vps-falsa'; then
    echo "FAIL  mensagem do roteiro com o alvo SSH expandido:"; grep -E '^(FAIL|WARN|PASS|INFO) ' "$LAST_OUT" | grep 'vps-falsa' | sed 's/^/      /'; fail=1
  fi
}
migrar() { # migrar <passo>
  LAST_RC=0
  (cd "$VPS_D" && bash -s -- "$1" < "$REPO_T/infra/vps-telemetry/migrar-para-tres-projetos.sh") > "$LAST_OUT" 2>&1 || LAST_RC=$?
  sed 's/^/      /' "$LAST_OUT"
}
install_composes() {
  cp "$REPO_T/infra/vps-telemetry/compose.dados.yml" "$REPO_T/infra/vps-telemetry/compose.obs.yml" "$VPS_D/"
  cp "$REPO_T/infra/vps-telemetry/compose.yml" "$VPS_D/compose.yml.new"
}

project_of() { # o projeto de um serviço, depois da transição
  case " ${DADOS[*]} " in *" $1 "*)
    echo "$PROJECT_T-dados"
    return
    ;;
  esac
  case " ${OBS[*]} " in *" $1 "*)
    echo "$PROJECT_T-obs"
    return
    ;;
  esac
  echo "$PROJECT_T"
}
id_of() { docker ps -aq --filter "label=com.docker.compose.project=$(project_of "$1")" --filter "label=com.docker.compose.service=$1" | head -n 1; }
created() { # o .Created de cada serviço
  local svc
  local id
  for svc in "${APPS[@]}" "${DADOS[@]}" "${OBS[@]}"; do
    id="$(id_of "$svc")"
    if [ -n "$id" ]; then printf '%s %s\n' "$svc" "$(docker inspect -f '{{.Created}}' "$id")"; else printf '%s -\n' "$svc"; fi
  done
}
running() { docker ps -q --filter "label=com.docker.compose.project=$PROJECT_T" --filter "label=com.docker.compose.service=$1" | grep -c . || true; }
env_of() { sed -n "s/^$1=//p" "$VPS_D/.env" | tail -n 1; }
image_of() { docker exec "$(id_of "$1")" cat /version; } # o conteúdo de /version do contêiner no ar

ok() { echo "ok    $1"; }
bad() {
  echo "FAIL  $1"
  fail=1
}
expect_rc() { if [ "$LAST_RC" = "$1" ]; then ok "saída $1"; else bad "saída $LAST_RC, esperada $1"; fi; }
expect_log() { if grep -qE -- "$1" "$LAST_OUT"; then ok "log: $1"; else bad "faltou no log: $1"; fi; }
expect_eq() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1: '$2' ≠ '$3'"; fi; }
# compara o .Created de antes com o de agora: só os serviços dados podem ter mudado
expect_recreated() {
  local before="$1" after svc was now
  shift
  after="$(created)"
  for svc in "${APPS[@]}" "${DADOS[@]}" "${OBS[@]}"; do
    was="$(sed -n "s/^$svc //p" <<< "$before")"
    now="$(sed -n "s/^$svc //p" <<< "$after")"
    case " $* " in
      *" $svc "*) if [ "$was" != "$now" ]; then ok "$svc recriado"; else bad "$svc deveria ter sido recriado"; fi ;;
      *) if [ "$was" = "$now" ]; then ok "$svc intacto"; else bad "$svc foi recriado sem precisar ($was → $now)"; fi ;;
    esac
  done
}

# ── C0: a stack no ar num projeto só, como antes da transição ────────────────────────────────────────────────────────
echo "── C0: um projeto só"
{
  printf '%s' "$APP_ANCHOR"
  printf 'services:\n'
  services_dados
  services_obs
  services_apps
  printf 'volumes:\n  pgdata:\n  valkeydata:\n  s3data:\n  backups:\n  promdata:\n  grafanadata:\n'
} > "$REPO_T/infra/vps-telemetry/compose.yml"
C0="$(commit "c0")"
publish
cp "$REPO_T/infra/vps-telemetry/compose.yml" "$VPS_D/compose.yml"
{
  printf 'IMAGE_PREFIX=%s\nPULL_POLICY=missing\nOUTRA=mantida\nDEPLOY_SHA=%s\n' "$P" "$C0"
  for name in "${NAMES[@]}"; do printf 'TAG_%s=in-%s\n' "${name^^}" "$(hash_of "$name")"; done
} > "$VPS_D/.env"
(cd "$VPS_D" && docker compose up -d --quiet-pull </dev/null) >/dev/null 2>&1
for _ in $(seq 20); do
  [ -z "$(docker ps --filter "label=com.docker.compose.project=$PROJECT_T" --filter health=starting -q)" ] && break
  sleep 1
done
docker exec "$PROJECT_T-postgres-1" sh -c 'echo marca-do-banco > /data/marca'
docker exec "$PROJECT_T-prometheus-1" sh -c 'echo marca-do-prom > /data/marca'
net_id="$(docker network inspect -f '{{.Id}}' "${PROJECT_T}_default")"
apps_before=""
for svc in api demo webhooks ingestor agents maintenance; do apps_before+="$svc $(docker inspect -f '{{.Created}}' "$PROJECT_T-$svc-1")"$'\n'; done

echo "── C1: os três arquivos na main; a VPS num projeto só recusa o deploy, sem tocar em nada"
write_split_composes "$REPO_T/infra/vps-telemetry"
C1="$(commit "c1")"
publish
deploy "$C1"
expect_rc 1
expect_log '^FAIL  a VPS ainda está num projeto só'
expect_eq "DEPLOY_SHA não mudou" "$(env_of DEPLOY_SHA)" "$C0"
if grep -q postgres "$VPS_D/compose.yml"; then ok "compose.yml intacto"; else bad "compose.yml trocado"; fi

echo "── transição: falha num serviço desfaz só ele"
install_composes
good_dados="$(cat "$VPS_D/compose.dados.yml")"
sed -i "/^  postgres:/,/^  valkey:/ s|image: .*|image: $PROJECT_T-nao-existe:1|" "$VPS_D/compose.dados.yml"
migrar aplicar
expect_rc 1
expect_log '^FAIL  postgres não subiu'
expect_eq "Postgres antigo de volta" "$(docker inspect -f '{{.State.Running}}' "$PROJECT_T-postgres-1")" true
printf '%s\n' "$good_dados" > "$VPS_D/compose.dados.yml"

echo "── transição: aplica e confere"
migrar preparar
expect_rc 0
migrar aplicar
expect_rc 0
expect_log '^PASS  três projetos'
expect_log '^ok  postgres agora em'
expect_eq "marca do banco no volume de sempre" "$(docker exec "$(id_of postgres)" cat /data/marca)" marca-do-banco
expect_eq "marca do Prometheus no volume de sempre" "$(docker exec "$(id_of prometheus)" cat /data/marca)" marca-do-prom
expect_eq "a mesma rede" "$(docker network inspect -f '{{.Id}}' "${PROJECT_T}_default")" "$net_id"
if docker network inspect -f '{{range .Containers}}{{.Name}} {{end}}' "${PROJECT_T}_default" | grep -q "$PROJECT_T-dados-postgres-1"; then ok "Postgres novo na rede"; else bad "Postgres novo fora da rede"; fi
apps_after=""
for svc in api demo webhooks ingestor agents maintenance; do apps_after+="$svc $(docker inspect -f '{{.Created}}' "$PROJECT_T-$svc-1")"$'\n'; done
expect_eq "apps não foram recriados" "$apps_after" "$apps_before"
expect_eq "Postgres antigo parado" "$(docker inspect -f '{{.State.Running}}' "$PROJECT_T-postgres-1")" false
expect_eq "um Postgres rodando" "$(docker ps -q --filter "volume=${PROJECT_T}_pgdata" | grep -c .)" 1

echo "── transição: repetir não faz nada"
before="$(created)"
migrar aplicar
expect_rc 0
expect_log '^postgres: já em'
expect_recreated "$before"

echo "── transição: reverso, e de novo para a frente"
migrar reverter
expect_rc 0
expect_eq "Postgres antigo de volta" "$(docker inspect -f '{{.State.Running}}' "$PROJECT_T-postgres-1")" true
expect_eq "um Postgres rodando" "$(docker ps -q --filter "volume=${PROJECT_T}_pgdata" | grep -c .)" 1
expect_eq "marca no antigo" "$(docker exec "$PROJECT_T-postgres-1" cat /data/marca)" marca-do-banco
if grep -q postgres "$VPS_D/compose.yml"; then ok "compose.yml antigo de volta"; else bad "compose.yml não voltou"; fi
deploy "$C1"
expect_rc 1
expect_log '^FAIL  a VPS ainda está num projeto só'
install_composes
migrar aplicar
expect_rc 0

echo "── o primeiro deploy depois da transição não recria nada"
before="$(created)"
deploy "$C1"
expect_rc 0
expect_log '^plano:.*demo: igual, fica'
expect_log '^SKIP  nada a publicar'
expect_recreated "$before"
expect_eq "DEPLOY_SHA gravado" "$(env_of DEPLOY_SHA)" "$C1"
expect_eq "o resto do .env ficou" "$(env_of OUTRA)" "mantida"
expect_eq "backup do .env" "$(sed -n 's/^DEPLOY_SHA=//p' "$VPS_D/.env.bak-${C0:0:7}")" "$C0"
expect_eq "resultado skip" "$(grep '^result=' "$WORK/github_output")" "result=skip"
migrar limpar
expect_rc 0
expect_eq "contêineres antigos saíram" "$(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT_T" --filter label=com.docker.compose.service=postgres | grep -c . || true)" 0

echo "── mesmo SHA sem force: pula; com ON_SKIP=fail, vermelho"
deploy "$C1"
expect_rc 0
expect_log '^SKIP  .* já está no ar'
deploy "$C1" ON_SKIP=fail
expect_rc 1

echo "── C2: merge só na demo troca só a demo"
echo y >> "$REPO_T/apps/demo/x"
C2="$(commit "c2")"
publish
before="$(created)"
api_tag="$(env_of TAG_API)"
: > "$VPS_D/post-deploy.log"
# #2300 e #2700: backups velhos do deploy, do projeto obs e um feito à mão; e o perfil render desligado
touch -d @1700000000 "$VPS_D/.env.bak-aaaaaaa" "$VPS_D/compose.yml.bak-aaaaaaa" "$VPS_D/.env.bak-obs-aaaaaaa"
touch -d @1700000060 "$VPS_D/.env.bak-obs-bbbbbbb"
touch -d @1700000000 "$VPS_D/.env.bak-a-mao"
echo LINEUP_RENDER=off >> "$VPS_D/.env"
deploy "$C2" GRAVA_NO_DEPLOY=mantida
expect_rc 0
expect_eq "o que foi gravado no .env durante o deploy fica" "$(env_of NO_DEPLOY)" "mantida"
expect_eq "backups do .env: o do deploy anterior de cada projeto e o feito à mão" "$(cd "$VPS_D" && ls -d .env.bak-* | sort | xargs)" \
  "$(printf '%s\n' .env.bak-a-mao ".env.bak-${C1:0:7}" .env.bak-obs-bbbbbbb | sort | xargs)"
expect_eq "backup do compose: só o do deploy anterior" "$(cd "$VPS_D" && ls -d compose.yml.bak-* | paste -sd ' ')" "compose.yml.bak-${C1:0:7}"
expect_eq "as tags da cópia apagada ficam" "$(ls "$VPS_D/.tags.bak-aaaaaaa")" "$VPS_D/.tags.bak-aaaaaaa"
expect_log '^INFO  lineup-render: perfil render desligado'
rm -f "$VPS_D"/.tags.bak-* "$VPS_D/.env.bak-a-mao" "$VPS_D/.env.bak-obs-bbbbbbb"
sed -i '/^LINEUP_RENDER=/d' "$VPS_D/.env"
expect_log '^plano:.*demo: troca \(in-[0-9a-f]+ → in-[0-9a-f]+\)'
expect_log '^plano:.*ingestor: igual, fica'
expect_log '^plano:.*live: igual, fica'
expect_log '^plano:.*api: igual, fica'
expect_log '^plano:.*migrate: igual, fica'
expect_log '^candidato aprovado'
expect_log '^PASS  '
expect_recreated "$before" demo
expect_eq "TAG_DEMO nova" "$(env_of TAG_DEMO)" "in-$(hash_of demo)"
expect_eq "TAG_API igual" "$(env_of TAG_API)" "$api_tag"
expect_eq "um contêiner da demo" "$(docker ps -q --filter "label=com.docker.compose.project=$PROJECT_T" --filter label=com.docker.compose.service=demo | grep -c .)" 1
expect_eq "demo nova no ar" "$(image_of demo)" "$(hash_of demo)"
expect_eq "pós-deploy sem limpar o cache" "$(cat "$VPS_D/post-deploy.log")" "sem-cache $C2"
expect_eq "resultado deployed" "$(grep '^result=' "$WORK/github_output")" "result=deployed"
expect_log '^ok  demo na versão in-'
expect_eq "só a demo na lista das notas" "$(grep '^swapped=' "$WORK/github_output")" "swapped=demo"
if grep -q "^versions=.*demo=in-$(hash_of demo)" "$WORK/github_output"; then ok "hash nas notas"; else bad "hash fora das notas"; fi
expect_eq "sem candidato no ar" "$(cd "$VPS_D" && docker compose --profile candidate ps -aq api-candidate demo-candidate </dev/null | grep -c . || true)" 0

echo "── C3: só o compose do agents muda: troca só ele (configuração, mesma imagem)"
sed -i 's/AGENTE: um/AGENTE: dois/' "$REPO_T/infra/vps-telemetry/compose.yml"
C3="$(commit "c3")"
publish
before="$(created)"
: > "$VPS_D/post-deploy.log"
deploy "$C3"
expect_rc 0
expect_log '^plano:.*agents: troca \(config mudou\)'
expect_recreated "$before" agents
expect_eq "agents com a configuração nova" "$(docker exec "$(id_of agents)" printenv AGENTE)" dois
expect_eq "agents mexe no cache" "$(cat "$VPS_D/post-deploy.log")" "all $C3"

echo "── serviço de uma execução muda e termina com erro: o deploy reprova; volta a configuração anterior"
sed -i "s/'exit 0'/'exit 3'/" "$REPO_T/infra/vps-telemetry/compose.yml"
C3B="$(commit "c3b")"
publish
before="$(created)"
deploy "$C3B"
expect_rc 1
expect_log '^plano:.*tarefa: troca \(config mudou\)'
expect_log '^FAIL  tarefa terminou com código 3'
expect_log '^FAIL  deploy parcial .*tarefa na versão anterior'
expect_eq "DEPLOY_SHA é o anterior" "$(env_of DEPLOY_SHA)" "$C3"
expect_recreated "$before" tarefa
sed -i "s/'exit 3'/'exit 0'/" "$REPO_T/infra/vps-telemetry/compose.yml"
C3="$(commit "c3c")"
publish
deploy "$C3"
expect_rc 0

echo "── C4: API boa e demo que passa no candidato e não sobe: a API fica nova, a demo volta"
echo y >> "$REPO_T/apps/api/x"
echo y >> "$REPO_T/apps/demo/x"
touch "$REPO_T/QUEBRA_demo"
C4="$(commit "c4")"
publish
before="$(created)"
demo_old="$(env_of TAG_DEMO)"
demo_old_ver="$(image_of demo)"
deploy "$C4"
expect_rc 1
expect_log '^FAIL  demo: a troca falhou'
expect_log '^FAIL  demo: de volta na versão anterior'
expect_log '^FAIL  deploy parcial .*demo na versão anterior'
expect_recreated "$before" api webhooks migrate
expect_log 'ok  webhooks trocado sem manutenção'
expect_eq "API nova no ar" "$(image_of api)" "$(hash_of api)"
expect_eq "demo anterior no ar" "$(image_of demo)" "$demo_old_ver"
expect_eq "TAG_DEMO voltou" "$(env_of TAG_DEMO)" "$demo_old"
expect_eq "TAG_API nova" "$(env_of TAG_API)" "in-$(hash_of api)"
expect_eq "DEPLOY_SHA não é o da falha" "$(env_of DEPLOY_SHA)" "$C3"
expect_eq "sem resultado (nada de notas de versão)" "$(cat "$WORK/github_output")" ""

echo "── C5: a correção: o deploy seguinte troca só a demo"
rm "$REPO_T/QUEBRA_demo"
echo z >> "$REPO_T/apps/demo/x"
C5="$(commit "c5")"
publish
before="$(created)"
deploy "$C5"
expect_rc 0
expect_recreated "$before" demo
expect_eq "DEPLOY_SHA gravado" "$(env_of DEPLOY_SHA)" "$C5"

echo "── C5W: ingestor e API mudam: o worker troca depois do ingestor e antes da API, drenando o antigo"
echo x >> "$REPO_T/services/ingestor/x"
echo x >> "$REPO_T/apps/api/x"
C5W="$(commit "c5w")"
publish
before="$(created)"
worker_old="$(id_of worker)"
deploy "$C5W"
expect_rc 0
expect_log '^plano:.*worker: troca \(in-[0-9a-f]+ → in-[0-9a-f]+\)'
expect_log '^trocando: live ingestor agents worker$'
expect_log '^worker: drenando 1 contêiner\(es\) antigo\(s\)'
expect_log "^ok  worker: ${worker_old:0:12} drenado em [3-9] s \\(saída 0\\)"
expect_log '^ok  worker trocado sem manutenção'
expect_log '^ok  worker na versão in-'
line_of() { grep -nE -- "$1" "$LAST_OUT" | head -n 1 | cut -d: -f1; }
if [ "$(line_of '^ok  worker trocado')" -lt "$(line_of '^trocando: api webhooks')" ]; then
  ok "worker troca antes da API"
else
  bad "worker trocou depois da API"
fi
expect_recreated "$before" live ingestor agents worker api webhooks migrate
expect_eq "worker novo no ar" "$(image_of worker)" "$(hash_of ingestor)"
expect_eq "um contêiner do worker" "$(docker ps -q --filter "label=com.docker.compose.project=$PROJECT_T" --filter label=com.docker.compose.service=worker | grep -c .)" 1
expect_eq "worker antigo removido" "$(docker ps -aq --filter "id=$worker_old" | grep -c . || true)" 0

echo "── C6: ingestor que não sobe: o live, que troca primeiro, falha; voltam live, ingestor e agents"
echo y >> "$REPO_T/services/ingestor/x"
touch "$REPO_T/QUEBRA_ingestor"
C6="$(commit "c6")"
publish
before="$(created)"
ing_old="$(env_of TAG_INGESTOR)"
ing_old_ver="$(image_of ingestor)"
deploy "$C6"
expect_rc 1
expect_log '^trocando: live ingestor agents worker'
expect_log '^FAIL  live ingestor agents worker: a troca falhou'
expect_eq "TAG_INGESTOR voltou" "$(env_of TAG_INGESTOR)" "$ing_old"
expect_eq "live anterior no ar" "$(image_of live)" "$ing_old_ver"
expect_eq "ingestor anterior no ar" "$(image_of ingestor)" "$ing_old_ver"
expect_eq "agents anterior no ar" "$(image_of agents)" "$ing_old_ver"
expect_eq "worker anterior no ar (nem chegou a trocar)" "$(image_of worker)" "$ing_old_ver"
after="$(created)"
for svc in api webhooks demo; do
  expect_eq "$svc intacto" "$(sed -n "s/^$svc //p" <<< "$after")" "$(sed -n "s/^$svc //p" <<< "$before")"
done

echo "── C7: ingestor e demo quebrados: mais de um falhou, volta o projeto inteiro"
rm "$REPO_T/QUEBRA_ingestor"
echo z >> "$REPO_T/services/ingestor/x"
C7_BASE="$(commit "c7-base")"
publish
# job manual longo como contêiner avulso (docs/runbooks/on-call.md): é do serviço ingestor, mas não é o contêiner do
# serviço, e o deploy não pode recriá-lo nem matá-lo
(cd "$VPS_D" && docker compose run -d --no-deps --name "$PROJECT_T-avulso" ingestor </dev/null >/dev/null)
avulso="true $(docker inspect -f '{{.Created}}' "$PROJECT_T-avulso")"
deploy "$C7_BASE"
expect_rc 0
expect_eq "contêiner avulso intacto na troca do ingestor" \
  "$(docker inspect -f '{{.State.Running}} {{.Created}}' "$PROJECT_T-avulso")" "$avulso"
env_before="$(cat "$VPS_D/.env")"
echo w >> "$REPO_T/services/ingestor/x"
echo w >> "$REPO_T/apps/demo/x"
touch "$REPO_T/QUEBRA_ingestor" "$REPO_T/QUEBRA_demo"
C7="$(commit "c7")"
publish
deploy "$C7" GRAVA_POS_TROCA=mantida
expect_rc 1
expect_log 'a troca falhou em mais de um serviço'
expect_log '^FAIL  deploy desfeito'
expect_eq "o que foi gravado depois da troca sobrevive à volta" "$(env_of POS_TROCA)" "mantida"
expect_eq ".env de antes" "$(grep -v '^POS_TROCA=' "$VPS_D/.env")" "$env_before"
expect_eq "um Postgres rodando" "$(docker ps -q --filter "volume=${PROJECT_T}_pgdata" | grep -c .)" 1
expect_eq "contêiner avulso intacto na volta do projeto" \
  "$(docker inspect -f '{{.State.Running}} {{.Created}}' "$PROJECT_T-avulso")" "$avulso"
# id_of olha todos os contêineres do serviço: o avulso sai antes dos próximos cenários
docker rm -f "$PROJECT_T-avulso" >/dev/null
rm "$REPO_T/QUEBRA_ingestor" "$REPO_T/QUEBRA_demo"
echo v >> "$REPO_T/services/ingestor/x"
echo v >> "$REPO_T/apps/demo/x"
C8="$(commit "c8")"
publish
before="$(created)"
deploy "$C8"
expect_rc 0
expect_log '^plano:.*live: troca \(in-[0-9a-f]+ → in-[0-9a-f]+\)'
expect_log '^trocando: live ingestor agents'
expect_log '^live: 2 cópia\(s\); líder [0-9a-f]+ \(troca primeiro\)'
expect_log '^ok  live: liderança passou de '
expect_log '^ok  live trocado cópia a cópia \(2 no ar\)'
expect_log '^ok  live na versão in-'
expect_eq "duas cópias do live" "$(docker ps -q --filter "label=com.docker.compose.project=$PROJECT_T" --filter label=com.docker.compose.service=live | grep -c .)" 2
expect_recreated "$before" live ingestor agents worker demo
expect_eq "live novo no ar" "$(image_of live)" "$(hash_of ingestor)"
# o live sobe (e fica healthy) antes de o ingestor da versão nova, que não roda mais o ao vivo, ser recriado
nanos() { date -d "$(docker inspect -f '{{.Created}}' "$(id_of "$1")")" +%s%N; }
if [ "$(nanos live)" -lt "$(nanos ingestor)" ] && [ "$(nanos live)" -lt "$(nanos agents)" ]; then
  ok "live trocado antes de ingestor e agents"
else
  bad "live não foi trocado antes de ingestor e agents"
fi

echo "── volta para uma versão sem o serviço live: o ingestor dela roda o ao vivo, e o live que sobrou sai"
cp "$REPO_T/infra/vps-telemetry/compose.yml" "$WORK/compose-com-live.yml"
sed -i '/^  live:$/,/^  ingestor:$/{/^  ingestor:$/!d}' "$REPO_T/infra/vps-telemetry/compose.yml"
echo s >> "$REPO_T/services/ingestor/x"
C_SL="$(commit "sem live")"
publish
deploy "$C_SL"
expect_rc 0
expect_log '^live: removido'
expect_eq "nenhum live no ar" "$(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT_T" --filter label=com.docker.compose.service=live | grep -c . || true)" 0
expect_eq "ingestor da versão sem live" "$(image_of ingestor)" "$(hash_of ingestor)"
cp "$WORK/compose-com-live.yml" "$REPO_T/infra/vps-telemetry/compose.yml"
echo r >> "$REPO_T/services/ingestor/x"
C_CL="$(commit "com live de novo")"
publish
deploy "$C_CL"
expect_rc 0
expect_log '^plano:.*live: troca \(novo\)'
expect_eq "live de volta" "$(image_of live)" "$(hash_of ingestor)"

echo "── smoke vermelho com um grupo trocado: volta só ele"
echo u >> "$REPO_T/apps/demo/x"
touch "$REPO_T/SMOKE_FALHA_demo"
C9="$(commit "c9")"
publish
demo_old="$(env_of TAG_DEMO)"
deploy "$C9"
expect_rc 1
expect_log '^FAIL  deploy da .*: smoke test com falha'
expect_eq "TAG_DEMO voltou" "$(env_of TAG_DEMO)" "$demo_old"
expect_eq "DEPLOY_SHA é o anterior" "$(env_of DEPLOY_SHA)" "$C_CL"
rm "$REPO_T/SMOKE_FALHA_demo"
echo t >> "$REPO_T/apps/demo/x"
C10="$(commit "c10")"
publish
deploy "$C10"
expect_rc 0

echo "── demo no ar expondo outra versão: vermelho, com o nome dela, e volta só ela"
echo s >> "$REPO_T/apps/demo/x"
touch "$REPO_T/MENTE_demo"
C_M="$(commit "mente")"
publish
demo_old="$(env_of TAG_DEMO)"
before="$(created)"
deploy "$C_M"
expect_rc 1
expect_log '^FAIL  demo: expõe in-velho em /api/version'
expect_log '^FAIL  deploy parcial .*demo na versão anterior'
expect_eq "TAG_DEMO voltou" "$(env_of TAG_DEMO)" "$demo_old"
expect_eq "DEPLOY_SHA é o anterior" "$(env_of DEPLOY_SHA)" "$C10"
after="$(created)"
for svc in api webhooks ingestor agents; do
  expect_eq "$svc intacto" "$(sed -n "s/^$svc //p" <<< "$after")" "$(sed -n "s/^$svc //p" <<< "$before")"
done
rm "$REPO_T/MENTE_demo"
echo r >> "$REPO_T/apps/demo/x"
C_OK="$(commit "conserta")"
publish
deploy "$C_OK"
expect_rc 0

echo "── manutenção forçada: só ela muda, um deploy no meio a mantém, e o down volta"
before="$(created)"
(cd "$VPS_D" && bash -s -- up < "$REPO_T/infra/vps-telemetry/maintenance.sh") >/dev/null 2>&1
expect_recreated "$before" maintenance
expect_eq "prioridade no .env" "$(env_of MAINTENANCE_PRIORITY)" 10000
maint_label() { docker inspect -f '{{index .Config.Labels "traefik.prioridade"}}' "$(id_of maintenance)"; }
expect_eq "prioridade no contêiner" "$(maint_label)" 10000
echo q >> "$REPO_T/apps/demo/x"
C_MA="$(commit "durante a manutenção")"
publish
deploy "$C_MA"
expect_rc 0
expect_log '^plano:.*maintenance: igual, fica'
expect_eq "segue forçada" "$(maint_label)" 10000
(cd "$VPS_D" && bash -s -- down < "$REPO_T/infra/vps-telemetry/maintenance.sh") >/dev/null 2>&1
expect_eq "de volta" "$(maint_label)" 1

echo "── obs: mudança no Prometheus não entra no deploy de apps; --project obs troca só ele"
echo y >> "$REPO_T/infra/observability/prometheus/a"
C_O="$(commit "obs")"
publish
before="$(created)"
prom_old="$(env_of TAG_PROMETHEUS)"
deploy "$C_O"
expect_rc 0
expect_log '^SKIP  nada a publicar'
expect_recreated "$before"
expect_eq "TAG_PROMETHEUS igual" "$(env_of TAG_PROMETHEUS)" "$prom_old"
deploy "$C_O" PROJECT=obs
expect_rc 0
expect_log '^plano:.*prometheus: troca'
expect_log '^plano:.*grafana: igual, fica'
expect_recreated "$before" prometheus
expect_eq "TAG_PROMETHEUS nova" "$(env_of TAG_PROMETHEUS)" "in-$(hash_of prometheus)"
expect_eq "DEPLOY_SHA_OBS gravado" "$(env_of DEPLOY_SHA_OBS)" "$C_O"
expect_eq "DEPLOY_SHA de apps igual" "$(env_of DEPLOY_SHA)" "$C_O"
expect_eq "sem notas de versão" "$(grep '^result=' "$WORK/github_output")" "result=obs"
expect_eq "as tags de apps ficaram" "$(env_of TAG_DEMO)" "in-$(hash_of demo)"
expect_eq "marca do Prometheus no volume" "$(docker exec "$(id_of prometheus)" cat /data/marca)" marca-do-prom

echo "── dados só por runbook: o roteiro recusa"
deploy "$C_O" PROJECT=dados
expect_rc 1
expect_log "^FAIL  projeto 'dados' não se publica por aqui"

echo "── volta para um SHA anterior aos três projetos (force), sem subir outro Postgres, e de lá para a frente"
git -C "$REPO_T" worktree add -q --detach "$WORK/alvo" "$C0"
deploy "$C0" FORCE=1 TARGET_DIR="$WORK/alvo"
expect_rc 0
expect_log '^PASS  '
expect_eq "TAG_DEMO é o SHA" "$(env_of TAG_DEMO)" "$C0"
expect_eq "TAG_PROMETHEUS não é deste projeto" "$(env_of TAG_PROMETHEUS)" "in-$(hash_of prometheus)"
if grep -q postgres "$VPS_D/compose.yml"; then bad "o compose com dados voltou para a VPS"; else ok "compose de apps segue na VPS"; fi
expect_eq "um Postgres rodando" "$(docker ps -q --filter "volume=${PROJECT_T}_pgdata" | grep -c .)" 1
expect_eq "demo da C0 no ar" "$(image_of demo)" "$(bash "$WORK/alvo/infra/ops/image-hash.sh" demo 2>/dev/null)"
C11="$(commit "c11")"
publish
deploy "$C11"
expect_rc 0
expect_eq "TAG_DEMO de novo" "$(env_of TAG_DEMO)" "in-$(hash_of demo)"
expect_eq "demo da frente no ar" "$(image_of demo)" "$(hash_of demo)"

echo "── C12: a demo vira site e console (#546): os dois sobem, a demo sai depois deles"
SPLIT=1
write_split_composes "$REPO_T/infra/vps-telemetry"
# o compose regravado volta ao AGENTE da C3; só a divisão muda
sed -i 's/AGENTE: um/AGENTE: dois/' "$REPO_T/infra/vps-telemetry/compose.yml"
C12="$(commit "c12: site e console")"
publish
before="$(created)"
deploy "$C12"
expect_rc 0
expect_log '^plano:.*site: troca \(novo\)'
expect_log '^plano:.*console: troca \(novo\)'
expect_log '^plano:.*demo: sai \(fora do compose novo; imagem demo\)'
expect_log '^candidato healthy: api-candidate site-candidate console-candidate'
expect_log '^smoke no site-candidate'
expect_log '^smoke no console-candidate'
expect_log '^ok  site no ar'
expect_log '^ok  console no ar'
expect_log '^ok  demo saiu'
expect_log '^smoke no site$'
expect_log '^smoke no console$'
expect_log '^ok  site na versão in-'
expect_log '^ok  console na versão in-'
expect_recreated "$before" demo site console
expect_eq "nenhum contêiner da demo" "$(running demo)" 0
expect_eq "um site" "$(running site)" 1
expect_eq "um console" "$(running console)" 1
expect_eq "site na imagem da demo" "$(image_of site)" "$(hash_of demo)"
expect_eq "console no papel dele" "$(docker exec "$(id_of console)" printenv APP_ROLE)" console
expect_eq "notas: site e console" "$(grep '^swapped=' "$WORK/github_output")" "swapped=site console"
expect_eq "sem candidato no ar" "$(running site-candidate)$(running console-candidate)$(running api-candidate)" 000

echo "── C13: só a configuração do console muda: troca só o console, o site fica"
sed -i 's/PAPEL: um/PAPEL: dois/' "$REPO_T/infra/vps-telemetry/compose.yml"
C13="$(commit "c13: console")"
publish
before="$(created)"
deploy "$C13"
expect_rc 0
expect_log '^plano:.*console: troca \(config mudou\)'
expect_log '^plano:.*site: igual, fica'
expect_log 'ok  console trocado sem manutenção'
expect_recreated "$before" console
expect_eq "console com a configuração nova" "$(docker exec "$(id_of console)" printenv PAPEL)" dois
expect_eq "notas: só o console" "$(grep '^swapped=' "$WORK/github_output")" "swapped=console"

echo "── volta para a C11 (a demo, antes da divisão): a demo sobe e site e console saem depois dela"
git -C "$REPO_T" worktree add -q --detach "$WORK/alvo-c11" "$C11"
before="$(created)"
deploy "$C11" FORCE=1 TARGET_DIR="$WORK/alvo-c11"
expect_rc 0
expect_log '^plano:.*demo: troca \(novo\)'
expect_log '^plano:.*site: sai'
expect_log '^plano:.*console: sai'
expect_log '^ok  site saiu'
expect_log '^ok  console saiu'
expect_log '^smoke no demo$'
expect_eq "demo no ar" "$(running demo)" 1
expect_eq "nenhum site" "$(running site)" 0
expect_eq "nenhum console" "$(running console)" 0

echo "── e de novo para a frente"
deploy "$C13"
expect_rc 0
expect_log '^ok  demo saiu'
expect_eq "nenhum contêiner da demo" "$(running demo)" 0
expect_eq "site e console no ar" "$(running site)$(running console)" 11

echo "── demo que ficou no ar (a retirada falhou antes): o deploy seguinte a tira, mesmo sem nada a trocar"
(cd "$VPS_D" && docker compose -f "compose.yml.bak-${C11:0:7}" --env-file ".env.bak-${C11:0:7}" \
  up -d --no-deps --quiet-pull demo </dev/null) >/dev/null 2>&1
expect_eq "demo de volta, órfã" "$(running demo)" 1
before="$(created)"
C14="$(commit "c14: nada muda")"
publish
deploy "$C14"
expect_rc 0
expect_log '^plano:.*demo: sai'
expect_log '^ok  demo saiu'
expect_log '^SKIP  nada a publicar'
expect_eq "nenhum contêiner da demo" "$(running demo)" 0
expect_recreated "$before" demo

echo "── DUMP_MODE=nas: migration nova e nenhuma prova de backup: para antes de tocar em qualquer coisa"
printf '{"entries":[{"idx":0},{"idx":1}]}\n' | sed 's/{"idx"/\n{"idx"/g' > "$REPO_T/packages/db/drizzle/meta/_journal.json"
echo n >> "$REPO_T/apps/api/x"
C15="$(commit "c15: migration nova")"
publish
before="$(created)"
# o volume de backups da VPS de faz de conta (o nas-dump-check.sh lê NAS_BACKUPS_DIR; o ssh falso roda aqui, com este
# ambiente); sem recibo ele deixa o pedido ao NAS e espera: aqui, 2 s (o NAS de faz de conta nunca responde)
export NAS_BACKUPS_DIR="$WORK/backups-nas" NAS_DUMP_WAIT_S=2 NAS_DUMP_POLL_S=1
mkdir -p "$NAS_BACKUPS_DIR"
deploy "$C15" DUMP_MODE=nas
expect_rc 1
expect_log 'Pedido de dump deixado para o NAS \(rótulo gha-'
expect_log '^FAIL  o NAS não atendeu o pedido de dump em'
expect_log '^FAIL  sem prova de backup para o migrate \(DUMP_MODE=nas\)'
expect_eq "pedido retirado" "$(find "$NAS_BACKUPS_DIR" -mindepth 1 | wc -l | tr -d ' ')" 0
expect_eq "DEPLOY_SHA não mudou" "$(env_of DEPLOY_SHA)" "$C14"
expect_recreated "$before"

echo "── DUMP_MODE=nas: o recibo do dump feito no NAS é a prova; o deploy segue com o migrate"
printf '%s 4500000000 galaxie_sports_20260101T033000Z.dump\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$NAS_BACKUPS_DIR/.nas_last_dump"
deploy "$C15" DUMP_MODE=nas
expect_rc 0
expect_log '^prova de backup antes do migrate \(DUMP_MODE=nas\): galaxie_sports_20260101T033000Z.dump \(NAS, há 0 min, 4291 MB'
expect_log '^migrate da .* \(1 migration\(s\) nova\(s\)\)'
expect_log '^PASS  '
expect_eq "DEPLOY_SHA gravado" "$(env_of DEPLOY_SHA)" "$C15"
unset NAS_BACKUPS_DIR NAS_DUMP_WAIT_S NAS_DUMP_POLL_S

echo "── DUMP_MODE inválido é recusado antes de tocar na VPS"
before="$(created)"
deploy "$C15" DUMP_MODE=fita FORCE=1
expect_rc 1
expect_log "^FAIL  DUMP_MODE='fita' inválido"
expect_recreated "$before"

echo "── SSH da VPS fora do ar: tenta de novo com espera e só desiste depois de SSH_TRIES (#2418)"
echo 2 > "$WORK/ssh-falhas"
printf 'fl=1\nip=203.0.113.7\nts=1\n' > "$WORK/trace"
deploy "$C15" FORCE=1 SKIP_PRE_MIGRATE_DUMP=1 SSH_FALHAS="$WORK/ssh-falhas" SSH_RETRY_S=0 EGRESS_IP_URL="file://$WORK/trace"
expect_rc 0
expect_log '^WARN  IP de saída deste executor: 203\.0\.113\.7 '
expect_log '^WARN  SSH da VPS não respondeu \(tentativa 1 de 8\)'
expect_log '^WARN  SSH da VPS não respondeu \(tentativa 2 de 8\)'
expect_log '^PASS  '
before="$(created)"
echo 99 > "$WORK/ssh-falhas"
deploy "$C15" FORCE=1 SSH_FALHAS="$WORK/ssh-falhas" SSH_RETRY_S=0 SSH_TRIES=3 EGRESS_IP_URL=
expect_rc 1
expect_log '^FAIL  a VPS não respondeu ao SSH em 3 tentativas; nada foi tocado'
if grep -q '^WARN  IP de saída' "$LAST_OUT"; then bad "EGRESS_IP_URL vazio não deveria buscar o IP"; else ok "EGRESS_IP_URL vazio não busca o IP"; fi
expect_eq "só as 3 tentativas, sem a limpeza do fim" "$(cat "$WORK/ssh-falhas")" 96
expect_eq "DEPLOY_SHA não mudou" "$(env_of DEPLOY_SHA)" "$C15"
expect_recreated "$before"

echo "── SSH fora do ar com ON_UNREACHABLE=pass: passa a vez a outro executor, sem tocar em nada (#2807)"
echo 99 > "$WORK/ssh-falhas"
deploy "$C15" FORCE=1 SSH_FALHAS="$WORK/ssh-falhas" SSH_RETRY_S=0 SSH_TRIES=2 ON_UNREACHABLE=pass EGRESS_IP_URL=
expect_rc 0
expect_log '^WARN  a VPS não respondeu ao SSH em 2 tentativas neste executor; nada foi tocado'
expect_eq "result=unreachable" "$(sed -n 1p "$WORK/github_output")" "result=unreachable"
gave_up="$(sed -n 's/^unreachable_at=//p' "$WORK/github_output")"
if [[ "$gave_up" =~ ^[0-9]{10}$ ]]; then ok "hora da 1ª tentativa: $gave_up"; else bad "unreachable_at: '$gave_up'"; fi
expect_eq "só as 2 tentativas" "$(cat "$WORK/ssh-falhas")" 97
expect_eq "DEPLOY_SHA não mudou" "$(env_of DEPLOY_SHA)" "$C15"
expect_recreated "$before"

echo "── STOP_IF_PUBLISHED_SINCE: ninguém publicou no meio, a nova tentativa publica (#2807)"
sleep 1 # a troca grava a cópia do compose depois da desistência
deploy "$C15" STOP_IF_PUBLISHED_SINCE="$gave_up" FORCE=1 SKIP_PRE_MIGRATE_DUMP=1 EGRESS_IP_URL=
expect_rc 0
expect_log '^PASS  '

echo "── STOP_IF_PUBLISHED_SINCE: outro deploy publicou no meio (o de cima): para sem tocar em nada, mesmo com FORCE (#2807)"
before="$(created)"
deploy "$C15" STOP_IF_PUBLISHED_SINCE="$gave_up" FORCE=1 ON_SKIP=fail EGRESS_IP_URL=
expect_rc 1
expect_log "^FAIL  outro deploy mexeu na versão enquanto este trocava de executor \(no ar: ${C15:0:7}\); ${C15:0:7} não foi publicado"
expect_eq "sem result" "$(cat "$WORK/github_output")" ""
expect_eq "a trava saiu" "$([ -e "$VPS_D/.deploy.lock" ] && echo ficou || echo saiu)" saiu
deploy "$C15" STOP_IF_PUBLISHED_SINCE="$gave_up" FORCE=1 EGRESS_IP_URL=
expect_rc 0
expect_log "^SKIP  outro deploy mexeu na versão enquanto este trocava de executor \(no ar: ${C15:0:7}\)"
expect_eq "result=skip" "$(cat "$WORK/github_output")" "result=skip"
expect_eq "DEPLOY_SHA não mudou" "$(env_of DEPLOY_SHA)" "$C15"
expect_recreated "$before"

echo "── SSH cai no meio do pull: tenta o pull de novo, e desiste depois de PULL_TRIES sem tocar em nada (#2807)"
before="$(created)"
echo 1 > "$WORK/ssh-falhas-pull"
deploy "$C15" FORCE=1 SKIP_PRE_MIGRATE_DUMP=1 SSH_FALHAS_PULL="$WORK/ssh-falhas-pull" SSH_RETRY_S=0 EGRESS_IP_URL=
expect_rc 0
expect_log '^WARN  a conexão SSH caiu durante o pull \(tentativa 1 de 3\)'
expect_log '^PASS  '
before="$(created)"
echo 99 > "$WORK/ssh-falhas-pull"
deploy "$C15" FORCE=1 SKIP_PRE_MIGRATE_DUMP=1 SSH_FALHAS_PULL="$WORK/ssh-falhas-pull" SSH_RETRY_S=0 PULL_TRIES=2 EGRESS_IP_URL=
expect_rc 1
expect_log '^WARN  a conexão SSH caiu nas 2 tentativas do pull'
expect_log '^FAIL  compose.yml/.env novos inválidos ou pull do GHCR falhou; nada foi trocado na VPS'
expect_eq "só os 2 pulls" "$(cat "$WORK/ssh-falhas-pull")" 97
expect_eq "DEPLOY_SHA não mudou" "$(env_of DEPLOY_SHA)" "$C15"
expect_recreated "$before"

echo "── SSH cai na comparação e na limpeza: as duas rodam de novo, e a trava não fica para trás (#2807)"
echo 1 > "$WORK/ssh-falhas-em"
deploy "$C15" FORCE=1 SKIP_PRE_MIGRATE_DUMP=1 SSH_FALHAS_EM="$WORK/ssh-falhas-em" SSH_FALHAS_CMD=PLAN_FILE= SSH_RETRY_S=0 EGRESS_IP_URL=
expect_rc 0
expect_log '^WARN  a conexão SSH caiu durante a comparação \(tentativa 1 de 3\)'
expect_log '^PASS  '
before="$(created)"
echo 99 > "$WORK/ssh-falhas-em"
deploy "$C15" FORCE=1 SKIP_PRE_MIGRATE_DUMP=1 SSH_FALHAS_EM="$WORK/ssh-falhas-em" SSH_FALHAS_CMD=PLAN_FILE= SSH_RETRY_S=0 EGRESS_IP_URL=
expect_rc 1
expect_log '^FAIL  não deu para comparar o que está no ar com o que o SHA pede; nada foi trocado na VPS'
expect_eq "só as 3 comparações" "$(cat "$WORK/ssh-falhas-em")" 96
expect_eq "a trava saiu" "$([ -e "$VPS_D/.deploy.lock" ] && echo ficou || echo saiu)" saiu
expect_recreated "$before"
echo 1 > "$WORK/ssh-falhas-em"
deploy "$C15" FORCE=1 SKIP_PRE_MIGRATE_DUMP=1 SSH_FALHAS_EM="$WORK/ssh-falhas-em" SSH_FALHAS_CMD="rm -rf $VPS_D/.ghcr-" SSH_RETRY_S=0 EGRESS_IP_URL=
expect_rc 0
expect_log '^WARN  a conexão SSH caiu durante a limpeza \(tentativa 1 de 3\)'
expect_eq "a trava saiu" "$([ -e "$VPS_D/.deploy.lock" ] && echo ficou || echo saiu)" saiu

[ "$fail" = 0 ] && echo "PASS  deploy só do que mudou, transição para três projetos, a divisão em site e console e o DUMP_MODE=nas"
exit "$fail"
