#!/usr/bin/env bash
# Teste do prune-backups.sh numa pasta descartável: bash infra/vps-telemetry/prune-backups.test.sh
# as variáveis são lidas dentro do eval do confere()
# shellcheck disable=SC2034
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cd "$work"
fail=0
confere() { if eval "$2"; then echo "ok    $1"; else echo "FAIL  $1"; fail=1; fi; }
# copia <nome> <ordem> <tag da api>
copia() {
  printf 'POSTGRES_PASSWORD=segredo\nIMAGE_PREFIX=p\nTAG_API=%s\nDEPLOY_SHA=%s\n' "$3" "$3" > "$1"
  touch -d "@$((1700000000 + $2 * 60))" "$1"
}

out="$(bash -s < "$HERE/prune-backups.sh")"
confere "pasta sem cópia nenhuma: nada a fazer" 'grep -q "^cópias.*: 0 antiga" <<< "$out" && [ -z "$(ls -A)" ]'

copia .env 99 no-ar
copia .env.bak-aaaaaaa 1 t1
copia .env.bak-bbbbbbb 2 t2
copia .env.bak-ccccccc 3 t3
copia .env.bak-obs-aaaaaaa 4 o1
copia .env.bak-obs-bbbbbbb 5 o2
copia .env.bak-dados-20261201T000000Z 6 d1
copia .env.bak-dados-20261202T000000Z 7 d2
for f in .env.bak-pre-papeis .env.bak-20261216 .env.bak-webhooks-20261208-101010 compose.dados.yml.bak-2026-12-16; do copia "$f" 0 mao; done
for f in compose.yml.bak-aaaaaaa compose.obs.yml.bak-aaaaaaa; do copia "$f" 1 x; done
for f in compose.yml.bak-bbbbbbb compose.obs.yml.bak-bbbbbbb; do copia "$f" 2 x; done
out="$(bash -s < "$HERE/prune-backups.sh")"
confere "conta as removidas" 'grep -q "^cópias.*: 6 antiga" <<< "$out"'
confere "fica a mais nova de cada tipo, as feitas à mão e o .env" '[ "$(ls -A | grep -v "^.tags" | sort | xargs)" = "$(printf "%s\n" \
  .env .env.bak-ccccccc .env.bak-obs-bbbbbbb .env.bak-dados-20261202T000000Z .env.bak-pre-papeis .env.bak-20261216 \
  .env.bak-webhooks-20261208-101010 compose.dados.yml.bak-2026-12-16 compose.yml.bak-bbbbbbb compose.obs.yml.bak-bbbbbbb | sort | xargs)" ]'
confere "as tags das apagadas ficam" '[ "$(ls -d .tags.bak-* | xargs)" = ".tags.bak-aaaaaaa .tags.bak-bbbbbbb .tags.bak-dados-20261201T000000Z .tags.bak-obs-aaaaaaa" ]'
confere "sem segredo nenhum" '! grep -q segredo .tags.bak-*'
confere "com a tag e a data de antes" '[ "$(sed -n "s/^TAG_API=//p" .tags.bak-bbbbbbb)" = t2 ] && [ "$(stat -c %Y .tags.bak-bbbbbbb)" = 1700000120 ]'

before="$(ls -A | paste -sd " ")"
bash -s < "$HERE/prune-backups.sh" >/dev/null
confere "rodar de novo não muda nada" '[ "$(ls -A | paste -sd " ")" = "$before" ]'

for i in $(seq 10 70); do copia ".env.bak-00000$i" "$i" "n$i"; done
bash -s < "$HERE/prune-backups.sh" >/dev/null
confere "ficam as 50 listas de tags mais novas" '[ "$(ls -d .tags.bak-* | wc -l)" = 50 ] && [ -e .tags.bak-0000069 ] && [ ! -e .tags.bak-aaaaaaa ]'

[ "$fail" = 0 ] && echo "PASS  poda das cópias do .env e dos compose"
exit "$fail"
