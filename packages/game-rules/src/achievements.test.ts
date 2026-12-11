import { describe, expect, it } from 'vitest';
import {
  INITIAL_CATALOG,
  levelFor,
  newSteps,
  parseAchievementInput,
  ruleMatches,
  ruleSupported,
  seasonSteps,
  validateSteps,
} from './index.js';

describe('motor de Conquistas', () => {
  it('recusa compra e clique como entrada', () => {
    expect(parseAchievementInput({ type: 'purchase', amount: 10 })).toBeNull();
    expect(parseAchievementInput({ type: 'click', offer: 'x' })).toBeNull();
    expect(parseAchievementInput({ type: 'participation', action: 'purchase' })).toBeNull();
    expect(
      parseAchievementInput({
        type: 'prediction',
        kind: 'winner',
        correct: true,
        fullHit: false,
        sport: 'football',
      }),
    ).not.toBeNull();
  });

  it('regras do Palpite', () => {
    const hit = {
      type: 'prediction',
      kind: 'exact_score',
      correct: true,
      fullHit: true,
      sport: 'football',
    } as const;
    const miss = { ...hit, correct: false, fullHit: false } as const;
    const byId = (id: string) => INITIAL_CATALOG.find((e) => e.id === id)!.rule;
    expect(ruleMatches(byId('predictions.exact_score'), hit)).toBe(true);
    expect(ruleMatches(byId('predictions.exact_score'), miss)).toBe(false);
    expect(ruleMatches(byId('predictions.winner'), hit)).toBe(false);
    expect(ruleMatches(byId('predictions.placed'), miss)).toBe(true);
    expect(ruleMatches(byId('loyalty.watched'), hit)).toBe(false);
  });

  it('filtro do placar palpitado (#1284): 0 x 0 na mosca', () => {
    const nil = {
      input: 'prediction',
      kind: 'exact_score',
      correct: true,
      predicted: { home: 0, away: 0 },
    } as const;
    const base = {
      type: 'prediction',
      kind: 'exact_score',
      correct: true,
      fullHit: true,
      sport: 'football',
    } as const;
    expect(ruleSupported(nil)).toBe(true);
    expect(ruleMatches(nil, { ...base, value: { kind: 'exact_score', home: 0, away: 0 } as const })).toBe(
      true,
    );
    expect(ruleMatches(nil, { ...base, value: { kind: 'exact_score', home: 1, away: 0 } as const })).toBe(
      false,
    );
    // sem o valor palpitado, não conta
    expect(ruleMatches(nil, base)).toBe(false);
    expect(ruleSupported({ ...nil, kind: 'winner' })).toBe(false);
    expect(ruleSupported({ ...nil, predicted: { home: 0 } })).toBe(false);
    expect(ruleSupported({ ...nil, predicted: { home: -1, away: 0 } })).toBe(false);
    expect(ruleSupported({ input: 'prediction', predicted: { home: 0, away: 0 } })).toBe(true);
  });

  it('regra com parte que o motor ainda não lê nunca conta (count, where desconhecido); where sem contexto não conta', () => {
    const hit = {
      type: 'prediction',
      kind: 'winner',
      correct: true,
      fullHit: false,
      sport: 'football',
    } as const;
    const watched = { type: 'participation', action: 'watched', sport: 'football' } as const;
    const withWhere = { input: 'prediction', kind: 'winner', correct: true, where: { derby: true } };
    const withCount = {
      input: 'participation',
      action: 'watched',
      count: { distinct: 'event.competition.id' },
    };
    const moment = { input: 'moment', fact: 'goal.stoppage_time', params: {}, presence: 'at_moment' };
    expect(ruleSupported(withWhere)).toBe(true);
    expect(ruleSupported({ ...withWhere, where: { altitude: 3000 } })).toBe(false);
    expect(ruleSupported(withCount)).toBe(false);
    expect(ruleSupported(moment)).toBe(false);
    // sem contexto do jogo, regra com where não conta (na dúvida, nada)
    expect(ruleMatches(withWhere as never, hit)).toBe(false);
    expect(ruleMatches(withCount as never, watched)).toBe(false);
    expect(ruleSupported({ input: 'prediction', correct: true, fullHit: true })).toBe(true);
    expect(ruleMatches({ input: 'participation', action: 'watched' }, watched)).toBe(true);
  });

  it('trivia conta só resposta certa (#2078)', () => {
    const rule = INITIAL_CATALOG.find((e) => e.id === 'knowledge.trivia')!.rule as never;
    const answer = (correct?: boolean) =>
      ({
        type: 'participation',
        action: 'trivia',
        sport: null,
        ...(correct === undefined ? {} : { correct }),
      }) as const;
    expect(ruleMatches(rule, answer(true))).toBe(true);
    expect(ruleMatches(rule, answer(false))).toBe(false);
    // sem dizer se acertou, não conta (na dúvida, nada)
    expect(ruleMatches(rule, answer())).toBe(false);
    // a entrada aceita o campo e recusa valor que não seja booleano
    expect(parseAchievementInput({ type: 'participation', action: 'trivia', correct: true })).toMatchObject({
      correct: true,
    });
    expect(
      parseAchievementInput({ type: 'participation', action: 'trivia', correct: 'sim' }),
    ).not.toHaveProperty('correct');
    // as outras participações não dependem do campo
    expect(
      ruleMatches(
        { input: 'participation', action: 'poll' },
        { type: 'participation', action: 'poll', sport: null },
      ),
    ).toBe(true);
  });

  it('Catálogo: ids únicos, Degraus válidos, Carta por Degrau, textos nos três idiomas', () => {
    const ids = INITIAL_CATALOG.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const e of INITIAL_CATALOG) {
      expect(validateSteps(e.steps.map((s) => s.threshold))).toEqual([]);
      expect(e.steps.every((s) => s.cardKey === `${e.id}.${s.step}`)).toBe(true);
      for (const t of [e.name, e.description]) expect(t.pt && t.es && t.en).toBeTruthy();
      expect(e.active || !!e.inactiveReason).toBe(true);
    }
  });

  it('Degraus por calendário: NFL, NBA e Brasileirão', () => {
    expect(seasonSteps(17)[3]).toBe(17);
    expect(seasonSteps(82)[3]).toBe(82);
    expect(seasonSteps(38)).toEqual([1, 5, 15, 38, 100]);
  });

  it('reprocessar a mesma contagem não dá Degrau novo', () => {
    const t = [1, 3, 10];
    expect(newSteps(0, 1, t)).toEqual([1]);
    expect(newSteps(1, 1, t)).toEqual([]);
  });

  it('Nível por Pontos', () => {
    expect(levelFor(0)).toBe(1);
    expect(levelFor(299)).toBe(2);
    expect(levelFor(25_000)).toBe(10);
  });
});

describe('jogo assistido', () => {
  it('pelo menos 2/3 do jogo', async () => {
    const { watchedEnough } = await import('./index.js');
    expect(watchedEnough(60 * 60_000, 90 * 60_000)).toBe(true);
    expect(watchedEnough(59 * 60_000, 90 * 60_000)).toBe(false);
    expect(watchedEnough(10, 0)).toBe(false);
  });
});
