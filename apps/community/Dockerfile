# syntax=docker/dockerfile:1.7
# Imagem do App da Comunidade (#1029, Next.js standalone). Build a partir da raiz do monorepo:
#   docker build -f apps/community/Dockerfile -t galaxie-sports-community .
# Em runtime: GALAXIE_API_URL (interna, ex.: http://api:8080), GALAXIE_PUBLIC_API_URL (a do navegador) e
# GALAXIE_APP_KEY (gs_app_…). Passos em docs/runbooks/app-da-comunidade.md.
ARG NODE_IMAGE=node:24.24.0-alpine

# ── build: instala o workspace e compila o app e as dependências internas (topológico) ──
FROM ${NODE_IMAGE} AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true NEXT_TELEMETRY_DISABLED=1 NEXT_OUTPUT=standalone
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
# o pnpm da versão do packageManager, instalado pelo npm: o pnpm 12 traz o binário em dependências opcionais,
# que o corepack não instala (e o Node 25+ nem traz mais o corepack)
RUN npm install -g "$(node -p "require('./package.json').packageManager")"
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm fetch --frozen-lockfile
COPY . .
# --trust-lockfile: a conferência da política de segurança do lockfile pede rede; ela já rodou no fetch acima e no CI
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile --offline --trust-lockfile
# nenhuma página chama a API no build: todas dependem do host do pedido
RUN pnpm --filter "@galaxie/community..." run build
RUN mkdir -p /out \
 && cp -r apps/community/.next/standalone/. /out/ \
 && mkdir -p /out/apps/community/.next \
 && cp -r apps/community/.next/static /out/apps/community/.next/static

# ── runtime: Node + tini, usuário sem privilégios ──
FROM ${NODE_IMAGE} AS runtime
RUN apk add --no-cache tini
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3100 HOSTNAME=0.0.0.0
WORKDIR /srv
COPY --from=build --chown=node:node /out ./
COPY infra/healthcheck/selfheal.mjs infra/healthcheck/selfheal.sh /usr/local/lib/galaxie/
ARG IMAGE_HASH=dev
ENV GALAXIE_IMAGE_HASH=${IMAGE_HASH}
USER node
EXPOSE 3100
# Vivacidade sem depender da API nem do host (/robots.txt sai do próprio Next)
HEALTHCHECK --interval=15s --timeout=6s --start-period=20s --retries=3 \
  CMD sh /usr/local/lib/galaxie/selfheal.sh http "http://127.0.0.1:${PORT:-3100}/robots.txt"
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "--max-old-space-size=256", "--max-semi-space-size=16", "apps/community/server.js"]
