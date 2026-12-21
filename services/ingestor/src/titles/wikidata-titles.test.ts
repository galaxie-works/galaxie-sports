import { describe, expect, it } from 'vitest';
import type { SparqlBinding, SparqlClient } from '../multisport/wikidata/sparql-client.js';
import {
  coverageOf,
  editionsQuery,
  EDITION_EXCLUSIONS,
  EDITION_SUPPLEMENTS,
  fetchEditions,
  isSeniorMenName,
  labelRange,
  normalizeTeamName,
  parseEditions,
  resolveWinners,
  supplementEditions,
  TITLE_COMPETITIONS,
  type CoreTeam,
  type MappedTeam,
  type WinnerInfo,
} from './wikidata-titles.js';

const uri = (q: string) => ({ type: 'uri' as const, value: `http://www.wikidata.org/entity/${q}` });
const lit = (v: string) => ({ type: 'literal' as const, value: v });
const date = (d: string) => ({ type: 'literal' as const, value: `${d}T00:00:00Z` });

function row(
  ed: string,
  winner: string,
  opts: {
    label?: string;
    start?: string;
    end?: string;
    pit?: string;
    hasPart?: boolean;
    inPart?: boolean;
  } = {},
): SparqlBinding {
  const r: SparqlBinding = { ed: uri(ed), winner: uri(winner) };
  if (opts.label) r.label = lit(opts.label);
  if (opts.start) r.start = date(opts.start);
  if (opts.end) r.end = date(opts.end);
  if (opts.pit) r.pit = date(opts.pit);
  r.hasPart = lit(String(opts.hasPart ?? false));
  r.inPart = lit(String(opts.inPart ?? false));
  return r;
}

describe('parseEditions — checagens da fonte', () => {
  it('edição comum: ano, rótulo e data da final', () => {
    const [e] = parseEditions('Q184795', [
      row('Q81102404', 'Q80964', { label: '2021 Copa Libertadores', start: '2021-02-23', end: '2021-11-27' }),
    ]);
    expect(e).toMatchObject({
      winners: ['Q80964'],
      seasonYear: 2021,
      seasonLabel: '2021',
      decidedOn: '2021-11-27',
      source: 'wikidata',
    });
    expect(e!.rejected).toBeUndefined();
  });

  it('temporada que cruza o ano usa o ano de início ("2020–21" → 2020)', () => {
    const [e] = parseEditions('Q18756', [
      row('Q1', 'Q9616', { label: '2020–21 UEFA Champions League', pit: '2021-01-01', end: '2021-05-29' }),
    ]);
    expect(e).toMatchObject({ seasonYear: 2020, seasonLabel: '2020–21', decidedOn: '2021-05-29' });
  });

  it.each([
    [
      'dois vencedores sem qualificador',
      [row('Q2', 'Q10', { end: '2008-12-21' }), row('Q2', 'Q11')],
      'several_winners',
    ],
    ['sem data', [row('Q3', 'Q10', { label: 'Liga 1986–87' })], 'no_date'],
    [
      'rótulo e datas divergem (2016 × 2018)',
      [row('Q4', 'Q10', { label: '2016 Copa Libertadores', end: '2018-12-09', pit: '2018-01-01' })],
      'label_year_mismatch',
    ],
    [
      'vencedor fora dos participantes que a edição lista',
      [row('Q5', 'Q10', { end: '1998-08-26', hasPart: true, inPart: false })],
      'winner_not_participant',
    ],
  ])('%s → recusada', (_n, rows, reason) => {
    expect(parseEditions('Q184795', rows)[0]!.rejected?.reason).toBe(reason);
  });

  it('correção curada: vence o erro da fonte e guarda a proveniência', () => {
    const [e] = parseEditions('Q184795', [
      row('Q917635', 'Q719338', {
        label: '1991 Copa Libertadores',
        end: '1991-06-05',
        hasPart: true,
        inPart: true,
      }),
    ]);
    expect(e).toMatchObject({
      winners: ['Q207373'],
      claimed: ['Q719338'],
      seasonYear: 1991,
      source: 'curated',
      sourceRef: expect.stringMatching(/^https:\/\//),
    });
    expect(e!.rejected).toBeUndefined();
  });
});

describe('rótulos de temporada', () => {
  it('labelRange', () => {
    expect(labelRange('1999–2000 Argentine Primera División')).toEqual([1999, 2000]);
    expect(labelRange('2020-21 UEFA Champions League')).toEqual([2020, 2021]);
    expect(labelRange('2021 Copa Libertadores')).toBeNull();
  });
});

describe('casamento estrito dos vencedores', () => {
  it('normalizeTeamName junta siglas e tira acento', () => {
    expect(normalizeTeamName('Estudiantes L.P.')).toBe('estudiantes lp');
    expect(normalizeTeamName('Estudiantes LP')).toBe('estudiantes lp');
    expect(normalizeTeamName('Grêmio Foot-Ball Porto Alegrense')).toBe('gremio foot ball porto alegrense');
  });

  it('isSeniorMenName descarta base, feminino e reserva', () => {
    expect(isSeniorMenName('Palmeiras')).toBe(true);
    for (const n of ['Palmeiras W', 'Palmeiras U20', 'Estudiantes La Plata Res', 'Sporting CP B'])
      expect(isSeniorMenName(n)).toBe(false);
  });

  const estudiantes: WinnerInfo = {
    qid: 'Q214940',
    names: ['Club Estudiantes de La Plata', 'Estudiantes', 'Estudiantes LP', 'Estudiantes de La Plata'],
    countries: ['AR'],
  };
  const teams: CoreTeam[] = [
    { id: 'est-lp', name: 'Estudiantes L.P.', country: 'AR' },
    { id: 'ca-est', name: 'CA Estudiantes', country: 'AR' },
    { id: 'est-fc', name: 'Estudiantes FC', country: 'AR' },
    { id: 'est-rc', name: 'Estudiantes de Rio Cuarto', country: 'AR' },
    { id: 'est-res', name: 'Estudiantes La Plata Res', country: 'AR' },
    { id: 'pal', name: 'Palmeiras', country: 'BR' },
    { id: 'pal-w', name: 'Palmeiras W', country: 'BR' },
    { id: 'boca', name: 'Boca Juniors', country: 'AR' },
  ];

  it('sem ligação: o nome exato do apelido ("Estudiantes LP") resolve o time certo', () => {
    const r = resolveWinners([estudiantes], new Map(), teams);
    expect(r.get('Q214940')).toEqual({ participantId: 'est-lp', via: 'name' });
  });

  it('ligação antiga para o clube errado vira conflito, com a sugestão do nome exato', () => {
    const mapped = new Map<string, MappedTeam>([['Q214940', { id: 'ca-est', name: 'CA Estudiantes' }]]);
    expect(resolveWinners([estudiantes], mapped, teams).get('Q214940')).toMatchObject({
      conflict: expect.stringContaining('Estudiantes L.P.'),
      mappedTo: 'CA Estudiantes',
      suggested: 'est-lp',
    });
  });

  it('QID do clube ligado ao time feminino: conflito; ligação certa vale', () => {
    const palmeiras: WinnerInfo = {
      qid: 'Q80964',
      names: ['Sociedade Esportiva Palmeiras', 'Palmeiras'],
      countries: ['BR'],
    };
    const women = new Map<string, MappedTeam>([['Q80964', { id: 'pal-w', name: 'Palmeiras W' }]]);
    expect(resolveWinners([palmeiras], women, teams).get('Q80964')).toMatchObject({
      conflict: expect.any(String),
    });
    const ok = new Map<string, MappedTeam>([['Q80964', { id: 'pal', name: 'Palmeiras' }]]);
    expect(resolveWinners([palmeiras], ok, teams).get('Q80964')).toEqual({
      participantId: 'pal',
      via: 'provider_map',
    });
  });

  it('país diferente não casa; dois times com o mesmo nome solto são ambíguos', () => {
    const uy: WinnerInfo = { qid: 'Qx', names: ['Estudiantes'], countries: ['UY'] };
    expect(resolveWinners([uy], new Map(), teams).get('Qx')).toEqual({ none: true });
    const loose: WinnerInfo = { qid: 'Qy', names: ['Club Estudiantes'], countries: ['AR'] };
    expect(resolveWinners([loose], new Map(), teams).get('Qy')).toMatchObject({
      ambiguous: expect.any(Array),
    });
  });

  it('o time com o nome exato já tem outro QID (base): conflito com sugestão', () => {
    const boca: WinnerInfo = {
      qid: 'Q170703',
      names: ['Club Atlético Boca Juniors', 'Boca Juniors'],
      countries: ['AR'],
    };
    const mapped = new Map<string, MappedTeam>([['Q4936095', { id: 'boca', name: 'Boca Juniors' }]]);
    expect(resolveWinners([boca], mapped, teams).get('Q170703')).toMatchObject({ suggested: 'boca' });
  });
});

describe('coverageOf — lista completa até a primeira lacuna', () => {
  const ed = (qid: string, year: number, rejected = false) => ({
    qid,
    competitionQid: 'Qc',
    label: null,
    winners: ['Qw'],
    seasonYear: year,
    seasonLabel: String(year),
    decidedOn: `${year}-12-01`,
    winnerInParticipants: null,
    source: 'wikidata' as const,
    ...(rejected ? { rejected: { reason: 'no_date' as const } } : {}),
  });

  it('sem lacunas: completa até a última edição', () => {
    const c = coverageOf({ qid: 'Qc' }, 'comp', [ed('a', 2023), ed('b', 2024), ed('c', 2025)]);
    expect(c).toMatchObject({ firstYear: 2023, latestYear: 2025, completeThrough: 2025, issues: [] });
  });

  it('ano faltando e edição recusada quebram a lista', () => {
    const c = coverageOf({ qid: 'Qc' }, 'comp', [ed('a', 2019), ed('b', 2020), ed('c', 2022), ed('d', 2023)]);
    expect(c.completeThrough).toBe(2020);
    expect(c.issues).toEqual([{ year: 2021, reason: 'missing_year' }]);
    const r = coverageOf({ qid: 'Qc' }, 'comp', [ed('a', 2019), ed('b', 2020, true), ed('c', 2021)]);
    expect(r.completeThrough).toBe(2019);
  });

  it('anos sem edição declarados não contam como lacuna (Mundial de Clubes)', () => {
    const c = coverageOf({ qid: 'Qc', noEditionYears: [2001, 2002, 2003, 2004] }, 'comp', [
      ed('a', 2000),
      ed('b', 2005),
    ]);
    expect(c.completeThrough).toBe(2005);
  });
});

describe('Paraguai: Apertura e Clausura no mesmo QID', () => {
  const paraguay = TITLE_COMPETITIONS.filter((c) => c.qid === 'Q954911');

  it('dois feeds, cada um com o seu slug e o seu torneio', () => {
    expect(paraguay.map((c) => c.slugs)).toEqual([
      ['paraguay-primera-apertura'],
      ['paraguay-primera-clausura'],
    ]);
    // nenhuma outra competição manda o mesmo campeão para dois slugs
    expect(TITLE_COMPETITIONS.every((c) => c.slugs.length === 1)).toBe(true);
  });

  it('cada torneio só com as edições dele; a edição sem o torneio no rótulo fica de fora dos dois; uma consulta', async () => {
    const queries: string[] = [];
    const sparql = {
      query: async (name: string) => {
        queries.push(name);
        return {
          data: {
            head: { vars: [] },
            results: {
              bindings: [
                row('Q1', 'Q501', { label: '2023 Torneo Apertura (Paraguay)', end: '2023-06-01' }),
                row('Q2', 'Q502', { label: '2023 Torneo Clausura (Paraguay)', end: '2023-12-01' }),
                row('Q3', 'Q503', {
                  label: '2022 Paraguayan Primera División season',
                  end: '2022-12-01',
                }),
              ],
            },
          },
          fromCache: false,
        };
      },
    } as unknown as SparqlClient;
    const logs: string[] = [];
    const by = await fetchEditions(sparql, paraguay, (m) => logs.push(m));
    // a edição da temporada inteira (sem o torneio no rótulo) aparece no log dos dois feeds, para conferir
    expect(logs.filter((l) => l.includes('2022 Paraguayan Primera División season (Q3)'))).toHaveLength(2);
    expect(paraguay.map((c) => by.get(c)!.map((e) => e.winners[0]))).toEqual([['Q501'], ['Q502']]);
    expect(queries).toEqual(['titles-editions-Q954911']);
    // cópias: a recusa marcada num feed não passa para o outro
    by.get(paraguay[0]!)![0]!.rejected = { reason: 'core_disagrees' };
    expect(by.get(paraguay[1]!)![0]!.rejected).toBeUndefined();
  });
});

describe('edições curadas que faltam no Wikidata (#2845)', () => {
  it('Premier League 2025–26: o time feminino como segundo vencedor é corrigido, com a data do título', () => {
    const [e] = parseEditions('Q9448', [
      row('Q132674557', 'Q9617', { label: '2025–26 Premier League', start: '2025-08-15', end: '2026-05-24' }),
      row('Q132674557', 'Q1775265', {
        label: '2025–26 Premier League',
        start: '2025-08-15',
        end: '2026-05-24',
      }),
    ]);
    expect(e).toMatchObject({
      winners: ['Q9617'],
      seasonYear: 2025,
      seasonLabel: '2025–26',
      decidedOn: '2026-05-19',
      source: 'curated',
    });
    expect(e!.rejected).toBeUndefined();
  });

  it('edição que não veio na consulta entra curada; a que veio aceita fica como está', () => {
    const fromWikidata = parseEditions('Q843989', [
      row('Q71218254', 'Q80964', { label: '2020 Copa do Brasil', start: '2020-02-04', end: '2021-03-07' }),
      row('Q102424363', 'Q270995', { label: '2021 Copa do Brasil', end: '2021-12-15' }),
    ]);
    const all = supplementEditions('Q843989', fromWikidata);
    expect(all.map((e) => [e.seasonYear, e.source])).toEqual([
      [2020, 'wikidata'],
      [2021, 'wikidata'],
      [2022, 'curated'],
      [2023, 'curated'],
      [2024, 'curated'],
      [2025, 'curated'],
    ]);
    const cov = coverageOf({ qid: 'Q843989' }, 'c1', all);
    expect(cov.completeThrough).toBe(2025);
  });

  it('edição recusada na fonte é trocada pela curada, guardando o que a fonte dizia', () => {
    const rejected = parseEditions('Q206813', [
      row('Q3981707', 'Q80955', { label: '1963 Campeonato Brasileiro Série A', end: '1963-12-28' }),
      row('Q114834825', 'Q80964', { label: '2023 Campeonato Brasileiro Série A', end: '2023-12-06' }),
      row('Q114834825', 'Q17479', { label: '2023 Campeonato Brasileiro Série A', end: '2023-12-06' }),
    ]);
    expect(rejected.find((e) => e.qid === 'Q114834825')!.rejected?.reason).toBe('several_winners');
    const [e] = supplementEditions('Q206813', rejected).filter((x) => x.seasonYear === 2023);
    expect(e).toMatchObject({ winners: ['Q80964'], source: 'curated', decidedOn: '2023-12-06' });
    expect(e!.rejected).toBeUndefined();
    expect(e!.claimed).toEqual(['Q17479', 'Q80964']);
  });

  it('toda edição curada tem QID, data válida, fonte https e no máximo uma por ano', () => {
    for (const [competition, list] of Object.entries(EDITION_SUPPLEMENTS)) {
      const years = list.map((s) => s.year);
      expect(new Set(years).size, competition).toBe(years.length);
      for (const s of list) {
        expect(s.qid).toMatch(/^Q\d+$/);
        expect(s.winner).toMatch(/^Q\d+$/);
        expect(s.sourceRef).toMatch(/^https:\/\//);
        expect(s.decidedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        // decidido no ano da edição ou no seguinte (temporada que cruza o ano, calendário adiado)
        expect(Number(s.decidedOn.slice(0, 4)) - s.year, `${competition} ${s.year}`).toBeGreaterThanOrEqual(
          0,
        );
        expect(Number(s.decidedOn.slice(0, 4)) - s.year, `${competition} ${s.year}`).toBeLessThanOrEqual(1);
      }
    }
  });

  it('título cassado sai da lista e o ano não vira lacuna', () => {
    const parsed = parseEditions('Q15804', [
      row('Q125315770', 'Q2641', { label: '2003–04 Serie A', start: '2003-08-30', end: '2004-05-16' }),
      row('Q518566', 'Q1422', { label: '2004–05 Serie A', start: '2004-09-11', end: '2005-05-29' }),
      row('Q999', 'Q2641', { label: '2005–06 Serie A', start: '2005-08-27', end: '2006-05-14' }),
    ]);
    const all = supplementEditions('Q15804', parsed);
    expect(all.map((e) => e.qid)).toEqual(['Q125315770', 'Q999']);
    expect(EDITION_EXCLUSIONS.Q518566?.sourceRef).toMatch(/^https:\/\//);
    const serieA = TITLE_COMPETITIONS.find((c) => c.qid === 'Q15804')!;
    expect(coverageOf(serieA, 'c1', all).completeThrough).toBe(2005);
  });

  it('outro item do Wikidata com a mesma temporada aceita: a curada não entra (sem contar duas vezes)', () => {
    const parsed = parseEditions('Q206813', [
      row('Q888', 'Q80964', { label: '2023 Campeonato Brasileiro Série A', end: '2023-12-06' }),
    ]);
    const all = supplementEditions('Q206813', parsed).filter((e) => e.seasonYear === 2023);
    expect(all.map((e) => [e.qid, e.source])).toEqual([['Q888', 'wikidata']]);
  });

  it('consulta sem edições aceitas antes das curadas: as curadas não entram sozinhas', () => {
    expect(supplementEditions('Q606652', [])).toEqual([]);
    const onlyRecent = parseEditions('Q606652', [
      row('Q130396805', 'Q19066', { label: 'Liga1 2025', end: '2025-10-26' }),
    ]);
    expect(supplementEditions('Q606652', onlyRecent).map((e) => e.qid)).toEqual(['Q130396805']);
  });
});

describe('plano da produção de 21/12 (#2845)', () => {
  it('LaLiga pelo QID que as temporadas usam no P3450 (Q324867)', () => {
    expect(TITLE_COMPETITIONS.find((c) => c.slugs.includes('laliga'))?.qid).toBe('Q324867');
  });

  it('participante pode ser a temporada do clube (parte do vencedor)', () => {
    expect(editionsQuery('Q82595')).toContain('wdt:P1923/(wdt:P361|wdt:P5138)? ?winner');
  });

  it('ligas sem final de título ignoram a final do core; as copas, não', () => {
    const ignores = (slug: string) =>
      TITLE_COMPETITIONS.find((c) => c.slugs.includes(slug))?.ignoreCoreFinals ?? false;
    for (const slug of [
      'premier-league',
      'laliga',
      'serie-a-italia',
      'bundesliga',
      'ligue-1',
      'argentina-liga-profesional',
      'peru-liga-1',
    ])
      expect(ignores(slug), slug).toBe(true);
    for (const slug of ['conmebol-libertadores', 'copa-do-brasil', 'uruguay-primera'])
      expect(ignores(slug), slug).toBe(false);
  });

  it('segunda divisão e torneio de reservas ligados à liga no Wikidata ficam de fora', () => {
    expect(Object.keys(EDITION_EXCLUSIONS)).toEqual(expect.arrayContaining(['Q16972546', 'Q4618596']));
    const parsed = parseEditions('Q324867', [
      row('Q16600574', 'Q7156', { label: '2014–15 La Liga', start: '2014-08-23', end: '2015-05-23' }),
      row('Q16972546', 'Q8723', {
        label: '2014–15 Segunda División',
        start: '2014-08-23',
        end: '2015-06-07',
      }),
    ]);
    expect(supplementEditions('Q324867', parsed).map((e) => e.qid)).toEqual(['Q16600574']);
  });

  it('Brasileirão de 1964 e 2005 entram curados e a cobertura não para em 1963', () => {
    const years = (EDITION_SUPPLEMENTS.Q206813 ?? []).map((s) => s.year);
    expect(years).toEqual(expect.arrayContaining([1964, 2005]));
  });
});
