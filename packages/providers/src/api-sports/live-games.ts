/**
 * Ao vivo dos esportes com `/games` (#2744 a #2752): placar, período e relógio dos jogos acompanhados, no modelo neutro
 * do Live Poller. NBA e futebol americano têm `games?live=all`; os outros só a agenda do dia (`games?date=`), que a fonte
 * atualiza a cada ~15 s. Uma chamada traz todas as ligas: só os jogos pedidos em `eventIds` são normalizados.
 */
import type { CallRequest } from '@galaxie/apisports-client';
import {
  batchResult,
  UnsupportedQueryError,
  type CallOptions,
  type EventListQuery,
  type LiveQueryOptions,
  type ProviderResult,
  type SportsDataProvider,
} from '../provider.js';
import { API_SPORTS_PROVIDER } from './football/normalize.js';
import { classifyApiSportsError, type ApiSportsGetter } from './provider.js';
import { normalizeSportEnvelope } from './sports/normalize.js';

/** Esportes com placar ao vivo por `/games`, e de onde ele vem. F1 e MMA não têm. */
export const LIVE_GAME_SPORTS = {
  nba: 'live',
  'american-football': 'live',
  afl: 'date',
  baseball: 'date',
  basketball: 'date',
  handball: 'date',
  hockey: 'date',
  rugby: 'date',
  volleyball: 'date',
} as const;
export type LiveGameSport = keyof typeof LIVE_GAME_SPORTS;

export const isLiveGameSport = (sport: string): sport is LiveGameSport =>
  Object.hasOwn(LIVE_GAME_SPORTS, sport);

/** A agenda do dia tem TTL de minutos no raw; no ao vivo só serve a resposta do mesmo tick. */
const LIVE_MAX_AGE_MS = 10_000;

/** ID do jogo no item de `/games`: em `game.id` no futebol americano e na AFL, na raiz nos outros. */
function gameIdOf(item: unknown): string | null {
  const i = item as { id?: unknown; game?: { id?: unknown } | null } | null;
  const id = i?.game?.id ?? i?.id;
  return id == null ? null : String(id);
}

export class ApiSportsLiveGamesProvider implements SportsDataProvider {
  readonly id = API_SPORTS_PROVIDER;

  constructor(
    private readonly client: ApiSportsGetter,
    private readonly defaults: CallOptions = { priority: 'LIVE' },
    private readonly now: () => Date = () => new Date(),
  ) {}

  supports(sport: string): boolean {
    return isLiveGameSport(sport);
  }

  /**
   * Busca `/games` uma vez por conjunto de parâmetros e normaliza tudo junto. Uma das chamadas falhou: o resultado é
   * erro (o poller mantém o último placar válido), contando as que já saíram.
   */
  private async games(
    sport: LiveGameSport,
    queries: readonly Record<string, string>[],
    options: CallOptions | undefined,
    eventIds?: readonly string[],
  ): Promise<ProviderResult> {
    const opts = { ...this.defaults, ...options };
    const items: unknown[] = [];
    const hashes: string[] = [];
    let fetchedAt: Date | null = null;
    let calls = 0;
    for (const params of queries) {
      const req: CallRequest = {
        sport,
        endpoint: '/games',
        params,
        priority: opts.priority ?? 'LIVE',
        ...('id' in params ? {} : { maxAgeMs: LIVE_MAX_AGE_MS }),
        ...(opts.jobId ? { jobId: opts.jobId } : {}),
      };
      try {
        const res = await this.client.get(req);
        if (res.source === 'network') calls += 1;
        if (Array.isArray(res.envelope.response)) items.push(...(res.envelope.response as unknown[]));
        hashes.push(res.requestHash);
        // a mais antiga: a observação nunca diz ser mais nova do que o dado
        if (!fetchedAt || res.fetchedAt < fetchedAt) fetchedAt = res.fetchedAt;
      } catch (err) {
        const error = classifyApiSportsError(err);
        const blocked = error.kind === 'quota' || error.kind === 'plan';
        return { status: 'error', error, fetchedAt: this.now(), calls: calls + (blocked ? 0 : 1) };
      }
    }
    const at = fetchedAt ?? this.now();
    const wanted = eventIds ? new Set(eventIds) : null;
    const response = wanted ? items.filter((i) => wanted.has(gameIdOf(i) ?? '')) : items;
    try {
      const { batch, items: n } = normalizeSportEnvelope(sport, '/games', { response }, at)!;
      return { ...batchResult(batch, calls ? 'network' : 'cache', n), calls };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        status: 'error',
        error: {
          kind: 'parse_error',
          message: `/games (${hashes.join(', ')}): ${message}`,
          retryable: false,
        },
        fetchedAt: this.now(),
        calls,
      };
    }
  }

  private assertSport(sport: string, what: string): asserts sport is LiveGameSport {
    if (!isLiveGameSport(sport)) throw new UnsupportedQueryError(this.id, `${what} de ${sport}`);
  }

  /**
   * Jogos acompanhados, numa chamada só; nos esportes por data, uma por dia (UTC) de `dates`: o jogo que atravessa a
   * meia-noite continua na lista do dia em que começou.
   */
  async listLive(
    sport: string,
    _competitionIds?: string[],
    options?: LiveQueryOptions,
  ): Promise<ProviderResult> {
    this.assertSport(sport, 'ao vivo');
    const { dates, eventIds, ...call } = options ?? {};
    const queries =
      LIVE_GAME_SPORTS[sport] === 'live'
        ? [{ live: 'all' }]
        : (dates?.length ? [...new Set(dates)].sort() : [this.now().toISOString().slice(0, 10)]).map(
            (date) => ({ date }),
          );
    return this.games(sport, queries, call, eventIds);
  }

  async getEventDetail(sport: string, eventId: string, options?: CallOptions): Promise<ProviderResult> {
    this.assertSport(sport, 'detalhe de evento');
    return this.games(sport, [{ id: eventId }], options);
  }

  async listEvents(query: EventListQuery, options?: CallOptions): Promise<ProviderResult> {
    this.assertSport(query.sport, 'eventos');
    if (!('date' in query)) return this.unsupported('eventos fora da agenda do dia');
    return this.games(query.sport, [{ date: query.date }], options);
  }

  private unsupported(what: string): Promise<never> {
    return Promise.reject(new UnsupportedQueryError(this.id, `${what} no ao vivo por /games`));
  }
  listCompetitions = () => this.unsupported('competições');
  listParticipants = () => this.unsupported('participantes');
  listSquad = () => this.unsupported('elenco');
  listCoaches = () => this.unsupported('técnicos');
  listStandings = () => this.unsupported('classificação');
}
