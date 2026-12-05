import { describe, expect, it } from 'vitest';
import type { Database } from '@galaxie/db';
import { computeEventStakes } from './stakes.js';

// o caminho sem mata-mata no regulamento sai antes de ler o banco
const noDb = {} as Database;

describe('computeEventStakes: fase eliminatória sem mata-mata no regulamento (#1786)', () => {
  it.each(['playoff', 'final', 'semi_final'])(
    'NBA na fase %s: sem stakes de ida e volta nem pênaltis',
    async (kind) => {
      const result = await computeEventStakes(noDb, {
        id: 'e1',
        sport: 'basketball',
        startsAt: new Date('2026-05-01T00:00:00Z'),
        competition: { slug: 'nba' },
        season: { id: 's1', year: 2025 },
        stage: { id: 'st1', kind },
        home: { id: 'h' },
        away: { id: 'a' },
      });
      expect(result.rules?.knockout).toBeNull();
      expect(result).toMatchObject({ stakes: [], reason: `regulamento sem mata-mata (fase ${kind})` });
    },
  );

  it('futebol sem mata-mata no regulamento segue o padrão do futebol (playoff de rebaixamento da Bundesliga)', async () => {
    const result = await computeEventStakes(noDb, {
      id: 'e1',
      sport: 'football',
      startsAt: new Date('2026-05-01T00:00:00Z'),
      competition: { slug: 'bundesliga' },
      season: { id: 's1', year: 2025 },
      stage: { id: 'st1', kind: 'playoff' },
      home: { id: 'h' },
      away: { id: 'a' },
    });
    expect(result.reason ?? '').not.toContain('regulamento sem mata-mata');
  });
});
