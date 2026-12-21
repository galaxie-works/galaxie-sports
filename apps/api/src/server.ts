import Fastify, { type FastifyContextConfig, type FastifyInstance, type FastifyRequest } from 'fastify';
import type { Redis } from 'ioredis';
import type { ShopFetch } from '@galaxie/engage';
import type { SettingsSecretBox } from '@galaxie/runtime-config/sealed';
import type { MediaDenylist } from '@galaxie/apisports-client';
import { pingDb, type Database } from '@galaxie/db';
import { loadWtwConfig, type WtwConfig } from '@galaxie/where-to-watch';
import {
  FanTokenTtl,
  MemoryFanRevocations,
  RedisFanRevocations,
  registerFanAuth,
  type FanRevocations,
} from './engage/fan-auth.js';
import { startModerationPurge } from './engage/moderation-purge.js';
import { MemoryDailyUsage, RedisDailyUsage } from './engage/daily-usage.js';
import { FanAgeGate } from './engage/age-gate.js';
import { fanRoutes, type FanRoutesDeps } from './engage/fan-routes.js';
import {
  COMMUNITY_APP_KEY_HEADER,
  COMMUNITY_APP_KEY_RE,
  communityAppInternalRoutes,
  communityAppRoutes,
} from './engage/community-app-routes.js';
import {
  MemoryPresenceCounter,
  PresenceMaxGames,
  presenceRoutes,
  RedisPresenceCounter,
  startPresencePurge,
} from './engage/presence-routes.js';
import { moderationRoutes } from './engage/moderation-routes.js';
import { chatRoutes } from './chat/routes.js';
import { RedisChatRoomStats } from './chat/room-stats.js';
import { chatSponsorRoutes } from './chat/sponsor-routes.js';
import {
  communityFeedRoutes,
  startCommunityPurge,
  type CommunityFeedRoutesDeps,
} from './engage/community-feed-routes.js';
import { communityPollRoutes } from './engage/community-poll-routes.js';
import { communityTriviaRoutes, type CommunityTriviaRoutesDeps } from './engage/community-trivia-routes.js';
import { communityBracketRoutes } from './engage/community-bracket-routes.js';
import { RoomPollFeed } from './engage/room-poll-feed.js';
import { ChatVisibilityFeed } from './chat/visibility-feed.js';
import { ChatCosmosHost } from './chat/cosmos-host.js';
import { ChatHighlightFeed } from './chat/highlight-feed.js';
import { communityRoutes } from './engage/community-routes.js';
import { CommunityAutoPosts, startCommunityAutoPosts } from './engage/community-auto-posts.js';
import { startPostPhotoRetry } from './engage/community-post-photo.js';
import { ChatHub, removedRoomKey } from './chat/hub.js';
import { gameRoutes } from './game/routes.js';
import { GameScorer, startGameSweep } from './game/scorer.js';
import { LiveRanking } from './game/live-ranking.js';
import { startFraudSweep } from './game/fraud.js';
import { BracketScorer, startBracketSweep } from './engage/community-bracket-sweep.js';
import { startCampaignSweep } from './game/campaigns.js';
import { ChatGameFeed } from './chat/game.js';
import { MemoryChatPeak, RedisChatPeak } from './chat/peak.js';
import { RedisFloodGuard } from './chat/flood.js';
import { ChatCosmos, type ChatReportInput } from './chat/cosmos.js';
import { CommunityCosmos, type CommunityReportInput } from './engage/community-cosmos.js';
import { glossarySlang } from './chat/cosmos-context.js';
import { loadGlossary } from '@galaxie/knowledge';
import { clocksFor } from './engage/moderation-routes.js';
import { RedisBotGuard } from './chat/bot.js';
import { MemoryReactionCounter, RedisReactionCounter } from './chat/reactions.js';
import type { ChatStreamOptions } from './chat/stream.js';
import type { FanTokenSigner } from './engage/fan-token.js';
import { AdminGuard, type AdminGuardOptions } from './admin/guard.js';
import { loadPlans, type PlanCatalog } from './admin/plans.js';
import { entitlementsResolver } from './auth/entitlements.js';
import { configureFanTenantAccess, fanTenantAccess } from './engage/fan-tenant.js';
import { competitionCoverageIndex, guardCoverageItem } from './data-coverage/scope.js';
import { sportGuard } from './auth/sport-guard.js';
import type { Entitlements } from '@galaxie/billing';
import { adminRoutes } from './admin/routes.js';
import {
  assertModule,
  Authenticator,
  type AuthenticatorOptions,
  type TenantContext,
  withEntitlements,
} from './auth/authenticator.js';
import {
  APP_ID_HEADER,
  assertPublishableRoute,
  PgPublishableStore,
  PublishableAuthenticator,
  publishableKeyFrom,
  requestOrigin,
  type PublishableAuthenticatorOptions,
  type PublishableStore,
} from './auth/publishable.js';
import { PgTenantStore, type TenantStore } from './auth/tenant-store.js';
import { AuthThrottle, type AuthThrottleOptions } from './auth/throttle.js';
import { RedisVerifiedKeyStore } from './auth/verified-keys.js';
import { ChangeFeedListener, type ChangeFeedOptions } from './cache/change-feed.js';
import { EDGE_TTL_HEADER, guardEdgeTtl } from './cache/edge.js';
import { NoopCdnPurger, type CdnPurger } from './cache/purger.js';
import { MemoryResponseCache, RedisResponseCache, type ResponseCache } from './cache/store.js';
import type { AppContext, SemanticConfig } from './context.js';
import {
  DbCustomLogos,
  StaticCustomLogos,
  VariantResponseCache,
  type CustomLogos,
} from './assets/custom-logos.js';
import { ProblemError, problems, registerErrorHandling } from './errors.js';
import { RulesRegistry } from './events/rules-registry.js';
import { MemoryRateLimiter, RedisRateLimiter, type RateLimiter } from './rate-limit.js';
import {
  apiKeyFrom,
  queryKeyRetired,
  queryKeyUsed,
  QUERY_KEY_RETIRED_DETAIL,
  QUERY_KEY_DEPRECATION_HEADERS,
  registerRealtime,
  streamTokenFrom,
  type RealtimeOptions,
} from './realtime/index.js';
import { StreamTokenSigner } from './realtime/stream-token.js';
import { docsRoutes } from './routes/docs.js';
import { cosmosStripeRoutes } from './routes/internal/cosmos-stripe.js';
import { billingStripeRoutes } from './routes/billing-stripe.js';
import {
  ageVerificationConfigFromEnv,
  ageVerificationFanRoutes,
  ageVerificationWebhookRoutes,
  type AgeVerificationConfig,
} from './age-verification/routes.js';
import { guardianConfigFromEnv, guardianRoutes, type GuardianConfig } from './guardian/routes.js';
import { internalShopRoutes } from './routes/internal/shop.js';
import { galaxieShopTenants, shopRoutes } from './routes/v1/shop.js';
import { ShopClickRecorder, shopClickRoutes } from './shop/clicks.js';
import { MEDIA_MAX_PARAM_LENGTH, mediaRoutes } from './routes/media.js';
import { configureMediaProxy } from './util.js';
import { ShopClickSigner } from './shop/click-token.js';
import { ShopOffers } from './shop/offers.js';
import { internalWhereToWatchRoutes } from './routes/internal/where-to-watch.js';
import { Lineup, type LineupOptions } from './lineup/availability.js';
import { ClientChannelLists } from './channel-list/lists.js';
import { mirrorRoutes } from './routes/mirror.js';
import { apiLoggerOptions, registerObservability } from './observability.js';
import { accountRoutes } from './routes/v1/account.js';
import { v1Routes } from './routes/v1/index.js';
import { registerCors, type CorsOptions } from './security/cors.js';
import { registerSecurityHeaders, type SecurityHeadersOptions } from './security/headers.js';
import {
  MemoryUsageBackend,
  RedisUsageBackend,
  UsageCounter,
  utcDay,
  type UsageBackend,
} from './usage/counter.js';
import { QuotaGuard, type QuotaStatus } from './usage/quota.js';
import { UsagePersister } from './usage/store.js';
import { AccessErrorRecorder, type AccessError } from './usage/access-errors.js';
import {
  MemoryModuleUsageMeter,
  ModuleUsagePersister,
  RedisModuleUsageMeter,
  type ModuleUsageMeter,
} from './engage/module-usage.js';

export interface ServerOptions {
  db?: Database;
  /** Regrava o relatório de env da API em ops.runtime_env quando ele some com a API no ar (#2616). */
  rewriteEnvReport?: () => Promise<void>;
  /**
   * Rota `/mirror/:sport/*` (espelho compatível com o formato do fornecedor de dados). Fora da superfície pública desde
   * 04/12/2026 (#1845, decisão do Wagner: o fornecedor não pode ser dedutível pela API): padrão desligada; o `main.ts`
   * liga só com `MIRROR_ROUTE=on` (uso interno; nenhum ambiente liga hoje). Desligada, a rota responde 404 e `/v1/sports`
   * e `/v1/navigation` saem com `mirror: null`.
   */
  mirrorRoute?: boolean;
  /**
   * Varreduras em segundo plano da Gamificação: pontuador (#942), antifraude (#934) e Campanhas (#941). Padrão:
   * ligadas, salvo `BACKGROUND_SWEEPS=off`. Os testes de integração desligam: a varredura do servidor do próprio
   * arquivo, com o relógio real, disputava com as chamadas diretas de relógio fixo do teste (#1744).
   */
  backgroundSweeps?: boolean;
  /** Valkey/Redis: cache de respostas e rate limit compartilhados. Sem ele, usa memória. */
  redis?: Redis;
  /** Prefixo das chaves no Valkey (permite isolar ambientes/testes). Padrão `gs:`. */
  keyPrefix?: string;
  /** Shopping (#916): fetch dos conectores de loja (testes) e cofre das credenciais das lojas. */
  shopFetch?: ShopFetch;
  shopSecretBox?: Pick<SettingsSecretBox, 'open'>;
  /** Tenants da Galaxie no Shopping (#921); sem isto, vale `SHOP_GALAXIE_TENANT_IDS`. */
  shopGalaxieTenantIds?: string;
  /** Assinatura dos links de compra (#921); sem isto, a chave sai da SETTINGS_KEK. */
  shopClickSigner?: ShopClickSigner;
  /** Fila dos cliques do Shopping (#918); nos testes, para gravar na hora. */
  shopClickRecorder?: ShopClickRecorder;
  logger?: boolean;
  tenantStore?: TenantStore;
  authenticator?: AuthenticatorOptions;
  /**
   * Direitos do tenant (plataforma comercial, #1137): módulos com as exceções do acordo e features. Padrão: o
   * catálogo de `config/catalog` e o banco, com cache no Valkey, quando há db; `false` desliga (os módulos vêm só das
   * colunas do tenant, como antes).
   */
  entitlements?:
    | ((
        tenantId: string,
      ) => Promise<
        (Pick<Entitlements, 'modules' | 'features'> & Partial<Pick<Entitlements, 'limits' | 'tiers'>>) | null
      >)
    | false;
  /** Chaves publicáveis (`x-galaxie-publishable-key`); padrão: Postgres, quando há db. */
  publishableStore?: PublishableStore;
  publishableAuthenticator?: PublishableAuthenticatorOptions;
  /**
   * Limite de tentativas de autenticação fora do cache, por IP e por prefixo, antes do banco e do
   * scrypt (AUTH_ATTEMPTS_PER_MINUTE, padrão 60). `false` desliga (só testes).
   */
  authThrottle?: AuthThrottleOptions | false;
  /**
   * Rate limit da chave publicável, por chave × IP (todas as rotas somadas), por janela.
   * Padrão 60 (PUBLISHABLE_RATE_LIMIT_PER_MINUTE); nunca acima do limite do tenant.
   */
  publishableRateLimitPerMinute?: number;
  cache?: ResponseCache;
  rateLimiter?: RateLimiter;
  /** Janela do rate limit (ms). Padrão 60 s; o limite vem do tenant (rate_limit_per_minute). */
  rateLimitWindowMs?: number;
  /** Purge da CDN chamado pelo change feed (main.ts: Cloudflare com CLOUDFLARE_ZONE_ID e CLOUDFLARE_PURGE_TOKEN). */
  cdnPurger?: CdnPurger;
  /** Escuta `ops.change_feed` e purga o cache (requer db). */
  changeFeed?: boolean | ChangeFeedOptions;
  /** ASSETS_PUBLIC_BASE_URL. */
  assetsBaseUrl?: string;
  /**
   * URL neutra das imagens do fornecedor (#1844): liga a rota `/media` e faz o `assetUrl` trocar o prefixo do
   * fornecedor no bucket e a CDN dele por ela. Sem a opção, as imagens saem pela URL de sempre.
   */
  mediaProxy?: { publicUrl: string; secret: string; storageBase: string; fetch?: typeof fetch };
  /**
   * Flag ASSETS_CUSTOM_LOGOS (acervo customizado de logos): `true` relê do banco a cada 15 s (requer db);
   * um `CustomLogos` fixo nos testes. Ausente = desligada.
   */
  customLogos?: boolean | CustomLogos;
  /** URL pública anunciada no OpenAPI. */
  publicUrl?: string;
  /** Configuração do onde assistir (padrão: carregada de config/ na primeira rota interna que usar). */
  wtwConfig?: WtwConfig;
  /** Tempo real: `GET /v1/stream` (SSE) com fan-out via Valkey (requer db). */
  realtime?: boolean | RealtimeOptions;
  /** Tamanho máximo do corpo das requisições (bytes). Padrão 64 KiB. */
  bodyLimit?: number;
  /** `trustProxy` do Fastify (IP real atrás de proxy/CDN; ver TRUST_PROXY). Padrão false. */
  trustProxy?: boolean | string | string[];
  /** Headers de segurança (HSTS etc.). */
  security?: SecurityHeadersOptions;
  /** CORS estrito; ausente ou sem origens = nenhum header CORS. */
  cors?: CorsOptions;
  /** Rotas /internal/admin/* (só registradas com ao menos um hash de chave administrativa e banco). */
  admin?: AdminGuardOptions & { plans?: PlanCatalog };
  /**
   * App da Comunidade (#1029): domínio base dos subdomínios e hashes da chave do servidor do app
   * (`/internal/community-app`). Sem domínio, as rotas respondem 503; sem chave, as internas ficam desligadas.
   */
  communityApp?: { baseDomain?: string; keyHashes: string[]; ipAllowlist?: string[] };
  /** Contadores de uso por tenant × dia × rota. Padrão: Valkey (ou memória sem Valkey); false desliga. */
  usage?: UsageBackend | false;
  /** Envio do buffer de uso ao backend (ms; padrão 1000) e consolidação no Postgres (ms; padrão 60000). */
  usageFlushIntervalMs?: number;
  usagePersistIntervalMs?: number;
  /**
   * Consolida o uso no Postgres (api.usage_daily). Padrão: sim, com banco. false: só conta no Valkey (o candidato do
   * deploy, que não pode misturar o uso dele, com outro prefixo e outro epoch, no ledger da produção).
   */
  usagePersist?: boolean;
  /**
   * Erros de acesso por tenant (#1007: diagnóstico de chaves no painel), em api.access_error_daily. Padrão: com banco e
   * `usagePersist`; false desliga; um recorder pronto entra no lugar (testes).
   */
  accessErrors?: AccessErrorRecorder | false;
  /**
   * Medição de uso dos módulos de engajamento (#1018), consolidada em api.module_usage_monthly. Padrão: Valkey (ou
   * memória sem Valkey); false desliga. Segue `usagePersist` para consolidar ou não.
   */
  moduleUsage?: ModuleUsageMeter | false;
  /**
   * Assinatura do token do torcedor (`gft_`, #937): FAN_TOKEN_SECRET. Ausente ou null, as rotas do torcedor
   * respondem 503 (um segredo aleatório por processo não vale com várias instâncias).
   */
  fanTokens?: FanTokenSigner | null;
  /** Moderação da foto de perfil (#1025); os testes passam a própria para esperar o resultado. */
  fanAvatarCheck?: FanRoutesDeps['avatarCheck'];
  /** Moderação da foto do post de membro nas Comunidades (#946); testes trocam. */
  communityPhotoCheck?: CommunityFeedRoutesDeps['photoCheck'];
  /** Chamada da Cosmos nas perguntas de trivia sugeridas (#956); testes trocam o cliente do modelo. */
  triviaCosmos?: CommunityTriviaRoutesDeps['cosmosTask'];
  /** Marca de Perfil excluído (Valkey; memória sem Valkey). */
  fanRevocations?: FanRevocations;
  /** Diretório dos regulamentos (padrão: config/rules do monorepo). */
  rulesDir?: string;
  /** URLs de mídia bloqueadas (config/assets/denylist.yaml). */
  mediaDenylist?: MediaDenylist;
  /** Relógio injetável (testes de momentum/agenda). */
  now?: () => Date;
  /** Chat ao vivo (#964): intervalo do lote e opções do stream (testes). */
  chat?: { intervalMs?: number; stream?: ChatStreamOptions };
  /** Piso editorial da semântica e pasta da base (SEMANTIC_MIN_REVIEW_STATUS, KNOWLEDGE_DIR). */
  semantic?: SemanticConfig;
  /** Grade de canais e ofertas: piso editorial (LINEUP_MIN_REVIEW_STATUS) e consultas (fixas nos testes). */
  lineup?: LineupOptions;
  /** Webhook do Stripe da Cosmos AI (#993); padrão: STRIPE_WEBHOOK_SECRET do ambiente. */
  cosmos?: { stripeWebhookSecret?: string };
  /**
   * Webhook do Stripe da assinatura das organizações (F4 #1638); padrão: STRIPE_BILLING_WEBHOOK_SECRET e
   * STRIPE_SECRET_KEY do ambiente.
   */
  billingStripe?: { webhookSecret?: string; secretKey?: string; fetchImpl?: typeof fetch };
  /** Verificação de idade da Galaxie (#1109); padrão: DIDIT_API_KEY, DIDIT_WORKFLOW_ID e DIDIT_WEBHOOK_SECRET. */
  ageVerification?: AgeVerificationConfig;
  /** Autorização do responsável pelo fluxo da Galaxie (#1108); padrão: GUARDIAN_CONTACT_KEY, SMTP_* e GUARDIAN_PAGE_URL. */
  guardian?: GuardianConfig;
}

/** Limite fixo da chave secreta de teste, por rota (docs/politica-de-chaves.md §1). */
export /** Sinais de visualização do widget por chave publicável × IP por minuto (#1138). */
const BEACON_RATE_LIMIT_PER_MINUTE = 6;
/** Chave de app (#703): metade do da chave de site, por chave × IP (um app aberto faz poucos pedidos por minuto). */
const APP_KEY_RATE_LIMIT_PER_MINUTE = 30;
const TEST_KEY_RATE_LIMIT_PER_MINUTE = 60;

/** Rota no contador de uso: as de chave de teste ganham o prefixo `test:` (contadas à parte). */
export const usageRoute = (env: 'live' | 'test', route: string) => (env === 'test' ? `test:${route}` : route);

/** Monta a API sem iniciar o listener — usado pelo main.ts e pelos testes (inject). */
export function buildServer(options: ServerOptions = {}): FastifyInstance {
  // a URL neutra vale para todo `assetUrl` do processo (as rotas montam as URLs longe daqui)
  configureMediaProxy(
    options.mediaProxy
      ? { publicUrl: options.mediaProxy.publicUrl, secret: options.mediaProxy.secret }
      : null,
  );
  const ageVerificationConfig = options.ageVerification ?? ageVerificationConfigFromEnv();
  // o serializer de requisição (apiLoggerOptions) não inclui headers: chaves nunca vão para o log
  const app = Fastify({
    logger: options.logger ? apiLoggerOptions() : false,
    bodyLimit: options.bodyLimit ?? 64 * 1024,
    trustProxy: options.trustProxy ?? false,
    requestTimeout: 30_000,
    // o token de /media/<token>.<ext> passa dos 100 caracteres do padrão (caminhos longos de imagem)
    routerOptions: { maxParamLength: MEDIA_MAX_PARAM_LENGTH },
  });
  // Tabela de rotas para a auditoria de autenticação/validação (security.test.ts).
  const routeTable: { method: string; url: string; config: FastifyContextConfig }[] = [];
  app.addHook('onRoute', (r) => {
    for (const method of [r.method].flat()) routeTable.push({ method, url: r.url, config: r.config ?? {} });
  });
  app.decorate('routeTable', routeTable);
  const metrics = registerObservability(app, { db: options.db });
  const prefix = options.keyPrefix ?? 'gs:';
  // Ranking provisório ao vivo (#1371): só com Valkey (as réplicas veem o mesmo sorted set)
  const liveRanking = options.redis
    ? new LiveRanking(options.redis, prefix, { now: () => (options.now?.() ?? new Date()).getTime() })
    : undefined;

  const baseCache =
    options.cache ??
    (options.redis ? new RedisResponseCache(options.redis, prefix) : new MemoryResponseCache());
  const logos: CustomLogos =
    typeof options.customLogos === 'object'
      ? options.customLogos
      : options.customLogos && options.db
        ? new DbCustomLogos(options.db, {
            ...(options.rewriteEnvReport ? { rewriteEnvReport: options.rewriteEnvReport } : {}),
            onError: (err) =>
              app.log.warn({ err }, 'flag ASSETS_CUSTOM_LOGOS indisponível; mantendo a última'),
          })
        : new StaticCustomLogos(false);
  if (logos instanceof DbCustomLogos) {
    app.addHook('onReady', async () => logos.start());
    app.addHook('onClose', async () => logos.stop());
  }
  // a versão da flag dos logos entra na chave: trocar a flag não serve resposta velha
  const cache = new VariantResponseCache(baseCache, logos);
  const limiter =
    options.rateLimiter ??
    (options.redis ? new RedisRateLimiter(options.redis, prefix) : new MemoryRateLimiter());
  const windowMs = options.rateLimitWindowMs ?? 60_000;
  const throttle =
    options.authThrottle === false
      ? undefined
      : new AuthThrottle(limiter, {
          windowMs,
          ...options.authThrottle,
          onError: (err) => app.log.warn({ err }, 'limite de tentativas de autenticação indisponível'),
        });
  const accessErrors =
    options.accessErrors === false
      ? undefined
      : (options.accessErrors ??
        (options.db && options.usagePersist !== false
          ? new AccessErrorRecorder(options.db, {
              onError: (err) => app.log.warn({ err }, 'falha ao consolidar erros de acesso'),
              onDropped: (dropped) =>
                app.log.warn({ dropped }, 'erros de acesso descartados no minuto (teto de combinações)'),
            })
          : undefined));
  // nunca lança: diagnóstico não pode pular a cota nem o limite que vêm logo depois
  const accessError = (e: AccessError) => {
    try {
      accessErrors?.record(e);
    } catch {
      // segue
    }
  };
  if (accessErrors) {
    app.addHook('onReady', async () => accessErrors.start());
    app.addHook('onClose', async () => accessErrors.stop());
  }
  const store = options.tenantStore ?? (options.db ? new PgTenantStore(options.db) : undefined);
  const resolveEntitlements = entitlementsResolver(options, prefix, app.log);
  // cliente do torcedor (#2005, #2014): direitos do acordo, módulos fechados e estado, guardados por 30 s
  const fanTenant = options.db
    ? configureFanTenantAccess(options.db, { rights: resolveEntitlements?.resolve, now: options.now })
    : undefined;
  const invalidateTenant =
    resolveEntitlements || fanTenant
      ? async (id: string) => {
          // antes e depois de apagar os direitos no Valkey: quem ler no meio não fica com o direito velho por 30 s.
          // O acesso registrado para este banco pode ser o de outro servidor no mesmo processo (testes): esquece os dois.
          const forget = () => {
            fanTenant?.forget(id);
            if (options.db) fanTenantAccess(options.db).forget(id);
          };
          forget();
          await resolveEntitlements?.invalidate(id);
          forget();
        }
      : undefined;
  // cobertura por pacotes (#1763): competições do tenant com recorte; sem banco, nada é filtrado. As rotas de um item
  // (competição, evento) respondem 403 COMPETITION_NOT_IN_PLAN fora da cobertura; as listas filtram
  if (options.db && options.entitlements !== false) {
    app.decorate('competitionCoverage', competitionCoverageIndex(options.db));
    app.addHook('preHandler', guardCoverageItem);
  }
  // esportes do plano (#2000): `?sport=`, item de competição, time ou evento e rota de esporte fixo fora do plano → 403
  if (options.db) app.addHook('preHandler', sportGuard(options.db));
  const authenticator = store
    ? new Authenticator(store, {
        ...(throttle ? { throttle } : {}),
        onDenied: accessError,
        // chaves já verificadas, compartilhadas entre instâncias: instância nova não as trata como ataque
        ...(options.redis ? { verifiedKeys: new RedisVerifiedKeyStore(options.redis, prefix) } : {}),
        ...options.authenticator,
      })
    : undefined;
  const realtimeOptions: RealtimeOptions = typeof options.realtime === 'object' ? options.realtime : {};
  // token curto do SSE (POST /v1/stream/token → /v1/stream?token=): só com o tempo real ligado
  const streamTokens =
    options.realtime && options.db
      ? new StreamTokenSigner({ secret: realtimeOptions.streamTokenSecret })
      : undefined;
  // `?key=` no SSE (obsoleto): um aviso por tenant por dia UTC
  const queryKeyWarned = new Set<string>();
  const publishableStore =
    options.publishableStore ?? (options.db ? new PgPublishableStore(options.db) : undefined);
  const publishable = publishableStore
    ? new PublishableAuthenticator(publishableStore, {
        ...(throttle ? { throttle } : {}),
        onDenied: accessError,
        ...options.publishableAuthenticator,
      })
    : undefined;
  const publishableLimit = options.publishableRateLimitPerMinute ?? 60;
  let wtwConfig = options.wtwConfig;
  const adminGuard = options.admin?.keyHashes.length ? new AdminGuard(options.admin) : undefined;
  const ctx: AppContext = {
    db: options.db,
    cache,
    assetsBaseUrl: options.assetsBaseUrl,
    logos,
    adminGuard,
    wtwConfig: () => (wtwConfig ??= loadWtwConfig()),
    rules: new RulesRegistry(options.rulesDir),
    mediaDenylist: options.mediaDenylist,
    now: options.now ?? (() => new Date()),
    ...(options.semantic ? { semantic: options.semantic } : {}),
    lineup: new Lineup(options.lineup),
    channelLists: new ClientChannelLists(),
    mirrorRoute: options.mirrorRoute ?? false,
  };
  const usageBackend =
    options.usage === false
      ? undefined
      : (options.usage ??
        (options.redis ? new RedisUsageBackend(options.redis, prefix) : new MemoryUsageBackend()));
  const usage = usageBackend
    ? new UsageCounter(usageBackend, {
        flushIntervalMs: options.usageFlushIntervalMs ?? 1000,
        onError: (err) => app.log.warn({ err }, 'contadores de uso indisponíveis'),
      })
    : undefined;

  const quota = usageBackend
    ? new QuotaGuard(usageBackend, {
        ...(options.now ? { now: options.now } : {}),
        // o total do dia soma o consolidado no Postgres: uma perda do Valkey não zera a cota
        ...(options.db ? { db: options.db } : {}),
      })
    : undefined;
  // um evento (log) por tenant, dia e nível: o aviso de 80% e o corte de 110% (alerta e e-mail ficam com quem
  // consome os logs; a API não envia e-mail)
  const quotaEvents = new Set<string>();
  const quotaEvent = (
    request: FastifyRequest,
    tenant: TenantContext,
    level: 'warn' | 'over' | 'blocked',
    limit: number,
  ) => {
    const k = `${utcDay()}|${tenant.tenantId}|${level}`;
    if (quotaEvents.has(k)) return;
    if (quotaEvents.size > 10_000) quotaEvents.clear();
    quotaEvents.add(k);
    request.log.warn(
      {
        tenant: tenant.slug,
        quota: limit,
        event: level === 'warn' ? 'quota.warning' : level === 'over' ? 'quota.overage' : 'quota.exceeded',
      },
      level === 'warn'
        ? 'cota diária: tenant passou de 80%'
        : level === 'over'
          ? 'cota diária: widgets passaram de 110% (excedente, sem bloqueio)'
          : 'cota diária: tenant bloqueado (110% na chave secreta ou teto da publicável)',
    );
  };

  registerErrorHandling(app);
  registerSecurityHeaders(app, options.security);
  // cache de borda (#1257): a marca do Worker só sai em resposta que a regra aceita (erro, no-store, /internal,
  // admin, SSE e escrita nunca), e nunca acima do teto, ponha quem pôr
  app.addHook('onSend', async (request, reply, payload) => {
    if (!reply.hasHeader(EDGE_TTL_HEADER)) return payload;
    const edge = guardEdgeTtl({
      method: request.method,
      url: request.url,
      status: reply.statusCode,
      cacheControl: reply.getHeader('cache-control'),
      hasAuthorization: Boolean(request.headers.authorization),
      route: request.routeOptions.config,
      value: reply.getHeader(EDGE_TTL_HEADER),
    });
    if (edge === undefined) reply.removeHeader(EDGE_TTL_HEADER);
    else reply.header(EDGE_TTL_HEADER, String(edge));
    return payload;
  });
  if (options.cors?.origins.length || publishable)
    registerCors(app, options.cors ?? { origins: [] }, publishable);
  app.decorateRequest('tenant', null);
  app.decorateRequest('reauthenticate', null);
  const fanRevocations =
    options.fanRevocations ??
    (options.redis ? new RedisFanRevocations(options.redis, prefix) : new MemoryFanRevocations());
  const fanAgeGate = options.db
    ? new FanAgeGate(options.db, {
        onDenied: (d) =>
          metrics.fanAgeDenied.inc({ reason: d.reason, capability: d.capability, country: d.country }),
        // limite diário do painel do responsável (#1111): minutos com atividade, no Valkey
        usage: options.redis ? new RedisDailyUsage(options.redis, prefix) : new MemoryDailyUsage(),
        onUsageError: (err) => app.log.warn({ err }, 'uso do dia do torcedor indisponível'),
        // o mesmo relógio das rotas: o teste que fixa a hora não vê o minuto virar no meio
        ...(options.now ? { now: () => options.now!().getTime() } : {}),
      })
    : null;
  // Chat ao vivo (#964): lotes de 1 s pelo Valkey e faixa de conexões (D6)
  const chatHub = new ChatHub({
    ...(options.redis ? { redis: options.redis } : {}),
    keyPrefix: prefix,
    logger: app.log,
    ...(options.chat?.intervalMs ? { intervalMs: options.chat.intervalMs } : {}),
    // métricas do chat (#980): lotes por modo e o tempo da gravação até a entrega, mensagem a mensagem
    onDelivered: (batch, _listeners, at) => {
      metrics.chat.batches.inc({ mode: batch.crowd ? 'crowd' : 'normal' });
      for (const m of batch.messages) {
        // a liberada pela moderação (#1705) esperou a equipe, não o lote: fica fora do tempo de entrega
        if ((m as { released?: boolean }).released) continue;
        const created = Date.parse((m as { created_at?: string }).created_at ?? '');
        if (Number.isFinite(created)) metrics.chat.delivery.observe(Math.max(0, at - created) / 1000);
      }
    },
  });
  metrics.chat.viewers.source = () => chatHub.rooms();
  const chatPeak = options.redis ? new RedisChatPeak(options.redis, prefix) : new MemoryChatPeak();
  // reações (#967): contador no Valkey, comum a todas as instâncias
  const chatReactions = options.redis
    ? new RedisReactionCounter(options.redis, prefix)
    : new MemoryReactionCounter();
  app.addHook('onReady', () => chatHub.start());
  app.addHook('onClose', () => chatHub.stop());
  // enquete ao vivo na Sala do Jogo (#984): aviso do Postgres e resultado agregado por segundo
  const roomPolls = options.db
    ? new RoomPollFeed({
        db: options.db,
        hub: chatHub,
        logger: app.log,
        ...(options.now ? { now: options.now } : {}),
      })
    : undefined;
  if (roomPolls) {
    app.addHook('onReady', () => roomPolls.start());
    app.addHook('onClose', () => roomPolls.stop());
  }
  // mensagem tirada do ar ou devolvida pela equipe no painel (#1705): aviso do Postgres até a sala aberta
  const chatVisibility = options.db
    ? new ChatVisibilityFeed({ db: options.db, hub: chatHub, logger: app.log })
    : undefined;
  if (chatVisibility) {
    app.addHook('onReady', () => chatVisibility.start());
    app.addHook('onClose', () => chatVisibility.stop());
  }
  // destaques do anfitrião (#968): aviso do Postgres até a sala aberta
  const chatHighlights = options.db
    ? new ChatHighlightFeed({ db: options.db, hub: chatHub, logger: app.log })
    : undefined;
  if (chatHighlights) {
    app.addHook('onReady', () => chatHighlights.start());
    app.addHook('onClose', () => chatHighlights.stop());
  }
  registerFanAuth(app, {
    signer: options.fanTokens ?? null,
    publishable,
    revocations: fanRevocations,
    limiter,
    windowMs,
    gate: fanAgeGate,
    tenant: fanTenant ?? null,
  });

  // Autenticação, módulo do plano, uso e rate limit — rotas com `config.module` ou `config.authenticated`.
  // A chave secreta (`x-galaxie-key`) tem precedência; sem ela, vale a publicável, só para leitura.
  app.addHook('onRequest', async (request, reply) => {
    const module = request.routeOptions.config?.module;
    if (!module && !request.routeOptions.config?.authenticated) return;
    // ordem: chave secreta no header > token do SSE (`?token=`) > `?key=` (obsoleto) > chave publicável
    const streamToken = streamTokenFrom(request);
    const secretKey = streamToken ? undefined : apiKeyFrom(request);
    const pk = secretKey || streamToken ? undefined : publishableKeyFrom(request);
    // `?key=` no SSE acabou no Sunset (#1649): 401 antes de olhar a chave, que veio na URL
    if (secretKey && queryKeyRetired(request, options.now?.() ?? new Date()))
      throw problems.invalidKey(QUERY_KEY_RETIRED_DETAIL);
    let authenticate: (maxAgeMs?: number) => Promise<TenantContext>;
    let origin = pk ? requestOrigin(request) : undefined;
    if (streamToken) {
      if (!authenticator || !streamTokens)
        throw problems.degraded('Authentication unavailable: database not configured.');
      const claims = streamTokens.verify(streamToken);
      if (!claims)
        throw problems.invalidKey(
          'Invalid or expired stream token: request a new one with POST /v1/stream/token.',
        );
      // o stream aberto revalida a CHAVE que pediu o token (revogação encerra em até 60 s)
      authenticate = async (maxAgeMs?: number) => {
        const ctx = await authenticator.authenticateProvenKey(claims.keyPrefix, claims.keyId, { maxAgeMs });
        if (ctx.tenantId !== claims.tenantId) throw problems.invalidKey();
        return ctx;
      };
    } else if (pk) {
      assertPublishableRoute(request);
      if (!publishable) throw problems.degraded('Authentication unavailable: database not configured.');
      const appHeader = request.headers[APP_ID_HEADER];
      const appId = typeof appHeader === 'string' ? appHeader : undefined;
      authenticate = () => publishable.authenticate(pk, origin, { ip: request.ip }, appId);
    } else {
      if (!authenticator) throw problems.degraded('Authentication unavailable: database not configured.');
      authenticate = (maxAgeMs?: number) =>
        authenticator.authenticate(secretKey, { ip: request.ip, maxAgeMs });
    }
    if (resolveEntitlements) {
      const raw = authenticate;
      authenticate = async (maxAgeMs?: number) => {
        const ctx = await raw(maxAgeMs);
        try {
          const ent = await resolveEntitlements.resolve(ctx.tenantId);
          return ent ? withEntitlements(ctx, ent) : ctx;
        } catch (err) {
          // direitos indisponíveis: segue com os módulos das colunas do tenant (fail-open, como o rate limit)
          request.log.warn({ err }, 'direitos do tenant indisponíveis');
          return ctx;
        }
      };
    }
    const tenant = await authenticate();
    // SSE com o token curto no navegador (#1700): a página do cliente recebe CORS quando a origem dela está nas
    // chaves publicáveis do mesmo tenant. Sem `Origin` (backend, curl) nada muda.
    const pageOrigin = request.headers.origin;
    if (streamToken && publishable && typeof pageOrigin === 'string' && pageOrigin) {
      try {
        if (await publishable.isTenantOrigin(tenant.tenantId, pageOrigin)) origin = pageOrigin;
      } catch (err) {
        // origens indisponíveis: o stream abre sem CORS (o backend do cliente segue funcionando)
        request.log.warn({ err }, 'origens do tenant indisponíveis para o CORS do SSE');
      }
    }
    if (secretKey && queryKeyUsed(request)) {
      // `?key=` aceito até o Sunset (o corte está acima); o cliente troca para o token curto (docs/05 §5.1)
      reply.headers(QUERY_KEY_DEPRECATION_HEADERS);
      const warnKey = `${utcDay()}|${tenant.tenantId}`;
      if (!queryKeyWarned.has(warnKey)) {
        if (queryKeyWarned.size > 10_000) queryKeyWarned.clear();
        queryKeyWarned.add(warnKey);
        request.log.warn(
          {
            tenant: tenant.slug,
            event: 'sse.query_key_deprecated',
            sunset: QUERY_KEY_DEPRECATION_HEADERS.sunset,
          },
          'SSE com a chave secreta em ?key= (obsoleto): o tenant precisa trocar para POST /v1/stream/token',
        );
      }
    }
    // só depois de a origem conferir com a chave (CORS da resposta)
    if (origin) request.publishableOrigin = origin;
    request.tenant = tenant;
    // conexões longas (SSE) revalidam a mesma chave periodicamente (revogação, suspensão, plano)
    request.reauthenticate = authenticate;
    const route = `${request.method} ${request.routeOptions.url ?? request.url}`;
    const keyPrefix = tenant.keyPrefix ?? '';
    if (module && !tenant.modules.includes(module))
      accessError({ tenantId: tenant.tenantId, reason: 'module_not_in_plan', keyPrefix, detail: module });
    if (module) assertModule(tenant, module);

    // sinal de visualização do widget (meterBeacon): balde próprio, fora da cota e do uso
    const beacon = request.routeOptions.config?.meterBeacon === true;
    // cota diária de produção (a chave de teste fica fora): aviso a partir de 80%, 429 a partir de 110%. A chave
    // publicável (widgets) só recebe o aviso: acima da cota vira excedente, nunca bloqueio (#1137)
    let quotaCounted: QuotaStatus | null = null;
    if (quota && !beacon && tenant.env === 'live' && tenant.dailyRequestQuota) {
      const enforce = tenant.keyKind === 'secret';
      try {
        const q = await quota.check(tenant.tenantId, tenant.dailyRequestQuota, { enforce });
        if (q.level !== 'blocked') quotaCounted = q;
        reply
          .header('x-galaxie-quota-limit', String(q.limit))
          .header('x-galaxie-quota-remaining', String(Math.max(0, q.limit - q.used)));
        if (q.level !== 'ok') {
          reply.header('x-galaxie-quota-warning', `${Math.floor((q.used / q.limit) * 100)}%`);
          quotaEvent(request, tenant, q.level, q.limit);
        }
        if (q.level === 'blocked') {
          accessError({ tenantId: tenant.tenantId, reason: 'quota_exceeded', keyPrefix });
          throw problems.quotaExceeded(q.limit, q.resetSec);
        }
      } catch (err) {
        if (err instanceof ProblemError) throw err;
        // contadores indisponíveis não derrubam a API (fail-open), como o rate limit
        request.log.warn({ err }, 'cota diária indisponível');
      }
    }
    // rate limit depois da cota (o bloqueado pela cota não gasta o limite por minuto) e antes do uso (#2002): a
    // requisição recusada com 429 não soma no uso (cobrança, relatório) e devolve a vaga que tomou na cota
    // publicável: limite próprio por chave × IP (o tráfego vem de muitos torcedores, não do backend);
    // secreta de teste: balde próprio por rota, com limite fixo (não consome o da produção)
    // sinal de visualização do widget: balde próprio e apertado por chave × IP (uma página manda um ou dois por carga)
    const [limitKey, limit] = beacon
      ? [
          `beacon:${tenant.keyId}:${request.ip}`,
          Math.min(BEACON_RATE_LIMIT_PER_MINUTE, tenant.rateLimitPerMinute),
        ]
      : tenant.keyKind === 'publishable'
        ? [
            `pk:${tenant.keyId}:${request.ip}`,
            Math.min(
              tenant.appKey ? Math.min(APP_KEY_RATE_LIMIT_PER_MINUTE, publishableLimit) : publishableLimit,
              tenant.rateLimitPerMinute,
            ),
          ]
        : tenant.env === 'test'
          ? [
              `test:${tenant.tenantId}:${route}`,
              Math.min(TEST_KEY_RATE_LIMIT_PER_MINUTE, tenant.rateLimitPerMinute),
            ]
          : [`${tenant.tenantId}:${route}`, tenant.rateLimitPerMinute];
    try {
      const r = await limiter.hit(limitKey, limit, windowMs);
      const resetSec = Math.ceil(r.resetMs / 1000);
      reply
        .header('x-ratelimit-limit', String(r.limit))
        .header('x-ratelimit-remaining', String(r.remaining))
        .header('x-ratelimit-reset', String(resetSec));
      if (!r.allowed) {
        if (quotaCounted && quota) {
          quota.release(tenant.tenantId);
          reply.header(
            'x-galaxie-quota-remaining',
            String(Math.max(0, quotaCounted.limit - quotaCounted.used + 1)),
          );
        }
        accessError({ tenantId: tenant.tenantId, reason: 'rate_limited', keyPrefix, detail: route });
        throw problems.rateLimited(resetSec);
      }
    } catch (err) {
      if (err instanceof ProblemError) throw err;
      // rate limit indisponível não derruba a API (fail-open), mas fica registrado
      request.log.warn({ err }, 'rate limit indisponível');
    }
    // chave de teste: uso contado à parte (`test:<rota>`), fora da cota e de qualquer cobrança
    if (!beacon) usage?.record(tenant.tenantId, usageRoute(tenant.env, route));
  });

  // Vivacidade: o processo responde. É o healthcheck do Docker, que decide se o Traefik manda tráfego e se o
  // contêiner é reiniciado (infra/healthcheck/selfheal.mjs); por isso não olha dependência nenhuma.
  app.get('/health', async () => ({ status: 'ok', service: 'galaxie-sports-api' }));

  // Prontidão, para o monitor externo e o Prometheus: sem Postgres a API não serve dado (503); sem Valkey ela
  // segue com cache e rate limit em modo degradado (200 "degraded"). Timeout curto por dependência.
  // docs/runbooks/alertas-e-monitoramento.md
  app.get('/health/ready', async (_req, reply) => {
    const db = options.db;
    const redis = options.redis;
    const [postgres, valkey] = await Promise.all([
      db ? probe(() => pingDb(db), READY_TIMEOUT_MS) : Promise.resolve('unconfigured' as const),
      redis ? probe(() => redis.ping(), READY_TIMEOUT_MS) : Promise.resolve('unconfigured' as const),
    ]);
    const status =
      postgres !== 'ok' ? 'unavailable' : valkey === 'ok' || valkey === 'unconfigured' ? 'ok' : 'degraded';
    return reply.code(postgres === 'ok' ? 200 : 503).send({ status, checks: { postgres, valkey } });
  });

  app.get('/health/db', async (_req, reply) => {
    if (!options.db)
      return reply.code(503).send({ status: 'unavailable', reason: 'database not configured' });
    await pingDb(options.db);
    return { status: 'ok' };
  });

  // link de compra assinado (#921): só a vitrine da Galaxie assina, e a rota de cliques confere
  const shopSigner = options.shopClickSigner ?? ShopClickSigner.fromEnv();
  // Shopping (#916, #921): uma instância só, para o cache das lojas e das ofertas valer nas duas rotas
  const shopOffers = options.db
    ? new ShopOffers({
        db: options.db,
        redis: options.redis ?? null,
        keyPrefix: prefix,
        metrics: app.metrics,
        log: app.log,
        now: ctx.now,
        ...(options.shopFetch ? { fetch: options.shopFetch } : {}),
        ...(options.shopSecretBox ? { box: options.shopSecretBox } : {}),
      })
    : undefined;

  app.register(async (instance) => {
    await docsRoutes(instance, { publicUrl: options.publicUrl });
    if (options.mediaProxy) await mediaRoutes(instance, options.mediaProxy);
    await v1Routes(instance, ctx);
    if (ctx.mirrorRoute) await mirrorRoutes(instance, ctx);
    await internalWhereToWatchRoutes(instance, ctx);
    await internalShopRoutes(instance, ctx, { offers: shopOffers });
    await shopRoutes(instance, ctx, {
      offers: shopOffers,
      publicUrl: options.publicUrl,
      galaxieTenants: galaxieShopTenants(options.shopGalaxieTenantIds ?? process.env.SHOP_GALAXIE_TENANT_IDS),
      signer: shopSigner,
      now: ctx.now,
    });
    await shopClickRoutes(instance, {
      db: options.db,
      signer: shopSigner,
      limiter,
      now: ctx.now,
      ...(options.shopClickRecorder ? { recorder: options.shopClickRecorder } : {}),
      ...(options.shopSecretBox ? { box: options.shopSecretBox } : {}),
    });
    await accountRoutes(instance, { db: options.db, usage: usageBackend });
    await fanRoutes(instance, {
      db: options.db,
      signer: options.fanTokens ?? null,
      ttl: new FanTokenTtl(options.db),
      revocations: fanRevocations,
      ...(options.fanAvatarCheck ? { avatarCheck: options.fanAvatarCheck } : {}),
      gate: fanAgeGate,
    });
    await communityAppRoutes(instance, {
      db: options.db,
      signer: options.fanTokens ?? null,
      revocations: fanRevocations,
      baseDomain: options.communityApp?.baseDomain,
      ...(options.now ? { now: options.now } : {}),
    });
    await ageVerificationFanRoutes(instance, {
      db: options.db,
      config: ageVerificationConfig,
      now: options.now,
    });
    await guardianRoutes(instance, {
      db: options.db,
      config: options.guardian ?? guardianConfigFromEnv(),
      limiter,
      invalidate: (tenantId, profileId) => fanAgeGate?.invalidate(tenantId, profileId),
      dailyLimit: fanAgeGate ? (fan) => fanAgeGate.dailyLimit(fan) : undefined,
      ageVerification: ageVerificationConfig,
      now: options.now,
    });
    await presenceRoutes(instance, {
      db: options.db,
      counter: options.redis ? new RedisPresenceCounter(options.redis, prefix) : new MemoryPresenceCounter(),
      maxGames: new PresenceMaxGames(options.db),
    });
    if (options.db) {
      const stopPurge = startPresencePurge(options.db, instance.log);
      instance.addHook('onClose', async () => stopPurge());
      // apagamento automático da moderação e do chat: só com MODERATION_PURGE=on em Ajustes
      const stopModerationPurge = startModerationPurge(options.db, instance.log);
      instance.addHook('onClose', async () => stopModerationPurge());
    }
    // Cosmos da sala do chat (#981): só age no cliente com a função de moderação ligada para o chat
    const chatDb = options.db;
    const chatCosmos = chatDb
      ? new ChatCosmos(chatDb, {
          clocksFor: (t, c, at) => clocksFor(chatDb, t, c, at),
          onRemoved: (t, fixtureId, id) => chatHub.broadcast(removedRoomKey(t, fixtureId), { id }),
          // gírias de torcida do idioma (glossário da base semântica) no contexto da sala (#981, parte 2)
          slang: glossarySlang(() =>
            loadGlossary(...(options.semantic?.knowledgeDir ? [options.semantic.knowledgeDir] : [])).then(
              (terms) =>
                terms.map((t) => ({ term: t.entry.term, locale: t.locale, category: t.entry.category })),
            ),
          ),
        })
      : undefined;
    if (chatCosmos) instance.addHook('onClose', async () => chatCosmos.drain());
    // Cosmos das Comunidades (#1665): só age no cliente com a função de moderação ligada para as Comunidades
    const communityCosmos = chatDb
      ? new CommunityCosmos(chatDb, { clocksFor: (t, c, at) => clocksFor(chatDb, t, c, at) })
      : undefined;
    if (communityCosmos) instance.addHook('onClose', async () => communityCosmos.drain());
    await moderationRoutes(instance, {
      db: options.db,
      now: options.now,
      gate: fanAgeGate,
      ...(chatCosmos
        ? { onChatReport: (r: ChatReportInput) => chatCosmos.submitReport(r).then(() => undefined) }
        : {}),
      ...(communityCosmos
        ? {
            onCommunityReport: (r: CommunityReportInput) =>
              communityCosmos.submitReport(r).then(() => undefined),
          }
        : {}),
    });
    await chatRoutes(instance, {
      db: options.db,
      now: options.now,
      cosmos: chatCosmos,
      hub: chatHub,
      peak: chatPeak,
      reactions: chatReactions,
      // anti-flood por pessoa no Valkey (todas as instâncias contam juntas); sem Valkey, em memória
      ...(options.redis ? { flood: new RedisFloodGuard(options.redis, prefix) } : {}),
      // detecção de robô (#1290), no mesmo Valkey
      ...(options.redis ? { bot: new RedisBotGuard(options.redis, prefix) } : {}),
      stream: options.chat?.stream,
      // pico por sala (#987) no mesmo Valkey; o pico do mês vai para a medição do módulo
      ...(options.redis ? { roomStats: new RedisChatRoomStats(options.redis, prefix) } : {}),
      usage: () => app.moduleUsage,
      polls: roomPolls,
      highlights: chatHighlights,
    });
    // patrocínio da sala (#985): faixa, mensagem fixada e cor da marca
    await chatSponsorRoutes(instance, { db: options.db, now: options.now });
    // Gamificação (#942): Palpite individual e Ranking
    await gameRoutes(instance, {
      db: options.db,
      now: options.now,
      assetsBaseUrl: options.assetsBaseUrl,
      liveRanking,
    });
    await communityRoutes(instance, { db: options.db, now: options.now });
    await communityFeedRoutes(instance, {
      db: options.db,
      now: options.now,
      photoCheck: options.communityPhotoCheck,
      cosmos: communityCosmos,
    });
    await communityPollRoutes(instance, { db: options.db, now: options.now, roomPolls });
    await communityTriviaRoutes(instance, {
      db: options.db,
      now: options.now,
      cosmosTask: options.triviaCosmos,
    });
    await communityBracketRoutes(instance, { ctx, now: options.now });
    if (options.db) {
      const stopCommunityPurge = startCommunityPurge(options.db, instance.log);
      instance.addHook('onClose', async () => stopCommunityPurge());
    }
  });

  // escopo próprio: o corpo cru do webhook do provedor da verificação de idade (#1109)
  app.register(ageVerificationWebhookRoutes, {
    db: options.db,
    config: ageVerificationConfig,
    meter: () => app.moduleUsage,
    now: options.now,
  });

  // escopo próprio: o parser de corpo cru do webhook não vale para as outras rotas
  app.register(cosmosStripeRoutes, {
    db: options.db,
    webhookSecret: options.cosmos?.stripeWebhookSecret ?? process.env.STRIPE_WEBHOOK_SECRET,
    now: options.now,
  });

  // escopo próprio, como o da Cosmos: o corpo cru da assinatura do Stripe (F4 #1638)
  app.register(billingStripeRoutes, {
    db: options.db,
    webhookSecret: options.billingStripe?.webhookSecret ?? process.env.STRIPE_BILLING_WEBHOOK_SECRET,
    secretKey: options.billingStripe?.secretKey ?? process.env.STRIPE_SECRET_KEY,
    ...(invalidateTenant ? { invalidate: invalidateTenant } : {}),
    now: options.now,
    fetchImpl: options.billingStripe?.fetchImpl,
  });

  if (options.admin?.keyHashes.length && options.db) {
    const guard = adminGuard!;
    const plans = options.admin.plans ?? loadPlans();
    app.register(adminRoutes, {
      db: options.db,
      guard,
      plans,
      usage: usageBackend,
      ...(invalidateTenant ? { onTenantChanged: invalidateTenant } : {}),
    });
  }

  if (options.communityApp?.keyHashes.length) {
    const appOptions = options.communityApp;
    app.register(communityAppInternalRoutes, {
      db: options.db,
      signer: options.fanTokens ?? null,
      revocations: fanRevocations,
      ttl: new FanTokenTtl(options.db),
      baseDomain: appOptions.baseDomain,
      guard: new AdminGuard({
        keyHashes: appOptions.keyHashes,
        ...(appOptions.ipAllowlist ? { ipAllowlist: appOptions.ipAllowlist } : {}),
        header: COMMUNITY_APP_KEY_HEADER,
        keyPattern: COMMUNITY_APP_KEY_RE,
      }),
      ...(options.now ? { now: options.now } : {}),
    });
  }

  if (usage) {
    const persister =
      options.db && usageBackend && options.usagePersist !== false
        ? new UsagePersister(options.db, usageBackend, {
            intervalMs: options.usagePersistIntervalMs ?? 60_000,
            onError: (err) => app.log.warn({ err }, 'falha ao consolidar uso'),
          })
        : undefined;
    app.addHook('onReady', async () => {
      usage.start();
      persister?.start();
    });
    app.addHook('onClose', async () => {
      persister?.stop();
      await usage.stop();
    });
  }

  // medição dos módulos de engajamento (#1018): as rotas do engajamento registram por `app.moduleUsage`
  const moduleUsage =
    options.moduleUsage === false
      ? undefined
      : (options.moduleUsage ??
        (options.redis ? new RedisModuleUsageMeter(options.redis, prefix) : new MemoryModuleUsageMeter()));
  if (moduleUsage) {
    app.decorate('moduleUsage', moduleUsage);
    const persister =
      options.db && options.usagePersist !== false
        ? new ModuleUsagePersister(options.db, moduleUsage, {
            onError: (err) => app.log.warn({ err }, 'falha ao consolidar uso por módulo'),
          })
        : undefined;
    app.addHook('onReady', async () => persister?.start());
    app.addHook('onClose', async () => persister?.stop());
  }

  if (options.changeFeed && options.db) {
    const cdnPurger: CdnPurger = options.cdnPurger ?? new NoopCdnPurger();
    const listener = new ChangeFeedListener(options.db, cache, cdnPurger, {
      onGapAbandoned: (gap) => metrics.gapsAbandoned.inc({ consumer: 'cache-purge', reason: gap.reason }),
      ...(typeof options.changeFeed === 'object' ? options.changeFeed : {}),
      logger: app.log,
    });
    app.decorate('changeFeed', listener);
    app.addHook('onReady', async () => listener.start());
    app.addHook('onClose', async () => {
      await listener.stop();
      await cdnPurger.close?.();
    });
  }

  if (options.realtime && options.db) {
    registerRealtime(app, {
      db: options.db,
      ...(options.redis ? { redis: options.redis } : {}),
      keyPrefix: prefix,
      options: {
        onGapAbandoned: (gap) => metrics.gapsAbandoned.inc({ consumer: 'sse', reason: gap.reason }),
        ...realtimeOptions,
      },
      tokens: streamTokens!,
      metrics: {
        connections: (open) => metrics.sseConnections.set(open),
        rejected: (reason) => metrics.sseRejected.inc({ reason }),
      },
    });
    // o jogo dentro do chat (#965): gol, cartão vermelho, VAR, início, intervalo e fim viram mensagem da sala
    // a Cosmos como anfitriã (#1828): destaque nos lances e resumo no intervalo e no fim, nas salas em que o cliente a ligou
    const cosmosHost = new ChatCosmosHost(options.db, { logger: app.log });
    const gameFeed = new ChatGameFeed(options.db, chatHub, {
      assetsBaseUrl: options.assetsBaseUrl,
      logger: app.log,
      onWrite: (w) => cosmosHost.handle(w),
    });
    if (app.realtime) app.realtime.subscribe(gameFeed.handle);
    else app.log.warn('chat: tempo real desligado, o jogo não entra no chat');
    // o resumo da Cosmos no intervalo e no fim roda fora do reconcile: espera o que está em andamento ao desligar
    app.addHook('onClose', () => cosmosHost.drain());
  }

  // pontuador do Palpite (#942): provisório pelo tempo real, definitivo pela varredura (que também cobre o tempo real
  // desligado)
  if (options.db) {
    const scorer = new GameScorer(options.db, { logger: app.log, ...(liveRanking ? { liveRanking } : {}) });
    if (app.realtime) app.realtime.subscribe(scorer.handle);
    const sweeps = options.backgroundSweeps ?? process.env.BACKGROUND_SWEEPS !== 'off';
    if (!sweeps) app.log.warn('gamificação: varreduras em segundo plano desligadas (BACKGROUND_SWEEPS=off)');
    const off = () => {};
    const stopSweep = sweeps ? startGameSweep(scorer, app.log) : off;
    // antifraude (#934): os alertas para revisão humana, a cada 15 min
    const stopFraud = sweeps ? startFraudSweep(options.db, app.log) : off;
    // Campanhas (#941, #945): fecha o Ranking e atribui os Prêmios no fim do período, a cada 10 min
    const stopCampaigns = sweeps ? startCampaignSweep(options.db, app.log) : off;
    app.addHook('onClose', async () => {
      stopSweep();
      stopFraud();
      stopCampaigns();
    });
    // posts automáticos do jogo no Feed das Comunidades (#1367): tempo real e varredura de 10 min
    const autoPosts = new CommunityAutoPosts(options.db, { logger: app.log });
    if (app.realtime) app.realtime.subscribe(autoPosts.handle);
    const stopAutoPosts = startCommunityAutoPosts(autoPosts, app.log);
    app.addHook('onClose', async () => stopAutoPosts());
    const stopPhotoRetry = startPostPhotoRetry(options.db, app.log);
    app.addHook('onClose', async () => stopPhotoRetry());
    // Palpite de chaveamento (#961): pontua cada fase decidida, a cada 10 min
    const stopBracket = sweeps
      ? startBracketSweep(new BracketScorer({ ...ctx, db: options.db }, app.log), app.log)
      : off;
    app.addHook('onClose', async () => stopBracket());
  }

  return app;
}

declare module 'fastify' {
  interface FastifyInstance {
    changeFeed?: ChangeFeedListener;
    /** Medição de uso dos módulos de engajamento (#1018). */
    moduleUsage?: ModuleUsageMeter;
    routeTable: { method: string; url: string; config: FastifyContextConfig }[];
  }
}

/** Timeout de cada dependência no /health/ready (o monitor externo espera alguns segundos; isto fica bem abaixo). */
const READY_TIMEOUT_MS = 1_500;

async function probe(check: () => Promise<unknown>, timeoutMs: number): Promise<'ok' | 'timeout' | 'error'> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), timeoutMs);
  });
  try {
    return await Promise.race([
      check().then(
        () => 'ok' as const,
        () => 'error' as const,
      ),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}
