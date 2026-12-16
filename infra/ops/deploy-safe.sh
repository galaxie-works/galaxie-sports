#!/usr/bin/env bash
# PLANO B: o deploy normal roda no GitHub Actions (.github/workflows/deploy.yml; docs/runbooks/deploy-pelo-github.md).
# Antes de usar este, desligue o automático (gh variable delete DEPLOY_AUTO); a trava na VPS é a mesma dos dois.
# Deploy da main com trava e tempo máximo, da máquina de dev (Windows, Git Bash):
#   - trava por mkdir (atômico): um deploy por vez; quem chega espera;
#   - sobe o Docker Desktop, roda infra/vps-telemetry/deploy.sh com teto de 80 min (DEPLOY_TIMEOUT; o deploy espera o CI por até 20 min) (travou = falha, não espera
#     para sempre) e fecha o Docker. O espelho de assets não é mais religado: roda só como job do scheduler (com cursor);
#   - log em $GALAXIE_OPS_STATE/deploy-<rótulo>.log.
# Uso: infra/ops/deploy-safe.sh <rótulo>   (rode do checkout principal na main)
set -euo pipefail
STATE="${GALAXIE_OPS_STATE:-$HOME/.galaxie-ops}"; mkdir -p "$STATE"
LOCK="$STATE/deploy.lock"; label="${1:-deploy}"; ROOT="${GALAXIE_ROOT:-$(git -C "$(dirname "$0")" worktree list --porcelain 2>/dev/null | sed -n '1s/^worktree //p')}"
# espera com prazo (#2256): um deploy vivo segura a trava no máximo até o teto (80 min); mais velha que
# LOCK_STALE_MIN é de deploy morto e é tomada com aviso; passou de LOCK_WAIT_MIN esperando, desiste
LOCK_STALE_MIN="${LOCK_STALE_MIN:-90}"; LOCK_WAIT_MIN="${LOCK_WAIT_MIN:-100}"
waited=0
until mkdir "$LOCK" 2>/dev/null; do
  if [ -n "$(find "$LOCK" -maxdepth 0 -mmin "+$LOCK_STALE_MIN" 2>/dev/null)" ]; then
    echo "AVISO: trava $LOCK com mais de $LOCK_STALE_MIN min (deploy morto): tomando"
    rmdir "$LOCK" 2>/dev/null || true
    continue
  fi
  if [ "$waited" -ge $((LOCK_WAIT_MIN * 60)) ]; then
    echo "FAIL  esperei $LOCK_WAIT_MIN min pela trava $LOCK: outro deploy segue rodando"
    exit 1
  fi
  sleep 20; waited=$((waited + 20))
done
trap 'rmdir "$LOCK" 2>/dev/null || true' EXIT
cd "$ROOT" || exit 1
git fetch -q origin && { [ "$(git branch --show-current)" = main ] && git merge -q --ff-only origin/main || true; }
git log --oneline -1 origin/main
powershell -NoProfile -Command "Start-Process 'C:\Program Files\Docker\Docker\Docker Desktop.exe'" || true
for _ in $(seq 1 60); do docker info >/dev/null 2>&1 && break; sleep 3; done
code=0
timeout "${DEPLOY_TIMEOUT:-80m}" bash infra/vps-telemetry/deploy.sh > "$STATE/deploy-$label.log" 2>&1 || code=$?
[ $code -eq 124 ] && echo "deploy TRAVOU (${DEPLOY_TIMEOUT:-80m}) — ver $STATE/deploy-$label.log" || echo "deploy exit=$code"
grep -E "^(FAIL|WARN|PASS  IA)|ok ·|Migrations|release " "$STATE/deploy-$label.log" | tail -10 || true
powershell -NoProfile -Command "Get-Process 'Docker Desktop','com.docker.backend','com.docker.build' -ErrorAction SilentlyContinue | Stop-Process -Force; wsl --terminate docker-desktop" >/dev/null 2>&1 || true
echo "docker fechado"
exit $code
