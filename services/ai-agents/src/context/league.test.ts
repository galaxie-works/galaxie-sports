import type { Stake } from '@galaxie/rules';
import { describe, expect, it } from 'vitest';
import { AGENT_LOCALES, checkGeneratedText, joinSentences } from '../guardrails/index.js';
import {
  buildLeagueFacts,
  leagueFactSheet,
  leagueFallback,
  leagueSystemPrompt,
  leagueUserPrompt,
  type LeagueFacts,
  type LeagueInput,
} from './league.js';

/** NBA 2023-24, véspera de Celtics x Bucks (março): Boston 1º com 52-14, Milwaukee 2º com 43-24. */
const nba: LeagueInput = {
  sport: 'nba',
  competition: 'NBA',
  tableUsesPoints: false,
  home: {
    name: 'Boston Celtics',
    shortName: 'Celtics',
    standing: { rank: 1, points: 0, played: 66, won: 52, drawn: 0, lost: 14 },
    form: ['W', 'W', 'L', 'W', 'W'],
  },
  away: {
    name: 'Milwaukee Bucks',
    shortName: 'Bucks',
    standing: { rank: 2, points: 0, played: 67, won: 43, drawn: 0, lost: 24 },
    form: ['L', 'W', 'W', 'L', 'W'],
  },
};

/** Superliga de vôlei: tabela por pontos e placar em sets. */
const volley: LeagueInput = {
  sport: 'volleyball',
  competition: 'Superliga',
  tableUsesPoints: true,
  home: {
    name: 'Sada Cruzeiro',
    shortName: null,
    standing: { rank: 1, points: 40, played: 15, won: 14, drawn: 0, lost: 1 },
    form: [],
  },
  away: {
    name: 'Minas',
    shortName: null,
    standing: { rank: 3, points: 31, played: 15, won: 11, drawn: 0, lost: 4 },
    form: [],
  },
};

const STAKES: Stake[] = [
  { team: 'home', code: 'clinches_title_with_win', family: 'clinches_title_with_win' },
  { team: 'away', code: 'in_title_race', family: 'in_title_race' },
];

function expectClean(facts: LeagueFacts, kind: 'scenario' | 'recap') {
  for (const locale of AGENT_LOCALES) {
    const sentences = leagueFallback(facts, kind, locale);
    expect(sentences.length).toBeGreaterThan(0);
    expect(sentences.length).toBeLessThanOrEqual(3);
    const violations = checkGeneratedText(joinSentences(sentences), {
      locale,
      facts: leagueFactSheet(facts),
      surface: 'tv',
    });
    expect({ locale, violations }).toEqual({ locale, violations: [] });
  }
}

describe('esportes de liga: cenário (#1491)', () => {
  it('NBA: campanha (sem pontos na tabela) e forma recente', () => {
    const facts = buildLeagueFacts(nba, 'scenario')!;
    expect(facts.home).toMatchObject({
      rank: 1,
      points: null,
      won: 52,
      lost: 14,
      recent_wins: 4,
      last_games: 5,
    });
    expect(facts.stakes).toBeNull();
    expect(leagueFallback(facts, 'scenario', 'pt-BR')).toEqual([
      'NBA: Boston Celtics recebe Milwaukee Bucks.',
      'Na tabela, Boston Celtics é 1º, com 52 vitórias e 14 derrotas; Milwaukee Bucks é 2º, com 43 vitórias e 24 derrotas.',
      'Nos últimos 5 jogos, Boston Celtics venceu 4 e Milwaukee Bucks, 3.',
    ]);
    expect(leagueFallback(facts, 'scenario', 'en')[1]).toBe(
      'In the standings, Boston Celtics are 1st at 52-14; Milwaukee Bucks are 2nd at 43-24.',
    );
    expectClean(facts, 'scenario');
  });

  it('vôlei: tabela por pontos; sem forma (menos de 3 jogos), sem a frase', () => {
    const facts = buildLeagueFacts(volley, 'scenario')!;
    expect(facts.home.points).toBe(40);
    expect(leagueFallback(facts, 'scenario', 'es-AR')).toEqual([
      'Superliga: Sada Cruzeiro recibe a Minas.',
      'En la tabla, Sada Cruzeiro es 1º, con 40 puntos; Minas es 3º, con 31 puntos.',
    ]);
    expectClean(facts, 'scenario');
  });

  it('com stakes do motor de regras (#1490): a frase do que está em jogo entra no lugar da forma', () => {
    const facts = buildLeagueFacts(
      {
        ...volley,
        stakes: STAKES,
      },
      'scenario',
    )!;
    expect(facts.stakes?.map((s) => [s.team, s.code])).toEqual([
      ['home', 'clinches_title_with_win'],
      ['away', 'in_title_race'],
    ]);
    expect(leagueFallback(facts, 'scenario', 'pt-BR')).toEqual([
      'Superliga: Sada Cruzeiro recebe Minas.',
      'Na tabela, Sada Cruzeiro é 1º, com 40 pontos; Minas é 3º, com 31 pontos.',
      'Sada Cruzeiro: vitória garante o título; Minas: ainda briga pelo título.',
    ]);
    expectClean(facts, 'scenario');
    // o prompt leva só os rótulos dos locales pedidos
    const prompt = leagueUserPrompt(facts, ['en']);
    expect(prompt).toMatch(/"labels":\{"en":/);
    expect(prompt).not.toMatch(/pt-BR/);
    // o resumo não leva stakes
    expect(
      buildLeagueFacts(
        { ...volley, stakes: facts.stakes as never, result: { home: 3, away: 0, periods: [] } },
        'recap',
      )?.stakes,
    ).toBeNull();
  });

  it('sem tabela: só o confronto', () => {
    const facts = buildLeagueFacts(
      {
        ...nba,
        home: { ...nba.home, standing: null, form: [] },
        away: { ...nba.away, standing: null, form: [] },
      },
      'scenario',
    )!;
    expect(leagueFallback(facts, 'scenario', 'pt-BR')).toEqual([
      'NBA: Boston Celtics recebe Milwaukee Bucks.',
    ]);
    expectClean(facts, 'scenario');
  });
});

describe('esportes de liga: resumo (#1491)', () => {
  it('vôlei: 3 sets a 1 com as parciais', () => {
    const facts = buildLeagueFacts(
      {
        ...volley,
        result: {
          home: 3,
          away: 1,
          periods: [
            { code: 's1', home: 25, away: 20 },
            { code: 's2', home: 23, away: 25 },
            { code: 's3', home: 25, away: 18 },
            { code: 's4', home: 25, away: 22 },
          ],
        },
      },
      'recap',
    )!;
    expect(facts.home.rank).toBeNull();
    expect(leagueFallback(facts, 'recap', 'pt-BR')).toEqual([
      'Sada Cruzeiro venceu Minas por 3 sets a 1 (Superliga).',
      'Sets (Sada Cruzeiro x Minas): 25-20, 23-25, 25-18 e 25-22.',
    ]);
    expectClean(facts, 'recap');
  });

  it('NBA: visitante vence na prorrogação; as parciais do tempo normal', () => {
    const facts = buildLeagueFacts(
      {
        ...nba,
        result: {
          home: 118,
          away: 122,
          periods: [
            { code: 'q1', home: 30, away: 28 },
            { code: 'q2', home: 25, away: 27 },
            { code: 'q3', home: 29, away: 31 },
            { code: 'q4', home: 26, away: 24 },
            { code: 'ot', home: 8, away: 12 },
          ],
        },
      },
      'recap',
    )!;
    expect(facts.result).toMatchObject({ winner: 'away', extra: 'ot' });
    expect(facts.result?.periods).toHaveLength(4);
    expect(leagueFallback(facts, 'recap', 'en')[0]).toBe(
      'Milwaukee Bucks beat Boston Celtics 122-118 in overtime (NBA).',
    );
    expectClean(facts, 'recap');
  });

  it('hóquei nos pênaltis; beisebol sem parciais no texto', () => {
    const hockey = buildLeagueFacts(
      {
        ...nba,
        sport: 'hockey',
        competition: 'NHL',
        result: {
          home: 3,
          away: 2,
          periods: [
            { code: 'p1', home: 1, away: 0 },
            { code: 'p2', home: 1, away: 1 },
            { code: 'p3', home: 0, away: 1 },
            { code: 'so', home: 1, away: 0 },
          ],
        },
      },
      'recap',
    )!;
    expect(leagueFallback(hockey, 'recap', 'pt-BR')[0]).toBe(
      'Boston Celtics venceu Milwaukee Bucks por 3 a 2 nos pênaltis (NHL).',
    );
    expectClean(hockey, 'recap');
    const baseball = buildLeagueFacts(
      {
        ...nba,
        sport: 'baseball',
        competition: 'MLB',
        result: {
          home: 5,
          away: 4,
          // o normalizador guarda i1..i9 e as extras somadas em `extra`
          periods: [
            ...Array.from({ length: 9 }, (_, i) => ({ code: `i${i + 1}`, home: 0, away: 0 })),
            { code: 'extra', home: 1, away: 0 },
          ],
        },
      },
      'recap',
    )!;
    expect(baseball.result).toMatchObject({ periods: [], extra: 'ot' });
    expect(leagueFallback(baseball, 'recap', 'es-AR')).toEqual([
      'Boston Celtics venció a Milwaukee Bucks por 5 a 4 en entradas extra (MLB).',
    ]);
    expectClean(baseball, 'recap');
  });

  it('NBA em duas prorrogações: só os quatro quartos no texto; handebol nos tiros de 7 metros pela situação final', () => {
    const nba2ot = buildLeagueFacts(
      {
        ...nba,
        result: {
          home: 130,
          away: 127,
          periods: [
            { code: 'q1', home: 28, away: 20 },
            { code: 'q2', home: 30, away: 25 },
            { code: 'q3', home: 25, away: 22 },
            { code: 'q4', home: 20, away: 36 },
            { code: 'ot', home: 12, away: 12 },
            { code: 'ot2', home: 15, away: 12 },
          ],
        },
      },
      'recap',
    )!;
    expect(nba2ot.result).toMatchObject({ extra: 'ot' });
    expect(nba2ot.result?.periods).toHaveLength(4);
    const handball = buildLeagueFacts(
      {
        ...nba,
        sport: 'handball',
        competition: 'Liga ASOBAL',
        result: {
          home: 33,
          away: 31,
          periods: [
            { code: 'h1', home: 14, away: 13 },
            { code: 'h2', home: 14, away: 15 },
          ],
          statusDetail: 'AP',
        },
      },
      'recap',
    )!;
    expect(leagueFallback(handball, 'recap', 'pt-BR')[0]).toBe(
      'Boston Celtics venceu Milwaukee Bucks por 33 a 31 nos tiros de 7 metros (Liga ASOBAL).',
    );
    const afl = buildLeagueFacts(
      {
        ...nba,
        sport: 'afl',
        competition: 'AFL',
        result: { home: 90, away: 84, periods: [], statusDetail: 'AET' },
      },
      'recap',
    )!;
    expect(afl.result).toMatchObject({ extra: 'ot' });
  });

  it('o validador aceita quem perdeu o jogo vencendo um set', () => {
    const facts = buildLeagueFacts(
      {
        ...nba,
        sport: 'volleyball',
        competition: 'Superliga',
        result: {
          home: 3,
          away: 1,
          periods: [
            { code: 's1', home: 25, away: 20 },
            { code: 's2', home: 23, away: 25 },
            { code: 's3', home: 25, away: 18 },
            { code: 's4', home: 25, away: 22 },
          ],
        },
      },
      'recap',
    )!;
    const text =
      'Boston Celtics venceu Milwaukee Bucks por 3 sets a 1 na Superliga. Milwaukee Bucks venceu o segundo set, mas não segurou o ritmo.';
    expect(
      checkGeneratedText(text, { locale: 'pt-BR', facts: leagueFactSheet(facts), surface: 'tv' }).map(
        (v) => v.kind,
      ),
    ).not.toContain('wrong_outcome');
  });

  it('o validador barra o vencedor trocado e placar inventado', () => {
    const facts = buildLeagueFacts({ ...nba, result: { home: 110, away: 102, periods: [] } }, 'recap')!;
    const kinds = (text: string) =>
      checkGeneratedText(text, { locale: 'pt-BR', facts: leagueFactSheet(facts), surface: 'tv' }).map(
        (v) => v.kind,
      );
    expect(kinds('Bucks venceu os Celtics por 110 a 102.')).toContain('wrong_outcome');
    expect(kinds('Celtics venceu os Bucks por 112 a 102.').length).toBeGreaterThan(0);
    expect(kinds('Celtics venceu os Bucks por 110 a 102.')).toEqual([]);
  });

  it('sem placar, sem resumo; o prompt fala os termos do esporte e não deixa falar de vaga sem stakes', () => {
    expect(buildLeagueFacts(nba, 'recap')).toBeNull();
    const prompt = leagueSystemPrompt('volleyball', 'scenario');
    expect(prompt).toMatch(/tie-break/);
    expect(prompt).toMatch(/`stakes` ausente/);
  });
});
