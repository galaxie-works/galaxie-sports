/**
 * Pico da Sala do Jogo (#987). Cada stream da sala entra num conjunto por sala e num por cliente (lease renovado
 * pelo heartbeat, como a faixa em `peak.ts`). Na entrada, o Valkey guarda o maior número de pessoas na sala e, para
 * quem entrou só leitura porque a faixa estourou (D6), soma o estouro e a hora do primeiro. O total do cliente
 * alimenta o pico do mês (`peak_connections`, #1018), que o painel compara com a faixa.
 *
 * O gravador lê as salas mudadas do conjunto `chat:stats:dirty` sem tirá-las, grava em `chat.room_stats` e só então
 * confirma (`ack`): a sala sai do conjunto se ninguém entrou depois da leitura (a versão do hash não mudou). Se a
 * instância cair entre a leitura e a gravação, a sala continua no conjunto e a próxima rodada grava. Os valores só
 * crescem, então duas instâncias gravando a mesma sala não estragam nada.
 */
import type { Redis } from 'ioredis';
import type { ChatRoomStatsReading } from '@galaxie/db';

export const ROOM_LEASE_MS = 60_000;
/** O hash da sala vive 2 dias depois da última entrada (o jogo já acabou e foi gravado). */
const STATS_TTL_MS = 2 * 24 * 3_600_000;

export interface ChatRoomStats {
  /** Entrou na sala: devolve quantas pessoas estão ligadas agora na sala e no cliente inteiro. */
  join(
    tenantId: string,
    fixtureId: string,
    connectionId: string,
    overflow: boolean,
  ): Promise<{ room: number; tenant: number }>;
  renew(tenantId: string, fixtureId: string, connectionId: string): Promise<void>;
  leave(tenantId: string, fixtureId: string, connectionId: string): Promise<void>;
  /** Salas mudadas e ainda não confirmadas (até `max`), para gravar. Não tira do conjunto. */
  drain(max?: number): Promise<ChatRoomStatsDrained[]>;
  /** Gravou: tira do conjunto as salas que não mudaram desde a leitura. */
  ack(rows: ChatRoomStatsDrained[]): Promise<void>;
}

/** Leitura da sala com a versão do hash (cada entrada soma 1), para a confirmação saber se mudou. */
export interface ChatRoomStatsDrained extends ChatRoomStatsReading {
  version: string;
}

const JOIN_SCRIPT = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1])
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', ARGV[1])
redis.call('ZADD', KEYS[1], ARGV[2], ARGV[3])
redis.call('ZADD', KEYS[2], ARGV[2], ARGV[3])
redis.call('PEXPIRE', KEYS[1], ARGV[5])
redis.call('PEXPIRE', KEYS[2], ARGV[5])
local r = redis.call('ZCARD', KEYS[1])
local t = redis.call('ZCARD', KEYS[2])
local p = tonumber(redis.call('HGET', KEYS[3], 'peak') or '0')
local changed = false
if r > p then redis.call('HSET', KEYS[3], 'peak', r, 'peak_at', ARGV[1]); changed = true end
if ARGV[4] == '1' then
  redis.call('HINCRBY', KEYS[3], 'overflow', 1)
  redis.call('HSETNX', KEYS[3], 'first_overflow_at', ARGV[1])
  changed = true
end
redis.call('PEXPIRE', KEYS[3], ARGV[7])
-- só marca para gravar (e sobe a versão) quando o pico ou o estouro mudaram: entrada sem novidade não regrava
if changed then
  redis.call('HINCRBY', KEYS[3], 'v', 1)
  redis.call('SADD', KEYS[4], ARGV[6])
end
return {r, t}`;

// KEYS[1]: salas mudadas. ARGV: prefixo do hash e, aos pares, sala e versão lida
const ACK_SCRIPT = `
for i = 2, #ARGV, 2 do
  local v = redis.call('HGET', ARGV[1] .. ARGV[i], 'v')
  if (v or '') == ARGV[i + 1] then redis.call('SREM', KEYS[1], ARGV[i]) end
end
return 1`;

const RENEW_SCRIPT = `
redis.call('ZADD', KEYS[1], ARGV[1], ARGV[2])
redis.call('ZADD', KEYS[2], ARGV[1], ARGV[2])
redis.call('PEXPIRE', KEYS[1], ARGV[3])
redis.call('PEXPIRE', KEYS[2], ARGV[3])
return 1`;

function reading(member: string, h: Record<string, string>): ChatRoomStatsDrained | null {
  const [tenantId, eventId] = member.split(':');
  if (!tenantId || !eventId || !h.peak) return null;
  const at = (v: string | undefined) => (v ? new Date(Number(v)) : null);
  return {
    version: h.v ?? '',
    tenantId,
    eventId,
    peakConnections: Number(h.peak),
    peakAt: at(h.peak_at),
    overflowConnections: Number(h.overflow ?? 0),
    firstOverflowAt: at(h.first_overflow_at),
  };
}

export class RedisChatRoomStats implements ChatRoomStats {
  constructor(
    private readonly redis: Redis,
    private readonly prefix = 'gs:',
    private readonly now: () => number = Date.now,
  ) {}

  private keys(tenantId: string, fixtureId: string) {
    const p = `${this.prefix}chat:stats:`;
    return {
      room: `${p}room:${tenantId}:${fixtureId}`,
      tenant: `${p}tenant:${tenantId}`,
      hash: `${p}h:${tenantId}:${fixtureId}`,
      dirty: `${p}dirty`,
    };
  }

  async join(tenantId: string, fixtureId: string, connectionId: string, overflow: boolean) {
    const k = this.keys(tenantId, fixtureId);
    const t = this.now();
    const [room, tenant] = (await this.redis.eval(
      JOIN_SCRIPT,
      4,
      k.room,
      k.tenant,
      k.hash,
      k.dirty,
      String(t),
      String(t + ROOM_LEASE_MS),
      connectionId,
      overflow ? '1' : '0',
      String(ROOM_LEASE_MS * 2),
      `${tenantId}:${fixtureId}`,
      String(STATS_TTL_MS),
    )) as [number, number];
    return { room, tenant };
  }

  async renew(tenantId: string, fixtureId: string, connectionId: string) {
    const k = this.keys(tenantId, fixtureId);
    await this.redis.eval(
      RENEW_SCRIPT,
      2,
      k.room,
      k.tenant,
      String(this.now() + ROOM_LEASE_MS),
      connectionId,
      String(ROOM_LEASE_MS * 2),
    );
  }

  async leave(tenantId: string, fixtureId: string, connectionId: string) {
    const k = this.keys(tenantId, fixtureId);
    await this.redis.multi().zrem(k.room, connectionId).zrem(k.tenant, connectionId).exec();
  }

  async drain(max = 500) {
    const dirty = `${this.prefix}chat:stats:dirty`;
    const members = (await this.redis.srandmember(dirty, max)) as string[];
    if (!members.length) return [];
    const pipe = this.redis.pipeline();
    for (const m of members) pipe.hgetall(`${this.prefix}chat:stats:h:${m}`);
    const res = (await pipe.exec()) ?? [];
    const out: ChatRoomStatsDrained[] = [];
    const gone: string[] = [];
    members.forEach((m, i) => {
      const r = reading(m, (res[i]?.[1] as Record<string, string> | undefined) ?? {});
      if (r) out.push(r);
      else gone.push(m);
    });
    // hash expirado (ou lixo): não tem o que gravar, sai do conjunto
    if (gone.length) await this.redis.srem(dirty, ...gone);
    return out;
  }

  async ack(rows: ChatRoomStatsDrained[]) {
    if (!rows.length) return;
    await this.redis.eval(
      ACK_SCRIPT,
      1,
      `${this.prefix}chat:stats:dirty`,
      `${this.prefix}chat:stats:h:`,
      ...rows.flatMap((r) => [`${r.tenantId}:${r.eventId}`, r.version]),
    );
  }
}

/** Sem Valkey: tudo nesta instância. */
export class MemoryChatRoomStats implements ChatRoomStats {
  private readonly rooms = new Map<string, Map<string, number>>();
  private readonly tenants = new Map<string, Map<string, number>>();
  private readonly hashes = new Map<string, Record<string, string>>();
  private readonly dirty = new Set<string>();

  constructor(private readonly now: () => number = Date.now) {}

  private live(map: Map<string, Map<string, number>>, key: string) {
    let set = map.get(key);
    if (!set) map.set(key, (set = new Map()));
    const t = this.now();
    for (const [id, exp] of set) if (exp <= t) set.delete(id);
    return set;
  }

  private drop(map: Map<string, Map<string, number>>, key: string, connectionId: string) {
    const set = map.get(key);
    set?.delete(connectionId);
    if (set && !set.size) map.delete(key);
  }

  async join(tenantId: string, fixtureId: string, connectionId: string, overflow: boolean) {
    const member = `${tenantId}:${fixtureId}`;
    const t = this.now();
    const room = this.live(this.rooms, member);
    const tenant = this.live(this.tenants, tenantId);
    room.set(connectionId, t + ROOM_LEASE_MS);
    tenant.set(connectionId, t + ROOM_LEASE_MS);
    const h = this.hashes.get(member) ?? {};
    let changed = false;
    if (room.size > Number(h.peak ?? 0)) {
      Object.assign(h, { peak: String(room.size), peak_at: String(t) });
      changed = true;
    }
    if (overflow) {
      h.overflow = String(Number(h.overflow ?? 0) + 1);
      h.first_overflow_at ??= String(t);
      changed = true;
    }
    h.touched = String(t);
    this.hashes.set(member, h);
    if (changed) {
      h.v = String(Number(h.v ?? 0) + 1);
      this.dirty.add(member);
    }
    return { room: room.size, tenant: tenant.size };
  }

  async renew(tenantId: string, fixtureId: string, connectionId: string) {
    // sem "só se existir": uma conexão que perdeu a vaga (Valkey piscou, heartbeat atrasou) volta a contar
    const exp = this.now() + ROOM_LEASE_MS;
    this.live(this.rooms, `${tenantId}:${fixtureId}`).set(connectionId, exp);
    this.live(this.tenants, tenantId).set(connectionId, exp);
  }

  async leave(tenantId: string, fixtureId: string, connectionId: string) {
    this.drop(this.rooms, `${tenantId}:${fixtureId}`, connectionId);
    this.drop(this.tenants, tenantId, connectionId);
  }

  async drain(max = 500) {
    const out: ChatRoomStatsDrained[] = [];
    for (const m of [...this.dirty].slice(0, max)) {
      const r = reading(m, this.hashes.get(m) ?? {});
      if (r) out.push(r);
      else this.dirty.delete(m);
      if (!this.live(this.rooms, m).size) this.rooms.delete(m);
    }
    // como o PEXPIRE do Valkey: sala sem entrada há 2 dias sai da memória (o banco já tem a leitura)
    const t = this.now();
    for (const [m, h] of this.hashes) {
      if (t - Number(h.touched ?? 0) > STATS_TTL_MS && !this.dirty.has(m)) this.hashes.delete(m);
    }
    return out;
  }

  async ack(rows: ChatRoomStatsDrained[]) {
    for (const r of rows) {
      const m = `${r.tenantId}:${r.eventId}`;
      if ((this.hashes.get(m)?.v ?? '') === r.version) this.dirty.delete(m);
    }
  }
}

/** O relógio de conteúdo mais curto que a ficha do país aceita (`retention.removedContentDays` ≥ 1). */
export const MIN_CONTENT_RETENTION_MS = 24 * 3_600_000;

/**
 * O relatório de fim de jogo só grava a contagem de mensagens quando nenhuma mensagem da sala pode ter saído pelo
 * apagamento do prazo: a mais velha nasceu na abertura da sala e vive pelo menos `MIN_CONTENT_RETENTION_MS`.
 * Depois disso a contagem seria parcial e fica sem número (null), em vez de um número falso para sempre.
 */
export function reportMessagesComplete(opensAt: number, now: number): boolean {
  return now < opensAt + MIN_CONTENT_RETENTION_MS;
}
