import { describe, expect, it } from 'vitest';

import type { RawEntry, RawQuery, RawSource } from './runtime/raw-source.js';
import { seasonKey, teamsBySeason } from './teams.js';

const team = (id: number) => ({ team: { id, name: `T${id}`, country: 'Brazil', national: false } });

/** Só o `latest`, contando as consultas: a passada única é o ponto do #2023. */
function fakeRaw(entries: RawEntry[]): RawSource & { queries: RawQuery[] } {
  const queries: RawQuery[] = [];
  return {
    queries,
    async *latest(q: RawQuery) {
      queries.push(q);
      yield* entries;
    },
  } as unknown as RawSource & { queries: RawQuery[] };
}

describe('teamsBySeason (#2023)', () => {
  it('monta os times de cada liga e temporada pedida numa consulta só', async () => {
    const at = new Date('2026-12-15T00:00:00Z');
    const raw = fakeRaw([
      { params: { league: '71', season: '2026' }, response: [team(1), team(2)], paging: null, fetchedAt: at },
      { params: { league: '71', season: '2025' }, response: [team(3)], paging: null, fetchedAt: at },
      { params: { league: '13', season: '2026' }, response: [team(4)], paging: null, fetchedAt: at },
    ]);
    const out = await teamsBySeason(raw, [
      { leagueId: 71, season: 2026 },
      { leagueId: 13, season: 2026 },
      { leagueId: 39, season: 2026 },
    ]);
    expect(raw.queries).toHaveLength(1);
    expect(out.get(seasonKey(71, 2026))!.map((t) => t.id)).toEqual([1, 2]);
    expect(out.get(seasonKey(13, 2026))!.map((t) => t.id)).toEqual([4]);
    expect(out.get(seasonKey(39, 2026))).toEqual([]);
    expect(out.has(seasonKey(71, 2025))).toBe(false);
  });

  it('sem temporada pedida, não consulta o raw', async () => {
    const raw = fakeRaw([]);
    expect((await teamsBySeason(raw, [])).size).toBe(0);
    expect(raw.queries).toHaveLength(0);
  });
});
