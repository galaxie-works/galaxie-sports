import { describe, expect, it } from 'vitest';
import { AGENT_LOCALES, checkGeneratedText, joinSentences } from '../guardrails/index.js';
import {
  buildF1Facts,
  buildMmaFacts,
  f1TitleStatus,
  individualFactSheet,
  individualFallback,
  individualSystemPrompt,
  type F1Input,
  type IndividualFacts,
  type MmaInput,
} from './individual.js';

/** Temporada 2024 da F1 na véspera do GP de Las Vegas (etapa 22 de 24): Verstappen 393, Norris 331, Leclerc 307. */
const vegas: F1Input = {
  grandPrix: 'Las Vegas Grand Prix',
  circuit: 'Las Vegas Strip Circuit',
  round: 22,
  totalRounds: 24,
  racesAfter: 2,
  sprintsAfter: 1,
  sprintThisWeekend: false,
  drivers: [
    { name: 'Max Verstappen', points: 393, rank: 1 },
    { name: 'Lando Norris', points: 331, rank: 2 },
    { name: 'Charles Leclerc', points: 307, rank: 3 },
  ],
  constructors: [{ name: 'McLaren', points: 608, rank: 1 }],
};

const mma: MmaInput = {
  card: 'UFC 300',
  mainEvent: true,
  weightClass: { pt: 'Peso-meio-pesado', es: 'Peso semipesado', en: 'Light Heavyweight' },
  red: { name: 'Alex Pereira', record: { wins: 10, losses: 2, draws: 0 } },
  blue: { name: 'Jamahal Hill', record: { wins: 12, losses: 1, draws: 0 } },
};

function expectCleanFallbacks(facts: IndividualFacts, kind: 'scenario' | 'recap') {
  for (const locale of AGENT_LOCALES) {
    const sentences = individualFallback(facts, kind, locale);
    expect(sentences.length).toBeGreaterThan(0);
    expect(sentences.length).toBeLessThanOrEqual(3);
    const violations = checkGeneratedText(joinSentences(sentences), {
      locale,
      facts: individualFactSheet(facts),
      surface: 'tv',
    });
    expect({ locale, violations }).toEqual({ locale, violations: [] });
  }
}

describe('F1: o que está em jogo no campeonato (#1492)', () => {
  it('título: decidido, pode sair no fim de semana ou em aberto', () => {
    // 2 corridas + 1 sprint depois de Las Vegas = 58 pontos; com Vegas, 83
    expect(f1TitleStatus(62, vegas)).toBe('can_be_decided');
    expect(f1TitleStatus(84, vegas)).toBe('decided');
    expect(f1TitleStatus(30, vegas)).toBe('open');
    // com sprint no fim de semana, 8 pontos a mais em jogo agora
    expect(f1TitleStatus(30, { ...vegas, sprintThisWeekend: true })).toBe('can_be_decided');
    // depois da corrida (resumo), só conta o que falta
    expect(f1TitleStatus(62, vegas, true)).toBe('decided');
    expect(f1TitleStatus(58, vegas, true)).toBe('open');
  });

  it('cenário de Las Vegas 2024: Verstappen pode fechar o título; texto determinístico passa no validador', () => {
    const facts = buildF1Facts(vegas, 'scenario')!;
    expect(facts.championship).toMatchObject({
      leader: { name: 'Max Verstappen', points: 393 },
      second: { name: 'Lando Norris', gap: 62 },
      constructors_leader: { name: 'McLaren' },
      title: 'can_be_decided',
    });
    expect(individualFallback(facts, 'scenario', 'pt-BR')).toEqual([
      'Las Vegas Grand Prix: etapa 22 de 24 do Mundial de Fórmula 1.',
      'Max Verstappen lidera o campeonato com 393 pontos, 62 pontos à frente de Lando Norris.',
      'Max Verstappen pode garantir o título neste fim de semana.',
    ]);
    expectCleanFallbacks(facts, 'scenario');
  });

  it('resumo: vencedor, pódio e o campeão decidido', () => {
    const facts = buildF1Facts(
      {
        ...vegas,
        drivers: [
          { name: 'Max Verstappen', points: 403, rank: 1 },
          { name: 'Lando Norris', points: 340, rank: 2 },
        ],
        result: [
          { position: 2, name: 'Lewis Hamilton', team: 'Mercedes' },
          { position: 1, name: 'George Russell', team: 'Mercedes' },
          { position: 3, name: 'Carlos Sainz', team: 'Ferrari' },
        ],
      },
      'recap',
    )!;
    expect(facts.result).toEqual({
      winner: 'George Russell',
      winner_team: 'Mercedes',
      podium: ['George Russell', 'Lewis Hamilton', 'Carlos Sainz'],
    });
    expect(facts.championship?.title).toBe('decided');
    expect(individualFallback(facts, 'recap', 'es-AR')[2]).toBe(
      'Max Verstappen es campeón mundial, con 403 puntos.',
    );
    expectCleanFallbacks(facts, 'recap');
  });

  it('sem classificação o cenário não sai; sem resultado, o resumo não sai', () => {
    expect(buildF1Facts({ ...vegas, drivers: [] }, 'scenario')).toBeNull();
    expect(buildF1Facts(vegas, 'recap')).toBeNull();
  });
});

describe('F1: o validador e o título (#1492)', () => {
  const check = (facts: IndividualFacts, text: string) =>
    checkGeneratedText(text, { locale: 'pt-BR', facts: individualFactSheet(facts), surface: 'tv' }).map(
      (v) => v.kind,
    );

  it('título em aberto: ninguém do topo é campeão; decidido: só o líder', () => {
    const open = buildF1Facts({ ...vegas, racesAfter: 5, sprintsAfter: 2 }, 'scenario')!;
    expect(open.championship?.title).toBe('open');
    expect(check(open, 'Max Verstappen é campeão do Mundial.')).toContain('wrong_outcome');
    expect(check(open, 'Norris se sagrou campeão.')).toContain('wrong_outcome');
    const decided = buildF1Facts({ ...vegas, racesAfter: 0, sprintsAfter: 0 }, 'recap');
    const won = buildF1Facts(
      {
        ...vegas,
        racesAfter: 0,
        sprintsAfter: 0,
        result: [{ name: 'George Russell', position: 1, team: 'Mercedes' }],
      },
      'recap',
    )!;
    expect(decided).toBeNull();
    expect(won.championship?.title).toBe('decided');
    expect(check(won, 'Max Verstappen é campeão do Mundial.')).not.toContain('wrong_outcome');
    expect(check(won, 'Lando Norris é campeão do Mundial.')).toContain('wrong_outcome');
  });

  it('as equipes do campeonato de construtores são citáveis', () => {
    const facts = buildF1Facts(
      {
        ...vegas,
        constructors: [
          { name: 'McLaren', points: 608, rank: 1 },
          { name: 'Ferrari', points: 557, rank: 2 },
          { name: 'Red Bull Racing', points: 544, rank: 3 },
        ],
      },
      'scenario',
    )!;
    expect(facts.teams).toEqual(['McLaren', 'Ferrari', 'Red Bull Racing']);
    expect(check(facts, 'Max Verstappen, da Red Bull Racing, lidera o Mundial.')).not.toContain(
      'unknown_name',
    );
  });
});

describe('MMA: card, categoria e cartel (#1492)', () => {
  it('cenário da luta principal com o cartel dos dois', () => {
    const facts = buildMmaFacts(mma, 'scenario')!;
    expect(individualFallback(facts, 'scenario', 'pt-BR')).toEqual([
      'Alex Pereira e Jamahal Hill fazem a luta principal do UFC 300, na categoria Peso-meio-pesado.',
      'Alex Pereira chega com 10 vitórias e 2 derrotas; Jamahal Hill, com 12 vitórias e 1 derrotas.',
    ]);
    expectCleanFallbacks(facts, 'scenario');
    // sem cartel, sem frase de cartel
    const bare = buildMmaFacts({ ...mma, mainEvent: false, red: { ...mma.red, record: null } }, 'scenario')!;
    expect(individualFallback(bare, 'scenario', 'en')).toEqual([
      'Alex Pereira faces Jamahal Hill at UFC 300 at Light Heavyweight.',
    ]);
    expectCleanFallbacks(bare, 'scenario');
  });

  it('resumo: nocaute com round; decisão sem round; empate e sem resultado', () => {
    const ko = buildMmaFacts({ ...mma, result: { winner: 'red', method: 'ko', round: 1 } }, 'recap')!;
    expect(individualFallback(ko, 'recap', 'pt-BR')).toEqual([
      'Alex Pereira venceu Jamahal Hill por nocaute no round 1, no UFC 300.',
    ]);
    expectCleanFallbacks(ko, 'recap');
    const dec = buildMmaFacts(
      { ...mma, result: { winner: 'blue', method: 'decision_split', round: 3 } },
      'recap',
    )!;
    expect(dec.result?.round).toBeNull();
    expect(individualFallback(dec, 'recap', 'en')).toEqual([
      'Jamahal Hill beat Alex Pereira by split decision at UFC 300.',
    ]);
    expectCleanFallbacks(dec, 'recap');
    const draw = buildMmaFacts({ ...mma, result: { winner: null, method: 'draw', round: 3 } }, 'recap')!;
    expectCleanFallbacks(draw, 'recap');
    const nc = buildMmaFacts({ ...mma, result: { winner: null, method: 'no_contest', round: 2 } }, 'recap')!;
    expectCleanFallbacks(nc, 'recap');
    // vitória sem vencedor informado: sem texto
    expect(buildMmaFacts({ ...mma, result: { winner: null, method: 'ko', round: 1 } }, 'recap')).toBeNull();
    expect(buildMmaFacts(mma, 'recap')).toBeNull();
  });

  it('o validador barra o vencedor trocado, pelo nome ou pelo sobrenome', () => {
    const ko = buildMmaFacts({ ...mma, result: { winner: 'red', method: 'ko', round: 1 } }, 'recap')!;
    const check = (text: string, locale: 'pt-BR' | 'es-AR' | 'en' = 'pt-BR') =>
      checkGeneratedText(text, { locale, facts: individualFactSheet(ko), surface: 'tv' }).filter(
        (v) => v.kind === 'wrong_outcome',
      );
    expect(check('Jamahal Hill venceu Alex Pereira por nocaute no round 1.')).toHaveLength(1);
    expect(check('Hill derrotou Pereira no round 1.')).toHaveLength(1);
    expect(check('Pereira perdeu para Hill no primeiro round.')).toHaveLength(1);
    expect(check('Hill beat Pereira by knockout in round 1.', 'en')).toHaveLength(1);
    expect(check('Hill venció a Pereira por nocaut en el round 1.', 'es-AR')).toHaveLength(1);
    // o certo passa, inclusive na voz passiva e com quem perdeu como objeto
    expect(check('Pereira venceu Hill por nocaute no round 1.')).toEqual([]);
    expect(check('Hill perdeu para Pereira no round 1.')).toEqual([]);
    expect(check('Pereira knocked out Hill in round 1.', 'en')).toEqual([]);
  });

  it('o prompt não deixa falar de ranking nem cinturão (o fornecedor não tem ranking)', () => {
    expect(individualSystemPrompt('mma', 'scenario')).toMatch(/não fale de ranking nem de cinturão/);
  });
});
