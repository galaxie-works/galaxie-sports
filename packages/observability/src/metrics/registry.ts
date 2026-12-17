import { performance } from 'node:perf_hooks';
import { API_SPORTS, utcDayString, type QuotaPolicy } from '@galaxie/apisports-client';
import { varOutcomeOf } from '@galaxie/contracts';
import type { Database } from '@galaxie/db';
import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';
import { aiBudget, effectiveOpsSettings, jobExpectations, type JobExpectation } from './ops.js';
import {
  aiSpendUsd,
  changeFeedConsumers,
  dbSizes,
  replicationSlots,
  exploreSummaryAge,
  recentVarDetails,
  jobStats,
  ledgerCounts,
  liveEvents,
  liveSchedulerStates,
  opsState,
  plannedBudgets,
  providerSnapshots,
  queueStats,
  rawEndpointFreshness,
  rawFreshness,
  webhookStats,
  type EndpointFreshnessRow,
  type ChangeFeedConsumerRow,
  type DbSizeData,
  type ReplicationSlotRow,
  type JobStatsRow,
  type LedgerCountRow,
  type LiveRow,
  type LiveSchedulerRow,
  type FreshnessRow,
  type OpsStateRow,
  type QueueStats,
  type WebhookStats,
} from './queries.js';
import { computeQuotaStates, type QuotaState } from './quota.js';
import { mirrorConfig } from '@galaxie/runtime-config';
import { RAW_CADENCE, rawCadence, rawCadenceMaxAgeSeconds, type RawCadence } from './raw-cadence.js';

export interface MetricsOptions {
  /** Sem banco, só as métricas de processo e de HTTP são expostas. */
  db?: Database | undefined;
  /** Política do Quota Governor por API (mesma do ingestor). Obrigatória quando há banco. */
  policyFor?: ((api: string) => QuotaPolicy) | undefined;
  /** APIs reportadas no painel de cota. Padrão: as 12 da api-sports. */
  apis?: readonly string[] | undefined;
  /** Intervalo esperado do live poller (s). Placeholder até o Live Scheduler definir o intervalo dinâmico. */
  livePollIntervalSeconds?: number | undefined;
  /** Janela (h) olhada para o frescor do raw. Padrão: 7 dias. */
  freshnessWindowHours?: number | undefined;
  /**
   * Piso (ms) do cache das consultas ao banco entre coletas: cada coletor tem o próprio intervalo (`DB_COLLECTOR_TTL_MS`,
   * de 25 s a 10 min), e este valor só o aumenta. Sem valor, vale o intervalo de cada coletor.
   */
  cacheMs?: number | undefined;
  /** Métricas padrão do Node (CPU, memória, event loop). Padrão: true. */
  defaultMetrics?: boolean | undefined;
  now?: (() => Date) | undefined;
  /** Chamado quando uma consulta de métricas falha (para log). */
  onCollectorError?: ((collector: string, err: unknown) => void) | undefined;
}

export interface GalaxieMetrics {
  registry: Registry;
  /** Latência das requisições HTTP da API (labels: method, route, status_code). */
  httpDuration: Histogram<'method' | 'route' | 'status_code'>;
  /** Streams SSE abertos neste processo. */
  sseConnections: Gauge;
  /** Aberturas de SSE recusadas: `process_limit` (503, teto do processo) ou `tenant_limit` (429). */
  sseRejected: Counter<'reason'>;
  /** Lacunas do change feed abandonadas por consumidor (`sse`, `cache-purge`): mudanças que podem ter se perdido. */
  gapsAbandoned: Counter<'consumer' | 'reason'>;
  /** Respostas das rotas cacheadas: `hit`, `miss`, `stale` (valor anterior durante o recálculo), `coalesced`. */
  cacheResults: Counter<'result'>;
  /** Recusas do portão de idade (#1106) por motivo, capacidade e país; sem identificar o torcedor. */
  fanAgeDenied: Counter<'reason' | 'capability' | 'country'>;
  /** Consultas aos conectores do Shopping (#916) por loja e resultado: `ok`, `error`, `cache` (servida do cache). */
  shopConnectorRequests: Counter<'store' | 'outcome'>;
  /** Latência das consultas aos conectores do Shopping por loja (só as que foram à loja). */
  shopConnectorDuration: Histogram<'store'>;
  /**
   * Chat ao vivo (#980). `chat.viewers` é preenchido pela API depois de criar o hub: a leitura das salas abertas neste
   * processo, para as gauges do scrape (sem fonte, as gauges ficam vazias).
   */
  chat: ChatMetrics;
}

/** Uma sala com gente neste processo: o tenant (rótulo das conexões) e quantos ouvem. */
export interface ChatRoomListeners {
  tenant: string;
  listeners: number;
}

export interface ChatMetrics {
  /** Envios por resultado: `published`, `held` (fica com o autor) ou o motivo da recusa. */
  messages: Counter<'outcome'>;
  /** Lotes entregues às conexões deste processo, por modo: `normal` ou `crowd` (#979). */
  batches: Counter<'mode'>;
  /** Da gravação da mensagem até o lote chegar às conexões deste processo (só salas com alguém ouvindo). */
  delivery: Histogram;
  /** Fonte das gauges de salas e pessoas, lida a cada scrape. */
  viewers: { source?: () => Iterable<ChatRoomListeners> };
}

/** Motivos de recusa do envio do chat (rótulo `outcome` de galaxie_chat_messages_total, criados em 0). */
export const CHAT_SEND_OUTCOMES = [
  'published',
  'held',
  'room_closed',
  'peak',
  'sanctioned',
  'guidelines',
  'too_long',
  'age_band',
  'profile_gone',
  'slow_mode',
  'filtered',
  'flood',
  'bot',
] as const;
export type ChatSendOutcome = (typeof CHAT_SEND_OUTCOMES)[number];

/**
 * Intervalo mínimo (ms) entre duas leituras do banco por coletor, por mais scrapers que haja. Só a API registra estes
 * coletores (que varrem o banco inteiro): os schedulers (ingestor, live, agents) e o worker expõem no /metrics só as
 * métricas do próprio processo (ritmo do ao vivo, fila em memória, build_info), então cada consulta roda num processo
 * só, no ritmo do scrape da API (30 s, infra/observability/prometheus/prometheus.yml). Critério: nenhum abaixo de 25 s
 * (no máximo uma leitura por scrape); os alertas que usam cada métrica toleram o atraso (o mais curto, LiveEventStale,
 * compara a idade do jogo com dois intervalos do poller e espera 1 min).
 */
export const DB_COLLECTOR_TTL_MS = {
  /** Cota do dia: painel e alertas de 5 min ou mais. */
  quota: 60_000,
  /** ops.job_run: o dado é por minuto (agendas de 1 min ou mais) e os alertas são de 10 min ou mais. */
  jobs: 60_000,
  /** Frescor do raw por esporte: alerta de 26 h. */
  freshness: 60_000,
  /** Frescor por endpoint: os alertas são de dias. */
  endpoint_freshness: 300_000,
  /**
   * Jogos em andamento: o SLO e o LiveEventStale olham a idade do jogo em segundos; fica no ritmo do scrape. Um pouco
   * abaixo dos 30 s do scrape: o prazo conta do início da leitura anterior, e com 30 s exatos um scrape que chegasse
   * alguns ms antes reaproveitaria a leitura velha (idade do jogo atrasada até 60 s).
   */
  live: 25_000,
  /** Tamanho do banco e das tabelas: muda devagar (alertas de 24 h e de tendência de 12 h). */
  db_size: 600_000,
  /** Slots de replicação (WAL retido): alertas de 15 min ou mais. */
  replication: 60_000,
  /** Atraso dos consumidores do change feed: alerta acima de 10 min. */
  change_feed: 60_000,
  /** Configuração efetiva, sinais de vida (relato a cada 30 s, alerta com 10 min) e crédito da IA (checagem horária). */
  ops: 60_000,
  /** Webhooks: atraso acima de 5 min, falhas por 15 min. */
  webhooks: 60_000,
  /** Fila de tarefas: alerta com 1 h de espera. */
  queue: 60_000,
  /** Idade do resumo do Explorar: alerta com 30 min. */
  explore: 60_000,
  /** Lances de VAR sem veredito: muda devagar. */
  var_details: 300_000,
} as const;

/** Buckets alinhados ao NFR de p95 ≤ 150 ms (docs/02 §7). */
export const HTTP_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.15, 0.25, 0.5, 1, 2.5, 5, 10];

interface GroupResult<T> {
  ok: boolean;
  data?: T;
  seconds: number;
}

/** Uma consulta compartilhada por várias métricas na mesma coleta (executa no máximo uma vez a cada `ttlMs`). */
class CollectorGroup<T> {
  private pending: Promise<GroupResult<T>> | undefined;
  private startedAt = 0;

  constructor(
    readonly name: string,
    private readonly load: () => Promise<T>,
    private readonly ttlMs: number,
    private readonly onError?: (collector: string, err: unknown) => void,
  ) {}

  get(): Promise<GroupResult<T>> {
    const now = Date.now();
    if (!this.pending || now - this.startedAt >= this.ttlMs) {
      this.startedAt = now;
      this.pending = this.run();
    }
    return this.pending;
  }

  private async run(): Promise<GroupResult<T>> {
    const start = performance.now();
    try {
      const data = await this.load();
      return { ok: true, data, seconds: (performance.now() - start) / 1000 };
    } catch (err) {
      this.onError?.(this.name, err);
      return { ok: false, seconds: (performance.now() - start) / 1000 };
    }
  }
}

function dbGauge<T, L extends string>(
  registry: Registry,
  group: CollectorGroup<T>,
  name: string,
  help: string,
  labelNames: readonly L[],
  fill: (gauge: Gauge<L>, data: T) => void,
): Gauge<L> {
  const gauge: Gauge<L> = new Gauge<L>({
    name,
    help,
    labelNames,
    registers: [registry],
    async collect() {
      const result = await group.get();
      gauge.reset();
      if (result.ok && result.data !== undefined) fill(gauge, result.data);
    },
  });
  return gauge;
}

const seconds = (d: Date) => d.getTime() / 1000;

interface OpsData {
  state: OpsStateRow;
  jobs: JobExpectation[];
  /** Mapa de frescor com os períodos do espelho do painel (os mesmos do job). */
  cadence: RawCadence[];
  ai: { dailyUsd: number | null; budgetDay: string; spentUsd: number };
}

interface QuotaData {
  dayUtc: string;
  yesterday: string;
  ledger: LedgerCountRow[];
  states: QuotaState[];
}

/** Registro Prometheus do Galaxie Sports: cota, jobs, frescor do raw, ao vivo, change feed e latência HTTP. */
export function createMetrics(options: MetricsOptions = {}): GalaxieMetrics {
  const registry = new Registry();
  if (options.defaultMetrics ?? true) collectDefaultMetrics({ register: registry });

  const httpDuration = new Histogram<'method' | 'route' | 'status_code'>({
    name: 'galaxie_http_request_duration_seconds',
    help: 'Latência das requisições HTTP da API por método, rota (template) e status',
    labelNames: ['method', 'route', 'status_code'],
    buckets: HTTP_BUCKETS,
    registers: [registry],
  });

  const sseConnections = new Gauge({
    name: 'galaxie_sse_connections_open',
    help: 'Streams SSE (GET /v1/stream) abertos neste processo da API',
    registers: [registry],
  });
  const sseRejected = new Counter<'reason'>({
    name: 'galaxie_sse_connections_rejected_total',
    help: 'Aberturas de SSE recusadas: process_limit (503, SSE_MAX_CONNECTIONS) ou tenant_limit (429)',
    labelNames: ['reason'],
    registers: [registry],
  });
  const gapsAbandoned = new Counter<'consumer' | 'reason'>({
    name: 'galaxie_change_feed_gaps_abandoned_total',
    help: 'Lacunas do ops.change_feed abandonadas pelo GapCursor (timeout depois da releitura ou max_seen)',
    labelNames: ['consumer', 'reason'],
    registers: [registry],
  });
  const cacheResults = new Counter<'result'>({
    name: 'galaxie_cache_requests_total',
    help: 'Respostas das rotas cacheadas por resultado: hit, miss, stale (servida durante o recálculo) e coalesced',
    labelNames: ['result'],
    registers: [registry],
  });
  const fanAgeDenied = new Counter<'reason' | 'capability' | 'country'>({
    name: 'galaxie_fan_age_denied_total',
    help: 'Ações do torcedor recusadas pelo portão de idade, por motivo, capacidade e país do token (#1106)',
    labelNames: ['reason', 'capability', 'country'],
    registers: [registry],
  });
  const shopConnectorRequests = new Counter<'store' | 'outcome'>({
    name: 'galaxie_shop_connector_requests_total',
    help: 'Consultas aos conectores de loja do Shopping por loja e resultado: ok, error e cache (servida do cache)',
    labelNames: ['store', 'outcome'],
    registers: [registry],
  });
  const shopConnectorDuration = new Histogram<'store'>({
    name: 'galaxie_shop_connector_duration_seconds',
    help: 'Latência das consultas aos conectores de loja do Shopping, por loja',
    labelNames: ['store'],
    buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [registry],
  });
  const chat = chatMetrics(registry);
  // séries criadas em 0: sem isso, o increase() dos alertas não vê o primeiro incremento de uma série nova
  for (const reason of ['process_limit', 'tenant_limit']) sseRejected.inc({ reason }, 0);
  for (const consumer of ['sse', 'cache-purge'])
    for (const reason of ['timeout', 'max_seen']) gapsAbandoned.inc({ consumer, reason }, 0);
  for (const result of ['hit', 'miss', 'stale', 'coalesced']) cacheResults.inc({ result }, 0);
  const runtime = {
    sseConnections,
    sseRejected,
    gapsAbandoned,
    cacheResults,
    shopConnectorRequests,
    shopConnectorDuration,
    fanAgeDenied,
    chat,
  };

  const livePoll = new Gauge({
    name: 'galaxie_live_poll_interval_seconds',
    help: 'Intervalo esperado entre atualizações ao vivo (placeholder até o Live Scheduler; LIVE_POLL_INTERVAL_SECONDS)',
    registers: [registry],
  });
  livePoll.set(options.livePollIntervalSeconds ?? 300);

  const db = options.db;
  if (!db) return { registry, httpDuration, ...runtime };

  const policyFor = options.policyFor;
  if (!policyFor) throw new Error('createMetrics: informe policyFor quando houver banco.');
  const apis = options.apis ?? API_SPORTS;
  const now = options.now ?? (() => new Date());
  const ttl = (collector: keyof typeof DB_COLLECTOR_TTL_MS) =>
    Math.max(DB_COLLECTOR_TTL_MS[collector], options.cacheMs ?? 0);
  const windowHours = options.freshnessWindowHours ?? 24 * 7;
  const onError = options.onCollectorError;

  const quota = new CollectorGroup<QuotaData>(
    'quota',
    async () => {
      const today = now();
      const dayUtc = utcDayString(today);
      const yesterday = utcDayString(new Date(today.getTime() - 86_400_000));
      const [ledger, snapshots, budgets] = await Promise.all([
        ledgerCounts(db, apis, yesterday),
        providerSnapshots(db, dayUtc),
        plannedBudgets(db, dayUtc),
      ]);
      return {
        dayUtc,
        yesterday,
        ledger,
        states: computeQuotaStates(apis, dayUtc, policyFor, ledger, snapshots, budgets),
      };
    },
    ttl('quota'),
    onError,
  );
  const jobs = new CollectorGroup<JobStatsRow[]>('jobs', () => jobStats(db), ttl('jobs'), onError);
  const freshness = new CollectorGroup<FreshnessRow[]>(
    'freshness',
    () => rawFreshness(db, apis, windowHours),
    ttl('freshness'),
    onError,
  );
  const endpointFreshness = new CollectorGroup<EndpointFreshnessRow[]>(
    'endpoint_freshness',
    () => rawEndpointFreshness(db, RAW_CADENCE),
    ttl('endpoint_freshness'),
    onError,
  );
  // eventos em andamento e estado do Live Scheduler na mesma coleta (em sequência: não aumenta a concorrência no banco)
  const live = new CollectorGroup<{ events: LiveRow[]; scheduler: LiveSchedulerRow[] }>(
    'live',
    async () => ({ events: await liveEvents(db), scheduler: await liveSchedulerStates(db) }),
    ttl('live'),
    onError,
  );
  const sizes = new CollectorGroup<DbSizeData>('db_size', () => dbSizes(db), ttl('db_size'), onError);
  const replication = new CollectorGroup<ReplicationSlotRow[]>(
    'replication',
    () => replicationSlots(db),
    ttl('replication'),
    onError,
  );
  const changeFeed = new CollectorGroup<ChangeFeedConsumerRow[]>(
    'change_feed',
    () => changeFeedConsumers(db),
    ttl('change_feed'),
    onError,
  );
  // configuração efetiva (agendas, teto da IA), sinais de vida dos schedulers e crédito/gasto da IA
  const ops = new CollectorGroup<OpsData>(
    'ops',
    async () => {
      const at = now();
      const state = await opsState(db);
      const settings = effectiveOpsSettings(state.overrides, state.reported);
      const budget = aiBudget(settings, at);
      return {
        state,
        jobs: jobExpectations(settings, at),
        cadence: rawCadence(mirrorConfig((key) => settings.get(key))),
        ai: { ...budget, spentUsd: await aiSpendUsd(db, budget.budgetDay) },
      };
    },
    ttl('ops'),
    onError,
  );
  const webhooks = new CollectorGroup<WebhookStats>(
    'webhooks',
    () => webhookStats(db),
    ttl('webhooks'),
    onError,
  );
  const queue = new CollectorGroup<QueueStats>('queue', () => queueStats(db), ttl('queue'), onError);
  const explore = new CollectorGroup<number | null>(
    'explore',
    () => exploreSummaryAge(db),
    ttl('explore'),
    onError,
  );
  // vereditos de VAR que o contrato ainda não conhece
  const varDetails = new CollectorGroup<{ detail: string; n: number }[]>(
    'var_details',
    () => recentVarDetails(db),
    ttl('var_details'),
    onError,
  );
  const groups = [
    quota,
    jobs,
    freshness,
    endpointFreshness,
    live,
    replication,
    changeFeed,
    webhooks,
    ops,
    queue,
    explore,
    varDetails,
  ] as CollectorGroup<unknown>[];

  // ── cota (fonte: ops.quota_ledger / quota_snapshot / quota_budget) ──────────────────────────────
  dbGauge(
    registry,
    quota,
    'galaxie_provider_calls',
    'Chamadas ao fornecedor registradas no ledger (hoje e ontem, UTC) por API, prioridade e desfecho',
    ['api', 'day_utc', 'period', 'priority', 'outcome'],
    (g, d) => {
      for (const r of d.ledger) {
        const period = r.dayUtc === d.dayUtc ? 'today' : r.dayUtc === d.yesterday ? 'yesterday' : 'older';
        g.set({ api: r.api, day_utc: r.dayUtc, period, priority: r.priority, outcome: r.outcome }, r.calls);
      }
    },
  );
  const perApi = (name: string, help: string, value: (s: QuotaState) => number | undefined): Gauge<'api'> =>
    dbGauge(registry, quota, name, help, ['api'], (g, d) => {
      for (const s of d.states) {
        const v = value(s);
        if (v !== undefined) g.set({ api: s.api }, v);
      }
    });
  perApi('galaxie_quota_daily_limit', 'Limite diário efetivo de chamadas por API', (s) => s.dailyLimit);
  perApi('galaxie_quota_reserve', 'Reserva (na produção, só o LIVE usa; no dev, ninguém)', (s) => s.reserve);
  perApi(
    'galaxie_quota_used',
    'Uso efetivo do dia: máximo entre o ledger e o contador do fornecedor',
    (s) => s.effectiveUsed,
  );
  perApi('galaxie_quota_remaining', 'Chamadas restantes no dia (limite − uso efetivo)', (s) => s.remaining);
  perApi('galaxie_quota_remaining_ratio', 'Fração da cota diária restante (0..1)', (s) => s.remainingRatio);
  perApi(
    'galaxie_quota_provider_used',
    'Contador do fornecedor (/status) + chamadas posteriores à leitura',
    (s) => s.providerUsed,
  );
  dbGauge(
    registry,
    quota,
    'galaxie_quota_budget',
    'Orçamento do dia por API e prioridade (plano do dia ou fatia padrão da política)',
    ['api', 'priority'],
    (g, d) => {
      for (const s of d.states) {
        for (const [priority, value] of Object.entries(s.budget)) g.set({ api: s.api, priority }, value);
      }
    },
  );

  // ── jobs (fonte: ops.job_run) ────────────────────────────────────────────────────────────────────
  dbGauge(
    registry,
    jobs,
    'galaxie_job_runs',
    'Execuções de jobs nas últimas 24 h por status',
    ['job_name', 'status'],
    (g, rows) => {
      for (const r of rows)
        for (const [status, n] of Object.entries(r.runs24h)) g.set({ job_name: r.job, status }, n);
    },
  );
  dbGauge(
    registry,
    jobs,
    'galaxie_job_consecutive_failures',
    'Falhas seguidas desde o último sucesso',
    ['job_name'],
    (g, rows) => {
      for (const r of rows) g.set({ job_name: r.job }, r.consecutiveFailures);
    },
  );
  dbGauge(
    registry,
    jobs,
    'galaxie_job_last_run_timestamp_seconds',
    'Início da execução mais recente (epoch s)',
    ['job_name'],
    (g, rows) => {
      for (const r of rows) g.set({ job_name: r.job }, seconds(r.lastStartedAt));
    },
  );
  dbGauge(
    registry,
    jobs,
    'galaxie_job_last_success_timestamp_seconds',
    'Início da última execução com sucesso (epoch s)',
    ['job_name'],
    (g, rows) => {
      for (const r of rows) if (r.lastSuccessAt) g.set({ job_name: r.job }, seconds(r.lastSuccessAt));
    },
  );
  dbGauge(
    registry,
    jobs,
    'galaxie_job_first_run_timestamp_seconds',
    'Primeira execução registrada do job (epoch s): dá idade a um job que nunca teve sucesso',
    ['job_name'],
    (g, rows) => {
      for (const r of rows) g.set({ job_name: r.job }, seconds(r.firstStartedAt));
    },
  );
  dbGauge(
    registry,
    jobs,
    'galaxie_job_running_since_timestamp_seconds',
    'Início da execução em andamento (epoch s); ausente sem execução rodando',
    ['job_name'],
    (g, rows) => {
      for (const r of rows)
        if (r.lastStatus === 'running') g.set({ job_name: r.job }, seconds(r.lastStartedAt));
    },
  );
  dbGauge(
    registry,
    jobs,
    'galaxie_job_last_duration_seconds',
    'Duração da execução mais recente já concluída (s)',
    ['job_name'],
    (g, rows) => {
      for (const r of rows) {
        if (r.lastFinishedAt)
          g.set({ job_name: r.job }, (r.lastFinishedAt.getTime() - r.lastStartedAt.getTime()) / 1000);
      }
    },
  );

  // ── tamanho do banco (retenção, lote 6; alerta DatabaseGrowingFast) ─────────────────────────────
  dbGauge(
    registry,
    sizes,
    'galaxie_db_database_bytes',
    'Tamanho do banco (pg_database_size, bytes)',
    [],
    (g, d) => g.set(d.databaseBytes),
  );
  dbGauge(
    registry,
    sizes,
    'galaxie_db_table_bytes',
    'Tamanho das maiores tabelas e das que a retenção poda (tabela + índices + TOAST, bytes)',
    ['table'],
    (g, d) => {
      for (const r of d.tables) g.set({ table: r.table }, r.bytes);
    },
  );

  // ── slots de replicação (#2248): o slot da réplica do NAS pode segurar WAL por horas antes de o recibo do dump atrasar
  dbGauge(
    registry,
    replication,
    'galaxie_db_replication_slot_retained_bytes',
    'WAL retido pelo slot de replicação (pg_current_wal_lsn - restart_lsn, bytes)',
    ['slot'],
    (g, rows) => {
      for (const r of rows) g.set({ slot: r.slot }, r.retainedBytes);
    },
  );
  dbGauge(
    registry,
    replication,
    'galaxie_db_replication_slot_safe_bytes',
    'Folga do slot até o max_slot_wal_keep_size (safe_wal_size, bytes); sem série quando não há teto',
    ['slot'],
    (g, rows) => {
      for (const r of rows) if (r.safeBytes !== null) g.set({ slot: r.slot }, r.safeBytes);
    },
  );
  dbGauge(
    registry,
    replication,
    'galaxie_db_replication_slot_info',
    'Estado do slot de replicação: 1 por slot, com o wal_status',
    ['slot', 'wal_status'],
    (g, rows) => {
      for (const r of rows) g.set({ slot: r.slot, wal_status: r.walStatus }, 1);
    },
  );
  dbGauge(
    registry,
    replication,
    'galaxie_db_replication_slot_active',
    'Slot de replicação com conexão (1) ou sem (0)',
    ['slot'],
    (g, rows) => {
      for (const r of rows) g.set({ slot: r.slot }, r.active ? 1 : 0);
    },
  );

  // ── frescor do raw ───────────────────────────────────────────────────────────────────────────────
  dbGauge(
    registry,
    freshness,
    'galaxie_raw_last_fetched_timestamp_seconds',
    'Última resposta recebida em raw.api_response por esporte, nova ou repetida (last_seen_at; epoch s; só a janela recente)',
    ['sport'],
    (g, rows) => {
      for (const r of rows) g.set({ sport: r.sport }, seconds(r.lastFetchedAt));
    },
  );

  // ── frescor por endpoint (mapa de frescor, raw-cadence.ts; alerta RawEndpointOverdue) ─────────
  dbGauge(
    registry,
    endpointFreshness,
    'galaxie_raw_endpoint_last_fetched_timestamp_seconds',
    'Última busca de cada endpoint do mapa de frescor em raw.api_response (last_seen_at ou fetched_at; epoch s; 0 = nunca buscado)',
    ['sport', 'endpoint'],
    (g, rows) => {
      for (const r of rows)
        g.set({ sport: r.sport, endpoint: r.endpoint }, r.lastFetchedAt ? seconds(r.lastFetchedAt) : 0);
    },
  );
  // períodos do espelho do painel (Ajustes → Operação → Espelho): o mesmo valor que o job usa. Endpoint desligado
  // sai daqui e o alerta não dispara para ele; sem a leitura das flags, os padrões do código (o alerta não some)
  const cadence: Gauge<'sport' | 'endpoint' | 'job_name'> = new Gauge({
    name: 'galaxie_raw_endpoint_max_age_seconds',
    help: 'Idade máxima da última busca de cada endpoint antes do alerta (período do item mais frequente + 12 h), com o job que o renova',
    labelNames: ['sport', 'endpoint', 'job_name'],
    registers: [registry],
    async collect() {
      const result = await ops.get();
      const list = result.ok && result.data ? result.data.cadence : RAW_CADENCE;
      cadence.reset();
      for (const c of list)
        cadence.set({ sport: c.sport, endpoint: c.endpoint, job_name: c.job }, rawCadenceMaxAgeSeconds(c));
    },
  });

  // ── ao vivo (fonte: core.event) ──────────────────────────────────────────────────────────────────
  // coverage: poller (no plano do ao vivo) ou clock (só o relógio dos eventos; o alerta não olha estes)
  dbGauge(
    registry,
    live,
    'galaxie_live_events',
    'Eventos em andamento por esporte e cobertura (poller = no plano do ao vivo; clock = só pelo relógio)',
    ['sport', 'coverage'],
    (g, d) => {
      for (const r of d.events) g.set({ sport: r.sport, coverage: r.coverage }, r.events);
    },
  );
  dbGauge(
    registry,
    live,
    'galaxie_live_event_max_staleness_seconds',
    'Maior tempo sem atualização válida, desde o apito, entre os eventos em andamento (s)',
    ['sport', 'coverage'],
    (g, d) => {
      for (const r of d.events) g.set({ sport: r.sport, coverage: r.coverage }, r.maxStalenessSeconds);
    },
  );

  // ── Live Scheduler (fonte: ops.sync_cursor, publicado pelo processo do ao vivo) ─────────────────────
  dbGauge(
    registry,
    live,
    'galaxie_live_scheduler_interval_seconds',
    'Intervalo médio planejado pelo Live Scheduler (minutos de janela ÷ orçamento LIVE, mínimo 15 s)',
    ['sport'],
    (g, d) => {
      for (const r of d.scheduler)
        if (r.intervalSeconds !== null) g.set({ sport: r.sport }, r.intervalSeconds);
    },
  );
  dbGauge(
    registry,
    live,
    'galaxie_live_scheduler_ticks_left',
    'Ticks que ainda cabem no orçamento LIVE do dia',
    ['sport'],
    (g, d) => {
      for (const r of d.scheduler) g.set({ sport: r.sport }, r.ticksLeft);
    },
  );
  dbGauge(
    registry,
    live,
    'galaxie_live_scheduler_window_minutes',
    'Minutos de janela ao vivo que restam no dia de cota',
    ['sport'],
    (g, d) => {
      for (const r of d.scheduler) g.set({ sport: r.sport }, r.windowMinutes);
    },
  );
  dbGauge(
    registry,
    live,
    'galaxie_live_scheduler_active_events',
    'Jogos em janela ao vivo agora',
    ['sport'],
    (g, d) => {
      for (const r of d.scheduler) g.set({ sport: r.sport }, r.activeEvents);
    },
  );
  dbGauge(
    registry,
    live,
    'galaxie_live_scheduler_updated_timestamp_seconds',
    'Última atualização do estado do Live Scheduler (epoch s)',
    ['sport'],
    (g, d) => {
      for (const r of d.scheduler) g.set({ sport: r.sport }, seconds(r.updatedAt));
    },
  );

  // ── change feed (fonte: cursores salvos dos consumidores) ────────────────────────────────────────
  dbGauge(
    registry,
    changeFeed,
    'galaxie_change_feed_pending',
    'Mudanças do ops.change_feed depois do cursor do consumidor (até 10 000)',
    ['consumer'],
    (g, rows) => {
      for (const r of rows) g.set({ consumer: r.consumer }, r.pending);
    },
  );
  dbGauge(
    registry,
    changeFeed,
    'galaxie_change_feed_pending_age_seconds',
    'Idade da mudança pendente mais antiga do consumidor (s; 0 = em dia)',
    ['consumer'],
    (g, rows) => {
      for (const r of rows) g.set({ consumer: r.consumer }, r.oldestPendingAgeSeconds);
    },
  );

  // ── webhooks para clientes (fonte: api.webhook_endpoint × api.webhook_delivery; docs/runbooks/webhooks.md) ─
  const perEndpoint = (
    name: string,
    help: string,
    value: (r: WebhookStats['endpoints'][number]) => number | null,
  ) =>
    dbGauge(registry, webhooks, name, help, ['endpoint', 'tenant'], (g, d) => {
      for (const r of d.endpoints) {
        const v = value(r);
        if (v !== null) g.set({ endpoint: r.endpoint, tenant: r.tenant }, v);
      }
    });
  perEndpoint('galaxie_webhook_endpoint_active', 'Webhook ativo (1) ou desativado (0)', (r) =>
    r.active ? 1 : 0,
  );
  perEndpoint(
    'galaxie_webhook_pending',
    'Entregas na fila do endpoint (inclui as em retentativa)',
    (r) => r.pending,
  );
  perEndpoint(
    'galaxie_webhook_dead',
    'Entregas na DLQ do endpoint (status dead, guardadas 90 dias)',
    (r) => r.dead,
  );
  perEndpoint(
    'galaxie_webhook_delivered_last_hour',
    'Entregas com sucesso na última hora',
    (r) => r.deliveredLastHour,
  );
  perEndpoint(
    'galaxie_webhook_failing_deliveries_last_hour',
    'Entregas cuja última tentativa, na última hora, falhou (HTTP fora de 2xx, timeout, destino bloqueado). Conta entregas, não tentativas; a que depois deu certo sai da conta',
    (r) => r.failedLastHour,
  );
  perEndpoint(
    'galaxie_webhook_consecutive_failures',
    'Entregas com falha desde o último sucesso do endpoint',
    (r) => r.consecutiveFailures,
  );
  perEndpoint(
    'galaxie_webhook_delivery_latency_p95_seconds',
    'p95 da mudança enfileirada até a entrega, na última hora (s; sem série quando não houve entrega)',
    (r) => r.latencyP95Seconds,
  );
  dbGauge(
    registry,
    webhooks,
    'galaxie_webhook_overdue_seconds',
    'Atraso da entrega vencida mais antiga à espera do worker (s; perto de 0 com o worker no ar)',
    [],
    (g, d) => g.set(d.overdueSeconds),
  );
  dbGauge(
    registry,
    webhooks,
    'galaxie_webhook_delivery_paused',
    'Entregas pausadas em Ajustes → Webhooks (1): a fila cresce de propósito e o WebhookWorkerDown não dispara',
    [],
    (g, d) => g.set(d.paused ? 1 : 0),
  );

  // ── resumo da home Explorar pré-calculado (fonte: core.explore_summary, job explore-summary)
  dbGauge(
    registry,
    explore,
    'galaxie_explore_summary_age_seconds',
    'Idade do resumo da home Explorar pré-calculado (s; +Inf = nunca gravado). Acima de 30 min a API calcula na requisição',
    [],
    (g, age) => g.set(age ?? Number.POSITIVE_INFINITY),
  );

  // ── vereditos de VAR desconhecidos (fonte: core.event_incident dos jogos dos últimos 7 dias; #641)
  dbGauge(
    registry,
    varDetails,
    'galaxie_var_unknown_details',
    'Lances de VAR dos últimos 7 dias com `detail` sem veredito canônico (VAR_DETAILS do contrato), por texto',
    ['detail'],
    (g, rows) => {
      // rótulo cortado em 80 caracteres: textos que só diferem depois disso somam no mesmo rótulo
      for (const r of rows)
        if (varOutcomeOf(r.detail) === 'other') g.inc({ detail: r.detail.slice(0, 80) }, r.n);
    },
  );

  // ── sinais de vida, agenda esperada e IA (fonte: ops.runtime_env, ops.runtime_setting, ops.runtime_check, ops.llm_usage)
  dbGauge(
    registry,
    ops,
    'galaxie_service_last_report_timestamp_seconds',
    'Último relato do serviço em ops.runtime_env (epoch s; os schedulers relatam a cada 30 s, a API só na partida). ' +
      'Rótulo `component`: o scrape já põe `service` no alvo',
    ['component'],
    (g, d) => {
      for (const r of d.state.lastReport) g.set({ component: r.service }, seconds(r.at));
    },
  );
  dbGauge(
    registry,
    ops,
    'galaxie_job_expected_interval_seconds',
    'Maior intervalo entre execuções na agenda efetiva do job (banco > env do serviço > padrão; só jobs ligados)',
    ['job_name', 'component'],
    (g, d) => {
      for (const j of d.jobs) g.set({ job_name: j.job, component: j.service }, j.intervalSeconds);
    },
  );
  dbGauge(
    registry,
    ops,
    'galaxie_ai_credit_check',
    'Resultado da última checagem do crédito da conta de IA (1 no status atual: pass, warn ou fail)',
    ['status', 'provider'],
    (g, d) => {
      const c = d.state.aiCredit;
      if (c) g.set({ status: c.status, provider: c.provider ?? '' }, 1);
    },
  );
  dbGauge(
    registry,
    ops,
    'galaxie_ai_credit_checked_timestamp_seconds',
    'Hora da última checagem do crédito da conta de IA (epoch s)',
    [],
    (g, d) => {
      if (d.state.aiCredit) g.set(seconds(d.state.aiCredit.checkedAt));
    },
  );
  dbGauge(
    registry,
    ops,
    'galaxie_ai_spend_usd',
    'Gasto de IA em US$ no dia de orçamento corrente (ops.llm_usage, todos os agentes)',
    ['budget_day'],
    (g, d) => {
      g.set({ budget_day: d.ai.budgetDay }, d.ai.spentUsd);
    },
  );
  dbGauge(
    registry,
    ops,
    'galaxie_ai_daily_budget_usd',
    'Teto diário global da IA em US$ (AI_DAILY_USD_BUDGET efetivo; ausente = unlimited)',
    [],
    (g, d) => {
      if (d.ai.dailyUsd !== null) g.set(d.ai.dailyUsd);
    },
  );

  // ── fila de tarefas (ops.job_request com `type`) ─────────────────────────────────────────────────
  dbGauge(
    registry,
    queue,
    'galaxie_queue_tasks_pending',
    'Tarefas da fila esperando worker por tipo (com as de backoff e as de concessão vencida)',
    ['type'],
    (g, d) => {
      for (const t of d.tasks) g.set({ type: t.type }, t.pending);
    },
  );
  dbGauge(
    registry,
    queue,
    'galaxie_queue_tasks_running',
    'Tarefas da fila em execução por tipo (concessão viva)',
    ['type'],
    (g, d) => {
      for (const t of d.tasks) g.set({ type: t.type }, t.running);
    },
  );
  dbGauge(
    registry,
    queue,
    'galaxie_queue_oldest_pending_age_seconds',
    'Há quanto tempo a tarefa mais antiga do tipo está pronta sem worker pegar (s; ausente = nenhuma pronta)',
    ['type'],
    (g, d) => {
      for (const t of d.tasks) {
        if (t.oldestPendingSeconds !== null) g.set({ type: t.type }, t.oldestPendingSeconds);
      }
    },
  );
  dbGauge(
    registry,
    queue,
    'galaxie_queue_resumed_24h',
    'Execuções que retomaram uma tarefa interrompida nas últimas 24 h, por tipo (retomada não é falha)',
    ['type'],
    (g, d) => {
      for (const r of d.runs) g.set({ type: r.type }, r.resumed);
    },
  );
  dbGauge(
    registry,
    queue,
    'galaxie_queue_failed_24h',
    'Tentativas de tarefa da fila que falharam nas últimas 24 h, por tipo',
    ['type'],
    (g, d) => {
      for (const r of d.runs) g.set({ type: r.type }, r.failed);
    },
  );

  // ── saúde dos coletores (registrado por último: reflete a coleta corrente) ───────────────────────
  const up: Gauge<'collector'> = new Gauge<'collector'>({
    name: 'galaxie_metrics_collector_up',
    help: '1 se a consulta do coletor funcionou na última coleta, 0 se falhou (ex.: banco fora)',
    labelNames: ['collector'],
    registers: [registry],
    async collect() {
      for (const group of groups) up.set({ collector: group.name }, (await group.get()).ok ? 1 : 0);
    },
  });
  const duration: Gauge<'collector'> = new Gauge<'collector'>({
    name: 'galaxie_metrics_collector_duration_seconds',
    help: 'Duração da consulta do coletor (s)',
    labelNames: ['collector'],
    registers: [registry],
    async collect() {
      for (const group of groups) duration.set({ collector: group.name }, (await group.get()).seconds);
    },
  });

  return { registry, httpDuration, ...runtime };
}

/** Métricas do chat ao vivo (#980): o painel galaxie-chat e os alertas ChatDeliverySlow e ChatSendErrors. */
function chatMetrics(registry: Registry): ChatMetrics {
  const viewers: ChatMetrics['viewers'] = {};
  const rooms = () => [...(viewers.source?.() ?? [])];
  new Gauge<'tenant'>({
    name: 'galaxie_chat_viewers',
    help: 'Conexões do chat ao vivo abertas neste processo, por tenant (cada conexão ouve uma sala)',
    labelNames: ['tenant'],
    registers: [registry],
    collect() {
      this.reset();
      const byTenant = new Map<string, number>();
      for (const r of rooms()) byTenant.set(r.tenant, (byTenant.get(r.tenant) ?? 0) + r.listeners);
      for (const [tenant, n] of byTenant) this.set({ tenant }, n);
    },
  });
  new Gauge({
    name: 'galaxie_chat_rooms_active',
    help: 'Salas do chat com pelo menos uma conexão neste processo',
    registers: [registry],
    collect() {
      this.set(rooms().length);
    },
  });
  new Gauge({
    name: 'galaxie_chat_room_viewers_max',
    help: 'Conexões da sala mais cheia neste processo',
    registers: [registry],
    collect() {
      this.set(rooms().reduce((m, r) => Math.max(m, r.listeners), 0));
    },
  });
  const messages = new Counter<'outcome'>({
    name: 'galaxie_chat_messages_total',
    help: 'Envios ao chat por resultado: published, held (só o autor vê) ou o motivo da recusa',
    labelNames: ['outcome'],
    registers: [registry],
  });
  const batches = new Counter<'mode'>({
    name: 'galaxie_chat_batches_total',
    help: 'Lotes do chat entregues às conexões deste processo, por modo (normal ou crowd, #979)',
    labelNames: ['mode'],
    registers: [registry],
  });
  const delivery = new Histogram({
    name: 'galaxie_chat_delivery_seconds',
    help: 'Da gravação da mensagem até o lote chegar às conexões deste processo',
    buckets: [0.25, 0.5, 1, 1.5, 2, 3, 5, 10, 30],
    registers: [registry],
  });
  for (const outcome of CHAT_SEND_OUTCOMES) messages.inc({ outcome }, 0);
  for (const mode of ['normal', 'crowd']) batches.inc({ mode }, 0);
  return { messages, batches, delivery, viewers };
}
