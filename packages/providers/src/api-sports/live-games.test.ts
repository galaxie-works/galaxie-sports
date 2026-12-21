import { describe, expect, it } from 'vitest';
import { QuotaExceededError, type CallRequest, type CallResult } from '@galaxie/apisports-client';
import { loadSportFixture } from '../../test/load-fixture.js';
import { UnsupportedQueryError } from '../provider.js';
import { ApiSportsLiveGamesProvider } from './live-games.js';
import type { ApiSportsGetter } from './provider.js';

const AT = new Date('2026-12-19T01:00:00Z');

function client(answer: (req: CallRequest) => unknown[] | Error) {
  const calls: CallRequest[] = [];
  const getter: ApiSportsGetter & { calls: CallRequest[] } = {
    calls,
    async get<T>(req: CallRequest): Promise<CallResult<T>> {
      calls.push(req);
      const r = answer(req);
      if (r instanceof Error) throw r;
      return {
        envelope: { get: 'games', parameters: {}, errors: [], results: r.length, response: r } as never,
        source: 'network',
        requestHash: 'h',
        fetchedAt: AT,
      };
    },
  };
  return getter;
}
const basketball = loadSportFixture('basketball', 'games-12-2024-2025.json').response as { id: number }[];

describe('ApiSportsLiveGamesProvider', () => {
  it('esporte por data: uma chamada por dia acompanhado, sem reaproveitar a agenda de minutos atrás', async () => {
    const c = client((req) => (req.params!.date === '2026-12-18' ? basketball : []));
    const r = await new ApiSportsLiveGamesProvider(c).listLive('basketball', ['12'], {
      priority: 'LIVE',
      jobId: 'job-run:1',
      dates: ['2026-12-19', '2026-12-18'],
      eventIds: [String(basketball[0]!.id)],
    });
    expect(c.calls.map((x) => x.params)).toEqual([{ date: '2026-12-18' }, { date: '2026-12-19' }]);
    expect(c.calls[0]).toMatchObject({
      endpoint: '/games',
      priority: 'LIVE',
      jobId: 'job-run:1',
      maxAgeMs: 10_000,
    });
    expect(r).toMatchObject({ status: 'ok', calls: 2, fetchedAt: AT });
    // a resposta traz o dia inteiro: só o jogo acompanhado entra
    if (r.status === 'ok') expect(r.batch.events.map((e) => e.id)).toEqual([String(basketball[0]!.id)]);
  });

  it.each([
    ['nba', 'games-date-2026-05-17.json', (i: unknown) => (i as { id: number }).id],
    ['american-football', 'games-1-2024.json', (i: unknown) => (i as { game: { id: number } }).game.id],
  ] as const)('%s usa live=all, e o ID do jogo é achado no formato do esporte', async (sport, file, idOf) => {
    const items = loadSportFixture(sport, file).response as unknown[];
    const c = client(() => items);
    const id = String(idOf(items[0]));
    const r = await new ApiSportsLiveGamesProvider(c).listLive(sport, [], {
      eventIds: [id],
      dates: ['2026-12-18'],
    });
    expect(c.calls.map((x) => x.params)).toEqual([{ live: 'all' }]);
    if (r.status !== 'ok') throw new Error(r.status);
    expect(r.batch.events.map((e) => e.id)).toEqual([id]);
  });

  it('NBA: um jogo sozinho em Las Vegas não vira a final da NBA Cup (a fase fica como está no core)', async () => {
    const game = structuredClone(
      (loadSportFixture('nba', 'games-date-2026-05-17.json').response as Record<string, unknown>[])[0]!,
    );
    game.stage = 2;
    game.arena = { name: 'T-Mobile Arena', city: 'Las Vegas', state: 'NV', country: null };
    const r = await new ApiSportsLiveGamesProvider(client(() => [game])).listLive('nba');
    if (r.status !== 'ok') throw new Error(r.status);
    expect(r.batch.stages).toEqual([]);
    expect(r.batch.events[0]!.stageLabel).toBeNull();
  });

  it('duas datas: as chamadas saem juntas, para o tick caber no encerramento do job', async () => {
    let inFlight = 0;
    let peak = 0;
    const c = client(() => []);
    const get = c.get.bind(c);
    c.get = async (req) => {
      peak = Math.max(peak, (inFlight += 1));
      await new Promise((resolve) => setImmediate(resolve));
      inFlight -= 1;
      return get(req);
    };
    await new ApiSportsLiveGamesProvider(c).listLive('hockey', [], { dates: ['2026-12-18', '2026-12-19'] });
    expect(peak).toBe(2);
  });

  it('nenhum jogo acompanhado na resposta: vazio, não erro', async () => {
    const r = await new ApiSportsLiveGamesProvider(client(() => basketball)).listLive('basketball', [], {
      dates: ['2026-12-18'],
      eventIds: ['1'],
    });
    expect(r).toMatchObject({ status: 'empty', calls: 1 });
  });

  it('falha em um dos dias: erro, contando o que já gastou; bloqueio de cota não conta', async () => {
    const c = client((req) =>
      req.params!.date === '2026-12-19' ? new QuotaExceededError('basketball', 'LIVE', 'sem cota') : [],
    );
    const r = await new ApiSportsLiveGamesProvider(c).listLive('basketball', [], {
      dates: ['2026-12-18', '2026-12-19'],
      eventIds: [],
    });
    expect(r).toMatchObject({ status: 'error', calls: 1, error: { kind: 'quota' } });
  });

  it('detalhe por id; o resto e os esportes sem /games ficam de fora', async () => {
    const c = client(() => [basketball[0]]);
    const p = new ApiSportsLiveGamesProvider(c);
    expect(await p.getEventDetail('basketball', '7')).toMatchObject({ status: 'ok', calls: 1 });
    expect(c.calls[0]!.params).toEqual({ id: '7' });
    expect(p.supports('formula-1')).toBe(false);
    expect(p.supports('football')).toBe(false);
    await expect(p.listLive('mma')).rejects.toThrow(UnsupportedQueryError);
    await expect(p.listStandings()).rejects.toThrow(UnsupportedQueryError);
  });
});
