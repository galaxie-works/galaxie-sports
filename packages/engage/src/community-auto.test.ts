import { describe, expect, it } from 'vitest';
import {
  autoKindOf,
  autoPollQuestion,
  desiredAutoPolls,
  desiredAutoPosts,
  type AutoPostInput,
} from './community-auto.js';

const NOW = Date.parse('2026-12-02T12:00:00Z');
const base: AutoPostInput = {
  status: 'scheduled',
  startsAt: NOW + 3 * 3_600_000,
  now: NOW,
  home: { id: 'h', name: 'Casa FC' },
  away: { id: 'a', name: 'Fora FC' },
  score: null,
  goals: [],
  followed: false,
};
const goal = {
  key: 'goal:h:p1:23',
  minute: 23,
  extra: null,
  detail: 'Normal Goal',
  score: { home: 1, away: 0 },
  cancelled: false,
  team: { id: 'h', name: 'Casa FC' },
  player: 'Fulano',
};

describe('desiredAutoPosts', () => {
  it('próximo jogo só nas 24 h antes do início', () => {
    const [p] = desiredAutoPosts(base);
    expect(p).toMatchObject({ key: 'upcoming', kind: 'upcoming' });
    expect(p!.data.text['pt-BR']).toBe('📅 Próximo jogo: Casa FC x Fora FC.');
    expect(p!.data.text.es).toContain('Próximo partido');
    expect(p!.data.text.en).toContain('Next match');
    expect(desiredAutoPosts({ ...base, startsAt: NOW + 2 * 86_400_000 })).toEqual([]);
  });

  it('ao vivo: começou e gols; no fim, o placar final', () => {
    const live = desiredAutoPosts({ ...base, status: 'live', startsAt: NOW - 600_000, goals: [goal] });
    expect(live.map((p) => p.key)).toEqual(['kickoff', 'goal:h:p1:23']);
    expect(live[1]!.data.text['pt-BR']).toBe("23' ⚽ Gol: Casa FC (Fulano). 1-0");
    const end = desiredAutoPosts({
      ...base,
      status: 'finished',
      startsAt: NOW - 7_200_000,
      goals: [goal],
      score: { home: 1, away: 0 },
      followed: true,
    });
    expect(end.map((p) => p.kind)).toEqual(['kickoff', 'goal', 'full_time']);
    expect(end[2]!.data.text.en).toBe('Full time. 1-0');
  });

  it('jogo encerrado que não foi acompanhado ao vivo não despeja nada', () => {
    expect(
      desiredAutoPosts({ ...base, status: 'finished', startsAt: NOW - 7_200_000, goals: [goal] }),
    ).toEqual([]);
  });

  it('gol anulado continua, marcado como anulado', () => {
    const [, g] = desiredAutoPosts({
      ...base,
      status: 'live',
      startsAt: NOW - 600_000,
      goals: [{ ...goal, cancelled: true }],
    });
    expect(g!.data.cancelled).toBe(true);
    expect(g!.data.text['pt-BR']).toContain('Anulado pelo VAR');
  });

  it('autoKindOf tira a chave do lance', () => {
    expect(autoKindOf('goal:h:p1:23')).toBe('goal');
    expect(autoKindOf('kickoff')).toBe('kickoff');
  });
});

describe('desiredAutoPolls', () => {
  const at = { status: 'scheduled', startsAt: NOW + 3_600_000, endedAt: null, now: NOW, hasTeams: true };
  it('quem marca primeiro nas 24 h antes, fechando no início', () => {
    expect(desiredAutoPolls(at)).toEqual([{ kind: 'first_scorer', closesAt: NOW + 3_600_000 }]);
    expect(desiredAutoPolls({ ...at, startsAt: NOW + 2 * 86_400_000 })).toEqual([]);
    expect(desiredAutoPolls({ ...at, hasTeams: false })).toEqual([]);
  });
  it('craque do jogo no fim, aberto 12 h', () => {
    const end = { ...at, status: 'finished', startsAt: NOW - 7_200_000, endedAt: NOW - 60_000 };
    expect(desiredAutoPolls(end)).toEqual([
      { kind: 'man_of_match', closesAt: NOW - 60_000 + 12 * 3_600_000 },
    ]);
    expect(desiredAutoPolls({ ...end, endedAt: NOW - 13 * 3_600_000 })).toEqual([]);
  });
  it('a pergunta nos três idiomas', () => {
    expect(autoPollQuestion('first_scorer')).toEqual({
      'pt-BR': 'Quem marca primeiro?',
      es: '¿Quién anota primero?',
      en: 'Who scores first?',
    });
    expect(autoPollQuestion(null)).toBeNull();
  });
});
