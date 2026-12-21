#!/usr/bin/env bash
# Teste da poda das imagens antigas (prune-images.sh) contra o Docker de verdade, no CI (docker.yml › valida stack):
# imagens mínimas (docker import de um arquivo só) com o nome e a tag da stack, um .env e .env.bak-* como os do
# deploy. Ficam a versão no ar, as KEEP anteriores de cada imagem, a tag em uso por contêiner parado, o lineup-render da versão
# do compose.yml (todos, sem o compose) e o que não é do IMAGE_PREFIX; sai o resto.
#
#   bash infra/vps-telemetry/prune-images.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="$(mktemp -d)"
P="galaxie-prune-test/gs"
OTHER="galaxie-prune-test/outro"
mapfile -t S < <(for i in 1 2 3 4 5 6; do printf '%s%039d\n' "$i" 0 | tr 0 a; done)
CTR=""

cleanup() {
  [ -z "$CTR" ] || docker rm -f "$CTR" >/dev/null 2>&1 || true
  docker images --format '{{.Repository}}:{{.Tag}}' | grep '^galaxie-prune-test/' | xargs -r docker rmi -f >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

img() {
  local dir
  dir="$(mktemp -d)"
  echo "$1" > "$dir/v"
  tar -C "$dir" -c v | docker import -c 'CMD ["/v"]' - "$1" >/dev/null
  rm -rf "$dir"
}

# um .env com uma tag por imagem: demo com a dada, e as outras com in-<a repetida> (nunca mudam)
tags_env() {
  printf 'IMAGE_PREFIX=%s\nTAG_API=%s\nTAG_DEMO=%s\nTAG_INGESTOR=%s\nTAG_BACKUP=%s\nTAG_PROMETHEUS=%s\nTAG_GRAFANA=%s\n' \
    "$P" "$1" "$2" "in-$FIX" "in-$FIX" "in-$FIX" "in-$FIX"
}

# S[0] mais velha … S[5] no ar; S[1] tem um contêiner parado
for s in "${S[@]}"; do
  img "$P-api:$s"
  img "$P-demo:$s"
done
img "$P-lineup-render:1.65.2"
img "$P-api:manual"
img "$OTHER-api:${S[0]}"
CTR="$(docker create "$P-api:${S[1]}")"

# o teste nunca poda as imagens de terceiros de verdade de quem o roda
export PRUNE_THIRD_PARTY=""
cd "$WORK"
printf 'IMAGE_PREFIX=%s\nIMAGE_TAG=%s\n' "$P" "${S[5]}" > .env
# .env.bak-<sha7> do deploy (o mais novo é o anterior ao no ar) e um backup manual com a mesma tag de outro
for i in 0 1 2 3 4; do
  printf 'IMAGE_PREFIX=%s\nIMAGE_TAG=%s\n' "$P" "${S[$i]}" > ".env.bak-${S[$i]:0:7}"
  touch -d "@$((1700000000 + i * 60))" ".env.bak-${S[$i]:0:7}"
done
cp ".env.bak-${S[4]:0:7}" .env.bak-manual
touch -d "@1700000600" .env.bak-manual

out="$(bash -s -- 2 < "$HERE/prune-images.sh")"
echo "$out"

fail=0
has() { docker image inspect "$1" >/dev/null 2>&1; }
want() {
  if has "$1"; then echo "ok    fica $1"; else
    echo "FAIL  $1 deveria ficar"
    fail=1
  fi
}
gone() {
  if has "$1"; then
    echo "FAIL  $1 deveria sair"
    fail=1
  else echo "ok    sai $1"; fi
}
# no ar (S5) e as 2 anteriores distintas (S4, que aparece em dois backups, e S3)
for s in "${S[5]}" "${S[4]}" "${S[3]}"; do
  want "$P-api:$s"
  want "$P-demo:$s"
done
gone "$P-api:${S[2]}"
gone "$P-demo:${S[2]}"
gone "$P-api:${S[0]}"
gone "$P-demo:${S[1]}"
want "$P-api:${S[1]}" # contêiner parado
want "$P-lineup-render:1.65.2"
want "$P-api:manual"
want "$OTHER-api:${S[0]}"
grep -q '^imagens: 5 tag(s) antiga(s) removida(s); de cada imagem ficaram a no ar e até 2 anterior(es), 1 antiga(s) em uso por contêiner;' <<< "$out" || {
  echo "FAIL  resumo inesperado"
  fail=1
}

echo "── tags por serviço: cada imagem guarda as próprias anteriores"
rm -f .env.bak-*
FIX="$(printf 'f%.0s' $(seq 40))"
D=()
for i in 1 2 3 4; do D+=("in-$(printf "$i%.0s" $(seq 40))"); done
A="in-$(printf 'a%.0s' $(seq 40))"
A_OLD="in-$(printf 'b%.0s' $(seq 40))"
A_OLDER="in-$(printf 'c%.0s' $(seq 40))"
for t in "${D[@]}"; do img "$P-demo:$t"; done
for t in "$A" "$A_OLD" "$A_OLDER"; do img "$P-api:$t"; done
img "$P-ingestor:in-$FIX"
# a demo mudou em todo deploy; a API, só no mais velho: ela guarda a anterior mesmo com a demo tendo girado várias vezes.
tags_env "$A" "${D[3]}" > .env
tags_env "$A" "${D[2]}" > .env.bak-c
tags_env "$A" "${D[1]}" > .tags.bak-b # cópia já podada: só as tags (prune-backups.sh)
tags_env "$A_OLD" "${D[0]}" > .env.bak-a
touch -d "@1700000000" .env.bak-a
touch -d "@1700000060" .tags.bak-b
touch -d "@1700000120" .env.bak-c
out="$(bash -s -- 1 < "$HERE/prune-images.sh")"
echo "$out"
want "$P-demo:${D[3]}"
want "$P-demo:${D[2]}"
gone "$P-demo:${D[1]}"
gone "$P-demo:${D[0]}"
want "$P-api:$A"
want "$P-api:$A_OLD"
gone "$P-api:$A_OLDER"
want "$P-ingestor:in-$FIX"

# App da Comunidade (#1780) sem TAG_COMMUNITY no .env (VPS antes do primeiro deploy dele): as tags dele ficam todas e a
# poda das outras segue; com a tag no .env, entra na poda como as demais
C_OLD="in-$(printf 'd%.0s' $(seq 40))"
C_NEW="in-$(printf 'e%.0s' $(seq 40))"
img "$P-community:$C_OLD"
img "$P-community:$C_NEW"
out="$(bash -s -- 1 < "$HERE/prune-images.sh")"
want "$P-community:$C_OLD"
want "$P-community:$C_NEW"
grep -q '^WARN' <<< "$out" && { echo "FAIL  sem TAG_COMMUNITY não devia avisar: $out"; fail=1; }
printf 'TAG_COMMUNITY=%s\n' "$C_NEW" >> .env
out="$(bash -s -- 1 < "$HERE/prune-images.sh")"
want "$P-community:$C_NEW"
gone "$P-community:$C_OLD"
want "$P-api:$A"

# lineup-render (#2258): fica a versão do compose.yml, sai a anterior; sem a linha no compose, ficam todas
img "$P-lineup-render:1.63.0"
out="$(bash -s -- 1 < "$HERE/prune-images.sh")"
want "$P-lineup-render:1.63.0"
printf 'services:\n  lineup-render:\n    image: ${IMAGE_PREFIX:?defina IMAGE_PREFIX}-lineup-render:1.65.2\n' > compose.yml
out="$(bash -s -- 1 < "$HERE/prune-images.sh")"
want "$P-lineup-render:1.65.2"
gone "$P-lineup-render:1.63.0"
rm -f compose.yml

# terceiros (#2302): ficam a em uso (mesmo mais velha) e a baixada por último; repositório fora da lista não é tocado
T3="galaxie-prune-test/terceiro"
FORA="galaxie-prune-test/fora"
for v in 1.0 1.1 1.2 1.3; do img "$T3:$v"; img "$FORA:$v"; done
docker rm -f "$CTR" >/dev/null
CTR="$(docker create "$T3:1.0")"
out="$(PRUNE_THIRD_PARTY="$T3" bash -s -- 1 < "$HERE/prune-images.sh")"
want "$T3:1.0"
gone "$T3:1.1"
gone "$T3:1.2"
want "$T3:1.3"
for v in 1.0 1.1 1.2 1.3; do want "$FORA:$v"; done
# sem contêiner nenhum, ficam duas: a que estaria no ar e a anterior
docker rm -f "$CTR" >/dev/null
CTR=""
img "$T3:1.4"
out="$(PRUNE_THIRD_PARTY="$T3" bash -s -- 1 < "$HERE/prune-images.sh")"
want "$T3:1.4"
want "$T3:1.3"
gone "$T3:1.0"
# duas tags da mesma versão ocupam uma vaga só
docker tag "$T3:1.4" "$T3:1"
out="$(PRUNE_THIRD_PARTY="$T3" bash -s -- 1 < "$HERE/prune-images.sh")"
want "$T3:1"
want "$T3:1.4"
want "$T3:1.3"

# .env sem tag: não remove nada
printf 'IMAGE_PREFIX=%s\n' "$P" > .env
out="$(bash -s -- 0 < "$HERE/prune-images.sh")"
grep -q '^WARN  imagens: tag de api fora do .env' <<< "$out" && has "$P-api:$A" || {
  echo "FAIL  sem tag deveria só avisar"
  fail=1
}

[ "$fail" = 0 ] && echo "PASS  poda das imagens"
exit "$fail"
