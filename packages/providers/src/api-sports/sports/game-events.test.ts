import { describe, expect, it } from 'vitest';
import { loadSportFixture } from '../../../test/load-fixture.js';
import { readGameEvents } from './game-events.js';
import { normalizeSportEnvelope } from './normalize.js';
import type { ApiSportsOtherSport } from './status.js';

const at = new Date('2026-12-18T12:00:00Z');
function run(sport: ApiSportsOtherSport, endpoint: string, file: string, params: Record<string, string>) {
  return normalizeSportEnvelope(sport, endpoint, loadSportFixture(sport, file), at, params)!.batch
    .eventSupplements!;
}

describe('lances do jogo (respostas reais)', () => {
  it('futebol americano: field goal fica com o chutador da descrição, não com o `player` errado', () => {
    const [s] = run('american-football', '/games/events', 'games-events-13466.json', { id: '13466' });
    expect(s!.eventId).toBe('13466');
    const items = readGameEvents(s!.detail)!.items;
    expect(items).toHaveLength(11);
    expect(items[0]).toMatchObject({
      kind: 'touchdown',
      period: 'q1',
      minute: null,
      clock: '6:15',
      player: { id: 830, name: 'Jalen Hurts' },
      score: { home: 7, away: 0 },
    });
    const kicks = items.filter((i) => i.kind === 'field_goal');
    expect(kicks).toHaveLength(4);
    for (const k of kicks) expect(k.player).toEqual({ id: null, name: 'Jake Elliott' });
    // nos touchdowns o autor do fornecedor confere com a descrição
    for (const t of items.filter((i) => i.kind === 'touchdown')) expect(t.player!.id).not.toBeNull();
  });

  it('hóquei: gols e penalidades com nomes, jogo pelo `game_id`', () => {
    const [s] = run('hockey', '/games/events', 'games-events-398024.json', { game: '398024' });
    expect(s!.eventId).toBe('398024');
    const items = readGameEvents(s!.detail)!.items;
    expect(items.map((i) => i.kind)).toEqual([
      'goal',
      'penalty',
      'penalty',
      'goal',
      'goal',
      'goal',
      'goal',
      'goal',
    ]);
    expect(items[1]).toMatchObject({ text: 'Roughing', period: 'p1', minute: 9, clock: '09' });
    expect(items[3]!.assists.map((a) => a.name)).toEqual(['E. Luostarinen', 'A. Lundell']);
  });

  it('AFL: gols e behinds com o ID do jogador', () => {
    const [s] = run('afl', '/games/events', 'games-events-3058.json', { id: '3058' });
    const items = readGameEvents(s!.detail)!.items;
    expect(items).toHaveLength(41);
    expect(items[0]).toMatchObject({ kind: 'behind', period: 'q1', minute: 2, player: { id: 868 } });
    expect(items.filter((i) => i.kind === 'goal' && i.team.id === 2)).toHaveLength(18);
  });

  it('F1: paradas e melhor volta de cada piloto no resultado, sem mexer na posição', () => {
    const [pits] = run('formula-1', '/pitstops', 'pitstops-1972.json', { race: '1972' });
    expect(pits!.eventId).toBe('1972');
    const magnussen = pits!.participants.find(
      (p) => p.participantId.endsWith(':2') || /\D2$/.test(p.participantId),
    )!;
    expect(magnussen).toMatchObject({ side: 'grid', position: null });
    expect((magnussen.result as { pit_stops: unknown[] }).pit_stops).toEqual([
      { stop: 1, lap: 12, time: '26.363' },
      { stop: 2, lap: 29, time: '21.678' },
      { stop: 3, lap: 30, time: '22.815' },
      { stop: 4, lap: 55, time: '22.090' },
    ]);
    const [laps] = run('formula-1', '/rankings/fastestlaps', 'rankings-fastestlaps-1972.json', {
      race: '1972',
    });
    expect(laps!.participants).toHaveLength(19);
    expect(laps!.participants[0]).toMatchObject({
      position: null,
      result: { best_lap: { rank: 1, lap: 57, time: '1:25.637', avg_speed: 222.002 } },
    });
  });
});
