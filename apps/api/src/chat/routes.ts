/**
 * Rotas do Chat ao vivo (Sala do Jogo, #915, #959):
 *
 * - `GET /v1/chat/rooms/{jogo}`: estado da sala e últimas mensagens. Chave do cliente (publicável no navegador), sem
 *   login: ler é livre;
 * - `PATCH /v1/chat/rooms/{jogo}`: o servidor do cliente congela, reabre ou ajusta a sala (chave secreta);
 * - `POST /v1/chat/rooms/{jogo}/messages`: o torcedor `18plus` envia, com o token `gft_`;
 * - `GET` e `PUT /v1/chat/config`: o padrão do cliente para as salas (chave secreta).
 *
 * Tudo exige o módulo `live_chat`. As regras (janela, quem envia) ficam em `@galaxie/engage`; o filtro de texto é a
 * base de moderação (#969), que nunca desliga.
 */
import type { ChatSendOutcome } from '@galaxie/observability';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  ChatConfigBody,
  ChatFeedQuery,
  ChatGuidelinesAcceptBody,
  type ChatGuidelines,
  ChatMessageBody,
  ChatReactionBody,
  ChatRoomParams,
  ChatRoomPatchBody,
  type ChatConfig,
  type ChatFeed,
  type ChatMessageResponse,
  type ChatReactionResponse,
  type ChatRoom,
} from '@galaxie/contracts';
import {
  activeSanctions,
  CHAT_GAME_KINDS,
  holdContent,
  saveChatRoomStats,
  closeChatRoomReport,
  pendingChatRoomReports,
  type ChatRoomReportCursor,
  type ChatStrictness,
  type Database,
  readPublicBadges,
  type GamePublicBadge,
} from '@galaxie/db';
import {
  AGE_MIN_PARTICIPATE,
  canReadRoom,
  CHAT_GUIDELINES_VERSION,
  chatGuidelines,
  gameKindEnabled,
  linkHosts,
  retentionDeadlines,
  roomWindow,
  screen,
  screenNotice,
  sendRefusal,
  sendRefusalNotice,
  type ChatRoomState,
} from '@galaxie/engage';
import type { TenantContext } from '../auth/authenticator.js';
import { assertLiveKey } from '../auth/live-key.js';
import { ProblemError, problems } from '../errors.js';
import { parseInput } from '../util.js';
import { EDGE_TTL_HEADER } from '../cache/edge.js';
import { publicAvatars } from '../engage/fan-avatar.js';
import { readFan } from '../engage/fans.js';
import { clocksFor, policyForFan } from '../engage/moderation-routes.js';
import { accessIp, ReactionAccessDedup, recordChatAccess } from './access-log.js';
import { ModerationLists } from '../engage/moderation.js';
import {
  acceptedGuidelines,
  acceptGuidelines,
  ensureRoom,
  insertMessage,
  hiddenMessageIds,
  hiddenMessages,
  lastSentAt,
  patchRoom,
  readRoom,
  readChatEvent,
  readTenantConfig,
  pinnedMessage,
  recentMessages,
  tenantHasLiveChat,
  writeTenantConfig,
  type ChatMessageRow,
  type ChatRoomRow,
  type ChatTenantConfigRow,
} from './rooms.js';
import { ChatSettings, type ChatSettingsValues } from './settings.js';
import { ChatHub, formatCursor, reactionRoomKey } from './hub.js';
import { MemoryFloodGuard, type FloodGuard } from './flood.js';
import type { ChatCosmos } from './cosmos.js';
import { BOT_BLOCK_MS, botLinks, MemoryBotGuard, SIGNAL_WINDOW_MS, type BotGuard } from './bot.js';
import { MemoryReactionCounter, type ReactionCounter } from './reactions.js';
import { gameMessages } from './game.js';
import { MemoryChatPeak, type ChatPeak } from './peak.js';
import { highlightRoomKey, roomHighlights, type ChatHighlightFeed } from './highlight-feed.js';
import { registerChatStream, type ChatStreamOptions } from './stream.js';
import { MemoryChatRoomStats, reportMessagesComplete, type ChatRoomStats } from './room-stats.js';
import type { ModuleUsageMeter } from '../engage/module-usage.js';
import { pollRoomKey, type RoomPollFeed } from '../engage/room-poll-feed.js';

export interface ChatRoutesDeps {
  db: Database | undefined;
  settings?: ChatSettings | undefined;
  now?: (() => Date) | undefined;
  /** Lotes da sala (#964); sem ele, um hub local à instância. */
  hub?: ChatHub | undefined;
  /** Faixa de conexões e pico (D6); sem ele, em memória. */
  peak?: ChatPeak | undefined;
  stream?: ChatStreamOptions | undefined;
  /** Contador das reações (#967); sem ele, em memória. */
  reactions?: ReactionCounter | undefined;
  /** Fecha o segundo das reações a cada `ms`. Padrão 1 s. */
  reactionsIntervalMs?: number | undefined;
  /** Anti-flood por pessoa; sem ele, em memória. */
  flood?: FloodGuard | undefined;
  /** Cosmos da sala (#981): sem ela, só o filtro e a fila. */
  cosmos?: ChatCosmos | undefined;
  /** Detecção de robô (#1290); sem ela, em memória. */
  bot?: BotGuard | undefined;
  /** Pico por sala e estouro da faixa (#987); sem ele, em memória. */
  roomStats?: ChatRoomStats | undefined;
  /** Medição do módulo (#1018): o pico do mês do cliente. */
  usage?: (() => ModuleUsageMeter | undefined) | undefined;
  /** Grava o pico das salas a cada `ms`. Padrão 30 s. */
  statsFlushMs?: number | undefined;
  /** Enquetes ao vivo da sala (#984); sem ele, o stream não manda enquete. */
  polls?: RoomPollFeed | undefined;
  /** Destaques do anfitrião (#968): o retrato da sala vem do feed, que o troca a cada aviso do canal. */
  highlights?: Pick<ChatHighlightFeed, 'snapshot'> | undefined;
}

const MODULE = { module: 'live_chat' as const };

/** Lotes no feed cacheável (#978): com um lote por segundo, ~8 s de folga para o leitor que relê a cada 2 s. */
const FEED_BATCHES = 8;
/** Quanto a borda (Worker da Cloudflare) e o navegador guardam o feed. */
const FEED_MAX_AGE_S = 2;
const feedPath = (tenantId: string, fixtureId: string) =>
  `/v1/chat/rooms/${fixtureId}/feed?tenant=${tenantId}`;
/** Mensagens mais novas da sala que o feed confere: as 200 que o widget guarda na tela, com folga. */
const FEED_REMOVED_WINDOW = 300;

/** Valores efetivos da sala: a sala, senão o cliente, senão a Galaxie. */
function effective(room: ChatRoomRow | null, cfg: ChatTenantConfigRow, g: ChatSettingsValues) {
  return {
    openBeforeMinutes: cfg.openBeforeMinutes ?? g.openBeforeMinutes,
    closeAfterMinutes: cfg.closeAfterMinutes ?? g.closeAfterMinutes,
    slowModeSeconds: room?.slowModeSeconds ?? cfg.slowModeSeconds ?? g.slowModeSeconds,
    strictness: (room?.strictness ?? cfg.strictness ?? 'standard') as ChatStrictness,
    maxChars: g.maxChars,
    historyOnJoin: g.historyOnJoin,
    eventKinds: cfg.eventKinds,
    flood: {
      maxPerMinute: cfg.floodMaxPerMinute ?? g.floodMaxPerMinute,
      blockSeconds: cfg.floodBlockSeconds ?? g.floodBlockSeconds,
    },
  };
}

/** A mensagem como vai na sala (lote, GET e fixada), com a moldura (estática) e o título ao lado do Apelido (#1747);
 * nunca o fundo nem a Vitrine. */
export function messageView(
  m: Pick<
    ChatMessageRow,
    'id' | 'body' | 'profileId' | 'nickname' | 'avatarUrl' | 'avatarVisibility' | 'createdAt'
  >,
  badge?: GamePublicBadge,
) {
  return {
    id: m.id,
    body: m.body,
    author: {
      profile_id: m.profileId,
      nickname: m.nickname,
      avatar_url: m.avatarVisibility === 'private' ? null : m.avatarUrl,
      frame: badge?.frame ?? null,
      title: badge?.title ?? null,
    },
    created_at: m.createdAt.toISOString(),
  };
}

/** Chave secreta (servidor do cliente). */
function secretTenant(request: FastifyRequest): TenantContext {
  const t = request.tenant!;
  if (t.keyKind !== 'secret' || !t.keyPrefix)
    throw problems.invalidKey('Use the secret key in the x-galaxie-key header, on your server.');
  return t;
}

export async function chatRoutes(app: FastifyInstance, deps: ChatRoutesDeps): Promise<void> {
  const settings = deps.settings ?? new ChatSettings(deps.db);
  const moderation = deps.db ? new ModerationLists(deps.db) : null;
  const now = () => deps.now?.() ?? new Date();
  const hub = deps.hub ?? new ChatHub();
  // resultado de cada envio (#980): publicada, retida ou o motivo da recusa
  const counted = <E>(outcome: ChatSendOutcome, err: E): E => {
    app.metrics?.chat.messages.inc({ outcome });
    return err;
  };
  const reactions = deps.reactions ?? new MemoryReactionCounter();
  const flood = deps.flood ?? new MemoryFloodGuard();
  let floodErrorAt = 0;
  const bot = deps.bot ?? new MemoryBotGuard();
  let botErrorAt = 0;
  // Perfis com caso de dúvida de robô aberto há pouco (por instância): a fila não recebe o mesmo sinal a cada mensagem
  const botReviews = new Map<string, number>();
  const firstBotReview = (tenantId: string, profileId: string, at: number): boolean => {
    const key = `${tenantId}:${profileId}`;
    const last = botReviews.get(key);
    if (last !== undefined && at - last < SIGNAL_WINDOW_MS) return false;
    if (botReviews.size > 10_000) botReviews.clear();
    botReviews.set(key, at);
    return true;
  };
  // Fecha o segundo das reações. Toda instância roda o relógio, mas só uma fecha cada segundo (trava no Valkey) e o
  // script atômico garante que cada reação conta uma vez. Uma rodada por vez; o log de falha sai no máximo por minuto
  let flushing = false;
  let reactionErrorAt = 0;
  const reactionTimer = setInterval(() => {
    if (flushing) return;
    flushing = true;
    reactions
      .flush()
      .then((list) =>
        Promise.all(
          list.map((f) => {
            const [tenantId, fixtureId] = f.room.split(':') as [string, string];
            return hub.broadcast(reactionRoomKey(tenantId, fixtureId), f.tally);
          }),
        ),
      )
      .catch((err: unknown) => {
        if (Date.now() - reactionErrorAt < 60_000) return;
        reactionErrorAt = Date.now();
        app.log.warn({ err }, 'chat: reações indisponíveis');
      })
      .finally(() => {
        flushing = false;
      });
  }, deps.reactionsIntervalMs ?? 1_000);
  reactionTimer.unref();
  app.addHook('onClose', async () => clearInterval(reactionTimer));
  const peak = deps.peak ?? new MemoryChatPeak(() => now().getTime());
  const roomStats = deps.roomStats ?? new MemoryChatRoomStats(() => now().getTime());
  if (!deps.hub) {
    app.addHook('onReady', () => hub.start());
    app.addHook('onClose', () => hub.stop());
  }
  const db = () => {
    if (!deps.db) throw problems.degraded('Database not configured.');
    return deps.db;
  };

  // relógios de conteúdo e de acesso da ficha por cliente e país, guardados por 60 s (a ficha muda pouco; o envio é
  // o caminho quente)
  const purgeOffsets = new Map<string, { at: number; content: number; access: number }>();
  async function offsetsFor(tenantId: string, country: string, at: Date) {
    const key = `${tenantId}:${country}`;
    const hit = purgeOffsets.get(key);
    if (hit && at.getTime() - hit.at < 60_000) return hit;
    const policy = await policyForFan(db(), tenantId, country);
    if (!policy) throw problems.degraded('Country profile not configured for this tenant.');
    const d = retentionDeadlines(policy, 0);
    if (purgeOffsets.size > 10_000) purgeOffsets.clear();
    const offsets = { at: at.getTime(), content: d.contentPurgeAt, access: d.accessPurgeAt };
    purgeOffsets.set(key, offsets);
    return offsets;
  }
  async function purgeAtFor(tenantId: string, country: string, at: Date): Promise<Date> {
    return new Date(at.getTime() + (await offsetsFor(tenantId, country, at)).content);
  }

  /**
   * Registro de acesso (#975). Falhar aqui não derruba o envio (a mensagem já está gravada), mas fica no log: é
   * obrigação legal, então o aviso sai sempre.
   */
  const reactionAccess = new ReactionAccessDedup();
  async function logAccess(
    request: FastifyRequest,
    entry: { tenantId: string; profileId: string; eventId: string; country: string; at: Date } & (
      { kind: 'message'; messageId: string } | { kind: 'reaction' }
    ),
  ): Promise<boolean> {
    const ip = accessIp(request.ip);
    if (!ip) {
      // o IP fica fora do log da aplicação (outro prazo de guarda): só o aviso
      request.log.warn('chat: registro de acesso sem IP válido');
      return false;
    }
    try {
      const offsets = await offsetsFor(entry.tenantId, entry.country, entry.at);
      await recordChatAccess(db(), {
        tenantId: entry.tenantId,
        profileId: entry.profileId,
        eventId: entry.eventId,
        kind: entry.kind,
        messageId: entry.kind === 'message' ? entry.messageId : null,
        ip,
        userAgent: request.headers['user-agent'],
        at: entry.at,
        purgeAt: new Date(entry.at.getTime() + offsets.access),
      });
      return true;
    } catch (err) {
      // a mensagem do erro do driver traz os parâmetros (IP, Perfil, navegador): só a classe e o código vão ao log
      const e = err as { name?: unknown; code?: unknown; cause?: { code?: unknown } };
      const code =
        typeof e.code === 'string' ? e.code : typeof e.cause?.code === 'string' ? e.cause.code : null;
      request.log.warn(
        { errName: typeof e.name === 'string' ? e.name : 'Error', errCode: code },
        'chat: registro de acesso falhou',
      );
      return false;
    }
  }

  /**
   * Robô travado (#1290): o caso vai para a fila humana, que decide (o validador sinaliza). Alvo próprio
   * (`behavior`, `chat_bot:<perfil>`): não se mistura com o caso aberto do Perfil por outro motivo (foto, faixa).
   */
  async function holdBotCase(
    tenantId: string,
    roomId: string,
    profileId: string,
    country: string,
    signals: readonly string[],
    text: string,
    at: Date,
  ): Promise<void> {
    await holdContent(db(), {
      tenantId,
      targetType: 'behavior',
      targetId: `chat_bot:${profileId}`,
      targetProfileId: profileId,
      module: 'chat',
      room: roomId,
      community: null,
      source: 'filter',
      reasons: [...signals],
      severity: 50,
      hide: false,
      content: text,
      detail: { signals, blocked_minutes: BOT_BLOCK_MS / 60_000 },
      clocks: await clocksFor(db(), tenantId, country, at),
      now: at,
    });
  }

  /**
   * Sala do jogo com a janela calculada. `create = false` (leitura, aberta à chave publicável) não grava nada: sem
   * sala ainda, responde a sala como ela nasceria. Só o envio e o ajuste do cliente criam a linha.
   */
  async function loadRoom(tenantId: string, fixtureId: string, create = true) {
    const database = db();
    const ev = await readChatEvent(database, fixtureId);
    if (!ev) throw problems.notFound('Game');
    const [room, cfg, g] = await Promise.all([
      create ? ensureRoom(database, tenantId, fixtureId) : readRoom(database, tenantId, fixtureId),
      readTenantConfig(database, tenantId),
      settings.get(),
    ]);
    const eff = effective(room, cfg, g);
    const window = roomWindow({
      storedState: room?.state ?? 'open',
      event: {
        startsAt: ev.startsAt.getTime(),
        endsAtExpected: ev.endsAtExpected.getTime(),
        status: ev.status,
        updatedAt: ev.updatedAt.getTime(),
      },
      openBeforeMinutes: eff.openBeforeMinutes,
      closeAfterMinutes: eff.closeAfterMinutes,
      now: now().getTime(),
    });
    return { room, eff, window };
  }

  async function roomBody(
    tenantId: string,
    fixtureId: string,
    loaded: Awaited<ReturnType<typeof loadRoom>>,
  ): Promise<ChatRoom> {
    const { room, eff, window } = loaded;
    const visible: ChatRoomState[] = ['open', 'frozen', 'read_only_peak', 'closed'];
    const show = room !== null && visible.includes(window.state);
    const [messages, game, pinned] = await Promise.all([
      show ? recentMessages(db(), tenantId, room.id, eff.historyOnJoin) : Promise.resolve([]),
      gameMessages(db(), fixtureId),
      show && room.pinnedMessageId
        ? pinnedMessage(db(), tenantId, room.id, room.pinnedMessageId)
        : Promise.resolve(null),
    ]);
    const authors = [...messages, ...(pinned ? [pinned] : [])].map((m) => m.profileId);
    // cosmético não derruba a sala: sem a leitura, a mensagem sai sem moldura e sem título
    const badges = await readPublicBadges(db(), tenantId, authors).catch(
      () => new Map<string, GamePublicBadge>(),
    );
    return {
      data: {
        room_id: room?.id ?? null,
        fixture_id: fixtureId,
        state: window.state,
        opens_at: new Date(window.opensAt).toISOString(),
        closes_at: new Date(window.closesAt).toISOString(),
        settings: {
          slow_mode_seconds: eff.slowModeSeconds,
          strictness: eff.strictness,
          max_chars: eff.maxChars,
        },
        messages: messages.map((m) => messageView(m, badges.get(m.profileId))),
        pinned: pinned ? messageView(pinned, badges.get(pinned.profileId)) : null,
        game_messages: game.filter((m) => gameKindEnabled(eff.eventKinds, m.kind)),
        reactions: await reactions.totals(`${tenantId}:${fixtureId}`).catch(() => ({})),
        // destaques do anfitrião (#968): fora do ar, a sala abre sem eles
        // (a sala pode não existir ainda: o anfitrião fala antes do primeiro torcedor)
        highlights: visible.includes(window.state)
          ? await cachedHighlights(`${tenantId}:${fixtureId}`).catch(() => [])
          : [],
        feed_url: feedPath(tenantId, fixtureId),
      },
    };
  }

  app.get('/v1/chat/rooms/:fixtureId', { config: MODULE }, async (request, reply) => {
    const { fixtureId } = parseInput(ChatRoomParams, request.params);
    const tenantId = request.tenant!.tenantId;
    const loaded = await loadRoom(tenantId, fixtureId, false);
    // mensagens do chat fora dos buscadores e de caches compartilhados (regra 10 do épico)
    reply.header('cache-control', 'no-store').header('x-robots-tag', 'noindex, nofollow');
    return roomBody(tenantId, fixtureId, loaded);
  });

  // Feed cacheável (#978): leitor sem login e TV releem a cada 2 s; só quem escreve fica no stream. A resposta é a
  // mesma para qualquer leitor do site (só o que a sala já mostra a todos, nada de quem lê), então o Worker de borda
  // (#1257, infra/cloudflare/api-edge-cache) guarda uma cópia por chave publicável e origem da página por 2 s: a
  // lista de origens da chave continua valendo, e cada site busca a sala uma vez a cada 2 s por data center.
  app.get(
    '/v1/chat/rooms/:fixtureId/feed',
    {
      config: MODULE,
      onSend: async (_request, reply, payload) => {
        // erro (chave, módulo, jogo) nunca fica no cache
        if (reply.statusCode !== 200) reply.header('cache-control', 'no-store').removeHeader(EDGE_TTL_HEADER);
        return payload;
      },
    },
    async (request, reply) => {
      const { fixtureId } = parseInput(ChatRoomParams, request.params);
      const { tenant } = parseInput(ChatFeedQuery, request.query);
      const tenantId = request.tenant!.tenantId;
      if (tenant !== tenantId)
        throw problems.invalidParams([{ path: 'tenant', message: 'must be the key tenant' }]);
      const loaded = await loadRoom(tenantId, fixtureId, false);
      const { room, eff, window } = loaded;
      const visible: ChatRoomState[] = ['open', 'frozen', 'read_only_peak', 'closed'];
      const show = room !== null && visible.includes(window.state);
      const key = ChatHub.roomKey(tenantId, fixtureId);
      const batches = show
        ? await hub
            .latest(key)
            .then((latest) =>
              latest.id === 0
                ? []
                : hub
                    .since(key, { epoch: latest.epoch, id: Math.max(0, latest.id - FEED_BATCHES) })
                    .then((r) => r.batches),
            )
            .catch((err: unknown) => {
              // Valkey fora: o feed sai sem lotes; o leitor fica com a leitura da sala
              request.log.warn({ err }, 'chat: lotes do feed indisponíveis');
              return [];
            })
        : [];
      // o lote no Valkey guarda a mensagem como saiu: a que a moderação tirou do ar depois não volta pelo feed, e a
      // lista `removed` tira da tela de quem já leu (o feed não tem o `chat.removed` do stream)
      const batchIds = batches.flatMap((b) =>
        (b.messages as { id?: unknown }[]).flatMap((m) => (typeof m.id === 'string' ? [m.id] : [])),
      );
      const [game, totals, removed, polls, highlights] = await Promise.all([
        gameMessages(db(), fixtureId),
        reactions.totals(`${tenantId}:${fixtureId}`).catch(() => ({})),
        // sem a conferência o feed falha (sem cache) em vez de mandar o que pode ter saído do ar
        room ? hiddenMessageIds(db(), tenantId, room.id, batchIds, FEED_REMOVED_WINDOW) : Promise.resolve([]),
        // enquetes da sala (#984), sem o voto de ninguém: a mesma lista da abertura do stream
        show ? cachedPolls(`${tenantId}:${fixtureId}`).catch(() => []) : Promise.resolve([]),
        // destaques do anfitrião (#968): a mesma lista do stream
        visible.includes(window.state)
          ? cachedHighlights(`${tenantId}:${fixtureId}`).catch(() => [])
          : Promise.resolve([]),
      ]);
      const gone = new Set(removed);
      reply
        .header('cache-control', `public, max-age=${FEED_MAX_AGE_S}, s-maxage=${FEED_MAX_AGE_S}`)
        .header('x-robots-tag', 'noindex, nofollow')
        // o Worker só guarda com a marca e com tag (purge não é preciso: a cópia vence em 2 s)
        .header(EDGE_TTL_HEADER, String(FEED_MAX_AGE_S))
        .header('surrogate-key', 'chat-feed')
        .header('cache-tag', 'chat-feed');
      const body: ChatFeed = {
        data: {
          fixture_id: fixtureId,
          state: window.state,
          batches: batches.map((b) => ({
            id: formatCursor(b),
            ...(b.crowd ? { crowd: true, omitted: b.omitted ?? 0 } : {}),
            messages: (b.messages as ChatFeed['data']['batches'][number]['messages']).filter(
              (m) => !gone.has(m.id),
            ),
          })),
          removed,
          polls: polls as ChatFeed['data']['polls'],
          reactions: totals,
          highlights,
          game_messages: game.filter((m) => gameKindEnabled(eff.eventKinds, m.kind)),
        },
      };
      return body;
    },
  );

  app.patch('/v1/chat/rooms/:fixtureId', { config: MODULE }, async (request, reply) => {
    const tenant = secretTenant(request);
    // a sala é a do jogo no ar: chave de teste não congela nem ajusta (#2015)
    assertLiveKey(tenant);
    const { fixtureId } = parseInput(ChatRoomParams, request.params);
    const body = parseInput(ChatRoomPatchBody, request.body);
    const before = await loadRoom(tenant.tenantId, fixtureId);
    // o cliente não sai do só leitura por pico (limite do plano, D6) nem reabre o que a Galaxie congelou
    const room = before.room!;
    if (
      body.state !== undefined &&
      (room.state === 'read_only_peak' || (room.state === 'frozen' && room.stateBy?.startsWith('galaxie:')))
    )
      throw problems.conflict(
        room.state === 'read_only_peak'
          ? 'The room is read-only because of the plan peak; it reopens by itself when connections drop.'
          : 'The room was frozen by the Galaxie team.',
      );
    await patchRoom(db(), tenant.tenantId, room.id, body, `tenant:${tenant.keyPrefix}`);
    const after = await loadRoom(tenant.tenantId, fixtureId);
    reply.header('cache-control', 'no-store');
    return roomBody(tenant.tenantId, fixtureId, after);
  });

  // Módulo e estado da sala para a reação, guardados por 5 s por cliente e jogo (num gol, milhares de reações por
  // segundo na mesma sala não podem virar milhares de consultas no banco)
  const reactionGates = new Map<
    string,
    { at: number; value: Promise<{ liveChat: boolean; state: ChatRoomState }> }
  >();
  function reactionGate(tenantId: string, fixtureId: string) {
    const key = `${tenantId}:${fixtureId}`;
    const hit = reactionGates.get(key);
    if (hit && Date.now() - hit.at < 5_000) return hit.value;
    const value = (async () => {
      const liveChat = await tenantHasLiveChat(db(), tenantId);
      if (!liveChat) return { liveChat, state: 'closed' as ChatRoomState };
      return { liveChat, state: (await loadRoom(tenantId, fixtureId, false)).window.state };
    })();
    value.catch(() => reactionGates.delete(key));
    if (reactionGates.size > 10_000) reactionGates.clear();
    reactionGates.set(key, { at: Date.now(), value });
    return value;
  }

  // Banimento ou suspensão do torcedor no cliente, guardado por 10 s (a reação é o caminho quente; a punição nova vale
  // em até 10 s). Banco fora: não barra (a reação não é texto)
  const bans = new Map<string, { at: number; value: Promise<boolean> }>();
  function reactionBanned(tenantId: string, profileId: string, accountId: string): Promise<boolean> {
    const key = `${tenantId}:${profileId}`;
    const hit = bans.get(key);
    if (hit && Date.now() - hit.at < 10_000) return hit.value;
    const value = activeSanctions(db(), { tenantId, profileId, accountId, now: now() })
      .then((list) =>
        list.some((x) => x.scope === 'tenant' && (x.level === 'ban' || x.level === 'suspension')),
      )
      .catch(() => false);
    if (bans.size > 100_000) bans.clear();
    bans.set(key, { at: Date.now(), value });
    return value;
  }

  // Reação (#967): não é texto, então quem tem 13 a 17 também reage (`age: 'react'`; o portão de idade decide pela
  // ficha do país). Passou do limite por segundo: 202 com `accepted: false`, sem erro (o widget só não soma)
  app.post(
    '/v1/chat/rooms/:fixtureId/reactions',
    // balde próprio (fora dos 120/min do torcedor): tocar 🔥 num gol não pode travar o envio de mensagem
    { config: { fan: true, age: 'react', fanBucket: { name: 'react', perMinute: 600 } } },
    async (request, reply) => {
      const fan = request.fan!;
      const { fixtureId } = parseInput(ChatRoomParams, request.params);
      const body = parseInput(ChatReactionBody, request.body);
      const { liveChat, state } = await reactionGate(fan.tenantId, fixtureId);
      if (!liveChat) throw problems.moduleNotInPlan('live_chat');
      const window = { state };
      if (window.state === 'scheduled' || window.state === 'closed')
        throw new ProblemError(
          409,
          'CONFLICT',
          'Room closed for reactions',
          sendRefusalNotice(window.state === 'closed' ? 'room_closed' : 'room_scheduled', fan.locale),
          {
            errors: [
              { path: 'refusal', message: window.state === 'closed' ? 'room_closed' : 'room_scheduled' },
            ],
          },
        );
      // banimento e suspensão no cliente também barram a reação (decisão de 15/11); sala congelada segue aceitando
      if (await reactionBanned(fan.tenantId, fan.profileId, fan.accountId))
        throw new ProblemError(
          409,
          'CONFLICT',
          'Reaction blocked by a sanction',
          'You cannot react right now. See your sanctions in your Profile.',
          { errors: [{ path: 'refusal', message: 'sanctioned' }] },
        );
      // registro de acesso (#975) fora do caminho da resposta: num gol, milhares de "primeira reação" chegam juntas
      const reactedAt = now();
      const accessKey = `${fan.tenantId}:${fan.profileId}:${fixtureId}:${accessIp(request.ip) ?? ''}`;
      if (reactionAccess.shouldRecord(accessKey, reactedAt.getTime()))
        void (async () => {
          const country = await readFan(db(), fan.tenantId, fan.profileId)
            .then((p) => p?.country ?? null)
            .catch(() => null);
          const ok =
            country !== null &&
            (await logAccess(request, {
              tenantId: fan.tenantId,
              profileId: fan.profileId,
              eventId: fixtureId,
              country,
              at: reactedAt,
              kind: 'reaction',
            }));
          if (!ok) {
            if (country === null) request.log.warn('chat: registro de acesso da reação sem país do Perfil');
            reactionAccess.forget(accessKey);
          }
        })();
      const accepted = await reactions
        .add(`${fan.tenantId}:${fixtureId}`, fan.profileId, body.reaction)
        .catch((err: unknown) => {
          request.log.warn({ err }, 'chat: contador de reações indisponível');
          return false;
        });
      reply.header('cache-control', 'no-store');
      const res: ChatReactionResponse = { data: { accepted } };
      return reply.code(202).send(res);
    },
  );

  // Diretrizes (#957): o torcedor aceita antes da primeira mensagem, e a versão aceita fica registrada
  app.get('/v1/chat/guidelines', { config: { fan: true, age: 'write' } }, async (request, reply) => {
    const fan = request.fan!;
    if (!(await tenantHasLiveChat(db(), fan.tenantId))) throw problems.moduleNotInPlan('live_chat');
    const g = chatGuidelines(fan.locale);
    const res: ChatGuidelines = {
      data: {
        version: g.version,
        accepted_version: await acceptedGuidelines(db(), fan.tenantId, fan.profileId),
        title: g.title,
        intro: g.intro,
        not_allowed_title: g.notAllowedTitle,
        not_allowed: g.notAllowed,
        who_writes: g.whoWrites,
        consequences: g.consequences,
        report: g.report,
        accept: g.accept,
      },
    };
    reply.header('cache-control', 'no-store');
    return res;
  });

  app.post('/v1/chat/guidelines/accept', { config: { fan: true, age: 'write' } }, async (request, reply) => {
    const fan = request.fan!;
    const body = parseInput(ChatGuidelinesAcceptBody, request.body);
    if (!(await tenantHasLiveChat(db(), fan.tenantId))) throw problems.moduleNotInPlan('live_chat');
    if (body.version !== CHAT_GUIDELINES_VERSION)
      throw new ProblemError(
        409,
        'CONFLICT',
        'Guidelines changed',
        sendRefusalNotice('guidelines', fan.locale),
        {
          errors: [{ path: 'version', message: String(CHAT_GUIDELINES_VERSION) }],
        },
      );
    await acceptGuidelines(db(), fan.tenantId, fan.profileId, body.version, now());
    return reply.code(204).send();
  });

  app.post(
    '/v1/chat/rooms/:fixtureId/messages',
    { config: { fan: true, age: 'write' } },
    async (request, reply) => {
      const fan = request.fan!;
      const { fixtureId } = parseInput(ChatRoomParams, request.params);
      const body = parseInput(ChatMessageBody, request.body);
      const database = db();
      if (!(await tenantHasLiveChat(database, fan.tenantId))) throw problems.moduleNotInPlan('live_chat');
      if (!canReadRoom(fan.ageBand))
        throw problems.fanAgeRestricted(`Profiles under ${AGE_MIN_PARTICIPATE} do not use social features.`);
      // o portão (config.age 'write') já conferiu a ficha do país; a faixa larga fica como segunda trava
      if (fan.ageBand !== '18plus')
        throw counted('age_band', problems.fanAgeRestricted(sendRefusalNotice('age_band', fan.locale)));
      const loaded = await loadRoom(fan.tenantId, fixtureId);
      const room = loaded.room!;
      const { eff, window } = loaded;
      const refusal = sendRefusal(window.state, fan.ageBand);
      if (refusal)
        throw counted(
          'room_closed',
          new ProblemError(
            409,
            'CONFLICT',
            'Room closed for messages',
            sendRefusalNotice(refusal, fan.locale),
            {
              errors: [{ path: 'refusal', message: refusal }],
            },
          ),
        );

      // pico da faixa (D6): quem já estava escrevendo continua; quem chegou depois lê
      const peakFailOpen = (err: unknown) => {
        request.log.warn({ err }, 'chat: pico indisponível');
        return false;
      };
      if (
        (await peak.inPeak(fan.tenantId).catch(peakFailOpen)) &&
        !(await peak.hasSeat(fan.tenantId, fan.profileId).catch(() => true))
      )
        throw counted(
          'peak',
          new ProblemError(
            409,
            'CONFLICT',
            'Room closed for messages',
            sendRefusalNotice('room_read_only_peak', fan.locale),
            { errors: [{ path: 'refusal', message: 'room_read_only_peak' }] },
          ),
        );

      const at = now();
      const [profile, sanctions, last, lists, accepted] = await Promise.all([
        readFan(database, fan.tenantId, fan.profileId),
        activeSanctions(database, {
          tenantId: fan.tenantId,
          profileId: fan.profileId,
          accountId: fan.accountId,
          now: at,
        }),
        eff.slowModeSeconds > 0
          ? lastSentAt(database, fan.tenantId, room.id, fan.profileId)
          : Promise.resolve(null),
        moderation!.forTenant(fan.tenantId),
        acceptedGuidelines(database, fan.tenantId, fan.profileId),
      ]);
      if (!profile) throw counted('profile_gone', problems.invalidFanToken('Profile deleted.'));
      // a faixa do banco vale sobre a do token (mudou depois de o token sair)
      if (profile.ageBand !== '18plus')
        throw counted('age_band', problems.fanAgeRestricted(sendRefusalNotice('age_band', fan.locale)));

      // Suspensão e Banimento valem em todas as salas do cliente; Silenciar, só onde aconteceu (a sala é o id da
      // sala ou o do jogo, que o painel do cliente usa, #973). O Silêncio oculto não
      // recusa: a mensagem fica só para o autor (ele não é avisado, é a exceção ao aviso)
      const here = (s: { scope: string; scopeId: string | null }) =>
        s.scope === 'tenant' || (s.scope === 'place' && (s.scopeId === room.id || s.scopeId === fixtureId));
      const blocking = sanctions.find(
        (s) =>
          here(s) && (s.level === 'suspension' || s.level === 'ban' || (s.level === 'mute' && !s.hidden)),
      );
      if (blocking)
        throw counted(
          'sanctioned',
          new ProblemError(
            409,
            'CONFLICT',
            'Message blocked by a sanction',
            'You cannot send messages right now. See your sanctions in your Profile.',
            {
              errors: [{ path: 'refusal', message: 'sanctioned' }],
            },
          ),
        );
      const shadowMuted = sanctions.some((s) => here(s) && s.level === 'mute' && s.hidden);
      // Diretrizes (#957): depois da sala, do pico e da punição (não pede aceite para nada); o widget mostra as
      // regras e pede o aceite
      if (accepted !== CHAT_GUIDELINES_VERSION)
        throw counted(
          'guidelines',
          new ProblemError(
            409,
            'CONFLICT',
            'Accept the Guidelines',
            sendRefusalNotice('guidelines', fan.locale),
            {
              errors: [{ path: 'refusal', message: 'guidelines' }],
            },
          ),
        );

      const text = body.body.trim();
      if ([...text].length > eff.maxChars)
        throw counted(
          'too_long',
          problems.invalidParams(
            [{ path: 'body', message: `up to ${eff.maxChars} characters` }],
            'Message too long.',
          ),
        );
      const screened = screen(
        text,
        {
          kind: 'chat_message',
          locale: fan.locale,
          rate: { intervalS: eff.slowModeSeconds, lastSentAt: last?.getTime() ?? null, now: at.getTime() },
        },
        lists,
      );
      if (screened.reasons.includes('slow_mode'))
        throw counted(
          'slow_mode',
          new ProblemError(
            429,
            'RATE_LIMITED',
            'Slow mode',
            screenNotice(screened, fan.locale) ?? undefined,
            {
              headers: { 'retry-after': String(screened.retryAfterS ?? eff.slowModeSeconds) },
            },
          ),
        );
      // rigor `strict`: o palavrão leve também volta para o autor, com aviso
      const strictBlock = eff.strictness === 'strict' && screened.reasons.includes('profanity');
      if (screened.action === 'block' || strictBlock)
        throw counted(
          'filtered',
          problems.invalidParams(
            [{ path: 'body', message: screenNotice(screened, fan.locale) ?? 'Message not allowed.' }],
            'Message refused by the chat rules.',
          ),
        );

      const visibility = screened.action === 'shadow' || shadowMuted ? 'shadow' : 'public';
      const flags = [
        ...screened.reasons,
        ...(screened.suspect ? ['suspect'] : []),
        ...(shadowMuted ? ['muted'] : []),
      ];
      const purgeAt = await purgeAtFor(fan.tenantId, profile.country, at);
      // anti-flood por pessoa, em todas as salas do cliente (no lugar do modo escudo): só conta a mensagem que passou
      // do modo lento e do filtro (tentativa recusada não vira repetição). Passou do limite em 60 s ou repetiu a mesma
      // mensagem, fica o bloqueio. Valkey fora não barra ninguém (o modo lento continua valendo), mas fica no log
      const floodLeft = await flood
        .hit(fan.tenantId, fan.profileId, text, eff.flood, at.getTime())
        .catch((err: unknown) => {
          if (Date.now() - floodErrorAt > 60_000) {
            floodErrorAt = Date.now();
            request.log.warn({ err }, 'anti-flood do chat indisponível; envio liberado');
          }
          return 0;
        });
      if (floodLeft > 0)
        throw counted(
          'flood',
          new ProblemError(429, 'RATE_LIMITED', 'Too many messages', sendRefusalNotice('flood', fan.locale), {
            headers: { 'retry-after': String(Math.ceil(floodLeft / 1000)) },
            errors: [{ path: 'refusal', message: 'flood' }],
          }),
        );
      // robô (#1290): ritmo de máquina trava o envio e abre caso na fila; Conta com vários Perfis na sala e o mesmo
      // link entre Perfis só marcam a mensagem para a Cosmos e a fila. Valkey fora não barra ninguém
      const verified = profile.ageAssurance === 'verified';
      const botVerdict = await bot
        .check({
          tenantId: fan.tenantId,
          roomId: room.id,
          profileId: fan.profileId,
          accountId: profile.accountId,
          links: botLinks(text, linkHosts(text)),
          verified,
          slowModeMs: eff.slowModeSeconds * 1000,
          now: at.getTime(),
        })
        .catch((err: unknown) => {
          if (Date.now() - botErrorAt > 60_000) {
            botErrorAt = Date.now();
            request.log.warn({ err }, 'detecção de robô do chat indisponível; envio liberado');
          }
          return { blockedMs: 0, blockedNow: false, signals: [] };
        });
      if (botVerdict.blockedNow)
        await holdBotCase(
          fan.tenantId,
          room.id,
          fan.profileId,
          profile.country,
          botVerdict.signals,
          text,
          at,
        ).catch((err: unknown) => request.log.error({ err }, 'chat: caso de robô não aberto'));
      if (botVerdict.blockedMs > 0)
        throw counted(
          'bot',
          new ProblemError(429, 'RATE_LIMITED', 'Sending paused', sendRefusalNotice('bot', fan.locale), {
            headers: { 'retry-after': String(Math.ceil(botVerdict.blockedMs / 1000)) },
            errors: [{ path: 'refusal', message: 'bot' }],
          }),
        );
      if (botVerdict.signals.length > 0) {
        if (!flags.includes('suspect')) flags.push('suspect');
        flags.push(...botVerdict.signals);
        // dúvida também vai para a fila humana (o validador sinaliza, a pessoa decide): um caso por Perfil, sem
        // reabrir a cada mensagem enquanto o sinal dura
        if (firstBotReview(fan.tenantId, fan.profileId, at.getTime()))
          void holdBotCase(
            fan.tenantId,
            room.id,
            fan.profileId,
            profile.country,
            botVerdict.signals,
            text,
            at,
          ).catch((err: unknown) => request.log.error({ err }, 'chat: caso de robô não aberto'));
      }
      const saved = await insertMessage(
        database,
        {
          tenantId: fan.tenantId,
          roomId: room.id,
          profileId: fan.profileId,
          body: text,
          visibility,
          flags,
          purgeAt,
        },
        { seconds: eff.slowModeSeconds, now: at },
      );
      if (!saved.ok)
        throw counted(
          'slow_mode',
          new ProblemError(
            429,
            'RATE_LIMITED',
            'Slow mode',
            `Wait ${saved.retryAfterS} s to send another message.`,
            { headers: { 'retry-after': String(saved.retryAfterS) } },
          ),
        );
      await logAccess(request, {
        tenantId: fan.tenantId,
        profileId: fan.profileId,
        eventId: fixtureId,
        country: profile.country,
        at,
        kind: 'message',
        messageId: saved.id,
      });
      const view = messageView(
        {
          id: saved.id,
          body: text,
          profileId: fan.profileId,
          nickname: profile.nickname,
          // a mensagem vai para a sala: só a foto liberada pela moderação (#1025)
          avatarUrl:
            (await publicAvatars(database, fan.tenantId, [fan.profileId])).get(fan.profileId) ?? null,
          avatarVisibility: profile.visibility.avatar,
          createdAt: saved.createdAt,
        },
        (
          await readPublicBadges(database, fan.tenantId, [fan.profileId]).catch(
            () => new Map<string, GamePublicBadge>(),
          )
        ).get(fan.profileId),
      );
      // Cosmos da sala (#981): a mensagem marcada vai ao lote dela, sem atrasar a entrega (só no cliente que a ligou)
      if (deps.cosmos)
        void deps.cosmos
          .submit({
            tenantId: fan.tenantId,
            roomId: room.id,
            messageId: saved.id,
            profileId: fan.profileId,
            text,
            locale: fan.locale,
            rules: screened,
            clocks: () => clocksFor(db(), fan.tenantId, profile.country, at),
            source: 'filter',
          })
          .catch((err: unknown) => request.log.warn({ err }, 'chat: mensagem não foi à Cosmos'));
      // só a mensagem pública entra no lote; a retida fica com o autor (ele a vê pela resposta)
      // Valkey fora: a mensagem já está gravada e aparece pelo GET; o envio não volta com erro (o torcedor não repete)
      if (visibility === 'public')
        await hub.enqueue(ChatHub.roomKey(fan.tenantId, fixtureId), view).catch((err: unknown) => {
          request.log.warn({ err }, 'chat: fila do lote indisponível');
        });
      await peak.seat(fan.tenantId, fan.profileId).catch((err: unknown) => {
        request.log.warn({ err }, 'chat: lugar do torcedor indisponível');
      });
      counted(visibility === 'public' ? 'published' : 'held', null);
      reply.header('cache-control', 'no-store');
      const res: ChatMessageResponse = {
        data: { ...view, status: visibility === 'public' ? 'published' : 'held' },
      };
      return reply.code(201).send(res);
    },
  );

  // reconexão em massa (deploy, pico): a lista do jogo e os tipos do cliente vêm de um cache curto
  const shortCache = <T>(ttlMs: number, load: (k: string) => Promise<T>) => {
    const map = new Map<string, { at: number; value: Promise<T> }>();
    return (k: string): Promise<T> => {
      const hit = map.get(k);
      if (hit && Date.now() - hit.at < ttlMs) return hit.value;
      const value = load(k);
      value.catch(() => map.delete(k));
      if (map.size > 10_000) map.clear();
      map.set(k, { at: Date.now(), value });
      return value;
    };
  };
  const cachedGame = shortCache(1_000, (fixtureId) => gameMessages(db(), fixtureId));
  // enquetes na abertura (#984): a reconexão em massa depois de um deploy não vira uma consulta por conexão
  const cachedPolls = shortCache(1_000, (room) => {
    const [tenantId, fixtureId] = room.split(':') as [string, string];
    return deps.polls ? deps.polls.snapshot(tenantId, fixtureId) : Promise.resolve([]);
  });
  // destaques do anfitrião (#968): o retrato curto fica no feed, que o troca a cada aviso (sem lista velha na
  // abertura logo depois de uma mudança); sem o feed, lê direto do banco
  const cachedHighlights = (room: string) => {
    const [tenantId, fixtureId] = room.split(':') as [string, string];
    if (deps.highlights) return deps.highlights.snapshot(tenantId, fixtureId);
    return deps.db ? roomHighlights(deps.db, tenantId, fixtureId) : Promise.resolve([]);
  };
  const cachedKinds = shortCache(
    30_000,
    async (tenantId) => (await readTenantConfig(db(), tenantId)).eventKinds,
  );

  registerChatStream(app, {
    db: deps.db,
    hub,
    peak,
    options: deps.stream ?? {},
    // leitura: não cria a sala (a chave publicável abre o stream); os lotes são por jogo e cliente
    roomState: async (tenantId, fixtureId) => (await loadRoom(tenantId, fixtureId, false)).window.state,
    gameKinds: (tenantId) => cachedKinds(tenantId),
    gameSnapshot: (fixtureId) => cachedGame(fixtureId),
    reactionTotals: (tenantId, fixtureId) => reactions.totals(`${tenantId}:${fixtureId}`),
    stats: roomStats,
    usage: deps.usage,
    ...(deps.polls
      ? {
          polls: {
            roomKey: pollRoomKey,
            snapshot: (tenantId: string, fixtureId: string) => cachedPolls(`${tenantId}:${fixtureId}`),
          },
        }
      : {}),
    highlights: {
      roomKey: highlightRoomKey,
      snapshot: (tenantId: string, fixtureId: string) => cachedHighlights(`${tenantId}:${fixtureId}`),
    },
    // reconexão pelo Last-Event-ID (#2179): o replay sai sem o que a moderação tirou do ar na janela fora
    hiddenIds: async (tenantId, fixtureId, ids) => {
      const room = await readRoom(db(), tenantId, fixtureId);
      return room ? hiddenMessages(db(), tenantId, room.id, ids, FEED_REMOVED_WINDOW) : [];
    },
  });

  // pico das salas (#987): o que o Valkey mediu vai para chat.room_stats e só então sai do conjunto (confirmação);
  // falhou, a sala fica para a próxima rodada
  const flushStats = async () => {
    if (!deps.db) return;
    // a leitura é aleatória e não tira do conjunto: a rodada para quando só vem sala já gravada nesta vez
    const seen = new Set<string>();
    for (let round = 0; round < 20; round++) {
      const rows = (await roomStats.drain(500)).filter(
        (r) => !seen.has(`${r.tenantId}:${r.eventId}:${r.version}`),
      );
      if (!rows.length) return;
      for (const r of rows) seen.add(`${r.tenantId}:${r.eventId}:${r.version}`);
      await saveChatRoomStats(deps.db, rows);
      await roomStats.ack(rows);
    }
  };

  // relatório de fim de jogo (#987 parte 2): sala medida, jogo começado há mais de 90 min e janela fechada. As
  // reações vêm do contador do Valkey, que vive 24 h depois da última; jogo de mais de 24 h fecha sem elas
  const REPORT_AFTER_MS = 90 * 60_000;
  const REACTIONS_FOR_MS = 24 * 3_600_000;
  const REPORT_SINCE_MS = 2 * 24 * 3_600_000;
  const REPORT_PAGE = 50;
  const REPORT_MAX_PAGES = 20;
  const MAX_OPEN_BEFORE_MS = 24 * 3_600_000;
  let reporting = false;
  const closeReports = async () => {
    if (!deps.db || reporting) return;
    reporting = true;
    try {
      await closeReportsRound(deps.db);
    } finally {
      reporting = false;
    }
  };
  const closeReportsRound = async (database: NonNullable<typeof deps.db>) => {
    const t = now().getTime();
    // só jogos dos últimos 2 dias: os mais velhos já perderam mensagens e reações e dariam números falsos. Em
    // páginas: sala que ainda não pode fechar (janela aberta) não segura as que já podem
    let after: ChatRoomReportCursor | null = null;
    for (let page = 0; page < REPORT_MAX_PAGES; page++) {
      const { rows, next } = await pendingChatRoomReports(
        database,
        new Date(t - REPORT_AFTER_MS),
        new Date(t - REPORT_SINCE_MS),
        REPORT_PAGE,
        after,
      );
      for (const p of rows) await closeReport(database, p, t);
      if (!next) return;
      after = next;
    }
  };
  const closeReport = async (
    database: NonNullable<typeof deps.db>,
    p: { tenantId: string; eventId: string; startedAt: Date },
    t: number,
  ) => {
    try {
      const ev = await readChatEvent(database, p.eventId);
      // sala aberta antes disso pode ter perdido mensagens para o apagamento pelo prazo (o relógio de conteúdo mais
      // curto da ficha é 1 dia): sem a abertura (jogo sumiu), conta a antecedência máxima de 24 h
      let opensAt = p.startedAt.getTime() - MAX_OPEN_BEFORE_MS;
      if (ev) {
        // adiado: a sala fecha, mas o jogo ainda vai acontecer com o mesmo id; o relatório espera
        if (ev.status === 'postponed') return;
        const { window } = await loadRoom(p.tenantId, p.eventId, false);
        if (window.state !== 'closed') return;
        opensAt = window.opensAt;
      }
      // contador vazio = expirou ou o Valkey reiniciou: sem contagem, não "zero reações"
      const counted =
        ev && t - ev.startsAt.getTime() < REACTIONS_FOR_MS
          ? await reactions.totals(`${p.tenantId}:${p.eventId}`)
          : null;
      const totals = counted && Object.keys(counted).length ? counted : null;
      await closeChatRoomReport(database, {
        tenantId: p.tenantId,
        eventId: p.eventId,
        reactions: totals,
        messagesComplete: reportMessagesComplete(opensAt, t),
      });
    } catch (err) {
      app.log.warn({ err, eventId: p.eventId }, 'chat: relatório de fim de jogo');
    }
  };
  if (deps.db) {
    let tick = 0;
    const timer = setInterval(() => {
      flushStats().catch((err: unknown) => app.log.warn({ err }, 'chat: pico das salas'));
      // o relatório a cada 10 rodadas (5 min no padrão): a varredura é no banco, sem pressa
      if (tick++ % 10 === 0)
        closeReports().catch((err: unknown) => app.log.warn({ err }, 'chat: relatórios de fim de jogo'));
    }, deps.statsFlushMs ?? 30_000);
    timer.unref();
    app.addHook('onClose', async () => {
      clearInterval(timer);
      await flushStats().catch((err: unknown) => app.log.warn({ err }, 'chat: pico das salas'));
    });
  }

  async function configBody(tenantId: string): Promise<ChatConfig> {
    const [cfg, g] = await Promise.all([readTenantConfig(db(), tenantId), settings.get()]);
    const eff = effective(null, cfg, g);
    return {
      data: {
        open_before_minutes: eff.openBeforeMinutes,
        close_after_minutes: eff.closeAfterMinutes,
        slow_mode_seconds: eff.slowModeSeconds,
        strictness: eff.strictness,
        event_kinds: eff.eventKinds ?? [...CHAT_GAME_KINDS],
        flood_max_per_minute: eff.flood.maxPerMinute,
        flood_block_seconds: eff.flood.blockSeconds,
        auto_polls: cfg.autoPolls !== false,
        custom: Object.entries(cfg)
          .filter(([, v]) => v !== null)
          .map(([k]) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)),
      },
    };
  }

  // `authenticated` (não `module`): a configuração não é leitura pública, a chave publicável fica de fora
  const configRoute = async (request: FastifyRequest, reply: FastifyReply) => {
    const tenant = secretTenant(request);
    if (!tenant.modules.includes('live_chat')) throw problems.moduleNotInPlan('live_chat');
    reply.header('cache-control', 'no-store');
    if (request.method === 'PUT') {
      assertLiveKey(tenant); // o padrão vale para as salas no ar (#2015)
      const body = parseInput(ChatConfigBody, request.body);
      await writeTenantConfig(db(), tenant.tenantId, body, `tenant:${tenant.keyPrefix}`);
    }
    return configBody(tenant.tenantId);
  };
  app.get('/v1/chat/config', { config: { authenticated: true } }, configRoute);
  app.put('/v1/chat/config', { config: { authenticated: true } }, configRoute);
}
