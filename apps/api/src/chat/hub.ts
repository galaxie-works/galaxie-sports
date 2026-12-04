/**
 * Lotes do Chat ao vivo (#964). A mensagem aprovada não vai direto para as telas: entra na fila da sala e, a cada
 * `intervalMs` (1 s), sai num lote só. Custo previsível: com mil mensagens por segundo numa sala, cada tela recebe um
 * evento por segundo, não mil (regra 8 do épico).
 *
 * Com Valkey (várias instâncias da API):
 *
 * - **fila**: `RPUSH <prefixo>chat:q:<sala>` + `SADD <prefixo>chat:q:rooms <sala>`;
 * - **lote**: toda instância roda o relógio; o script `TAKE` tira a fila inteira da sala de forma atômica, numera o
 *   lote (`INCR <prefixo>chat:seq:<sala>`), guarda no histórico curto (`chat:h:<sala>`, para a reconexão) e publica
 *   em `<prefixo>chat:batches`. Duas instâncias no mesmo segundo nunca levam a mesma mensagem: a segunda acha a
 *   fila vazia;
 * - **entrega**: toda instância assina o canal e entrega aos ouvintes locais da sala (as conexões SSE).
 *
 * Sem Valkey, o mesmo desenho em memória, local à instância.
 *
 * A sala é a chave `<tenant>:<jogo>` (uma sala por jogo e cliente): o lote de um cliente nunca chega à conexão de
 * outro.
 *
 * **Modo multidão (#979):** em jogo grande ninguém lê mais que ~15 mensagens por segundo. Quando a fila da sala passa
 * de `crowdThreshold` num ciclo, a sala entra no modo por `crowdHoldMs` (renovado enquanto a fila seguir cheia). No
 * modo, o lote leva uma seleção da fila inteira: até `crowdMax` mensagens e `crowdBytes` bytes, primeiro uma por
 * autor (variedade), das mais novas para as mais velhas, e só depois a segunda do mesmo autor. O resto sai do stream
 * (continua no banco e no GET) e o lote vem marcado (`crowd`), para a tela avisar que mostra uma seleção. Mensagem do
 * jogo vai pela sala `game:<jogo>` e nunca entra na seleção; o autor vê a própria mensagem pela resposta do envio.
 * A mensagem que a moderação liberou depois (`released: true`, #1705) entra sempre na seleção: a decisão da equipe
 * aparece para a sala inteira, mesmo no jogo cheio.
 */
import type { Redis } from 'ioredis';

export interface ChatBatch {
  /** `<tenant>:<jogo>`. */
  room: string;
  /** Modo multidão (#979): o lote é uma seleção da fila, não a fila inteira. */
  crowd?: boolean;
  /** No modo multidão: quantas mensagens da fila ficaram de fora do lote (estão no banco e no GET). */
  omitted?: number;
  /**
   * Época da sequência: muda se o Valkey perder a sequência (reinício sem persistência, expiração). Com ela o cliente
   * sabe que o número recomeçou e relê a sala, em vez de descartar os lotes novos por número "velho".
   */
  epoch: string;
  /** Sequencial por sala dentro da época, começa em 1. O `id:` do evento SSE é `<época>-<número>`. */
  id: number;
  /** Mensagens do lote: da sala (`ChatMessage`) ou do jogo (`GameMessageView`, sala `game:<jogo>`). */
  messages: object[];
}

/** Onde a conexão está: época e último lote entregue (0 = nenhum). */
export interface ChatCursor {
  epoch: string;
  id: number;
}

/** `<época>-<número>`, o `id:` do evento SSE. */
export const formatCursor = (c: ChatCursor): string => `${c.epoch}-${c.id}`;
export function parseCursor(raw: string | undefined): ChatCursor | null | undefined {
  if (raw == null || raw === '') return undefined;
  const m = /^(\d{1,16})-(\d{1,12})$/.exec(raw);
  return m ? { epoch: m[1]!, id: Number(m[2]) } : null;
}

/** Sala das reações no hub: a contagem do segundo sai por `broadcast`, sem fila (#967). */
export const reactionRoomKey = (tenantId: string, fixtureId: string) => `react:${tenantId}:${fixtureId}`;

/** Sala das mensagens tiradas do ar (#981): sai por `broadcast` e o stream manda `chat.removed`. */
export const removedRoomKey = (tenantId: string, fixtureId: string) => `removed:${tenantId}:${fixtureId}`;

export type ChatBatchListener = (batch: ChatBatch) => void;

export interface ChatHubOptions {
  redis?: Redis | undefined;
  keyPrefix?: string;
  /** Intervalo do lote. Padrão 1 s. */
  intervalMs?: number;
  /** Lotes guardados por sala para a reconexão. Padrão 120 (2 min com uma mensagem por segundo). */
  historySize?: number;
  /** Máximo de mensagens num lote; o resto fica para o próximo. Padrão 200. */
  maxPerBatch?: number;
  /**
   * Teto da fila da sala. Acima dele saem as mais antigas (já estão no banco e no GET): a fila nunca cresce sem limite
   * nem atrasa a sala em minutos. Padrão 2000 (10 lotes cheios).
   */
  maxQueue?: number;
  /** Modo multidão (#979): fila com isto ou mais mensagens num ciclo liga o modo. Padrão 30. */
  crowdThreshold?: number;
  /** Quanto o modo fica ligado depois do último ciclo cheio. Padrão 60 s (não pisca a cada segundo). */
  crowdHoldMs?: number;
  /** Mensagens por lote no modo. Padrão 15. */
  crowdMax?: number;
  /** Bytes das mensagens por lote no modo (uma mensagem real, com ids e avatar, tem ~350 bytes). Padrão 6 KB. */
  crowdBytes?: number;
  now?: () => number;
  logger?: { warn(obj: object, msg?: string): void };
  /**
   * Métricas (#980): chamado quando um lote de sala do torcedor chega a este processo e alguém ouve. `at` é a hora da
   * entrega (ms). Lotes de reação (`react:`) e do jogo (`game:`) não passam aqui.
   */
  onDelivered?: (batch: ChatBatch, listeners: number, at: number) => void;
}

/**
 * Sala de mensagens dos torcedores (`<tenant>:<jogo>`). As salas auxiliares têm prefixo e ficam de fora: reações
 * (`react:`), jogo (`game:`), mensagens tiradas do ar (`removed:`) e enquetes (`poll:`); cada conexão ouve várias
 * delas e contaria duas ou três vezes.
 */
export const isFanRoom = (room: string) => !/^(?:react|game|removed|poll|highlight):/.test(room);

// KEYS: fila, conjunto de salas pendentes, sequência, histórico, canal, época, modo multidão
// ARGV: sala, máximo por lote, tamanho do histórico, ttl do histórico (ms), época nova (ms agora), limiar da
// multidão, tempo do modo (ms), mensagens no modo, bytes no modo

/**
 * Início do JSON da mensagem liberada pela moderação (#1705). O hub grava a mensagem com `released` como primeira
 * chave, então o script reconhece pelo começo da string (o corpo nunca está no começo).
 */
export const RELEASED_PREFIX = '{"released":true,';

const TAKE_SCRIPT = `
local n = redis.call('LLEN', KEYS[1])
if n == 0 then redis.call('SREM', KEYS[2], ARGV[1]) return 0 end
if n >= tonumber(ARGV[6]) then redis.call('SET', KEYS[7], '1', 'PX', tonumber(ARGV[7])) end
local crowd = redis.call('EXISTS', KEYS[7]) == 1
local items
local omitted = 0
if crowd then
  -- a fila inteira sai; o lote leva a seleção (o resto já está no banco e no GET)
  local all = redis.call('LRANGE', KEYS[1], 0, -1)
  redis.call('DEL', KEYS[1])
  local max, budget = tonumber(ARGV[8]), tonumber(ARGV[9])
  local picked, authors, count, bytes = {}, {}, 0, 0
  local function author(i)
    local ok, m = pcall(cjson.decode, all[i])
    if ok and type(m) == 'table' and type(m.author) == 'table' and m.author.profile_id
      and m.author.profile_id ~= cjson.null then
      return tostring(m.author.profile_id)
    end
    return '#' .. i
  end
  local function take(i)
    picked[i] = true
    count = count + 1
    bytes = bytes + #all[i] + 1
  end
  -- liberada pela moderação (#1705): sempre no lote, fora da conta do teto
  for i = 1, #all do
    if string.sub(all[i], 1, ${RELEASED_PREFIX.length}) == '${RELEASED_PREFIX}' then picked[i] = true end
  end
  -- para cedo: com 2000 na fila, decodificar tudo a cada segundo seguraria o Valkey
  for i = #all, 1, -1 do
    if count >= max or budget - bytes < 64 then break end
    if not picked[i] and bytes + #all[i] <= budget then
      local a = author(i)
      if not authors[a] then authors[a] = true take(i) end
    end
  end
  for i = #all, 1, -1 do
    if count >= max or budget - bytes < 64 then break end
    if not picked[i] and bytes + #all[i] <= budget then take(i) end
  end
  local kept = 0
  for i = 1, #all do if picked[i] then kept = kept + 1 end end
  if kept == 0 then take(#all) kept = 1 end
  omitted = #all - kept
  items = {}
  for i = 1, #all do if picked[i] then items[#items + 1] = all[i] end end
else
  items = redis.call('LRANGE', KEYS[1], 0, tonumber(ARGV[2]) - 1)
  redis.call('LTRIM', KEYS[1], #items, -1)
end
if redis.call('LLEN', KEYS[1]) == 0 then redis.call('SREM', KEYS[2], ARGV[1]) end
local id = redis.call('INCR', KEYS[3])
local epoch = redis.call('GET', KEYS[6])
if id == 1 or not epoch then
  epoch = ARGV[5]
  redis.call('SET', KEYS[6], epoch)
  if id ~= 1 then id = 1 redis.call('SET', KEYS[3], 1) end
  redis.call('DEL', KEYS[4])
end
redis.call('PEXPIRE', KEYS[3], tonumber(ARGV[4]) * 10)
redis.call('PEXPIRE', KEYS[6], tonumber(ARGV[4]) * 10)
local batch = '{"room":' .. cjson.encode(ARGV[1]) .. ',"epoch":' .. cjson.encode(epoch) .. ',"id":' .. id .. (crowd and (',"crowd":true,"omitted":' .. omitted) or '') .. ',"messages":[' .. table.concat(items, ',') .. ']}'
redis.call('ZADD', KEYS[4], id, batch)
redis.call('ZREMRANGEBYRANK', KEYS[4], 0, -1 - tonumber(ARGV[3]))
redis.call('PEXPIRE', KEYS[4], tonumber(ARGV[4]))
redis.call('PUBLISH', KEYS[5], batch)
return id`;

// KEYS: fila da sala. ARGV: começo do JSON da devolução a tirar
// KEYS: fila da sala, hora da última devolução. ARGV: começo do JSON da devolução a tirar, hora da tirada
const DROP_RELEASED_SCRIPT = `
local last = redis.call('GET', KEYS[2])
if last and tonumber(last) > tonumber(ARGV[2]) then return 0 end
local items = redis.call('LRANGE', KEYS[1], 0, -1)
local n = 0
for _, item in ipairs(items) do
  if string.sub(item, 1, #ARGV[1]) == ARGV[1] then
    n = n + redis.call('LREM', KEYS[1], 0, item)
  end
end
return n`;

// KEYS: fila da sala, salas pendentes, hora da última devolução. ARGV: mensagem, teto da fila, ttl (ms), sala, hora
// A fila e a hora mudam juntas: a tirada nunca vê a devolução nova na fila com a hora velha.
const RELEASE_SCRIPT = `
redis.call('RPUSH', KEYS[1], ARGV[1])
redis.call('LTRIM', KEYS[1], -tonumber(ARGV[2]), -1)
redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[3]))
redis.call('SADD', KEYS[2], ARGV[4])
local last = redis.call('GET', KEYS[3])
if not last or tonumber(last) < tonumber(ARGV[5]) then
  redis.call('SET', KEYS[3], ARGV[5], 'PX', tonumber(ARGV[3]))
end
return 1`;

const HISTORY_TTL_MS = 6 * 3600_000;

/**
 * A seleção do modo multidão (a mesma regra do script do Valkey): até `max` mensagens e `budget` bytes, primeiro uma
 * por autor, das mais novas para as mais velhas, depois as outras; sai na ordem em que chegaram. Uma mensagem maior
 * que o orçamento ainda sai sozinha (a sala nunca fica sem nada).
 */
export function selectCrowd<T extends object>(queue: readonly T[], max: number, budget: number): T[] {
  const size = queue.map((m) => Buffer.byteLength(JSON.stringify(m)));
  const picked = new Set<number>();
  const authors = new Set<string>();
  let bytes = 0;
  const take = (i: number) => {
    picked.add(i);
    bytes += size[i]! + 1;
  };
  const authorOf = (m: T, i: number) => {
    const a = (m as { author?: { profile_id?: unknown } }).author?.profile_id;
    return a == null ? `#${i}` : String(a);
  };
  // liberada pela moderação (#1705): sempre no lote, fora da conta do teto
  const kept = new Set<number>();
  queue.forEach((m, i) => {
    if ((m as { released?: unknown }).released === true) kept.add(i);
  });
  const full = () => picked.size >= max || budget - bytes < 64;
  for (let i = queue.length - 1; i >= 0 && !full(); i--) {
    if (kept.has(i) || bytes + size[i]! > budget) continue;
    const a = authorOf(queue[i]!, i);
    if (!authors.has(a)) {
      authors.add(a);
      take(i);
    }
  }
  for (let i = queue.length - 1; i >= 0 && !full(); i--)
    if (!picked.has(i) && !kept.has(i) && bytes + size[i]! <= budget) take(i);
  if (!picked.size && !kept.size && queue.length) take(queue.length - 1);
  return queue.filter((_, i) => picked.has(i) || kept.has(i));
}

export class ChatHub {
  private readonly listeners = new Map<string, Set<ChatBatchListener>>();
  private readonly prefix: string;
  private readonly intervalMs: number;
  private readonly historySize: number;
  private readonly maxPerBatch: number;
  private subscriber: Redis | undefined;
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  // sem Valkey
  private readonly memQueue = new Map<string, object[]>();
  private readonly memSeq = new Map<string, ChatCursor>();
  private readonly maxQueue: number;
  private readonly now: () => number;
  private readonly memHistory = new Map<string, ChatBatch[]>();
  private readonly memCrowdUntil = new Map<string, number>();
  /** Hora da última devolução por mensagem (#1705), sem Valkey. */
  private readonly memReleasedAt = new Map<string, number>();
  private readonly crowdThreshold: number;
  private readonly crowdHoldMs: number;
  private readonly crowdMax: number;
  private readonly crowdBytes: number;

  constructor(private readonly options: ChatHubOptions = {}) {
    this.prefix = options.keyPrefix ?? 'gs:';
    this.intervalMs = options.intervalMs ?? 1_000;
    this.historySize = options.historySize ?? 120;
    this.maxPerBatch = options.maxPerBatch ?? 200;
    this.maxQueue = options.maxQueue ?? 2_000;
    this.crowdThreshold = options.crowdThreshold ?? 30;
    this.crowdHoldMs = options.crowdHoldMs ?? 60_000;
    this.crowdMax = options.crowdMax ?? 15;
    this.crowdBytes = options.crowdBytes ?? 6_144;
    this.now = options.now ?? Date.now;
  }

  static roomKey(tenantId: string, fixtureId: string): string {
    return `${tenantId}:${fixtureId}`;
  }

  /** A sala do jogo (`game:<jogo>`) nunca entra no modo multidão: mensagem do jogo sempre sai. */
  private crowdThresholdFor(room: string): number {
    return room.startsWith('game:') ? Number.MAX_SAFE_INTEGER : this.crowdThreshold;
  }

  private k(name: string, room?: string): string {
    return room ? `${this.prefix}chat:${name}:${room}` : `${this.prefix}chat:${name}`;
  }

  /** Ouve os lotes de uma sala; devolve a função que para de ouvir. */
  subscribe(room: string, listener: ChatBatchListener): () => void {
    const set = this.listeners.get(room) ?? new Set();
    set.add(listener);
    this.listeners.set(room, set);
    return () => {
      set.delete(listener);
      if (!set.size) this.listeners.delete(room);
    };
  }

  /** Salas dos torcedores com alguém ouvindo neste processo (métricas, #980). */
  *rooms(): Iterable<{ tenant: string; listeners: number }> {
    for (const [room, set] of this.listeners)
      if (set.size && isFanRoom(room))
        yield { tenant: room.slice(0, room.indexOf(':')), listeners: set.size };
  }

  /** Salas com alguém ouvindo neste processo cujo nome começa com o prefixo (releitura na reconexão de um canal). */
  *localRooms(prefix: string): Iterable<string> {
    for (const [room, set] of this.listeners) if (set.size && room.startsWith(prefix)) yield room;
  }

  /** Ouvintes locais (conexões nesta instância) da sala. */
  localListeners(room: string): number {
    return this.listeners.get(room)?.size ?? 0;
  }

  /**
   * Publica já, para todas as instâncias, sem fila, número nem histórico: o que já sai agregado por segundo (contagem
   * das reações, #967). Não serve para mensagem: quem perde a conexão não recupera.
   */
  async broadcast(room: string, message: object): Promise<void> {
    const batch: ChatBatch = { room, epoch: 'live', id: 0, messages: [message] };
    const { redis } = this.options;
    if (!redis) return this.dispatch(batch);
    await redis.publish(this.k('batches'), JSON.stringify(batch));
  }

  /**
   * Entrega só aos ouvintes desta instância, sem Valkey: para o que toda instância já fica sabendo sozinha (o aviso do
   * Postgres de enquete criada ou fechada, #984). Como o `broadcast`, sem número nem histórico.
   */
  deliverLocal(room: string, message: object): void {
    this.dispatch({ room, epoch: 'live', id: 0, messages: [message] });
  }

  /**
   * Põe na fila da sala a mensagem que a moderação liberou (#1705), marcada `released`: entra sempre no lote, mesmo no
   * modo multidão. `released` vai como primeira chave (o script do Valkey reconhece pelo começo do JSON). `at` é a hora
   * da decisão de devolver (relógio do Postgres): junto com a fila fica a hora da última devolução da mensagem, para a
   * tirada mais velha que chega atrasada noutra instância não apagar uma devolução mais nova.
   */
  async enqueueReleased(room: string, message: object, at: number): Promise<void> {
    const { released: _drop, ...rest } = message as { released?: unknown };
    const item = { released: true, ...rest };
    const id = String((rest as { id?: unknown }).id ?? '');
    const { redis } = this.options;
    if (!redis) {
      this.memReleasedAt.set(id, Math.max(at, this.memReleasedAt.get(id) ?? 0));
      return this.enqueue(room, item);
    }
    await redis.eval(
      RELEASE_SCRIPT,
      3,
      this.k('q', room),
      this.k('q:rooms'),
      this.k('relat', id),
      JSON.stringify(item),
      this.maxQueue,
      HISTORY_TTL_MS,
      room,
      at,
    );
  }

  /** Hora da última devolução da mensagem (#1705), 0 = nenhuma. */
  async lastReleasedAt(messageId: string): Promise<number> {
    const { redis } = this.options;
    if (!redis) return this.memReleasedAt.get(messageId) ?? 0;
    return Number((await redis.get(this.k('relat', messageId))) ?? 0);
  }

  /**
   * Tira da fila da sala a devolução ainda não entregue da mensagem (#1705): a equipe tirou do ar de novo (decisão de
   * hora `at`) antes do próximo lote. Só a marcada `released` com esse id sai (o JSON começa com
   * `{"released":true,"id":"<id>",`), e só se nenhuma devolução for mais nova que a tirada.
   */
  async dropReleased(room: string, messageId: string, at: number): Promise<void> {
    const { redis } = this.options;
    if (!redis) {
      if ((this.memReleasedAt.get(messageId) ?? 0) > at) return;
      const q = this.memQueue.get(room);
      if (q)
        this.memQueue.set(
          room,
          q.filter(
            (m) =>
              !(
                (m as { released?: unknown; id?: unknown }).released === true &&
                (m as { id?: unknown }).id === messageId
              ),
          ),
        );
      return;
    }
    await redis.eval(
      DROP_RELEASED_SCRIPT,
      2,
      this.k('q', room),
      this.k('relat', messageId),
      `${RELEASED_PREFIX}"id":${JSON.stringify(messageId)},`,
      at,
    );
  }

  /**
   * Só uma instância faz: `true` para a primeira que pede a chave dentro de `ttlMs` (sem Valkey, sempre `true`). Para
   * o aviso do Postgres que chega a todas as instâncias e deve virar uma mensagem só na fila.
   */
  async claim(key: string, ttlMs: number): Promise<boolean> {
    const { redis } = this.options;
    if (!redis) return true;
    return (await redis.set(this.k('claim', key), '1', 'PX', ttlMs, 'NX')) === 'OK';
  }

  /** Põe a mensagem aprovada na fila da sala; sai no próximo lote. */
  async enqueue(room: string, message: object): Promise<void> {
    const { redis } = this.options;
    if (!redis) {
      const q = this.memQueue.get(room) ?? [];
      q.push(message);
      if (q.length > this.maxQueue) q.splice(0, q.length - this.maxQueue);
      this.memQueue.set(room, q);
      return;
    }
    await redis
      .multi()
      .rpush(this.k('q', room), JSON.stringify(message))
      .ltrim(this.k('q', room), -this.maxQueue, -1)
      .pexpire(this.k('q', room), HISTORY_TTL_MS)
      .sadd(this.k('q:rooms'), room)
      .exec();
  }

  /** Último lote da sala (`id` 0 = nenhum ainda): o ponto de partida de quem entra agora. */
  async latest(room: string): Promise<ChatCursor> {
    const { redis } = this.options;
    if (!redis) return this.memSeq.get(room) ?? { epoch: '0', id: 0 };
    const [seq, epoch] = await redis.mget(this.k('seq', room), this.k('epoch', room));
    return seq && epoch ? { epoch, id: Number(seq) } : { epoch: '0', id: 0 };
  }

  /**
   * Lotes depois do cursor, em ordem. `complete = false` quando não dá para emendar: parte saiu do histórico curto,
   * a época mudou (a sequência recomeçou) ou o cursor está à frente da sala. O cliente relê a sala pelo GET.
   */
  async since(
    room: string,
    after: ChatCursor,
  ): Promise<{ batches: ChatBatch[]; complete: boolean; latest: ChatCursor }> {
    const { redis } = this.options;
    const latest = await this.latest(room);
    if (latest.id === 0) return { batches: [], complete: after.id === 0, latest };
    if (after.epoch !== latest.epoch || after.id > latest.id) {
      // época nova: tudo o que está no histórico é desta época; o cliente relê e segue daqui
      return { batches: [], complete: false, latest };
    }
    let batches: ChatBatch[];
    if (!redis) batches = (this.memHistory.get(room) ?? []).filter((b) => b.id > after.id);
    else {
      const raw = await redis.zrangebyscore(this.k('h', room), `(${after.id}`, '+inf');
      batches = raw.map((r) => JSON.parse(r) as ChatBatch).filter((b) => b.epoch === latest.epoch);
    }
    const complete = after.id >= latest.id || batches[0]?.id === after.id + 1;
    return { batches, complete, latest };
  }

  async start(): Promise<void> {
    const { redis } = this.options;
    if (redis) await this.listenBatches(redis);
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
    this.timer.unref();
  }

  /** Assina o canal dos lotes; falha (Valkey fora no boot) não trava a subida: o ioredis reassina ao reconectar. */
  private async listenBatches(redis: Redis): Promise<void> {
    try {
      this.subscriber = redis.duplicate({
        // conexão do SUBSCRIBE: sem juntar comandos (#1847)
        enableAutoPipelining: false,
        enableOfflineQueue: true,
        maxRetriesPerRequest: null,
        commandTimeout: undefined,
      });
      this.subscriber.on('error', (err) => this.options.logger?.warn({ err }, 'chat: falha no Valkey (sub)'));
      this.subscriber.on('message', (_channel: string, message: string) => {
        try {
          this.dispatch(JSON.parse(message) as ChatBatch);
        } catch (err) {
          this.options.logger?.warn({ err }, 'chat: lote inválido no canal');
        }
      });
      await Promise.race([
        this.subscriber
          .subscribe(this.k('batches'))
          .catch((err) => this.options.logger?.warn({ err }, 'chat: SUBSCRIBE falhou')),
        new Promise((r) => setTimeout(r, 5_000).unref()),
      ]);
    } catch (err) {
      this.options.logger?.warn({ err }, 'chat: assinatura dos lotes indisponível');
    }
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.running;
    this.subscriber?.disconnect();
    this.subscriber = undefined;
  }

  /** Um ciclo: fecha o lote de cada sala com fila. Chamadas concorrentes esperam a que está rodando. */
  tick(): Promise<void> {
    if (this.running) return this.running;
    this.running = this.flush()
      .catch((err) => this.options.logger?.warn({ err }, 'chat: falha ao fechar lotes'))
      .finally(() => {
        this.running = undefined;
      });
    return this.running;
  }

  private async flush(): Promise<void> {
    const { redis } = this.options;
    if (!redis) {
      for (const [room, queue] of this.memQueue) {
        if (!queue.length) {
          this.memQueue.delete(room);
          continue;
        }
        const t = this.now();
        for (const [r, until] of this.memCrowdUntil)
          if (until <= t && !this.memQueue.get(r)?.length) this.memCrowdUntil.delete(r);
        if (queue.length >= this.crowdThresholdFor(room)) this.memCrowdUntil.set(room, t + this.crowdHoldMs);
        const crowd = (this.memCrowdUntil.get(room) ?? 0) > t;
        if (!crowd) this.memCrowdUntil.delete(room);
        const taken = crowd ? queue.splice(0) : [];
        const messages = crowd
          ? selectCrowd(taken, this.crowdMax, this.crowdBytes)
          : queue.splice(0, this.maxPerBatch);
        if (!queue.length) this.memQueue.delete(room);
        const prev = this.memSeq.get(room);
        const cur = prev ? { epoch: prev.epoch, id: prev.id + 1 } : { epoch: String(this.now()), id: 1 };
        this.memSeq.set(room, cur);
        const batch: ChatBatch = {
          room,
          epoch: cur.epoch,
          id: cur.id,
          ...(crowd ? { crowd, omitted: taken.length - messages.length } : {}),
          messages,
        };
        const h = this.memHistory.get(room) ?? [];
        h.push(batch);
        if (h.length > this.historySize) h.splice(0, h.length - this.historySize);
        this.memHistory.set(room, h);
        this.dispatch(batch);
      }
      return;
    }
    const rooms = await redis.smembers(this.k('q:rooms'));
    for (const room of rooms)
      await redis.eval(
        TAKE_SCRIPT,
        7,
        this.k('q', room),
        this.k('q:rooms'),
        this.k('seq', room),
        this.k('h', room),
        this.k('batches'),
        this.k('epoch', room),
        this.k('crowd', room),
        room,
        this.maxPerBatch,
        this.historySize,
        HISTORY_TTL_MS,
        this.now(),
        this.crowdThresholdFor(room),
        this.crowdHoldMs,
        this.crowdMax,
        this.crowdBytes,
      );
  }

  private dispatch(batch: ChatBatch): void {
    const set = this.listeners.get(batch.room);
    if (!set?.size) return;
    if (this.options.onDelivered && isFanRoom(batch.room))
      try {
        this.options.onDelivered(batch, set.size, this.now());
      } catch (err) {
        this.options.logger?.warn({ err }, 'chat: métricas do lote falharam');
      }
    for (const listener of set) {
      try {
        listener(batch);
      } catch (err) {
        this.options.logger?.warn({ err }, 'chat: ouvinte falhou');
      }
    }
  }
}
