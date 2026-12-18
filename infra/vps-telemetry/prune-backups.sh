#!/usr/bin/env bash
# Poda das cópias que o deploy faz do .env e dos compose, rodada NA VPS dentro de /docker/galaxie-sports (#2300):
#
#   ssh <vps> 'cd /docker/galaxie-sports && bash -s' < infra/vps-telemetry/prune-backups.sh
#
# Cada cópia do .env guarda os segredos da época, então fica só a mais nova de cada tipo: .env.bak-<sha7>,
# .env.bak-obs-<sha7>, .env.bak-dados-<data>, compose.yml.bak-<sha7> e compose.obs.yml.bak-<sha7>. Cópia feita à mão tem outro nome e
# fica para quem a fez (docs/runbooks/disco-da-vps.md).
# Antes de apagar um .env, as linhas sem segredo (TAG_*, IMAGE_* e DEPLOY_SHA*) vão para .tags.bak-<sufixo>, com a
# mesma data: é dali que o prune-images.sh e quem volta um serviço só leem as tags anteriores. Ficam as 50 mais
# novas: não têm segredo, e o serviço que muda pouco precisa de uma lista antiga.
# Saída: sempre 0 (o deploy só avisa).
set -uo pipefail
umask 077
shopt -s nullglob

H='[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]'
D='[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z'
removed=0

old_of() { # old_of <quantas ficam> <arquivo>...: os mais velhos, um por linha
  local keep="$1"
  shift
  [ $# -eq 0 ] || ls -1td -- "$@" | tail -n "+$((keep + 1))"
}

for pattern in ".env.bak-$H" ".env.bak-obs-$H" ".env.bak-dados-$D"; do
  # shellcheck disable=SC2086
  while IFS= read -r f; do
    tags=".tags.bak-${f#.env.bak-}"
    if { sed -n '/^\(TAG_\|IMAGE_\|DEPLOY_SHA\)[A-Z_]*=/p' "$f" > "$tags" && touch -r "$f" "$tags"; }; then
      rm -f -- "$f" && removed=$((removed + 1))
    else
      rm -f -- "$tags"
      echo "WARN  cópias: não consegui guardar as tags de $f; ele fica"
    fi
  done < <(old_of 1 $pattern)
done
for pattern in "compose.yml.bak-$H" "compose.obs.yml.bak-$H"; do
  # shellcheck disable=SC2086
  while IFS= read -r f; do
    rm -f -- "$f" && removed=$((removed + 1))
  done < <(old_of 1 $pattern)
done
while IFS= read -r f; do rm -f -- "$f"; done < <(old_of 50 .tags.bak-*)

echo "cópias do .env e dos compose: $removed antiga(s) removida(s); fica a mais nova de cada tipo"
exit 0
