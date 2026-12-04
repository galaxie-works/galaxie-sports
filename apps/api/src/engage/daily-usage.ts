/**
 * Uso do dia do adolescente com limite escolhido pelo responsável (#1111). Conta minutos com atividade: cada minuto do
 * relógio local (fuso da ficha do país) em que o Perfil fez ao menos uma ação entra num conjunto do Valkey. O widget
 * aberto faz ações o tempo todo (leituras, presença), então os minutos de tela aberta contam; minutos sem nenhuma ação
 * não contam. O conjunto some em 2 dias.
 */
import type { Redis } from 'ioredis';

export interface DailyUsage {
  /** Marca o minuto e devolve quantos minutos o Perfil já usou no dia. */
  touch(tenantId: string, profileId: string, day: string, minute: number): Promise<number>;
  /**
   * Minutos já usados no dia, sem marcar o minuto de agora (o `/me` não gasta tempo), e quantos seriam com a próxima
   * ação neste minuto (o que o portão compara com o limite).
   */
  used(
    tenantId: string,
    profileId: string,
    day: string,
    minute: number,
  ): Promise<{ used: number; next: number }>;
}

const TTL_S = 2 * 86_400;

export class RedisDailyUsage implements DailyUsage {
  constructor(
    private readonly redis: Redis,
    private readonly prefix: string,
  ) {}

  async touch(tenantId: string, profileId: string, day: string, minute: number): Promise<number> {
    const key = `${this.prefix}fan-usage:${tenantId}:${profileId}:${day}`;
    const res = await this.redis.multi().sadd(key, String(minute)).expire(key, TTL_S).scard(key).exec();
    const count = res?.[2]?.[1];
    return typeof count === 'number' ? count : 0;
  }

  async used(tenantId: string, profileId: string, day: string, minute: number) {
    const key = `${this.prefix}fan-usage:${tenantId}:${profileId}:${day}`;
    const res = await this.redis.multi().scard(key).sismember(key, String(minute)).exec();
    const used = typeof res?.[0]?.[1] === 'number' ? res[0][1] : 0;
    return { used, next: res?.[1]?.[1] === 1 ? used : used + 1 };
  }
}

export class MemoryDailyUsage implements DailyUsage {
  private readonly days = new Map<string, Set<number>>();

  async touch(tenantId: string, profileId: string, day: string, minute: number): Promise<number> {
    const key = `${tenantId}:${profileId}:${day}`;
    let set = this.days.get(key);
    if (!set) {
      if (this.days.size >= 50_000) this.days.clear();
      set = new Set();
      this.days.set(key, set);
    }
    set.add(minute);
    return set.size;
  }

  async used(tenantId: string, profileId: string, day: string, minute: number) {
    const set = this.days.get(`${tenantId}:${profileId}:${day}`);
    const used = set?.size ?? 0;
    return { used, next: set?.has(minute) ? used : used + 1 };
  }
}

/**
 * Dia (`AAAA-MM-DD`) no fuso da ficha do país, para a chave, e o minuto em UTC, para contar: na volta do horário de
 * verão a mesma hora local se repete, e o minuto local contaria duas vezes o mesmo membro.
 */
export function localDayMinute(at: number, timeZone: string): { day: string; minute: number } {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(at));
  } catch {
    return localDayMinute(at, 'UTC');
  }
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return { day: `${get('year')}-${get('month')}-${get('day')}`, minute: Math.floor(at / 60_000) };
}
