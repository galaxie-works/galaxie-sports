import { describe, expect, it } from 'vitest';
import type { GameEvent } from '@galaxie/providers';
import { gameTimelineIncidents, type GameEventsInput } from './game-events.js';

const event = (e: Partial<GameEvent>): GameEvent => ({
  kind: 'goal',
  period: 'p1',
  minute: 4,
  clock: '04',
  team: { id: 1, name: 'Casa' },
  player: { id: null, name: 'S. Reinhart' },
  assists: [],
  text: null,
  score: null,
  ...e,
});
const build = (input: Partial<GameEventsInput> & Pick<GameEventsInput, 'events'>) =>
  gameTimelineIncidents({
    sport: 'hockey',
    finished: true,
    score: { home: null, away: null },
    team: (r) => ({ id: null, name: r.name, side: r.id === 1 ? 'home' : 'away', logo: null }),
    person: (r) => (r.name ? { id: null, name: r.name, number: null, position: null } : null),
    ...input,
  });

describe('lances fora do futebol na timeline', () => {
  it('hóquei: placar parcial somado, assistências e penalidade com motivo', () => {
    const out = build({
      events: [
        event({
          assists: [
            { id: null, name: 'A. Barkov' },
            { id: null, name: 'C. Verhaeghe' },
          ],
        }),
        event({ kind: 'penalty', text: 'Roughing', minute: 9 }),
        event({ period: 'p2', minute: 17, team: { id: 2, name: 'Fora' } }),
      ],
      score: { home: 1, away: 1 },
    });
    expect(out.map((i) => i.score_after)).toEqual([{ home: 1, away: 0 }, null, { home: 1, away: 1 }]);
    expect(out[0]).toMatchObject({ assist: { name: 'A. Barkov' }, key_moment: true, game_period: 'p1' });
    expect(out[0]!.assists).toHaveLength(2);
    expect(out[1]).toMatchObject({ kind: 'penalty', detail: 'Roughing', scoring_team: null });
    expect(out[2]!.clock).toEqual({ period: null, minute: 17, extra_minute: null, display: "P2 17'" });
  });

  it('soma que não fecha com o placar final não vira parcial (AFL sem os behinds forçados)', () => {
    const events = [event({ period: 'q1' }), event({ period: 'q1', kind: 'behind' })];
    const afl = (home: number, finished: boolean) =>
      build({ sport: 'afl', events, finished, score: { home, away: 0 } }).map((i) => i.score_after);
    expect(afl(8, true)).toEqual([null, null]);
    expect(afl(8, false)).toEqual([null, null]);
    expect(afl(7, true)).toEqual([
      { home: 6, away: 0 },
      { home: 7, away: 0 },
    ]);
  });

  it('futebol americano: placar e relógio do fornecedor', () => {
    const [td] = build({
      sport: 'american-football',
      events: [
        event({
          kind: 'touchdown',
          period: 'q1',
          minute: null,
          clock: '6:15',
          score: { home: 7, away: 0 },
          text: 'Jalen Hurts 1 Yd Rush (Jake Elliott Kick)',
        }),
      ],
    });
    expect(td).toMatchObject({ kind: 'touchdown', score_after: { home: 7, away: 0 }, minute: null });
    expect(td!.clock.display).toBe('Q1 6:15');
  });
});
