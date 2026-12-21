#!/usr/bin/env bash
# Trem de merge: para cada PR, atualiza com a main, espera o CI completo (os checks de REQUIRED_CHECKS presentes e nada
# pendente), confere o review do bot do Codex (thread P1 sem resolver, ou erro ao ler as threads = fica de fora;
# CODEX_GATE=off desliga) e mergeia. PR sozinho entra com squash e o branch é apagado; PR de pilha (tem filho, ou era
# filho de um que entrou) entra com merge commit e o branch fica: apagar o pai fecharia os filhos. Depois do merge, os
# filhos são reapontados para a main. Passe a pilha de baixo para cima. PR com falha, conflito, P1 aberto ou base fora
# da main fica de fora e é relatado. O deploy sai pelo Actions (DEPLOY_AUTO).
# Uso: infra/ops/merge-train.sh <pr> [<pr>...]   (do checkout principal; gh autenticado)
# Teste: infra/ops/merge-train.test.sh (carrega só as funções, com o gh falso)

# Um resultado por nome de check. Execução cancelada de um nome que tem outra verde no mesmo commit não conta: o
# portão do Codex roda no push e no review, e uma execução cancelada ao lado da verde deixava o PR de fora (#395, #413).
# Cancelada sozinha conta como falha (o gh mostra "cancel" no --json e "fail" no texto)
CHECKS_JQ='group_by(.name)[] | any(.[]; .bucket == "pass") as $ok | .[] | select(($ok and .state == "CANCELLED") | not)
  | "\(.name)=\(if .bucket == "cancel" then "fail" else .bucket end)"'
# Começo do nome de cada check que todo PR tem, um por linha. Logo depois do update-branch, o GitHub ainda não registrou
# todos: "nada pendente" com a lista incompleta não é CI verde (#2249). Pulado conta como presente.
REQUIRED_CHECKS=${REQUIRED_CHECKS:-'checks (
E2E (
Visual (
Segredos (
build
valida stack
contrato OpenAPI
Codex sem P1 aberto'}
missing_checks() {  # missing_checks <nome=balde, um por linha>
  local req
  while IFS= read -r req; do
    [ -z "$req" ] || awk -v r="$req" 'index($0, r) == 1 { ok = 1 } END { exit !ok }' <<< "$1" || echo "$req"
  done <<< "$REQUIRED_CHECKS"
}
# CI completo = checks obrigatórios presentes, nada pendente e a mesma lista em duas leituras seguidas (60 s)
wait_ci() {
  local prev="" s
  for _ in $(seq 1 100); do
    s=$(gh pr checks "$1" --json name,state,bucket --jq "$CHECKS_JQ" 2>/dev/null | sort)
    if [ -n "$s" ] && ! grep -qE "=(pending|queued)" <<< "$s" && [ "$s" = "$prev" ] && [ -z "$(missing_checks "$s")" ]; then
      echo "$s" | sed 's/.*=//' | sort | uniq -c | tr '\n' ' '
      return
    fi
    prev="$s"
    sleep 60
  done
  echo "timeout"
}
# threads do Codex com selo P1 ainda sem resolver no PR (o bot comenta inline com "P1 Badge"). Erro da API ou resposta
# que não é número (mais de 100 threads: não dá para ler todas) = falha (o PR fica de fora), nunca "0 P1"
codex_p1() {
  local n
  n=$(gh api graphql -F owner=galaxie-works -F repo=galaxie-sports -F n="$1" -f query='
    query($owner:String!,$repo:String!,$n:Int!){repository(owner:$owner,name:$repo){pullRequest(number:$n){
      reviewThreads(first:100){pageInfo{hasNextPage} nodes{isResolved comments(first:1){nodes{author{login} body}}}}}}}'     --jq '.data.repository.pullRequest.reviewThreads
           | if .pageInfo.hasNextPage then "mais de 100 threads" else [.nodes[] | select(.isResolved|not)
           | .comments.nodes[0] | select((.author.login|test("codex"))
           and (.body|test("P1 Badge")))] | length end' 2>/dev/null) || return 1
  case "$n" in '' | *[!0-9]*) return 1 ;; esac
  echo "$n"
}
# Estado do PR depois do merge, com novas tentativas: uma falha de leitura não pode parecer "não entrou"
state_after_merge() {
  local s i
  for i in 1 2 3 4 5; do
    s=$(gh pr view "$1" --json state --jq .state 2>/dev/null) && [ -n "$s" ] && { echo "$s"; return; }
    [ "$i" = 5 ] || sleep 10
  done
  return 1
}
# Aponta para a main os PRs abertos sobre o branch do PR que entrou: retarget_kids <pr> <branch> <filhos>
retarget_kids() {
  local c
  for c in $3; do
    stacked+="$c "
    if gh pr edit "$c" --base main >/dev/null; then echo "$c reapontado para a main (estava sobre o #$1)"
    else echo "$c não foi reapontado (base: $2): passe o #$1 de novo no trem, junto dele, antes de apagar o branch"; fi
  done
}
# PRs que eram filhos de um que entrou: seguem como pilha (merge commit) mesmo já apontados para a main. Vale por viagem
stacked=" "
merged=()
train_pr() {
  local p=$1 st r n base head kids out
  st=$(gh pr view "$p" --json state --jq .state) || { echo "$p FICOU DE FORA (não li o PR)"; return; }
  case "$st" in
    CLOSED) echo "$p já $st"; return ;;
    MERGED)  # viagem repetida: reaponta os filhos que a anterior deixou para trás
      echo "$p já $st"
      head=$(gh pr view "$p" --json headRefName --jq .headRefName) && [ -n "$head" ] &&
        kids=$(gh pr list --base "$head" --state open --json number --jq '.[].number') ||
        { echo "$p: não listei os PRs empilhados nele"; return; }
      retarget_kids "$p" "$head" "$kids"
      return ;;
  esac
  base=$(gh pr view "$p" --json baseRefName --jq .baseRefName)
  [ "$base" = main ] || { echo "$p FICOU DE FORA (a base é '$base', não a main: o PR de baixo entra antes)"; return; }
  # sem trazer a main, o CI verde é de um código que não é o que vai entrar (já em dia também sai com 0)
  gh pr update-branch "$p" >/dev/null 2>&1 || { echo "$p FICOU DE FORA (não atualizei com a main: conflito ou erro da API)"; return; }
  sleep 45
  r=$(wait_ci "$p"); echo "$p: $r"
  echo "$r" | grep -qE "fail|timeout" && { echo "$p FICOU DE FORA (CI)"; return; }
  if [ "${CODEX_GATE:-on}" != off ]; then
    sleep 120  # o review do Codex costuma chegar alguns minutos depois do push
    n=$(codex_p1 "$p") || { echo "$p FICOU DE FORA (não li as threads do Codex)"; return; }
    [ "$n" -eq 0 ] || { echo "$p FICOU DE FORA (Codex: $n P1 sem resolver)"; return; }
  fi
  head=$(gh pr view "$p" --json headRefName --jq .headRefName) && [ -n "$head" ] ||
    { echo "$p FICOU DE FORA (não li o branch do PR)"; return; }
  kids=$(gh pr list --base "$head" --state open --json number --jq '.[].number') ||
    { echo "$p FICOU DE FORA (não listei os PRs empilhados)"; return; }
  if [ -n "$kids" ] || [[ "$stacked" == *" $p "* ]]; then
    out=$(gh pr merge "$p" --merge 2>&1 | tail -1)
  else
    out=$(gh pr merge "$p" --squash --delete-branch 2>&1 | tail -1)
  fi
  st=$(state_after_merge "$p") ||
    { echo "$p SEM CONFIRMAÇÃO do merge (não li o estado): confira e passe de novo no trem, com os filhos: ${kids//$'\n'/ }"; return; }
  [ "$st" = MERGED ] || { echo "$p FICOU DE FORA: $out"; return; }
  merged+=("$p")
  retarget_kids "$p" "$head" "$kids"
}
[ "${BASH_SOURCE[0]}" = "$0" ] || return 0  # carregado pelo teste: só as funções
cd "${GALAXIE_ROOT:-$(git -C "$(dirname "$0")" worktree list --porcelain 2>/dev/null | sed -n '1s/^worktree //p')}" || exit 1
for p in "$@"; do train_pr "$p"; done
echo "MERGEADOS: ${merged[*]}"
