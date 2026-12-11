import { coveredSetFor } from '../data-coverage/scope.js';
import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { resolveTopic, StreamQuery, type ChangeTopic, type RealtimeChange } from '@galaxie/contracts';
import { changeFeed, changeFeedPrune, PLANS_WITHOUT_REALTIME, type Database } from '@galaxie/db';
import { assertModule, assertSport, type TenantContext } from '../auth/authenticator.js';
import { ProblemError, problems } from '../errors.js';
import { parseInput } from '../util.js';
import { RecentIds, type ChangeStream } from './change-stream.js';
import {
  scopeChange,
  toRealtimeChange,
  topicsForTenant,
  TOPIC_MODULE,
  type ChangeFilter,
} from './changes.js';
import type { ConnectionLimiter } from './connection-limiter.js';
import type { StreamTokenSigner } from './stream-token.js';
import { meterRequest } from '../usage/meter.js';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Aceita a chave também em `?key=` (obsoleto desde 28/10/2026: EventSource usa o token curto). */
    allowQueryKey?: boolean;
    /** Aceita o token curto do SSE em `?token=` (POST /v1/stream/token). */
    allowStreamToken?: boolean;
  }
}

export interface SseOptions {
  /** Conexões SSE simultâneas por tenant (todas as instâncias, via Valkey). Padrão 100. */
  maxConnectionsPerTenant?: number;
  /**
   * Teto de streams abertos neste processo, somando todos os tenants (SSE_MAX_CONNECTIONS). Acima dele a
   * abertura recebe 503 com Retry-After, antes de o processo ficar sem memória. Padrão 1000.
   */
  maxConnections?: number;
  /** Intervalo do heartbeat (comentário SSE). Padrão 15 s. */
  heartbeatMs?: number;
  /** Bytes enfileirados para um cliente lento antes de derrubar a conexão. Padrão 1 MiB. */
  maxBufferBytes?: number;
  /** Máximo de mudanças reenviadas na retomada (Last-Event-ID). Padrão 5000. */
  maxReplay?: number;
  /** Sugestão de espera para reconexão (campo `retry:`). Padrão 3 s. */
  retryMs?: number;
  /** Segredo do HMAC do token curto (STREAM_TOKEN_SECRET); ausente = aleatório por processo (só fora de produção: ver streamTokenSecretFromEnv). */
  streamTokenSecret?: string | undefined;
}

/** Ganchos de métrica do SSE (a API liga no Prometheus; ver observability.ts). */
export interface SseMetrics {
  /** Streams abertos neste processo, depois de cada abertura e fechamento. */
  connections(open: number): void;
  rejected(reason: 'process_limit' | 'tenant_limit'): void;
}

interface StreamDeps {
  db: Database;
  stream: ChangeStream;
  limiter: ConnectionLimiter;
  options: SseOptions;
  tokens: StreamTokenSigner;
  metrics?: SseMetrics | undefined;
}

/** Retry-After do 503 de teto do processo: espalhado, para os clientes recusados não voltarem todos juntos. */
export function processLimitRetryAfter(random: () => number = Math.random): number {
  return 15 + Math.floor(random() * 30);
}

/** Prazo para uma revogação (chave, tenant, plano) encerrar um stream aberto. */
const REVALIDATE_WITHIN_MS = 60_000;

/** Formata uma mensagem SSE (`data:` em uma linha: o JSON não tem quebras). */
export function formatSse(event: string, data: unknown, id?: string): string {
  return `${id ? `id: ${id}\n` : ''}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * Conexão SSE com controle de pressão: se o socket não esvazia (`write` → false), as mensagens
 * ficam numa fila limitada; estourou `maxBufferBytes`, a conexão cai e o cliente retoma do banco
 * com Last-Event-ID — um cliente lento nunca segura memória da API.
 */
export class SseConnection {
  private readonly queue: string[] = [];
  private queuedBytes = 0;
  private congested = false;
  private readonly sent = new RecentIds(5_000);
  closed = false;

  constructor(
    private readonly res: ServerResponse,
    private readonly maxBufferBytes: number,
    private readonly onOverflow: () => void,
  ) {}

  get bufferedBytes(): number {
    return this.queuedBytes;
  }

  write(chunk: string): void {
    if (this.closed) return;
    if (this.congested) {
      this.queue.push(chunk);
      this.queuedBytes += Buffer.byteLength(chunk);
      if (this.queuedBytes > this.maxBufferBytes) this.onOverflow();
      return;
    }
    if (!this.res.write(chunk)) this.waitDrain();
  }

  /** Envia a mudança uma única vez (replay e ao vivo podem se sobrepor). */
  send(change: RealtimeChange): void {
    if (!this.sent.add(change.id)) return;
    this.write(formatSse(change.topic, change, change.id));
  }

  /** Encerra o stream e o socket (um stream SSE nunca devolve a conexão ao keep-alive). */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.queue.length = 0;
    // guarda o socket antes: ao terminar a resposta, o Node o desassocia de `res`
    const socket = this.res.socket;
    this.res.end(() => socket?.destroy());
  }

  /** Derruba sem esperar o buffer (cliente lento). */
  destroy(): void {
    this.closed = true;
    this.queue.length = 0;
    this.res.destroy();
  }

  private waitDrain(): void {
    this.congested = true;
    this.res.once('drain', () => this.flush());
  }

  private flush(): void {
    this.congested = false;
    while (this.queue.length && !this.closed) {
      const chunk = this.queue.shift()!;
      this.queuedBytes -= Buffer.byteLength(chunk);
      if (!this.res.write(chunk)) return this.waitDrain();
    }
  }
}

/** Remove `key=` e `token=` de URLs antes de irem para logs (chave ou token enviados por EventSource). */
export function redactKey(url: string): string {
  return url.replace(/([?&](?:key|token)=)[^&#]*/gi, '$1[redacted]');
}

/**
 * `GET /v1/stream` — Server-Sent Events filtrados por eventos, competições, esportes e tópicos.
 * Ver docs/05 §5.1.
 */
/** Faixa do catálogo (`config/catalog/modules.yaml`, módulo core_data) com as conexões SSE simultâneas do tenant. */
export const SSE_CONNECTIONS_TIER = 'core_data.sse_connections';

export async function streamRoutes(app: FastifyInstance, deps: StreamDeps): Promise<Set<SseConnection>> {
  const open = new Set<SseConnection>();
  const maxConnections = deps.options.maxConnectionsPerTenant ?? 100;
  const maxProcessConnections = deps.options.maxConnections ?? 1_000;
  // vagas do processo: contadas desde antes do acquire no Valkey (aberturas simultâneas não furam o teto)
  let reserved = 0;
  const metrics = deps.metrics;
  const heartbeatMs = deps.options.heartbeatMs ?? 15_000;
  const maxBufferBytes = deps.options.maxBufferBytes ?? 1024 * 1024;
  const maxReplay = deps.options.maxReplay ?? 5_000;
  const retryMs = deps.options.retryMs ?? 3_000;

  // Token curto para o EventSource do navegador: o backend do cliente troca a chave secreta (header) por um
  // token de 5 min, que só abre o /v1/stream deste tenant (stream-token.ts; docs/05 §5.1)
  app.post('/v1/stream/token', { config: { module: 'core_data' } }, async (request, reply) => {
    const tenant = request.tenant!;
    if (tenant.keyKind !== 'secret' || !tenant.keyPrefix)
      throw problems.invalidKey('The stream token is only issued for the secret key (x-galaxie-key header).');
    // trial: sem tempo real (docs/politica-de-chaves.md §3)
    if (PLANS_WITHOUT_REALTIME.includes(tenant.plan)) throw problems.realtimeNotInPlan(tenant.plan);
    const { token, expiresAt } = deps.tokens.issue({
      tenantId: tenant.tenantId,
      keyPrefix: tenant.keyPrefix,
      keyId: tenant.keyId,
    });
    reply.header('cache-control', 'no-store');
    return reply.code(201).send({
      data: { token, expires_at: expiresAt.toISOString(), expires_in: deps.tokens.ttlSeconds },
    });
  });

  app.get(
    '/v1/stream',
    { config: { module: 'core_data', allowQueryKey: true, allowStreamToken: true, longLived: true } },
    async (request, reply): Promise<void> => {
      const q = parseInput(StreamQuery, request.query);
      let tenant = request.tenant!;

      const topics: ChangeTopic[] = q.topics.length
        ? [...new Set(q.topics.map((t) => resolveTopic(t)!))]
        : topicsForTenant(tenant);
      const assertAccess = (ctx: TenantContext) => {
        // trial: sem tempo real (docs/politica-de-chaves.md §3)
        if (PLANS_WITHOUT_REALTIME.includes(ctx.plan)) throw problems.realtimeNotInPlan(ctx.plan);
        assertModule(ctx, 'core_data');
        for (const t of topics) assertModule(ctx, TOPIC_MODULE[t]);
        for (const s of q.sports) assertSport(ctx, s);
      };
      assertAccess(tenant);
      // cobertura por pacotes (#1763): mudança de competição fora do recorte não sai
      let covered = await coveredSetFor(app, tenant);

      const header = request.headers['last-event-id'];
      const headerId = Array.isArray(header) ? header[0] : header;
      if (headerId != null && headerId !== '' && !/^\d+$/.test(headerId))
        throw problems.invalidParams([
          { path: 'Last-Event-ID', message: 'must be the numeric id of a change' },
        ]);
      const lastEventId = headerId ? Number(headerId) : q.last_event_id;

      const filter: ChangeFilter = {
        topics: new Set(topics),
        events: new Set(q.events.map((e) => e.toLowerCase())),
        competitions: new Set(q.competitions.map((c) => c.toLowerCase())),
        sports: new Set(q.sports),
      };

      // o cliente pode cair enquanto o acquire espera o Valkey: o 'close' dispara antes de existir o
      // cleanup, e sem esta marca o heartbeat renovaria o lease (vaga do tenant) para sempre
      if (reserved >= maxProcessConnections) {
        metrics?.rejected('process_limit');
        throw new ProblemError(
          503,
          'DEGRADED',
          'Real-time connection limit of this instance reached',
          'Reconnect after Retry-After; meanwhile the state can be read from the REST API.',
          { headers: { 'retry-after': String(processLimitRetryAfter()) } },
        );
      }
      reserved += 1;
      let slotHeld = true;
      const releaseSlot = () => {
        if (!slotHeld) return;
        slotHeld = false;
        reserved -= 1;
      };

      const res = reply.raw;
      let clientGone = false;
      const onEarlyClose = () => {
        clientGone = true;
      };
      res.once('close', onEarlyClose);
      const connectionId = randomUUID();
      // o teto do tenant: o da API ou, se menor, a faixa dos direitos (5 na conta em trial; F3, decisão 14)
      const tenantMax = Math.min(maxConnections, tenant.tiers?.[SSE_CONNECTIONS_TIER] ?? maxConnections);
      const acquired = await deps.limiter
        .acquire(tenant.tenantId, connectionId, tenantMax)
        .catch((err: unknown) => {
          // Valkey fora: não derruba o tempo real (fail-open), como o rate limit
          request.log.warn({ err }, 'limite de conexões SSE indisponível');
          return true;
        });
      res.off('close', onEarlyClose);
      if (clientGone || res.destroyed) {
        releaseSlot();
        if (acquired) deps.limiter.release(tenant.tenantId, connectionId).catch(() => {});
        reply.hijack();
        res.destroy();
        return;
      }
      if (!acquired) {
        releaseSlot();
        metrics?.rejected('tenant_limit');
        throw new ProblemError(
          429,
          'RATE_LIMITED',
          'Tenant concurrent connection limit reached',
          `At most ${tenantMax} open SSE connections per tenant.`,
          { headers: { 'retry-after': '30' } },
        );
      }

      // a partir daqui a resposta é nossa (stream longo): o hijack pula os hooks onSend, então os
      // headers de segurança e de CORS (EventSource de outra origem) vão aqui, à mão
      reply.hijack();
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(reply.getHeaders())) if (v != null) headers[k] = String(v);
      res.writeHead(200, {
        ...headers,
        ...app.securityHeaders?.(request, 'text/event-stream'),
        ...app.corsHeaders?.(request),
        ...(app.corsHeaders ? { vary: 'Origin' } : {}),
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-store, no-transform',
        'x-accel-buffering': 'no',
      });
      request.raw.socket.setNoDelay(true);

      const conn = new SseConnection(res, maxBufferBytes, () => {
        request.log.warn(
          { tenant: tenant.slug, buffered: conn.bufferedBytes },
          'SSE: cliente lento desconectado',
        );
        conn.destroy();
      });
      open.add(conn);
      metrics?.connections(open.size);
      // pico de conexões de stream ao mesmo tempo no mês (#1138; são do backend do cliente): todas as instâncias
      const limiter = deps.limiter;
      if (limiter.size)
        meterRequest(request, async (m, tenantId) =>
          m.peak(tenantId, 'core_data', 'peak_connections', await limiter.size!(tenantId)),
        );

      let replaying = true;
      const backlog: RealtimeChange[] = [];
      const deliver = (change: RealtimeChange) => {
        const scoped = scopeChange(change, filter, tenant, covered);
        if (!scoped) return;
        if (replaying) backlog.push(scoped);
        else conn.send(scoped);
      };
      const unsubscribe = deps.stream.subscribe(deliver);

      // revalida a chave a cada heartbeat: chave revogada, tenant suspenso ou módulo retirado encerram o
      // stream; banco fora não derruba (fail-open). O contexto em cache pode ter no máximo 60 s − heartbeat,
      // então a revogação vale em ≤ 60 s, como nas requisições comuns. Uma revalidação por vez.
      const maxAgeMs = Math.max(0, REVALIDATE_WITHIN_MS - heartbeatMs);
      let revalidating = false;
      const revalidate = async () => {
        if (!request.reauthenticate || conn.closed || revalidating) return;
        revalidating = true;
        try {
          const ctx = await request.reauthenticate(maxAgeMs);
          assertAccess(ctx);
          if (ctx.tenantId === tenant.tenantId) {
            tenant = ctx;
            covered = await coveredSetFor(app, ctx);
          }
        } catch (err) {
          if (!(err instanceof ProblemError) || err.status >= 500 || err.status === 429) return;
          request.log.info({ tenant: tenant.slug, code: err.code }, 'SSE: acesso revogado, encerrando');
          conn.write(formatSse('access_revoked', { code: err.code, message: err.title, detail: err.detail }));
          conn.close();
        } finally {
          revalidating = false;
        }
      };
      const heartbeat = setInterval(() => {
        conn.write(`: hb ${Date.now()}\n\n`);
        deps.limiter.renew(tenant.tenantId, connectionId).catch(() => {});
        void revalidate();
      }, heartbeatMs);
      heartbeat.unref();

      const cleanup = () => {
        clearInterval(heartbeat);
        unsubscribe();
        open.delete(conn);
        releaseSlot();
        metrics?.connections(open.size);
        conn.closed = true;
        deps.limiter.release(tenant.tenantId, connectionId).catch(() => {});
      };
      res.on('close', cleanup);

      conn.write(`retry: ${retryMs}\n: galaxie-sports stream\n\n`);
      try {
        let resumeFrom = await deps.stream.latestId();
        let truncated: 'max_replay' | 'retention' | null = null;
        if (lastEventId != null) {
          const r = await replay(deps.db, lastEventId, filter, maxReplay, (c) => {
            const scoped = scopeChange(c, filter, tenant, covered);
            if (!scoped) return false;
            conn.send(scoped);
            return true;
          });
          truncated = r.truncated;
          resumeFrom = Math.max(resumeFrom, r.lastId);
        }
        replaying = false;
        backlog.sort((a, b) => Number(a.id) - Number(b.id));
        for (const c of backlog.splice(0)) conn.send(c);
        if (truncated)
          conn.write(
            formatSse('replay_truncated', {
              reason: truncated,
              message:
                truncated === 'retention'
                  ? 'Parte das mudanças desde o Last-Event-ID já saiu da retenção do change feed; recarregue o estado pela API REST.'
                  : 'Muitas mudanças desde o Last-Event-ID; recarregue o estado pela API REST.',
            }),
          );
        conn.write(formatSse('ready', { last_event_id: String(resumeFrom), topics }));
      } catch (err) {
        request.log.warn({ err }, 'SSE: falha na retomada');
        conn.close();
      }
    },
  );

  return open;
}

/** Linhas lidas no replay por linha entregue, no máximo: o escopo é filtrado em memória (#2009). */
const REPLAY_SCAN_FACTOR = 10;

/**
 * Reenvia as mudanças após `afterId` (Last-Event-ID), em ordem, até `max` entregues. `send` diz se entregou: o
 * que o escopo do cliente descarta não conta no teto (#2009). `truncated`: `max_replay` se parou no teto;
 * `retention` se `afterId` está abaixo da marca da poda (`ops.change_feed_prune`), ou seja, parte do que veio
 * depois dele já foi apagado pela retenção (o que restou é reenviado mesmo assim). `lastId` é a última linha
 * tratada (entregue ou descartada), nunca a que ficou de fora no teto (#2008). Para não varrer o feed inteiro
 * com um escopo estreito, o replay lê no máximo `max × 10` linhas; passou disso, também é `max_replay`.
 */
export async function replay(
  db: Database,
  afterId: number,
  filter: ChangeFilter,
  max: number,
  send: (change: RealtimeChange) => boolean,
): Promise<{ lastId: number; truncated: 'max_replay' | 'retention' | null }> {
  const [mark] = await db
    .select({ maxDeletedId: changeFeedPrune.maxDeletedId })
    .from(changeFeedPrune)
    .where(eq(changeFeedPrune.name, 'default'));
  const pruned = mark != null && afterId < mark.maxDeletedId;
  let cursor = afterId;
  let sent = 0;
  let scanned = 0;
  const maxScan = max * REPLAY_SCAN_FACTOR;
  const events = filter.events?.size ? [...filter.events] : undefined;
  for (;;) {
    const rows = await db
      .select()
      .from(changeFeed)
      .where(
        and(
          gt(changeFeed.id, cursor),
          inArray(changeFeed.topic, [...filter.topics]),
          events ? inArray(sql`${changeFeed.payload}->>'event_id'`, events) : undefined,
        ),
      )
      .orderBy(asc(changeFeed.id))
      .limit(500);
    for (const row of rows) {
      const change = toRealtimeChange(row);
      // teto do que foi entregue e, para o escopo estreito não ler o feed inteiro, das linhas lidas
      if ((change && sent >= max) || scanned >= maxScan) return { lastId: cursor, truncated: 'max_replay' };
      scanned += 1;
      cursor = row.id;
      if (change && send(change)) sent += 1;
    }
    if (rows.length < 500) return { lastId: cursor, truncated: pruned ? 'retention' : null };
  }
}
