#!/usr/bin/env bash
# A mesma imagem de terceiros tem a mesma tag em todo o repositório que a roda: compose de infra/ (produção, dev
# local, NAS), `FROM` dos Dockerfiles de infra/, `image:` dos workflows do GitHub e os padrões
# `${E2E_*_IMAGE:-imagem:tag}` dos scripts de infra/. Divergência já deixou o NAS com rustfs 1.0.2 e o e2e com 1.0.4
# enquanto a produção rodava 1.0.5 (#1432), e o CI testando mailpit e prometheus mais velhos que os da infra (#1466).
# Depois, toda menção `imagem:tag` a uma dessas imagens nos workflows e na infra (um `docker run` no meio de um
# script, o comentário que ensina a rodar o promtool) tem de bater com a mesma tag.
# Imagens nossas (ghcr.io/…) ficam de fora: a tag delas é o commit. Tags montadas com `${…}` (a matriz do CI testa
# Postgres e Valkey em mais de uma versão de propósito) também.
#   bash infra/ops/image-pins.test.sh            # na raiz do repositório
set -euo pipefail
cd "$(dirname "$0")/../.."

ref='[a-z0-9./_-]+:[A-Za-z0-9._-]+'
pins="$(
  {
    grep -rhoE "^[[:space:]]*image:[[:space:]]*[\"']?$ref" infra .github/workflows --include='*.yml' --include='*.yaml' |
      sed -E "s/^[[:space:]]*image:[[:space:]]*[\"']?//" || true
    grep -rhoE "\\\$\{E2E_[A-Z0-9_]+_IMAGE:-$ref\}" infra --include='*.sh' |
      sed -E 's/^\$\{E2E_[A-Z0-9_]+_IMAGE:-//; s/\}$//' || true
    find infra -name 'Dockerfile*' -exec grep -hoE "^FROM[[:space:]]+(--platform=[^[:space:]]+[[:space:]]+)?$ref" {} + |
      sed -E 's/^FROM[[:space:]]+(--platform=[^[:space:]]+[[:space:]]+)?//' || true
  } | grep -v '^ghcr\.io/' | sort -u
)"

[ -n "$pins" ] || { echo "FALHA: nenhuma imagem encontrada (o padrão do grep quebrou?)" >&2; exit 1; }

# Menções soltas às imagens já conhecidas (docker run, comentários) nos workflows e nos arquivos de infra/. Só conta
# tag com cara de versão (`v3.16.0`, `17-alpine`): `postgres:5432` é host e porta, `postgres:postgres` é dono e grupo, e
# `alpine:3` é tag flutuante de propósito.
mentions="$(
  for name in $(printf '%s\n' "$pins" | cut -d: -f1 | sort -u); do
    esc="$(printf '%s' "$name" | sed 's/[.]/\\./g')"
    {
      grep -rhoE "(^|[^a-z0-9./_-])$esc:[A-Za-z0-9._-]+" .github/workflows infra \
        --include='*.yml' --include='*.yaml' --include='*.sh' --include='Dockerfile*' || true
    } | sed -E "s/^[^a-z0-9./_-]?//"
  done | grep -E ':v?[0-9][A-Za-z0-9_-]*[.-]' | sort -u
)"
all="$(printf '%s\n%s\n' "$pins" "$mentions" | sed '/^$/d' | sort -u)"

divergent="$(printf '%s\n' "$all" | awk -F: '{ n = $1; t = substr($0, length(n) + 2); tags[n] = tags[n] " " t; c[n]++ }
  END { for (n in c) if (c[n] > 1) print n ":" tags[n] }' | sort)"

if [ -n "$divergent" ]; then
  echo "FALHA: imagem com tags diferentes (alinhe todas na mesma versão):" >&2
  printf '  %s\n' "$divergent" >&2
  for img in $(printf '%s\n' "$divergent" | cut -d: -f1); do
    esc="$(printf '%s' "$img" | sed 's/[.]/\\./g')"
    grep -rnE "(^|[^a-z0-9./_-])$esc:v?[0-9][A-Za-z0-9_-]*[.-]" .github/workflows infra \
      --include='*.yml' --include='*.yaml' --include='*.sh' --include='Dockerfile*' | sed 's/^/    /' >&2
  done
  exit 1
fi
echo "ok: $(printf '%s\n' "$pins" | wc -l | tr -d ' ') imagens fixadas, nenhuma com tag divergente"
