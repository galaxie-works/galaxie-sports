#!/usr/bin/env bash
# Poda das imagens de versões antigas da stack, rodada NA VPS dentro de /docker/galaxie-sports no fim do deploy (os
# dois roteiros mandam este arquivo pelo ssh, depois do smoke) e, no deploy-gh.sh, também antes do pull (#1918):
#
#   ssh <vps> 'cd /docker/galaxie-sports && bash -s -- 1' < infra/vps-telemetry/prune-images.sh
#
# Cada troca traz uma tag nova da imagem que mudou, e nada tirava as antigas: com vários deploys por dia o disco enchia
# (alerta DiskFillingUp, #452). Para cada imagem (api, demo, ingestor, community, backup, prometheus, grafana) ficam a tag no ar
# (TAG_* do .env) e as KEEP anteriores distintas dela (padrão 1, a da volta; com 3, três deploys num dia levaram o disco a
# 94%, #1918), lidas das cópias mais novas (.env.bak-* e .tags.bak-*, prune-backups.sh): a volta de um serviço
# usa a imediatamente anterior, e o deploy.sh (plano B) carrega imagens que podem não estar no GHCR. Um .env de antes das
# tags por serviço vale pelo IMAGE_TAG, para todas. Sai só tag de deploy (<sha> ou in-<hash>, 40 hex) com o IMAGE_PREFIX
# do .env. Das imagens de terceiros da lista THIRD_PARTY (#2302) ficam a que algum contêiner usa e as KEEP baixadas por
# último; as de fora da lista ficam todas. Do lineup-render (tag = versão do Playwright) fica só a do compose.yml (#2258).
# Imagem em uso por um contêiner, mesmo parado, também fica (docker rmi sem -f recusa). Por fim, as imagens sem tag
# (dangling: uma tag que foi baixada ou construída de novo, como o lineup-render quando a pasta muda). Não mexe em
# volume, contêiner nem cache de build.
# Saída: sempre 0 (o deploy só avisa); imprime o espaço livre antes e depois.
set -uo pipefail

KEEP="${1:-1}"
case "$KEEP" in '' | *[!0-9]*)
  echo "WARN  imagens: quantidade a manter inválida ('$KEEP'); nada removido"
  exit 0
  ;;
esac

IMAGES=(api demo ingestor community backup prometheus grafana)
# imagens mais novas que a VPS pode ainda não ter (sem TAG_* no .env até o primeiro deploy com elas): sem a tag, ficam
# todas as tags dela em vez de parar a poda das outras
OPTIONAL=" community "

# a tag de uma imagem num .env: a dela ou, de antes das tags por serviço, a única
tag_in() {
  local t
  t="$(sed -n "s/^TAG_${2^^}=//p" "$1" 2>/dev/null | tail -n 1)"
  [ -n "$t" ] || t="$(sed -n 's/^IMAGE_TAG=//p' "$1" 2>/dev/null | tail -n 1)"
  printf '%s' "$t"
}

prefix="$(sed -n 's/^IMAGE_PREFIX=//p' .env 2>/dev/null | tail -n 1)"
if [ -z "$prefix" ]; then
  echo "WARN  imagens: IMAGE_PREFIX fora do .env; nada removido"
  exit 0
fi
SKIP=" "
for name in "${IMAGES[@]}"; do
  if [ -z "$(tag_in .env "$name")" ]; then
    case "$OPTIONAL" in *" $name "*)
      SKIP="$SKIP$name "
      continue
      ;;
    esac
    echo "WARN  imagens: tag de $name fora do .env; nada removido"
    exit 0
  fi
done

free_mb() { df -Pk /var/lib/docker 2>/dev/null | awk 'NR == 2 { print int($4 / 1024) }'; }
before="$(free_mb)"

mapfile -t backups < <(ls -1t .env.bak-* .tags.bak-* 2>/dev/null)
# imagem:tag no ar e as KEEP anteriores distintas de cada imagem, da cópia mais nova para o mais velho
keep=" "
for name in "${IMAGES[@]}"; do
  case "$SKIP" in *" $name "*) continue ;; esac
  keep="$keep$name:$(tag_in .env "$name") "
  n=0
  for f in "${backups[@]}"; do
    [ "$n" -lt "$KEEP" ] || break
    t="$(tag_in "$f" "$name")"
    [ -n "$t" ] || continue
    case "$keep" in *" $name:$t "*) continue ;; esac
    keep="$keep$name:$t "
    n=$((n + 1))
  done
done

removed=0
kept_in_use=0
while IFS= read -r ref; do
  repo="${ref%:*}"
  tag="${ref##*:}"
  [[ "$repo" == "$prefix-"* && "$repo" != *-lineup-render && "$tag" =~ ^(in-)?[0-9a-f]{40}$ ]] || continue
  case "$SKIP" in *" ${repo#"$prefix"-} "*) continue ;; esac
  case "$keep" in *" ${repo#"$prefix"-}:$tag "*) continue ;; esac
  if docker rmi "$ref" >/dev/null 2>&1; then
    removed=$((removed + 1))
  else
    kept_in_use=$((kept_in_use + 1))
  fi
done < <(docker images --format '{{.Repository}}:{{.Tag}}')

# lineup-render (#2258): a tag é a versão do Playwright fixada no compose.yml; as de versões anteriores saem. Sem o
# compose ou sem a linha da imagem, ficam todas.
render="$(sed -n "s/^[[:space:]]*image:.*-lineup-render:\([^[:space:]\"']*\)[\"']*[[:space:]]*\$/\1/p" compose.yml 2>/dev/null | head -n 1)"
if [ -n "$render" ]; then
  while IFS= read -r ref; do
    [ "${ref%:*}" = "$prefix-lineup-render" ] && [ "${ref##*:}" != "$render" ] || continue
    if docker rmi "$ref" >/dev/null 2>&1; then
      removed=$((removed + 1))
    else
      kept_in_use=$((kept_in_use + 1))
    fi
  done < <(docker images --format '{{.Repository}}:{{.Tag}}')
fi

# imagens de terceiros (#2302): a tag é a versão de fora, então não há .env que diga a anterior. Vale a hora em que cada uma
# chegou na VPS (LastTagTime). Conta por imagem, não por tag: duas tags da mesma versão ocupam uma vaga. Sem nenhuma em uso,
# fica uma a mais, no lugar da que estaria no ar. Vale para a máquina toda: um contêiner de outra stack, mesmo parado, protege
# a imagem dele.
read -ra THIRD_PARTY <<< "${PRUNE_THIRD_PARTY-postgres valkey/valkey rustfs/rustfs amazon/aws-cli alpine/socat prom/node-exporter caddy traefik tecnativa/docker-socket-proxy coturn/coturn}"
used_ids=" $(docker ps -aq | xargs -r docker inspect -f '{{.Image}}' 2>/dev/null | sort -u | tr '\n' ' ')"
for repo in "${THIRD_PARTY[@]}"; do
  refs=()
  spare=$((KEEP + 1))
  while read -r ref id; do
    [ "${ref##*:}" != '<none>' ] || continue
    case "$used_ids" in
      *" $id "*) spare="$KEEP" ;;
      *)
        # zero ou negativo é a data vazia do Docker: não diz quando a imagem chegou
        at="$(docker image inspect -f '{{.Metadata.LastTagTime.UnixNano}}' "$id" 2>/dev/null)"
        [[ "$at" =~ ^[1-9][0-9]*$ ]] || at=erro
        refs+=("$at $id $ref")
        ;;
    esac
  done < <(docker images --no-trunc --format '{{.Repository}}:{{.Tag}} {{.ID}}' "$repo")
  [ "${#refs[@]}" -gt "$spare" ] || continue
  # sem a hora de uma delas, não dá para saber qual é a anterior: ficam todas
  case " ${refs[*]}" in *" erro "*)
    echo "WARN  imagens: sem a hora de alguma tag de $repo; nenhuma removida"
    continue
    ;;
  esac
  kept_ids=" "
  while read -r _ id ref; do
    case "$kept_ids" in *" $id "*) continue ;; esac
    if [ "$spare" -gt 0 ]; then
      kept_ids="$kept_ids$id "
      spare=$((spare - 1))
      continue
    fi
    if docker rmi "$ref" >/dev/null 2>&1; then
      removed=$((removed + 1))
    else
      kept_in_use=$((kept_in_use + 1))
    fi
  done < <(printf '%s\n' "${refs[@]}" | sort -rn)
done

docker image prune -f >/dev/null 2>&1 || echo "WARN  imagens: a poda das imagens sem tag falhou"

after="$(free_mb)"
in_use=""
[ "$kept_in_use" -eq 0 ] || in_use=", $kept_in_use antiga(s) em uso por contêiner"
echo "imagens: $removed tag(s) antiga(s) removida(s); de cada imagem ficaram a no ar e até $KEEP anterior(es)$in_use; livre: ${before:-?} MB → ${after:-?} MB"
exit 0
