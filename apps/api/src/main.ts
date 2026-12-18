import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Redis } from 'ioredis';
import { parse } from 'yaml';
import { MediaDenylist, type MediaDenylistEntry } from '@galaxie/apisports-client';
import { closeDb, createDb, readRuntimeOverrides, reportRuntimeEnv } from '@galaxie/db';
import { applyOverrides, lineupMinReviewStatus } from '@galaxie/runtime-config';
import { envReportWithKek, settingsSecretBox } from '@galaxie/runtime-config/sealed';
import { CloudflareCdnPurger, cloudflarePurgeConfig } from './cache/cloudflare-purger.js';
import { hardeningFromEnv } from './config.js';
import type { ReviewStatus } from './context.js';
import { FanTokenSigner } from './engage/fan-token.js';
import { chatStreamOptionsFromEnv } from './chat/stream-env.js';
import { streamTokenSecretFromEnv } from './realtime/stream-token.js';
import { buildServer } from './server.js';
import { mediaProxyFromEnv } from './routes/media.js';

/** config/assets/denylist.yaml (ou MEDIA_DENYLIST_PATH): mídia que nunca aparece reescrita no espelho. */
function loadDenylist(): MediaDenylist | undefined {
  const path =
    process.env.MEDIA_DENYLIST_PATH ??
    fileURLToPath(new URL('../../../config/assets/denylist.yaml', import.meta.url));
  if (!existsSync(path)) return undefined;
  const doc = parse(readFileSync(path, 'utf8')) as { denylist?: MediaDenylistEntry[] } | null;
  return new MediaDenylist(doc?.denylist ?? []);
}
const mediaDenylist = loadDenylist();

// perfil `api`: statement/lock/idle-in-transaction curtos (consulta presa solta a conexão antes do timeout da requisição)
const db = process.env.DATABASE_URL
  ? createDb(process.env.DATABASE_URL, { profile: 'api', applicationName: 'galaxie-api' })
  : undefined;

const REVIEW_STATUSES: ReviewStatus[] = ['draft', 'reviewed', 'approved'];
const minReviewStatus = process.env.SEMANTIC_MIN_REVIEW_STATUS as ReviewStatus | undefined;
if (minReviewStatus && !REVIEW_STATUSES.includes(minReviewStatus))
  throw new Error(
    `SEMANTIC_MIN_REVIEW_STATUS inválido: ${minReviewStatus} (use draft, reviewed ou approved)`,
  );

/**
 * Painel de Ajustes → Operação: as flags que a API lê (intervalo do ao vivo, planos e reserva nas
 * métricas) valem do banco na partida (banco > env > padrão; mudanças exigem reiniciar a API). O env do
 * contêiner vai para ops.runtime_env, com segredos só como configurado/não configurado.
 */
let rewriteEnvReport: (() => Promise<void>) | undefined;
if (db) {
  try {
    const containerEnv = { ...process.env };
    // segredos trocados no painel (#1087, ex.: STRIPE_WEBHOOK_SECRET) também só na partida
    const { env, applied, secrets } = applyOverrides(containerEnv, await readRuntimeOverrides(db), {
      secrets: settingsSecretBox(containerEnv),
      services: ['api'],
    });
    for (const key of [...applied, ...secrets]) process.env[key] = env[key];
    const envReport = [
      ...envReportWithKek('api', containerEnv),
      // piso editorial efetivo: a revisão semântica (Ajustes → Revisão) mostra se o item é servido hoje
      {
        key: 'SEMANTIC_MIN_REVIEW_STATUS',
        value: minReviewStatus ?? 'approved',
        configured: Boolean(minReviewStatus),
      },
    ];
    rewriteEnvReport = () => reportRuntimeEnv(db, 'api', envReport);
    await rewriteEnvReport();
  } catch (err) {
    console.warn('configuração do painel indisponível na partida; seguindo com o env', err);
  }
}
// piso editorial da grade de canais e ofertas: lido depois das sobrescritas do painel (banco > env > padrão)
const lineupMinReview = lineupMinReviewStatus(process.env);

// commandTimeout: Valkey lento (cheio, swap, AOF reescrevendo) vira erro em 1 s, e o cache e o rate limit seguem
// o caminho de falha deles, em vez de a requisição esperar o comando para sempre
const redisCommandTimeoutMs = Number(process.env.REDIS_COMMAND_TIMEOUT_MS) || 1_000;
const redis = process.env.REDIS_URL
  ? new Redis(process.env.REDIS_URL, {
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      commandTimeout: redisCommandTimeoutMs,
    })
  : undefined;
redis?.on('error', () => {}); // reconexão automática; falhas de cache/rate limit são registradas por requisição

const port = Number(process.env.API_PORT ?? 8080);
const hardening = hardeningFromEnv();
// purge por tag na Cloudflare (#1257): CLOUDFLARE_ZONE_ID + CLOUDFLARE_PURGE_TOKEN; sem as duas, NoopCdnPurger.
// O log do purger só é usado depois da partida (o change feed começa no onReady), quando `app` já existe.
const cdnPurge = cloudflarePurgeConfig(process.env);
const cdnPurger = cdnPurge.config
  ? new CloudflareCdnPurger({
      ...cdnPurge.config,
      logger: {
        info: (obj, msg) => app.log.info(obj, msg),
        warn: (obj, msg) => app.log.warn(obj, msg),
      },
    })
  : undefined;
// imagens do fornecedor pela URL neutra /media (#1844); um servidor por processo (o assetUrl lê a configuração do módulo)
const mediaProxy = mediaProxyFromEnv(process.env);
const app = buildServer({
  ...hardening,
  // espelho fora da superfície pública (#1845): só com MIRROR_ROUTE=on
  mirrorRoute: process.env.MIRROR_ROUTE === 'on',
  ...(cdnPurger ? { cdnPurger } : {}),
  ...(db ? { db } : {}),
  ...(rewriteEnvReport ? { rewriteEnvReport } : {}),
  ...(redis ? { redis } : {}),
  // prefixo próprio no Valkey (cache, rate limit, uso, liderança e canal do relay do SSE): o candidato do deploy
  // (api-candidate, infra/vps-telemetry/deploy-gh.sh) roda ao lado da versão no ar sem misturar as chaves dela
  ...(process.env.REDIS_KEY_PREFIX?.trim() ? { keyPrefix: process.env.REDIS_KEY_PREFIX.trim() } : {}),
  // USAGE_PERSIST=off: o uso fica só no Valkey, sem consolidar em api.usage_daily (o candidato do deploy)
  ...(process.env.USAGE_PERSIST?.trim().toLowerCase() === 'off' ? { usagePersist: false } : {}),
  logger: true,
  changeFeed: true,
  realtime: {
    maxConnectionsPerTenant: Number(process.env.SSE_MAX_CONNECTIONS_PER_TENANT ?? 100),
    // teto do processo (todos os tenants): acima dele, 503 com Retry-After em vez de estourar o mem_limit
    maxConnections: Number(process.env.SSE_MAX_CONNECTIONS ?? 1000),
    // segredo do token curto do SSE: o mesmo em todas as instâncias; vazio em produção derruba o boot (#2019)
    streamTokenSecret: streamTokenSecretFromEnv(process.env),
  },
  // stream do chat (#1708): teto de conexões por cópia e os outros ajustes, com o padrão de chat/stream.ts
  chat: { stream: chatStreamOptionsFromEnv(process.env) },
  ...(process.env.ASSETS_PUBLIC_BASE_URL ? { assetsBaseUrl: process.env.ASSETS_PUBLIC_BASE_URL } : {}),
  customLogos: true,
  // imagens do fornecedor pela URL neutra /media (#1844)
  ...(mediaProxy ? { mediaProxy } : {}),
  // token do torcedor (gft_, #937): sem FAN_TOKEN_SECRET as rotas do torcedor respondem 503
  fanTokens: FanTokenSigner.fromEnv(process.env),
  ...(process.env.RULES_DIR ? { rulesDir: process.env.RULES_DIR } : {}),
  ...(mediaDenylist ? { mediaDenylist } : {}),
  publicUrl: process.env.API_PUBLIC_URL ?? `http://localhost:${port}`,
  lineup: { minReviewStatus: lineupMinReview },
  semantic: {
    minReviewStatus: minReviewStatus ?? 'approved',
    ...(process.env.KNOWLEDGE_DIR ? { knowledgeDir: process.env.KNOWLEDGE_DIR } : {}),
  },
});

if (cdnPurge.warning) app.log.warn(cdnPurge.warning);
else if (cdnPurger) app.log.info('purge da CDN: Cloudflare, por tag');

if (hardening.admin && !hardening.admin.ipAllowlist?.length)
  app.log.warn(
    'ADMIN_IP_ALLOWLIST vazia: /internal/admin aceita qualquer IP (use só atrás de VPN/rede privada).',
  );

const shutdown = async () => {
  await app.close();
  redis?.disconnect();
  if (db) await closeDb(db);
  process.exit(0);
};
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

await app.listen({ host: '0.0.0.0', port });
