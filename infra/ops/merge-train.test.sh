#!/usr/bin/env bash
# Teste do merge-train.sh com um gh falso. No wait_ci, cada caso é o JSON de `gh pr checks --json name,state,bucket`
# do commit do PR, e o resultado é o resumo que o trem lê ("fail" ou "timeout" = fica de fora). Precisa do jq.
#
#   bash infra/ops/merge-train.test.sh
set -u
cd "$(dirname "$0")" || exit 1
# shellcheck source=merge-train.sh
. ./merge-train.sh

checks=""
# o gh falso só responde ao pr checks, aplicando o --jq do script ao JSON do caso
gh() {
  [ "$1 $2" = "pr checks" ] || return 1
  local q="" a
  for a in "$@"; do [ "$q" = next ] && q="$a"; [ "$a" = --jq ] && q=next; done
  printf '%s' "$checks" | jq -r "$q" | tr -d '\015'  # o jq do Windows escreve CRLF
}
sleep() { :; }

fails=0
REQUIRED_CHECKS='checks'  # os casos do balde usam lista curta; a lista real tem caso próprio
caso() {  # caso <nome> <esperado: pass|fail|timeout> <json>
  local r ok
  checks="$3"
  r=$(wait_ci 1)
  case "$2" in
    pass) echo "$r" | grep -qE "fail|timeout" && ok=no || ok=yes ;;
    fail) echo "$r" | grep -q fail && ok=yes || ok=no ;;
    timeout) [ "$r" = timeout ] && ok=yes || ok=no ;;
  esac
  if [ "$ok" = yes ]; then echo "ok   $1: $r"; else echo "FALHA $1 (esperado $2): $r"; fails=$((fails + 1)); fi
}

ci='{"name":"checks","state":"SUCCESS","bucket":"pass"}'
codex='"name":"Codex sem P1 aberto"'

caso "cancelado do push + verde do review (#395, #413)" pass \
  "[$ci,{$codex,\"state\":\"CANCELLED\",\"bucket\":\"cancel\"},{$codex,\"state\":\"SUCCESS\",\"bucket\":\"pass\"}]"
caso "gh antigo: cancelado no balde fail + verde" pass \
  "[$ci,{$codex,\"state\":\"CANCELLED\",\"bucket\":\"fail\"},{$codex,\"state\":\"SUCCESS\",\"bucket\":\"pass\"}]"
caso "cancelado sozinho" fail \
  "[$ci,{$codex,\"state\":\"CANCELLED\",\"bucket\":\"cancel\"}]"
caso "cancelado + reprovado" fail \
  "[$ci,{$codex,\"state\":\"CANCELLED\",\"bucket\":\"cancel\"},{$codex,\"state\":\"FAILURE\",\"bucket\":\"fail\"}]"
caso "reprovado + verde do mesmo nome continua falha" fail \
  "[$ci,{$codex,\"state\":\"FAILURE\",\"bucket\":\"fail\"},{$codex,\"state\":\"SUCCESS\",\"bucket\":\"pass\"}]"
caso "cancelado + outro rodando espera" timeout \
  "[$ci,{$codex,\"state\":\"CANCELLED\",\"bucket\":\"cancel\"},{$codex,\"state\":\"IN_PROGRESS\",\"bucket\":\"pending\"}]"
caso "verde de outro nome não salva o cancelado" fail \
  "[$ci,{\"name\":\"build api\",\"state\":\"CANCELLED\",\"bucket\":\"cancel\"}]"
caso "tudo verde, com pulado" pass \
  "[$ci,{\"name\":\"deploy\",\"state\":\"SKIPPED\",\"bucket\":\"skipping\"}]"


# Lista real: logo depois do update-branch só parte dos checks existe, e "nada pendente" não basta (#2249)
REQUIRED_CHECKS=$(unset REQUIRED_CHECKS; . ./merge-train.sh; printf '%s' "$REQUIRED_CHECKS")
v='"state":"SUCCESS","bucket":"pass"'
todos="{\"name\":\"checks (Postgres 17, Valkey 8)\",$v},{\"name\":\"E2E (Playwright)\",$v},{\"name\":\"Visual (Playwright)\",$v}"
todos="$todos,{\"name\":\"Segredos (gitleaks)\",$v},{\"name\":\"build api\",$v},{\"name\":\"valida stack, alertas e scripts\",$v}"
todos="$todos,{\"name\":\"contrato OpenAPI (quebra = rótulo)\",$v}"
caso "checks obrigatórios ainda não registrados espera" timeout "[$todos]"
caso "todos os obrigatórios presentes" pass "[$todos,{$codex,$v}]"

# Trem inteiro: gh falso com estado em arquivos (base, branch e estado de cada PR) e registro das escritas
wait_ci() { echo "20 pass "; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
pr() { mkdir -p "$T/$1"; echo "$2" > "$T/$1/head"; echo "$3" > "$T/$1/base"; echo OPEN > "$T/$1/state"; }
P1=0 UPDATE=ok EDIT=ok MERGE=ok
gh() {
  local f
  case "$1 $2" in
    "pr view") [ "$(cat "$T/cego" 2>/dev/null)" != "$3" ] || [ "$(cat "$T/$3/state")" != MERGED ] || return 1
      case "$*" in *baseRefName*) cat "$T/$3/base" ;; *headRefName*) cat "$T/$3/head" ;; *) cat "$T/$3/state" ;; esac ;;
    "pr update-branch") [ "$UPDATE" = ok ] ;;
    "api graphql") [ "$P1" = erro ] && return 1; echo "$P1" ;;
    "pr list") for f in "$T"/*/; do f=$(basename "$f"); [ "$(cat "$T/$f/base")" = "$4" ] && [ "$(cat "$T/$f/state")" = OPEN ] && echo "$f"; done; return 0 ;;
    "pr edit") [ "$5" = main ] && [ "$EDIT" = ok ] || return 1; echo main > "$T/$3/base"; echo "edit $3" >> "$T/log" ;;
    "pr merge") [ "$MERGE" = ok ] || { echo "conflito"; return 1; }; echo "merge $3 ${*:4}" >> "$T/log"; echo MERGED > "$T/$3/state" ;;
    *) return 1 ;;
  esac
}
trem() {  # trem <nome> <log esperado> <prs...>
  local nome=$1 quer=$2 got p; shift 2
  # shellcheck disable=SC2034  # lidas pelo train_pr, do merge-train.sh
  stacked=" " merged=()
  : > "$T/log"
  for p in "$@"; do train_pr "$p"; done > "$T/saida"
  got=$(paste -sd';' "$T/log")
  if [ "$got" = "$quer" ]; then echo "ok   $nome"; else echo "FALHA $nome: quis '$quer', veio '$got'"; fails=$((fails + 1)); fi
}
pr 1 a main
trem "PR sozinho: squash e apaga o branch" "merge 1 --squash --delete-branch" 1
pr 1 a main; pr 2 b a; pr 3 c b
trem "pilha: merge commit, sem apagar, filho reapontado depois" \
  "merge 1 --merge;edit 2;merge 2 --merge;edit 3;merge 3 --merge" 1 2 3
pr 1 a main; pr 2 b a; pr 3 c b
trem "filho antes do pai fica de fora" "" 2
P1=erro
trem "erro da API do Codex fica de fora" "" 1
P1=2
trem "P1 aberto fica de fora" "" 1
P1=""
trem "resposta vazia do Codex fica de fora" "" 1

disse() { if grep -qF "$2" "$T/saida"; then echo "ok   $1"; else echo "FALHA $1: $(cat "$T/saida")"; fails=$((fails + 1)); fi; }
P1=0
pr 1 a main; pr 2 b a; pr 3 c b
UPDATE=erro
trem "sem trazer a main fica de fora" "" 1
disse "  e diz o motivo" "não atualizei com a main"
UPDATE=ok MERGE=erro
trem "pai recusado no merge não reaponta o filho" "" 1 2
disse "  e o filho diz o motivo" "2 FICOU DE FORA (a base é 'a'"
MERGE=ok EDIT=erro
trem "filho que não reaponta fica de fora" "merge 1 --merge" 1 2
disse "  e diz como retomar" "passe o #1 de novo"
EDIT=ok
trem "viagem repetida: o pai já mergeado reaponta o filho, que segue como pilha" "edit 2;merge 2 --merge;edit 3" 1 2
pr 1 a main; pr 2 b a; pr 3 c b
echo 1 > "$T/cego"
trem "merge sem confirmação não reaponta" "merge 1 --merge" 1 2
disse "  e avisa que não confirmou" "1 SEM CONFIRMAÇÃO do merge"
rm "$T/cego"
trem "  e a viagem seguinte completa a pilha" "edit 2;merge 2 --merge;edit 3;merge 3 --merge" 1 2 3

[ "$fails" -eq 0 ] || { echo "$fails caso(s) falharam"; exit 1; }
echo "todos os casos passaram"
