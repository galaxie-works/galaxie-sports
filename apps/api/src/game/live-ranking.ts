/**
 * Ranking provisório ao vivo (#1371, arquitetura 03 "Do Palpite ao Ranking"). Enquanto o jogo corre, o Ranking
 * definitivo (`game.period_points`) só muda no fim; este é o mesmo Ranking somado ao provisório dos Palpites abertos.
 *
 * - Um sorted set no Valkey por cliente, país e período (`game:rank:<cliente>:<país>:<período>`). A nota de cada
 *   Perfil é `pontos × 2^16 + acertos em cheio`, então o desempate por Acerto em cheio vem do próprio sorted set.
 * - O pontuador chama `refresh` com os Perfis do jogo a cada rodada provisória e a cada fechamento. O valor gravado é
 *   absoluto (lido do banco por `readLiveRankingScores`), nunca um incremento: réplica repetida, rodada fora de ordem
 *   ou falha no meio não acumulam erro. Uma escrita pode se perder (a reconstrução de outra réplica troca a chave por
 *   uma lida um instante antes); a rodada do jogo regrava todos os Perfis dele a cada minuto, então dura até 1 min.
 * - Reconstruível: sem o sorted set (Valkey reiniciado, despejo, primeira leitura), `read` reconstrói do banco. A
 *   varredura reconstrói a cada `rebuildMs` (cobre os Pontos que chegam por outro caminho, como a participação, e
 *   tira o Perfil excluído) e apaga os períodos que já não são os atuais.
 * - Memória: as chaves ficam sem TTL. Na produção o Valkey despeja por `volatile-lru` (só chave com TTL), então o
 *   Ranking ao vivo não é despejado; a chave temporária da reconstrução tem TTL e perde ao virar a definitiva.
 *
 * Só os períodos atuais (mês e ano do fuso do programa) têm Ranking ao vivo: os Palpites abertos são sempre do jogo
 * de agora. Sem Valkey, não há Ranking ao vivo e a rota responde o definitivo (`provisional: false`).
 */
import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import { readLiveRankingScores, type Database, type GameLiveRankingScore } from '@galaxie/db';

/** Programa do cliente no país, com o fuso em que o mês e o ano viram. */
export interface LiveRankingScope {
  tenantId: string;
  programCountry: string;
  timeZone: string;
}

export interface LiveRankingEntry {
  profileId: string;
  points: number;
  fullHits: number;
}

const FULL_HITS = 2 ** 16;
const encode = (s: GameLiveRankingScore) =>
  s.points * FULL_HITS + Math.min(Math.max(s.fullHits, 0), FULL_HITS - 1);
const decode = (score: number): { points: number; fullHits: number } => {
  const points = Math.floor(score / FULL_HITS);
  return { points, fullHits: score - points * FULL_HITS };
};

/** Mês e ano atuais no fuso do programa. */
export function currentPeriods(timeZone: string, now: Date): { month: string; year: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(now);
  const year = parts.find((p) => p.type === 'year')!.value;
  const month = parts.find((p) => p.type === 'month')!.value;
  return { month: `${year}-${month}`, year };
}

/** Resultado do MULTI: o ioredis devolve o erro de cada comando no array em vez de rejeitar. */
function assertExec(results: [Error | null, unknown][] | null): void {
  if (results === null) throw new Error('Valkey: transação abortada');
  const failed = results.find(([err]) => err);
  if (failed) throw failed[0]!;
}

export class LiveRanking {
  private readonly rebuildMs: number;
  private readonly now: () => number;

  constructor(
    private readonly redis: Redis,
    private readonly prefix: string,
    options: { rebuildMs?: number; now?: () => number } = {},
  ) {
    this.rebuildMs = options.rebuildMs ?? 10 * 60_000;
    this.now = options.now ?? Date.now;
  }

  private key(s: LiveRankingScope, period: string) {
    return `${this.prefix}game:rank:${s.tenantId}:${s.programCountry}:${period}`;
  }
  /**
   * Hash `campo = cliente|país|período` → `instante da última reconstrução|fuso|Perfis gravados`. O fuso fica no
   * valor, não no campo: o pontuador (fuso gravado no programa) e a rota (fuso do país) sempre acham o mesmo campo. O
   * total de Perfis separa o Ranking vazio de verdade do sorted set que o Valkey despejou (`allkeys-lru`).
   */
  private get builtKey() {
    return `${this.prefix}game:rank:built`;
  }
  private field(s: LiveRankingScope, period: string) {
    return `${s.tenantId}|${s.programCountry}|${period}`;
  }

  /** O período é um dos atuais do programa (só eles têm Ranking ao vivo). */
  isCurrent(s: LiveRankingScope, period: string): boolean {
    const cur = currentPeriods(s.timeZone, new Date(this.now()));
    return period === cur.month || period === cur.year;
  }

  /** Reconstrói o sorted set do período inteiro a partir do banco, numa chave temporária que vira a definitiva. */
  async rebuild(db: Database, s: LiveRankingScope, period: string): Promise<void> {
    const rows = await readLiveRankingScores(db, { ...s, period });
    const key = this.key(s, period);
    const tmp = `${key}:build:${randomUUID()}`;
    for (let i = 0; i < rows.length; i += 1000) {
      const chunk = rows.slice(i, i + 1000).flatMap((r) => [encode(r), r.profileId]);
      await this.redis.zadd(tmp, ...chunk);
      await this.redis.pexpire(tmp, 10 * 60_000);
    }
    const tx = this.redis.multi();
    if (rows.length > 0) tx.rename(tmp, key).persist(key);
    else tx.del(key);
    // o MULTI executa tudo mesmo com um comando falhando (ex.: a temporária despejada antes do RENAME): a marca só
    // é gravada depois de conferir cada resultado, e a falha sobe para a rota cair no Ranking definitivo
    assertExec(await tx.exec());
    await this.redis.hset(this.builtKey, this.field(s, period), `${this.now()}|${s.timeZone}|${rows.length}`);
  }

  /** O sorted set está pronto: marca presente e, se a reconstrução gravou alguém, a chave ainda existe. */
  private async isBuilt(s: LiveRankingScope, period: string): Promise<boolean> {
    const mark = await this.redis.hget(this.builtKey, this.field(s, period));
    if (mark === null) return false;
    const count = Number(mark.split('|')[2] ?? 1);
    return count === 0 || (await this.redis.exists(this.key(s, period))) === 1;
  }

  /**
   * Regrava a nota dos Perfis nos períodos (os do jogo: mês e ano em que começou). Período sem sorted set ainda é
   * pulado: a primeira leitura ou a varredura reconstrói inteiro, já com estes Perfis.
   */
  async refresh(
    db: Database,
    s: LiveRankingScope,
    periods: readonly string[],
    profileIds: readonly string[],
  ): Promise<void> {
    if (profileIds.length === 0) return;
    for (const period of new Set(periods)) {
      if (!this.isCurrent(s, period)) continue;
      // sem marca, ou com a chave despejada: a próxima leitura reconstrói inteiro (gravar aqui deixaria só estes)
      if (!(await this.isBuilt(s, period))) continue;
      const rows = await readLiveRankingScores(db, { ...s, period, profileIds });
      const seen = new Set(rows.map((r) => r.profileId));
      const gone = [...new Set(profileIds)].filter((id) => !seen.has(id));
      const key = this.key(s, period);
      const tx = this.redis.multi();
      if (rows.length > 0) tx.zadd(key, ...rows.flatMap((r) => [encode(r), r.profileId]));
      if (gone.length > 0) tx.zrem(key, ...gone);
      assertExec(await tx.exec());
    }
  }

  private async ensure(db: Database, s: LiveRankingScope, period: string): Promise<void> {
    if (!(await this.isBuilt(s, period))) await this.rebuild(db, s, period);
  }

  /**
   * Os primeiros do período, na ordem do sorted set (pontos, depois Acertos em cheio). Lê `limit + folga` para
   * pular o Perfil excluído depois da última reconstrução (quem chama filtra pelo banco). null = não é período atual.
   */
  async top(
    db: Database,
    s: LiveRankingScope,
    period: string,
    limit: number,
  ): Promise<LiveRankingEntry[] | null> {
    if (!this.isCurrent(s, period)) return null;
    await this.ensure(db, s, period);
    const flat = await this.redis.zrevrange(this.key(s, period), 0, limit + 19, 'WITHSCORES');
    const out: LiveRankingEntry[] = [];
    for (let i = 0; i + 1 < flat.length; i += 2)
      out.push({ profileId: flat[i]!, ...decode(Number(flat[i + 1])) });
    return out;
  }

  /** Posição e Pontos ao vivo do Perfil (posição null = sem Pontos no período). null = não é período atual. */
  async mine(
    db: Database,
    s: LiveRankingScope,
    period: string,
    profileId: string,
  ): Promise<{ position: number | null; points: number; fullHits: number } | null> {
    if (!this.isCurrent(s, period)) return null;
    await this.ensure(db, s, period);
    const key = this.key(s, period);
    const [rank, score] = await Promise.all([
      this.redis.zrevrank(key, profileId),
      this.redis.zscore(key, profileId),
    ]);
    if (rank === null || score === null) return { position: null, points: 0, fullHits: 0 };
    return { position: rank + 1, ...decode(Number(score)) };
  }

  /** Varredura: reconstrói o que passou de `rebuildMs` e apaga os períodos que deixaram de ser os atuais. */
  async sweep(db: Database): Promise<{ rebuilt: number; dropped: number }> {
    const built = await this.redis.hgetall(this.builtKey);
    let rebuilt = 0;
    let dropped = 0;
    for (const [field, value] of Object.entries(built)) {
      const [tenantId, programCountry, period] = field.split('|') as [string, string, string];
      const [at, timeZone = 'UTC'] = value.split('|') as [string, string | undefined, string | undefined];
      const s = { tenantId, programCountry, timeZone };
      if (!this.isCurrent(s, period)) {
        assertExec(await this.redis.multi().del(this.key(s, period)).hdel(this.builtKey, field).exec());
        dropped++;
      } else if (this.now() - Number(at) >= this.rebuildMs || !(await this.isBuilt(s, period))) {
        await this.rebuild(db, s, period);
        rebuilt++;
      }
    }
    return { rebuilt, dropped };
  }
}
