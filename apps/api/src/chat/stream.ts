/**
 * `GET /v1/chat/rooms/{jogo}/stream` (#964): os lotes da sala como Server-Sent Events. Um evento `chat.batch` por
 * lote, com `id:` = `<época>-<lote>`. Reconexão: o cliente manda `Last-Event-ID` (ou `?last_event_id=`) e recebe os
 * lotes que perdeu, do histórico curto; se não dá para emendar (o buraco saiu do histórico, a sequência recomeçou),
 * vem `chat.reset` e o cliente relê a sala pelo GET.
 *
 * Ler é livre: chave secreta no servidor ou a publicável no navegador (header: use um cliente SSE sobre `fetch`; a
 * chave nunca vai na URL). A faixa de conexões do cliente (`live_chat.peak_connections`) não derruba ninguém: acima
 * dela a conexão entra, recebe `chat.state` com `read_only_peak` e o cliente fica em pico (D6, `peak.ts`). Com a
 * chave publicável há também um teto por chave e IP, para poucos endereços não esgotarem a faixa do cliente.
 *
 * O jogo dentro do chat (#965) vai em `chat.game`: ao abrir, a lista inteira das mensagens do jogo; depois, cada lote
 * do jogo (gol, cartão vermelho, VAR, início, intervalo, fim), só com os tipos que o cliente ligou. A mensagem
 * corrigida (gol anulado) vem de novo com o mesmo id.
 */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import * as z from 'zod';
import { ChatRoomParams, type CommunityPoll } from '@galaxie/contracts';
import type { Database } from '@galaxie/db';
import type { ChatRoomState } from '@galaxie/engage';
import { ProblemError, problems } from '../errors.js';
import { moduleLimitCatalog, moduleLimitsOf } from '../engage/module-limits.js';
import { isStalePoll } from '../engage/room-poll-feed.js';
import { formatSse, processLimitRetryAfter, SseConnection } from '../realtime/sse.js';
import { parseInput } from '../util.js';
import { gameRoomKey } from './game.js';
import { reactionRoomKey, removedRoomKey } from './hub.js';
import { ChatHub, formatCursor, parseCursor, type ChatBatch, type ChatCursor } from './hub.js';
import { PEAK_FLAG_MS, type ChatPeak } from './peak.js';
import type { ChatRoomStats } from './room-stats.js';
import type { ModuleUsageMeter } from '../engage/module-usage.js';

export interface ChatStreamOptions {
  /** Streams do chat abertos neste processo (todos os clientes). Padrão 5000. */
  maxConnections?: number;
  /** Heartbeat. Padrão 15 s. */
  heartbeatMs?: number;
  /** Bytes enfileirados para um cliente lento antes de derrubar. Padrão 1 MiB (cerca de 7 lotes cheios). */
  maxBufferBytes?: number;
  retryMs?: number;
  /** Streams simultâneos por chave publicável e IP. Padrão 20. */
  maxPerPublishableIp?: number;
  /** Faixa de conexões fixa no lugar da do cliente (testes). */
  peakLimitOverride?: number;
}

interface Deps {
  db: Database | undefined;
  hub: ChatHub;
  peak: ChatPeak;
  options: ChatStreamOptions;
  roomState(tenantId: string, fixtureId: string): Promise<ChatRoomState>;
  /** Tipos de mensagem do jogo que o cliente ligou (null = todos). */
  gameKinds(tenantId: string): Promise<readonly string[] | null>;
  /** Mensagens do jogo até agora (o widget troca a lista inteira; correção de VAR vem com o mesmo id). */
  gameSnapshot(fixtureId: string): Promise<{ kind: string }[]>;
  /** Total das reações do jogo na sala (#967), para quem entra. */
  reactionTotals(tenantId: string, fixtureId: string): Promise<Record<string, number>>;
  /** Pico da sala e estouro da faixa (#987). */
  stats?: ChatRoomStats | undefined;
  /** Pico do mês do cliente (`peak_connections`, #1018), que o painel compara com a faixa. */
  usage?: (() => ModuleUsageMeter | undefined) | undefined;
  /** Enquetes da sala (#984): as mais novas, para quem entra; sem ele, o stream não manda enquete. */
  polls?: {
    roomKey(tenantId: string, fixtureId: string): string;
    snapshot(tenantId: string, fixtureId: string): Promise<object[]>;
  };
  /**
   * Mensagens fora do ar (moderação, Perfil excluído) entre os ids pedidos, as mais novas da sala e as tiradas do ar
   * mais recentes. Na reconexão pelo
   * Last-Event-ID (#2179: o widget fecha o stream com a aba escondida), o `chat.removed` da janela fora não volta: o
   * histórico reenvia o lote como saiu. Com ele, o replay sai sem as que saíram do ar e um `chat.removed` tira da tela
   * as que o widget já tinha. As em `shadow` vão num `chat.removed` com `shadow: true`: o autor (o stream não sabe
   * quem é) guarda a dele como "só você vê". Sem ele (ou com o banco fora), o replay sai como foi gravado.
   */
  hiddenIds?: (
    tenantId: string,
    fixtureId: string,
    ids: readonly string[],
  ) => Promise<{ id: string; shadow: boolean }[]>;
  /** Destaques do anfitrião (#968): a lista no ar, para quem entra e a cada mudança. */
  highlights?: {
    roomKey(tenantId: string, fixtureId: string): string;
    snapshot(tenantId: string, fixtureId: string): Promise<object[]>;
  };
}

const StreamQuery = z.object({ last_event_id: z.string().max(40).optional() });
const REVALIDATE_WITHIN_MS = 60_000;

export function registerChatStream(app: FastifyInstance, deps: Deps): void {
  const maxProcess = deps.options.maxConnections ?? 5_000;
  const heartbeatMs = deps.options.heartbeatMs ?? 15_000;
  const maxBufferBytes = deps.options.maxBufferBytes ?? 1024 * 1024;
  const retryMs = deps.options.retryMs ?? 3_000;
  const maxPerIp = deps.options.maxPerPublishableIp ?? 20;
  // padrão do pico (`live_chat.peak_connections` no modules.yaml, #1446), lido na subida: catálogo quebrado derruba a
  // subida, não cada conexão
  const fallback =
    deps.options.peakLimitOverride ?? moduleLimitCatalog()['live_chat.peak_connections'].default;
  const open = new Set<SseConnection>();
  let reserved = 0;

  // um aviso de pico por cliente por minuto no log (no pico, milhares de conexões excedentes por minuto)
  const peakLogged = new Map<string, number>();
  const logPeak = (log: { warn(o: object, m: string): void }, tenant: string, limit: number) => {
    const at = peakLogged.get(tenant) ?? 0;
    if (Date.now() - at < 60_000) return;
    if (peakLogged.size > 10_000) peakLogged.clear();
    peakLogged.set(tenant, Date.now());
    log.warn({ tenant, limit }, 'chat: faixa de conexões estourada, sala só leitura para quem entra');
  };

  // faixa do cliente, relida no máximo a cada minuto
  const tiers = new Map<string, { at: number; value: number }>();
  async function peakLimit(tenantId: string, modules: readonly string[]): Promise<number> {
    if (deps.options.peakLimitOverride != null) return deps.options.peakLimitOverride;
    const hit = tiers.get(tenantId);
    if (hit && Date.now() - hit.at < 60_000) return hit.value;
    let value = hit?.value ?? fallback;
    try {
      if (deps.db) {
        const limits = await moduleLimitsOf(deps.db, tenantId, modules as never);
        value = limits.find((l) => l.key === 'live_chat.peak_connections')?.value ?? fallback;
      }
    } catch {
      // banco fora: segue com o último valor
    }
    if (tiers.size > 10_000) tiers.clear();
    tiers.set(tenantId, { at: Date.now(), value });
    return value;
  }

  app.addHook('preClose', async () => {
    for (const conn of open) conn.close();
  });

  app.get(
    '/v1/chat/rooms/:fixtureId/stream',
    { config: { module: 'live_chat', longLived: true } },
    async (request, reply): Promise<void> => {
      const { fixtureId } = parseInput(ChatRoomParams, request.params);
      const q = parseInput(StreamQuery, request.query);
      const header = request.headers['last-event-id'];
      const resume = parseCursor((Array.isArray(header) ? header[0] : header) || q.last_event_id);
      if (resume === null)
        throw problems.invalidParams([
          { path: 'Last-Event-ID', message: 'must be the id of a chat.batch event (<epoch>-<batch>)' },
        ]);

      let tenant = request.tenant!;
      const state = await deps.roomState(tenant.tenantId, fixtureId);
      const room = ChatHub.roomKey(tenant.tenantId, fixtureId);

      if (reserved >= maxProcess)
        throw new ProblemError(
          503,
          'DEGRADED',
          'Chat connection limit of this instance reached',
          'Reconnect after Retry-After; meanwhile, read the room with GET.',
          { headers: { 'retry-after': String(processLimitRetryAfter()) } },
        );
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
      // chave publicável: teto por chave e IP antes de ocupar a faixa do cliente
      const clientKey = tenant.keyKind === 'publishable' ? `${tenant.keyId}:${request.ip}` : null;
      const clientOk = clientKey
        ? await deps.peak.perClient.acquire(clientKey, connectionId, maxPerIp).catch(() => true)
        : true;
      const limit = await peakLimit(tenant.tenantId, tenant.modules);
      let acquired = clientOk
        ? await deps.peak.connections.acquire(tenant.tenantId, connectionId, limit).catch((err: unknown) => {
            request.log.warn({ err }, 'chat: limite de conexões indisponível');
            return true;
          })
        : false;
      let released = false;
      const releaseLeases = () => {
        if (released) return;
        released = true;
        if (acquired) deps.peak.connections.release(tenant.tenantId, connectionId).catch(() => {});
        if (clientKey && clientOk) deps.peak.perClient.release(clientKey, connectionId).catch(() => {});
      };
      // nenhum await daqui até o 'close' definitivo: quem cai agora não deixa vaga, lease nem relógio presos
      res.off('close', onEarlyClose);
      if (clientGone || res.destroyed) {
        releaseSlot();
        releaseLeases();
        reply.hijack();
        res.destroy();
        return;
      }
      if (!clientOk) {
        releaseSlot();
        releaseLeases();
        throw new ProblemError(
          429,
          'RATE_LIMITED',
          'Too many chat connections from this address',
          `At most ${maxPerIp} open chat streams per publishable key and IP.`,
          { headers: { 'retry-after': '30' } },
        );
      }
      const overflow = !acquired;
      if (overflow) {
        logPeak(request.log, tenant.slug, limit);
        void deps.peak.markPeak(tenant.tenantId).catch(() => {});
      }
      // pico da sala e do cliente (#987): a medição nunca segura a conexão
      const tenantId = tenant.tenantId;
      if (deps.stats)
        void deps.stats
          .join(tenantId, fixtureId, connectionId, overflow)
          .then((n) => deps.usage?.()?.connections(tenantId, 'live_chat', n.tenant))
          .catch(() => {});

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
        'x-robots-tag': 'noindex, nofollow',
      });
      request.raw.socket.setNoDelay(true);

      const conn = new SseConnection(res, maxBufferBytes, () => {
        request.log.warn({ tenant: tenant.slug }, 'chat SSE: cliente lento desconectado');
        conn.destroy();
      });
      open.add(conn);

      let cursor: ChatCursor = resume ?? { epoch: '', id: 0 };
      const reset = (why: string) => conn.write(formatSse('chat.reset', { message: why }));
      const write = (b: ChatBatch) => {
        cursor = { epoch: b.epoch, id: b.id };
        conn.write(
          formatSse(
            'chat.batch',
            {
              batch_id: b.id,
              ...(b.crowd ? { crowd: true, omitted: b.omitted ?? 0 } : {}),
              messages: b.messages,
            },
            formatCursor(cursor),
          ),
        );
      };
      // Entrega em ordem, um lote por vez. Buraco (o pub/sub perdeu lotes enquanto a assinatura estava fora) é
      // emendado pelo histórico; época nova (a sequência recomeçou no Valkey) ou buraco fora do histórico: chat.reset
      const deliver = async (b: ChatBatch) => {
        if (conn.closed) return;
        if (b.epoch !== cursor.epoch) {
          if (cursor.epoch !== '' && cursor.id > 0)
            reset('The room restarted its batch numbering; reload the room with GET.');
          cursor = { epoch: b.epoch, id: b.id - 1 };
        }
        if (b.id <= cursor.id) return;
        if (b.id > cursor.id + 1) {
          const r = await deps.hub.since(room, cursor).catch(() => null);
          if (!r || !r.complete) {
            reset('Some messages were not delivered; reload the room with GET.');
            cursor = { epoch: b.epoch, id: b.id - 1 };
          } else for (const missed of r.batches) if (missed.id > cursor.id && missed.id < b.id) write(missed);
        }
        if (b.id > cursor.id) write(b);
      };
      let replaying = true;
      let chain: Promise<void> = Promise.resolve();
      const backlog: ChatBatch[] = [];
      const enqueueDelivery = (b: ChatBatch) => {
        chain = chain.then(() => deliver(b)).catch(() => {});
      };
      const unsubscribe = deps.hub.subscribe(room, (b) => (replaying ? backlog.push(b) : enqueueDelivery(b)));
      // Jogo: sem cursor (são poucas e a abertura manda a lista inteira). Os lotes que chegam antes da lista inteira
      // esperam e saem depois dela (a lista podia ter sido lida antes deles). Filtra pelos tipos do cliente; sem
      // conseguir ler os tipos, não manda nada do jogo (o cliente que desligou cartões nunca recebe cartão)
      let kinds: readonly string[] | null = [];
      let gameReady = false;
      const gameBacklog: object[] = [];
      const gameOf = (list: object[]) =>
        (list as { kind: string }[]).filter((m) => !kinds || kinds.includes(m.kind));
      // reações (#967): a contagem do segundo chega por broadcast, uma vez por segundo, já agregada
      // a contagem que chega antes do total inicial espera e sai depois dele (senão o total inicial, lido antes,
      // chegaria por último e voltaria o contador do widget para trás)
      let reactionsReady = false;
      const reactionBacklog: object[] = [];
      const unsubscribeReactions = deps.hub.subscribe(reactionRoomKey(tenant.tenantId, fixtureId), (b) => {
        if (!reactionsReady) return void reactionBacklog.push(...b.messages);
        if (!conn.closed) for (const tally of b.messages) conn.write(formatSse('chat.reactions', tally));
      });
      // mensagem tirada do ar depois de entregue (Cosmos, #981): o widget tira da tela
      const unsubscribeRemoved = deps.hub.subscribe(removedRoomKey(tenant.tenantId, fixtureId), (b) => {
        const ids = (b.messages as { id?: unknown }[]).flatMap((m) =>
          typeof m.id === 'string' ? [m.id] : [],
        );
        if (ids.length && !conn.closed) conn.write(formatSse('chat.removed', { ids }));
      });
      // enquetes (#984): a enquete inteira a cada mudança; a que chega antes da lista inicial espera e sai depois dela
      // (a lista podia ter sido lida antes do voto e voltaria o resultado para trás)
      let pollsReady = false;
      const pollBacklog: object[] = [];
      // última enquete mandada por id: leitura mais velha (outra instância, antes da lista inicial) não volta a tela
      const sentPolls = new Map<string, CommunityPoll>();
      const writePoll = (m: object) => {
        const poll = (m as { poll?: CommunityPoll }).poll;
        if (!poll || conn.closed || isStalePoll(sentPolls.get(poll.id), poll)) return;
        sentPolls.set(poll.id, poll);
        conn.write(formatSse('chat.poll', { poll }));
      };
      const unsubscribePolls = deps.polls
        ? deps.hub.subscribe(deps.polls.roomKey(tenant.tenantId, fixtureId), (b) => {
            if (!pollsReady) return void pollBacklog.push(...b.messages);
            for (const m of b.messages) writePoll(m);
          })
        : () => {};
      // destaques do anfitrião (#968): a lista inteira a cada mudança; a que chega antes da lista inicial vence ela
      // Como no GET da sala, nada de destaque antes da abertura: a conexão aberta com a sala agendada só passa a
      // receber quando a sala abrir (o estado é relido a cada mudança, numa fila, para não trocar a ordem).
      let highlightsReady = false;
      let highlightsLate: object | undefined;
      let highlightsOpen = state !== 'scheduled';
      let highlightsChain = Promise.resolve();
      const highlightsVisible = async (): Promise<boolean> => {
        if (!highlightsOpen)
          highlightsOpen =
            (await deps.roomState(tenant.tenantId, fixtureId).catch(() => 'scheduled')) !== 'scheduled';
        return highlightsOpen;
      };
      const sendHighlights = (list: object) => {
        highlightsChain = highlightsChain.then(async () => {
          if ((await highlightsVisible()) && !conn.closed) conn.write(formatSse('chat.highlights', list));
        });
      };
      const unsubscribeHighlights = deps.highlights
        ? deps.hub.subscribe(deps.highlights.roomKey(tenant.tenantId, fixtureId), (b) => {
            const last = b.messages.at(-1);
            if (!last) return;
            if (!highlightsReady) return void (highlightsLate = last);
            sendHighlights(last);
          })
        : () => {};
      const unsubscribeGame = deps.hub.subscribe(gameRoomKey(fixtureId), (b) => {
        if (!gameReady) return void gameBacklog.push(...b.messages);
        const messages = gameOf(b.messages);
        if (messages.length && !conn.closed) conn.write(formatSse('chat.game', { messages }));
      });

      const maxAgeMs = Math.max(0, REVALIDATE_WITHIN_MS - heartbeatMs);
      let revalidating = false;
      const revalidate = async () => {
        if (!request.reauthenticate || conn.closed || revalidating) return;
        revalidating = true;
        try {
          const ctx = await request.reauthenticate(maxAgeMs);
          if (!ctx.modules.includes('live_chat')) throw problems.moduleNotInPlan('live_chat');
          if (ctx.tenantId === tenant.tenantId) tenant = ctx;
        } catch (err) {
          if (!(err instanceof ProblemError) || err.status >= 500 || err.status === 429) return;
          conn.write(formatSse('access_revoked', { code: err.code, message: err.title }));
          conn.close();
        } finally {
          revalidating = false;
        }
      };
      let retrying = false;
      const heartbeat = setInterval(
        () => {
          conn.write(`: hb ${Date.now()}\n\n`);
          if (clientKey) deps.peak.perClient.renew(clientKey, connectionId).catch(() => {});
          deps.stats?.renew(tenantId, fixtureId, connectionId).catch(() => {});
          if (acquired) deps.peak.connections.renew(tenant.tenantId, connectionId).catch(() => {});
          else if (!retrying) {
            // excedente: tenta a vaga de novo; conseguindo, sai do pico (que some sozinho sem excedentes)
            retrying = true;
            void deps.peak.connections
              .acquire(tenant.tenantId, connectionId, limit)
              .then((ok) => {
                if (!ok) return void deps.peak.markPeak(tenant.tenantId).catch(() => {});
                if (released)
                  return void deps.peak.connections.release(tenant.tenantId, connectionId).catch(() => {});
                acquired = true;
                conn.write(formatSse('chat.state', { state }));
              })
              .catch(() => {})
              .finally(() => {
                retrying = false;
              });
          }
          void revalidate();
        },
        Math.min(heartbeatMs, PEAK_FLAG_MS / 3),
      );
      heartbeat.unref();

      res.on('close', () => {
        clearInterval(heartbeat);
        unsubscribe();
        unsubscribeGame();
        unsubscribeReactions();
        unsubscribeRemoved();
        unsubscribePolls();
        unsubscribeHighlights();
        open.delete(conn);
        releaseSlot();
        conn.closed = true;
        releaseLeases();
        deps.stats?.leave(tenantId, fixtureId, connectionId).catch(() => {});
      });

      conn.write(`retry: ${retryMs}\n: galaxie-sports chat\n\n`);
      conn.write(
        formatSse('chat.state', {
          state: overflow && state === 'open' ? 'read_only_peak' : state,
          ...(overflow ? { reason: 'peak' } : {}),
        }),
      );
      // Reconexão (#2179): o que saiu do ar enquanto o stream estava fechado. Os ids do replay e as mais novas da sala;
      // sem a conferência (ou com o banco fora), nada
      const hiddenOf = (ids: readonly string[]) =>
        deps.hiddenIds && resume
          ? deps.hiddenIds(tenant.tenantId, fixtureId, ids).catch((err: unknown) => {
              request.log.warn({ err }, 'chat SSE: conferência do que saiu do ar indisponível');
              return [] as { id: string; shadow: boolean }[];
            })
          : Promise.resolve([] as { id: string; shadow: boolean }[]);
      const sendRemoved = (hidden: readonly { id: string; shadow: boolean }[]) => {
        const removed = hidden.filter((m) => !m.shadow).map((m) => m.id);
        const shadow = hidden.filter((m) => m.shadow).map((m) => m.id);
        if (removed.length) conn.write(formatSse('chat.removed', { ids: removed }));
        // a do autor fica na tela dele ("só você vê"); para os outros, sai
        if (shadow.length) conn.write(formatSse('chat.removed', { ids: shadow, shadow: true }));
      };
      try {
        if (resume) {
          const r = await deps.hub.since(room, resume);
          if (!r.complete) {
            reset('Some messages since the last batch left the short history; reload the room with GET.');
            cursor = r.latest;
            // a releitura da sala só soma: o que saiu do ar enquanto o stream estava fechado sai da tela por aqui
            sendRemoved(await hiddenOf([]));
          } else {
            const ids = r.batches.flatMap((b) =>
              (b.messages as { id?: unknown }[]).flatMap((m) => (typeof m.id === 'string' ? [m.id] : [])),
            );
            const hidden = await hiddenOf(ids);
            const gone = new Set(hidden.map((m) => m.id));
            for (const b of r.batches)
              write(
                gone.size
                  ? {
                      ...b,
                      messages: (b.messages as { id?: unknown }[]).filter(
                        (m) => typeof m.id !== 'string' || !gone.has(m.id),
                      ),
                    }
                  : b,
              );
            sendRemoved(hidden);
          }
        } else cursor = await deps.hub.latest(room);
      } catch (err) {
        // Valkey fora: a conexão fica (sem tempestade de reconexão no banco); o cliente relê a sala e segue ao vivo
        request.log.warn({ err }, 'chat SSE: histórico indisponível');
        if (resume) {
          reset('The short history is unavailable; reload the room with GET.');
          sendRemoved(await hiddenOf([]));
        }
        cursor = { epoch: '', id: 0 };
      }
      try {
        kinds = await deps.gameKinds(tenant.tenantId);
        conn.write(
          formatSse('chat.game', { messages: gameOf(await deps.gameSnapshot(fixtureId)), snapshot: true }),
        );
      } catch (err) {
        kinds = [];
        request.log.warn({ err }, 'chat SSE: mensagens do jogo indisponíveis');
      }
      gameReady = true;
      try {
        const total = await deps.reactionTotals(tenant.tenantId, fixtureId);
        conn.write(formatSse('chat.reactions', { delta: {}, total, snapshot: true }));
      } catch {
        // contador fora: as reações voltam no próximo segundo
      }
      reactionsReady = true;
      for (const tally of reactionBacklog.splice(0)) conn.write(formatSse('chat.reactions', tally));
      if (deps.polls) {
        try {
          const polls = (await deps.polls.snapshot(tenant.tenantId, fixtureId)) as CommunityPoll[];
          for (const p of polls) sentPolls.set(p.id, p);
          conn.write(formatSse('chat.polls', { polls, snapshot: true }));
        } catch (err) {
          // enquete fora: volta na próxima mudança dela
          request.log.warn({ err }, 'chat SSE: enquetes indisponíveis');
        }
        pollsReady = true;
        for (const m of pollBacklog.splice(0)) writePoll(m);
      }
      if (deps.highlights && highlightsOpen) {
        try {
          // aviso que chegou durante a leitura é mais novo que ela: vai no lugar da lista inicial
          const highlights = await deps.highlights.snapshot(tenant.tenantId, fixtureId);
          if (!highlightsLate) conn.write(formatSse('chat.highlights', { highlights, snapshot: true }));
        } catch (err) {
          // destaque fora: volta na próxima mudança
          request.log.warn({ err }, 'chat SSE: destaques indisponíveis');
        }
        highlightsReady = true;
        if (highlightsLate) conn.write(formatSse('chat.highlights', highlightsLate));
      } else {
        highlightsReady = true;
        if (highlightsLate) sendHighlights(highlightsLate);
      }
      const late = gameOf(gameBacklog.splice(0));
      if (late.length) conn.write(formatSse('chat.game', { messages: late }));
      replaying = false;
      backlog.sort((a, b) => a.id - b.id);
      for (const b of backlog.splice(0)) enqueueDelivery(b);
      await chain;
      conn.write(formatSse('ready', { last_event_id: cursor.id ? formatCursor(cursor) : null }));
    },
  );
}
