import { sql } from 'drizzle-orm';
import { publishChange, type Database } from '@galaxie/db';
import { suspiciousDrop } from '../multisport/wikidata/drop-guard.js';
import type { SparqlBinding, SparqlClient } from '../multisport/wikidata/sparql-client.js';

/**
 * Campeões por edição das competições (Wikidata P1346 "vencedor" de cada temporada P3450), gravados em
 * `core.competition_title` para o "busca o tetra" (`seeks_title_{n}`). Sem IA e com proveniência: cada
 * linha guarda o QID da edição e o do vencedor.
 *
 * Melhor faltar do que errar:
 * - edição com erro conhecido na fonte: corrigida por `EDITION_CORRECTIONS` (com a URL da lista oficial,
 *   `source = 'curated'`) ou recusada;
 * - edição com mais de um vencedor (sem qualificador), sem data, com rótulo e datas divergentes, ou cujo
 *   vencedor não está entre os participantes (P1923) que a própria edição lista: fica de fora;
 * - edição cuja final está no nosso core com outro campeão: fica de fora (o core manda);
 * - vencedor sem QID ligado ao nosso time: a linha é guardada sem `participant_id` (não conta). A ligação
 *   nova só sai com nome igual a um rótulo/apelido do Wikidata, mesmo país, time adulto masculino e par
 *   único dos dois lados.
 */

export interface TitleCompetition {
  /** QID da competição no Wikidata (as edições apontam para ela com P3450). */
  qid: string;
  /** Competições nossas (core.competition.slug) que recebem os títulos. */
  slugs: string[];
  label: string;
  /** Anos sem edição (competição não disputada): não contam como lacuna na cobertura. */
  noEditionYears?: readonly number[];
  /**
   * Só as edições cujo rótulo (en) casa: a liga com Apertura e Clausura no mesmo QID vira dois feeds, cada um com o
   * campeão do seu torneio. Edição sem o torneio no rótulo fica de fora dos dois (melhor faltar do que contar o
   * campeão do Apertura como o do Clausura).
   */
  edition?: RegExp;
  /**
   * A competição não decide o título numa final: a fase `final` do core é de outro torneio (copa da liga,
   * Apertura, repescagem) e não conta como campeão. Sem isso, a final do core recusaria a edição.
   */
  ignoreCoreFinals?: boolean;
}

/** Competições cobertas: continentais e mundiais de clubes, Brasil, ligas tier 1 da LatAm e as cinco ligas da Europa. */
export const TITLE_COMPETITIONS: readonly TitleCompetition[] = [
  { qid: 'Q184795', slugs: ['conmebol-libertadores'], label: 'Copa Libertadores' },
  { qid: 'Q60585', slugs: ['conmebol-sudamericana'], label: 'Copa Sudamericana' },
  { qid: 'Q734296', slugs: ['conmebol-recopa'], label: 'Recopa Sudamericana' },
  { qid: 'Q843989', slugs: ['copa-do-brasil'], label: 'Copa do Brasil' },
  { qid: 'Q206813', slugs: ['brasileirao-serie-a'], label: 'Campeonato Brasileiro Série A' },
  { qid: 'Q18756', slugs: ['uefa-champions-league'], label: 'UEFA Champions League' },
  {
    qid: 'Q223366',
    slugs: ['fifa-club-world-cup'],
    label: 'FIFA Club World Cup',
    noEditionYears: [2001, 2002, 2003, 2004, 2024],
  },
  {
    qid: 'Q223170',
    slugs: ['argentina-liga-profesional'],
    label: 'Primera División (Argentina)',
    // 2019–20 terminou em março de 2020 e a Copa de la Superliga foi abandonada: o ano não teve campeonato
    noEditionYears: [2020],
    // a final do core é a da Copa de la Liga (2021: Colón), não a do campeonato
    ignoreCoreFinals: true,
  },
  { qid: 'Q287453', slugs: ['uruguay-primera'], label: 'Primera División (Uruguai)' },
  { qid: 'Q606832', slugs: ['chile-primera-division'], label: 'Primera División (Chile)' },
  { qid: 'Q1033349', slugs: ['colombia-primera-a'], label: 'Primera A (Colômbia)' },
  // a final do core é de um torneio do ano (2017: UTC; 2025: Cusco), não a decisão do campeonato
  { qid: 'Q606652', slugs: ['peru-liga-1'], label: 'Primera División (Peru)', ignoreCoreFinals: true },
  { qid: 'Q2289847', slugs: ['ecuador-ligapro-serie-a'], label: 'Serie A (Equador)' },
  {
    qid: 'Q954911',
    slugs: ['paraguay-primera-apertura'],
    label: 'Primera División (Paraguai) · Apertura',
    edition: /\bapertura\b/i,
  },
  {
    qid: 'Q954911',
    slugs: ['paraguay-primera-clausura'],
    label: 'Primera División (Paraguai) · Clausura',
    edition: /\bclausura\b/i,
  },
  { qid: 'Q764690', slugs: ['liga-mx'], label: 'Liga MX' },
  { qid: 'Q1622667', slugs: ['bolivia-primera-division'], label: 'Primera División (Bolívia)' },
  { qid: 'Q1033339', slugs: ['venezuela-primera-division'], label: 'Primera División (Venezuela)' },
  // ligas nacionais da Europa nos tiers 1 e 2: pontos corridos, sem final (a do core é repescagem ou supercopa);
  // anos de guerra e títulos cassados não contam como lacuna
  { qid: 'Q9448', slugs: ['premier-league'], label: 'Premier League', ignoreCoreFinals: true },
  {
    qid: 'Q324867',
    slugs: ['laliga'],
    label: 'LaLiga',
    noEditionYears: [1936, 1937, 1938],
    ignoreCoreFinals: true,
  },
  {
    qid: 'Q15804',
    slugs: ['serie-a-italia'],
    label: 'Serie A (Itália)',
    noEditionYears: [1915, 1916, 1917, 1918, 1926, 1943, 1944, 2004],
    ignoreCoreFinals: true,
  },
  { qid: 'Q82595', slugs: ['bundesliga'], label: 'Bundesliga', ignoreCoreFinals: true },
  {
    qid: 'Q13394',
    slugs: ['ligue-1'],
    label: 'Ligue 1',
    noEditionYears: [1939, 1940, 1941, 1942, 1943, 1944, 1992],
    ignoreCoreFinals: true,
  },
];

/** Wikipedia em inglês: proveniência das edições curadas (`source_ref`). */
const WP = 'https://en.wikipedia.org/wiki/';

/** Lista oficial de campeões usada nas correções curadas (proveniência gravada em `source_ref`). */
const LIBERTADORES_FINALS = 'https://en.wikipedia.org/wiki/List_of_Copa_Libertadores_finals';

/**
 * Correções curadas de edições com erro no Wikidata (vandalismo ou campo trocado), cada uma com a fonte.
 * Sem elas, a edição fica recusada e a competição sem cobertura completa (nenhuma contagem sai). Valem só
 * para a edição listada; corrigida na fonte, a entrada pode sair daqui.
 */
export const EDITION_CORRECTIONS: Readonly<
  Record<
    string,
    {
      year: number;
      winner: string;
      note: string;
      sourceRef: string;
      /** Rótulo da temporada que cruza o ano ("2025–26"); sem ele, o ano. */
      seasonLabel?: string;
      /** Dia da decisão conferido na fonte; sem ele, o fim (P582) quando é do mesmo ano, senão 31/12. */
      decidedOn?: string;
    }
  >
> = {
  Q917635: {
    year: 1991,
    winner: 'Q207373',
    note: 'Wikidata aponta o Santiago Wanderers; campeão: Colo-Colo',
    sourceRef: LIBERTADORES_FINALS,
  },
  Q568076: {
    year: 1993,
    winner: 'Q38568',
    note: 'Wikidata aponta um item que não é clube; campeão: São Paulo',
    sourceRef: LIBERTADORES_FINALS,
  },
  Q578089: {
    year: 1997,
    winner: 'Q188277',
    note: 'Wikidata aponta o vice (Sporting Cristal); campeão: Cruzeiro',
    sourceRef: LIBERTADORES_FINALS,
  },
  Q522980: {
    year: 1998,
    winner: 'Q5014111',
    note: 'Wikidata aponta o Atlético Bucaramanga; campeão: Vasco da Gama',
    sourceRef: LIBERTADORES_FINALS,
  },
  Q26159444: {
    year: 2018,
    winner: 'Q15799',
    note: 'Wikidata rotula a edição como 2016 e aponta o Boca Juniors; campeão de 2018: River Plate',
    sourceRef: LIBERTADORES_FINALS,
  },
  // LaLiga 2019–20: rótulo "2018–20" e fim em maio (a temporada parou na pandemia e terminou em julho)
  Q61686471: {
    year: 2019,
    winner: 'Q8682',
    note: 'rótulo e fim da edição errados no Wikidata; campeão: Real Madrid',
    sourceRef: `${WP}2019%E2%80%9320_La_Liga`,
    seasonLabel: '2019–20',
    decidedOn: '2020-07-16',
  },
  // Serie A 1900: os participantes listados não incluem o Genoa (final em 22/04/1900)
  Q221932: {
    year: 1900,
    winner: 'Q2074',
    note: 'vencedor fora dos participantes no Wikidata; campeão: Genoa',
    sourceRef: `${WP}1900_Italian_Football_Championship`,
  },
  // Ligue 1 antes da guerra: edições sem data no Wikidata; sem o dia conferido, o título conta no fim do ano seguinte
  Q337934: {
    year: 1933,
    winner: 'Q940001',
    note: 'edição sem data no Wikidata; campeão: Sète',
    sourceRef: `${WP}1933%E2%80%9334_French_Division_1`,
    seasonLabel: '1933–34',
    decidedOn: '1934-12-31',
  },
  Q616604: {
    year: 1934,
    winner: 'Q19512',
    note: 'edição sem data no Wikidata; campeão: Sochaux',
    sourceRef: `${WP}1934%E2%80%9335_French_Division_1`,
    seasonLabel: '1934–35',
    decidedOn: '1935-12-31',
  },
  Q1230781: {
    year: 1935,
    winner: 'Q982889',
    note: 'edição sem data no Wikidata; campeão: Racing Club de Paris',
    sourceRef: `${WP}1935%E2%80%9336_French_Division_1`,
    seasonLabel: '1935–36',
    decidedOn: '1936-12-31',
  },
  Q1230782: {
    year: 1937,
    winner: 'Q19512',
    note: 'edição sem data no Wikidata; campeão: Sochaux',
    sourceRef: `${WP}1937%E2%80%9338_French_Division_1`,
    seasonLabel: '1937–38',
    decidedOn: '1938-12-31',
  },
  Q132674557: {
    year: 2025,
    winner: 'Q9617',
    note: 'Wikidata aponta também o time feminino (Arsenal W.F.C.); campeão: Arsenal',
    sourceRef: 'https://en.wikipedia.org/wiki/2025%E2%80%9326_Premier_League',
    seasonLabel: '2025–26',
    // o empate do City em Bournemouth decidiu o título a uma rodada do fim
    decidedOn: '2026-05-19',
  },
  Q123992332: {
    year: 2024,
    winner: 'Q15789',
    note: 'Wikidata aponta o clube e o time masculino do Bayern como dois vencedores; campeão: Bayern',
    sourceRef: 'https://en.wikipedia.org/wiki/2024%E2%80%9325_Bundesliga',
    seasonLabel: '2024–25',
    // última rodada: o título conta a partir do fim da temporada, nunca antes
    decidedOn: '2025-05-17',
  },
  Q133456023: {
    year: 2025,
    winner: 'Q483020',
    note: 'Wikidata aponta também o time feminino (PSG Féminine); campeão: Paris Saint-Germain',
    sourceRef: 'https://en.wikipedia.org/wiki/2025%E2%80%9326_Ligue_1',
    seasonLabel: '2025–26',
    // sem o dia conferido: fim de maio, depois da última rodada
    decidedOn: '2026-05-31',
  },
};

/**
 * Títulos cassados e não atribuídos que o Wikidata ainda lista como vencidos: a edição sai da lista (o ano vai em
 * `noEditionYears` da competição, para não virar lacuna). Contar esses títulos seria afirmar o que a federação anulou.
 */
export const EDITION_EXCLUSIONS: Readonly<Record<string, { note: string; sourceRef: string }>> = {
  Q16972546: {
    note: 'Segunda División 2014–15 (Betis) com P3450 apontando para a LaLiga: não é título da primeira divisão',
    sourceRef: 'https://en.wikipedia.org/wiki/2014%E2%80%9315_Segunda_Divisi%C3%B3n',
  },
  Q4618596: {
    note: 'Torneo de Promoción y Reserva 2010 (Peru): torneio de reservas, não é título da liga',
    sourceRef: 'https://en.wikipedia.org/wiki/2010_Torneo_de_Promoci%C3%B3n_y_Reserva',
  },
  Q518566: {
    note: 'Serie A 2004–05: título da Juventus revogado no Calciopoli, não atribuído',
    sourceRef: 'https://en.wikipedia.org/wiki/2004%E2%80%9305_Serie_A',
  },
  Q1675114: {
    note: 'Divisione Nazionale 1926–27: título do Torino revogado, não atribuído',
    sourceRef: 'https://en.wikipedia.org/wiki/1926%E2%80%9327_Divisione_Nazionale',
  },
  Q1231072: {
    note: 'Division 1 1992–93: título do Olympique de Marseille cassado, não atribuído',
    sourceRef: 'https://en.wikipedia.org/wiki/1992%E2%80%9393_French_Division_1',
  },
};

/** Lista oficial da Sul-Americana usada nas edições curadas abaixo (proveniência em `source_ref`). */
const SUDAMERICANA_FINALS = `${WP}List_of_Copa_Sudamericana_finals`;
const COPA_DO_BRASIL = 'https://pt.wikipedia.org/wiki/Copa_do_Brasil_de_Futebol';

export interface EditionSupplement {
  /** QID da edição no Wikidata (proveniência; a edição existe, mas sem vencedor ou sem P3450). */
  qid: string;
  year: number;
  /** Rótulo da edição (passa pelo filtro `edition` da competição). */
  label: string;
  /** Rótulo para exibição quando a temporada cruza o ano ("2019–20"). */
  seasonLabel?: string;
  winner: string;
  /**
   * Dia em que o título foi decidido, conferido na fonte. Sem data conferida, 31/12 do ano da edição: o título
   * conta um pouco mais tarde, nunca antes de ter sido decidido.
   */
  decidedOn: string;
  sourceRef: string;
}

/**
 * Edições que o Wikidata tem sem vencedor (P1346) ou sem ligação com a competição (P3450), completadas à mão com
 * a fonte conferida (#2845). Entram como `curated` e passam pelas mesmas checagens com o core (o core manda). Só
 * entra a edição de campeão único e conferido: torneios divididos no mesmo ano (Apertura e Clausura da Liga MX, da
 * Colômbia e da Argentina em 2025) ficam de fora até a competição ganhar um feed por torneio, como o Paraguai.
 */
export const EDITION_SUPPLEMENTS: Readonly<Record<string, readonly EditionSupplement[]>> = {
  // Campeonato Brasileiro Série A
  Q206813: [
    // Taça Brasil 1964, unificada ao Brasileirão pela CBF; no Wikidata aponta para a Taça Brasil (P3450)
    {
      qid: 'Q3981711',
      year: 1964,
      label: '1964 Campeonato Brasileiro Série A',
      winner: 'Q80955',
      decidedOn: '1964-12-19',
      sourceRef: 'https://pt.wikipedia.org/wiki/Campeonato_Brasileiro_de_Futebol_de_1964',
    },
    // a edição de 2005 tem a competição como "valor desconhecido" no P3450; dia do título não conferido
    {
      qid: 'Q2456742',
      year: 2005,
      label: '2005 Campeonato Brasileiro Série A',
      winner: 'Q35933',
      decidedOn: '2005-12-31',
      sourceRef: `${WP}2005_Campeonato_Brasileiro_S%C3%A9rie_A`,
    },
    {
      qid: 'Q73621335',
      year: 2020,
      label: '2020 Campeonato Brasileiro Série A',
      winner: 'Q17479',
      decidedOn: '2021-02-25',
      sourceRef: `${WP}2020_Campeonato_Brasileiro_S%C3%A9rie_A`,
    },
    {
      qid: 'Q114834825',
      year: 2023,
      label: '2023 Campeonato Brasileiro Série A',
      winner: 'Q80964',
      decidedOn: '2023-12-06',
      sourceRef: `${WP}2023_Campeonato_Brasileiro_S%C3%A9rie_A`,
    },
  ],
  // Copa do Brasil (as edições de 2021 em diante não têm P3450)
  Q843989: [
    {
      qid: 'Q102424363',
      year: 2021,
      label: '2021 Copa do Brasil',
      winner: 'Q270995',
      decidedOn: '2021-12-31',
      sourceRef: COPA_DO_BRASIL,
    },
    {
      qid: 'Q109614661',
      year: 2022,
      label: '2022 Copa do Brasil',
      winner: 'Q17479',
      decidedOn: '2022-12-31',
      sourceRef: COPA_DO_BRASIL,
    },
    {
      qid: 'Q115762155',
      year: 2023,
      label: '2023 Copa do Brasil',
      winner: 'Q38568',
      decidedOn: '2023-12-31',
      sourceRef: COPA_DO_BRASIL,
    },
    {
      qid: 'Q123347962',
      year: 2024,
      label: '2024 Copa do Brasil',
      winner: 'Q17479',
      decidedOn: '2024-11-10',
      sourceRef: COPA_DO_BRASIL,
    },
    {
      qid: 'Q131378618',
      year: 2025,
      label: '2025 Copa do Brasil',
      winner: 'Q35933',
      decidedOn: '2025-12-31',
      sourceRef: COPA_DO_BRASIL,
    },
  ],
  // Copa Sudamericana
  Q60585: [
    {
      qid: 'Q24358097',
      year: 2017,
      label: '2017 Copa Sudamericana',
      winner: 'Q214978',
      decidedOn: '2017-12-31',
      sourceRef: SUDAMERICANA_FINALS,
    },
    {
      qid: 'Q85737905',
      year: 2021,
      label: '2021 Copa Sudamericana',
      winner: 'Q506832',
      decidedOn: '2021-12-31',
      sourceRef: SUDAMERICANA_FINALS,
    },
    {
      qid: 'Q106832434',
      year: 2022,
      label: '2022 Copa Sudamericana',
      winner: 'Q249648',
      decidedOn: '2022-12-31',
      sourceRef: SUDAMERICANA_FINALS,
    },
    {
      qid: 'Q113561397',
      year: 2023,
      label: '2023 Copa Sudamericana',
      winner: 'Q249643',
      decidedOn: '2023-12-31',
      sourceRef: SUDAMERICANA_FINALS,
    },
    {
      qid: 'Q122199499',
      year: 2024,
      label: '2024 Copa Sudamericana',
      winner: 'Q276533',
      decidedOn: '2024-12-31',
      sourceRef: SUDAMERICANA_FINALS,
    },
    {
      qid: 'Q125955663',
      year: 2025,
      label: '2025 Copa Sudamericana',
      winner: 'Q324589',
      decidedOn: '2025-12-31',
      sourceRef: SUDAMERICANA_FINALS,
    },
  ],
  // Liga Profesional (Argentina); 2020 não teve campeonato (ver noEditionYears)
  Q223170: [
    {
      qid: 'Q64682286',
      year: 2019,
      label: '2019–20 Argentine Primera División',
      seasonLabel: '2019–20',
      winner: 'Q170703',
      decidedOn: '2020-03-07',
      sourceRef: `${WP}2019%E2%80%9320_Argentine_Primera_Divisi%C3%B3n`,
    },
    {
      qid: 'Q105571981',
      year: 2021,
      label: '2021 Argentine Primera División',
      winner: 'Q15799',
      decidedOn: '2021-11-25',
      sourceRef: `${WP}2021_AFA_Liga_Profesional_de_F%C3%BAtbol`,
    },
    {
      qid: 'Q110244372',
      year: 2022,
      label: '2022 Argentine Primera División',
      winner: 'Q170703',
      decidedOn: '2022-10-23',
      sourceRef: `${WP}2022_AFA_Liga_Profesional_de_F%C3%BAtbol`,
    },
    {
      qid: 'Q115012007',
      year: 2023,
      label: '2023 Argentine Primera División',
      winner: 'Q15799',
      decidedOn: '2023-07-15',
      sourceRef: `${WP}2023_AFA_Liga_Profesional_de_F%C3%BAtbol`,
    },
  ],
  // Primera División (Uruguai)
  Q287453: [
    {
      qid: 'Q60221532',
      year: 2019,
      label: '2019 Uruguayan Primera División season',
      winner: 'Q499616',
      decidedOn: '2019-12-15',
      sourceRef: `${WP}2019_Uruguayan_Primera_Divisi%C3%B3n_season`,
    },
    {
      qid: 'Q80958266',
      year: 2020,
      label: '2020 Uruguayan Primera División season',
      winner: 'Q499616',
      decidedOn: '2021-04-07',
      sourceRef: `${WP}2020_Uruguayan_Primera_Divisi%C3%B3n_season`,
    },
    {
      qid: 'Q106316876',
      year: 2021,
      label: '2021 Uruguayan Primera División season',
      winner: 'Q16320',
      decidedOn: '2021-12-07',
      sourceRef: `${WP}2021_Uruguayan_Primera_Divisi%C3%B3n_season`,
    },
    {
      qid: 'Q109648036',
      year: 2022,
      label: '2022 Uruguayan Primera División season',
      winner: 'Q499616',
      decidedOn: '2022-10-30',
      sourceRef: `${WP}2022_Uruguayan_Primera_Divisi%C3%B3n_season`,
    },
    {
      qid: 'Q114810635',
      year: 2023,
      label: '2023 Uruguayan Primera División season',
      winner: 'Q1131189',
      decidedOn: '2023-12-16',
      sourceRef: `${WP}2023_Uruguayan_Primera_Divisi%C3%B3n_season`,
    },
  ],
  // Liga 1 (Peru)
  Q606652: [
    {
      qid: 'Q42955162',
      year: 2018,
      label: '2018 Torneo Descentralizado',
      winner: 'Q604581',
      decidedOn: '2018-12-16',
      sourceRef: `${WP}2018_Torneo_Descentralizado`,
    },
    {
      qid: 'Q57766157',
      year: 2019,
      label: 'Liga1 2019',
      winner: 'Q42899278',
      decidedOn: '2019-12-15',
      sourceRef: `${WP}2019_Liga_1_(Peru)`,
    },
    {
      qid: 'Q76460073',
      year: 2020,
      label: 'Liga1 2020',
      winner: 'Q604581',
      decidedOn: '2020-12-20',
      sourceRef: `${WP}2020_Liga_1_(Peru)`,
    },
    {
      qid: 'Q100269166',
      year: 2021,
      label: 'Liga1 2021',
      winner: 'Q572957',
      decidedOn: '2021-11-28',
      sourceRef: `${WP}2021_Liga_1_(Peru)`,
    },
    {
      qid: 'Q108872459',
      year: 2022,
      label: 'Liga1 2022',
      winner: 'Q572957',
      decidedOn: '2022-11-12',
      sourceRef: `${WP}2022_Liga_1_(Peru)`,
    },
    {
      qid: 'Q113883811',
      year: 2023,
      label: 'Liga1 2023',
      winner: 'Q19066',
      decidedOn: '2023-11-08',
      sourceRef: `${WP}2023_Liga_1_(Peru)`,
    },
    {
      qid: 'Q122760620',
      year: 2024,
      label: 'Liga1 2024',
      winner: 'Q19066',
      decidedOn: '2024-11-03',
      sourceRef: `${WP}2024_Liga_1_(Peru)`,
    },
    {
      qid: 'Q130396805',
      year: 2025,
      label: 'Liga1 2025',
      winner: 'Q19066',
      decidedOn: '2025-10-26',
      sourceRef: `${WP}2025_Liga_1_(Peru)`,
    },
  ],
  // Primera División (Chile)
  Q606832: [
    {
      qid: 'Q58218388',
      year: 2019,
      label: '2019 Chilean Primera División',
      winner: 'Q427446',
      decidedOn: '2019-11-29',
      sourceRef: `${WP}2019_Chilean_Primera_Divisi%C3%B3n`,
    },
    {
      qid: 'Q62563469',
      year: 2020,
      label: 'Chilean Primera División 2020',
      winner: 'Q427446',
      decidedOn: '2021-02-10',
      sourceRef: `${WP}2020_Chilean_Primera_Divisi%C3%B3n`,
    },
    {
      qid: 'Q104826546',
      year: 2021,
      label: '2021 Chilean Primera División',
      winner: 'Q427446',
      decidedOn: '2021-12-04',
      sourceRef: `${WP}2021_Chilean_Primera_Divisi%C3%B3n`,
    },
    {
      qid: 'Q109424743',
      year: 2022,
      label: '2022 Chilean Primera División',
      winner: 'Q207373',
      decidedOn: '2022-10-23',
      sourceRef: `${WP}2022_Chilean_Primera_Divisi%C3%B3n`,
    },
    {
      qid: 'Q114564388',
      year: 2023,
      label: 'Primera División de Chile 2023',
      winner: 'Q1023191',
      decidedOn: '2023-12-08',
      sourceRef: `${WP}2023_Chilean_Primera_Divisi%C3%B3n`,
    },
  ],
  // Serie A (Equador)
  Q2289847: [
    {
      qid: 'Q60221503',
      year: 2019,
      label: '2019 Campeonato Ecuatoriano de Fútbol Serie A',
      winner: 'Q5253709',
      decidedOn: '2019-12-15',
      sourceRef: `${WP}2019_LigaPro_Serie_A`,
    },
    {
      qid: 'Q73621651',
      year: 2020,
      label: '2020 Ecuadorian Serie A',
      winner: 'Q248782',
      decidedOn: '2020-12-29',
      sourceRef: `${WP}2020_LigaPro_Serie_A`,
    },
    {
      qid: 'Q104682088',
      year: 2021,
      label: 'Serie A de Ecuador 2021',
      winner: 'Q249648',
      decidedOn: '2021-12-12',
      sourceRef: `${WP}2021_LigaPro_Serie_A`,
    },
    {
      qid: 'Q109311930',
      year: 2022,
      label: '2022 Ecuadorian Serie A',
      winner: 'Q2476133',
      decidedOn: '2022-11-13',
      sourceRef: `${WP}2022_LigaPro_Serie_A`,
    },
    {
      qid: 'Q115213819',
      year: 2023,
      label: 'Serie A de Ecuador 2023',
      winner: 'Q249643',
      decidedOn: '2023-12-17',
      sourceRef: `${WP}2023_LigaPro_Serie_A`,
    },
  ],
};

/**
 * Tira os títulos cassados (`EDITION_EXCLUSIONS`) e junta as edições curadas de `EDITION_SUPPLEMENTS` às que vieram
 * da consulta. A edição que o Wikidata já traz
 * aceita fica como está; a que veio recusada (ex.: dois vencedores) ou não veio é trocada pela curada.
 */
export function supplementEditions(competitionQid: string, all: readonly Edition[]): Edition[] {
  const editions = all.filter((e) => !EDITION_EXCLUSIONS[e.qid]);
  const extra = EDITION_SUPPLEMENTS[competitionQid] ?? [];
  if (!extra.length) return editions;
  // as curadas só completam o fim de uma lista que veio da fonte: sem edição aceita antes da primeira curada (consulta
  // vazia, fonte fora do ar), elas sozinhas pareceriam a história inteira e virariam a contagem de títulos dos times
  const firstCurated = Math.min(...extra.map((s) => s.year));
  if (!editions.some((e) => !e.rejected && e.seasonYear !== null && e.seasonYear < firstCurated))
    return editions;
  const byQid = new Map(editions.map((e) => [e.qid, e]));
  const out = editions.filter((e) => !extra.some((s) => s.qid === e.qid && e.rejected));
  for (const s of extra) {
    const found = byQid.get(s.qid);
    if (found && !found.rejected) continue;
    // outro item do Wikidata já traz a mesma temporada aceita: vale a fonte, sem contar o título duas vezes
    if (editions.some((e) => e.qid !== s.qid && !e.rejected && e.seasonYear === s.year)) continue;
    out.push({
      qid: s.qid,
      competitionQid,
      label: s.label,
      winners: [s.winner],
      seasonYear: s.year,
      seasonLabel: s.seasonLabel ?? String(s.year),
      decidedOn: s.decidedOn,
      winnerInParticipants: null,
      source: 'curated',
      sourceRef: s.sourceRef,
      ...(found ? { claimed: found.winners } : {}),
    });
  }
  return out.sort((a, b) => (a.seasonYear ?? 0) - (b.seasonYear ?? 0) || a.qid.localeCompare(b.qid));
}

export type RejectReason =
  'several_winners' | 'no_date' | 'label_year_mismatch' | 'winner_not_participant' | 'core_disagrees';

export interface Edition {
  qid: string;
  competitionQid: string;
  label: string | null;
  winners: string[];
  /** Ano da edição (P585; sem ele, o início P580; sem ele, o fim P582). */
  seasonYear: number | null;
  seasonLabel: string | null;
  /** Fim da edição (P582) ou, só com o ano, 31/12. */
  decidedOn: string | null;
  /** A edição lista participantes (P1923) e o vencedor está entre eles? null = não lista. */
  winnerInParticipants: boolean | null;
  rejected?: { reason: RejectReason; detail?: string };
  /** `curated` quando uma correção de `EDITION_CORRECTIONS` substituiu o vencedor do Wikidata. */
  source: 'wikidata' | 'curated';
  sourceRef?: string;
  /** Vencedor(es) que o Wikidata afirmava, quando corrigido. */
  claimed?: string[];
}

const qidOf = (term: { value: string } | undefined) => term?.value.split('/').pop() ?? null;
const dateOf = (term: { value: string } | undefined) => (term ? term.value.slice(0, 10) : null);
const yearOf = (date: string | null) => (date ? Number(date.slice(0, 4)) : null);

export function editionsQuery(competitionQid: string): string {
  return `SELECT ?ed ?winner ?start ?end ?pit ?label ?hasPart ?inPart WHERE {
  ?ed wdt:P3450 wd:${competitionQid}.
  ?ed p:P1346 ?st. ?st ps:P1346 ?winner; wikibase:rank ?rank.
  FILTER(?rank != wikibase:DeprecatedRank)
  FILTER NOT EXISTS { ?st pq:P642 ?of }
  FILTER NOT EXISTS { ?st pq:P1352 ?pos FILTER(?pos != 1) }
  OPTIONAL { ?ed wdt:P580 ?start }
  OPTIONAL { ?ed wdt:P582 ?end }
  OPTIONAL { ?ed wdt:P585 ?pit }
  OPTIONAL { ?ed rdfs:label ?label FILTER(LANG(?label) = "en") }
  BIND(EXISTS { ?ed wdt:P1923 ?any } AS ?hasPart)
  # o participante pode ser a temporada do clube (Bundesliga 1963–82): vale a que é parte do vencedor
  BIND(EXISTS { ?ed wdt:P1923/(wdt:P361|wdt:P5138)? ?winner } AS ?inPart)
} ORDER BY ?ed ?winner`;
}

/** Linhas do SPARQL → edições (uma por QID), já com as checagens que não dependem do core. */
export function parseEditions(competitionQid: string, rows: readonly SparqlBinding[]): Edition[] {
  const byQid = new Map<
    string,
    {
      label: string | null;
      winners: Set<string>;
      starts: string[];
      ends: string[];
      pits: string[];
      hasPart: boolean;
      notIn: Set<string>;
    }
  >();
  for (const r of rows) {
    const qid = qidOf(r.ed);
    const winner = qidOf(r.winner);
    if (!qid || !winner || !/^Q\d+$/.test(winner)) continue;
    const e = byQid.get(qid) ?? {
      label: r.label?.value ?? null,
      winners: new Set<string>(),
      starts: [],
      ends: [],
      pits: [],
      hasPart: false,
      notIn: new Set<string>(),
    };
    e.winners.add(winner);
    for (const [list, term] of [
      [e.starts, r.start],
      [e.ends, r.end],
      [e.pits, r.pit],
    ] as const) {
      const d = dateOf(term);
      if (d && !list.includes(d)) list.push(d);
    }
    if (r.hasPart?.value === 'true') e.hasPart = true;
    if (r.hasPart?.value === 'true' && r.inPart?.value !== 'true') e.notIn.add(winner);
    byQid.set(qid, e);
  }
  const out: Edition[] = [];
  for (const [qid, e] of byQid) {
    const start = e.starts.length === 1 ? e.starts[0]! : null;
    const end = e.ends.length === 1 ? e.ends[0]! : null;
    const pit = e.pits.length === 1 ? e.pits[0]! : null;
    // início depois do fim é erro de digitação na fonte: vale o fim
    const startYear = start && (!end || start <= end) ? yearOf(start) : null;
    const dateYears = [yearOf(pit), startYear, yearOf(end)].filter((y): y is number => y !== null);
    const range = labelRange(e.label);
    const rangeOk = !!range && range.some((y) => dateYears.includes(y));
    // temporada que cruza o ano ("2020–21"): vale o ano de início, como no core
    const seasonYear = rangeOk ? range[0]! : (dateYears[0] ?? null);
    const decidedOn = end ?? (dateYears.length ? `${Math.max(...dateYears)}-12-31` : null);
    const winners = [...e.winners].sort();
    const edition: Edition = {
      qid,
      competitionQid,
      label: e.label,
      winners,
      seasonYear,
      seasonLabel:
        seasonYear === null
          ? null
          : rangeOk
            ? `${range[0]}–${String(range[1]).slice(-2)}`
            : String(seasonYear),
      decidedOn,
      winnerInParticipants: e.hasPart ? e.notIn.size === 0 : null,
      source: 'wikidata',
    };
    const labelYears = range ?? labelSingleYear(e.label);
    const fix = EDITION_CORRECTIONS[qid];
    if (fix) {
      Object.assign(edition, {
        winners: [fix.winner],
        claimed: winners,
        seasonYear: fix.year,
        seasonLabel: fix.seasonLabel ?? String(fix.year),
        decidedOn: fix.decidedOn ?? (end && yearOf(end) === fix.year ? end : `${fix.year}-12-31`),
        source: 'curated',
        sourceRef: fix.sourceRef,
      });
    } else if (winners.length !== 1)
      edition.rejected = { reason: 'several_winners', detail: winners.join(', ') };
    else if (seasonYear === null || decidedOn === null) edition.rejected = { reason: 'no_date' };
    else if (labelYears && !labelYears.some((y) => dateYears.includes(y)))
      edition.rejected = { reason: 'label_year_mismatch', detail: `${e.label} × ${dateYears.join('/')}` };
    else if (edition.winnerInParticipants === false) edition.rejected = { reason: 'winner_not_participant' };
    out.push(edition);
  }
  return out.sort((a, b) => (a.seasonYear ?? 0) - (b.seasonYear ?? 0) || a.qid.localeCompare(b.qid));
}

/** Temporada que cruza o ano no rótulo: "2020–21 UEFA Champions League" → [2020, 2021]. */
export function labelRange(label: string | null): [number, number] | null {
  const m = label ? /\b(1[89]\d\d|20\d\d)\s*[–/-]\s*(\d{4}|\d{2})\b/.exec(label) : null;
  if (!m) return null;
  const first = Number(m[1]);
  const second = m[2]!.length === 4 ? Number(m[2]) : Math.floor(first / 100) * 100 + Number(m[2]);
  return second === first + 1 || (second === first + 1 - 100 && m[2]!.length === 2)
    ? [first, first + 1]
    : null;
}

/** Ano único no rótulo: "2021 Copa Libertadores" → [2021]. */
export function labelSingleYear(label: string | null): number[] | null {
  const m = label ? /\b(1[89]\d\d|20\d\d)\b/.exec(label) : null;
  return m ? [Number(m[1])] : null;
}

// ─── casamento estrito dos vencedores com os nossos times ────────────────────────────────────────

/** Nome comparável: sem acento, minúsculo, pontuação vira espaço e siglas soltas se juntam ("L.P." → "lp"). */
export function normalizeTeamName(s: string): string {
  const tokens = s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  const out: { text: string; acronym: boolean }[] = [];
  for (const t of tokens) {
    const letter = /^[a-z]$/.test(t);
    const prev = out[out.length - 1];
    if (letter && prev?.acronym) prev.text += t;
    else out.push({ text: t, acronym: letter });
  }
  return out.map((t) => t.text).join(' ');
}

/** Tokens genéricos de nome de clube, ignorados na segunda forma de comparação. */
const GENERIC = new Set([
  'club',
  'clube',
  'fc',
  'cf',
  'sc',
  'ec',
  'ac',
  'ca',
  'cd',
  'de',
  'del',
  'da',
  'do',
  'futbol',
  'football',
  'futebol',
]);

/** Formas comparáveis do nome: inteiro e sem os tokens genéricos (se sobrar algo). */
export function teamNameKeys(s: string): string[] {
  const full = normalizeTeamName(s);
  const core = full
    .split(' ')
    .filter((t) => !GENERIC.has(t))
    .join(' ');
  return [...new Set([full, core].filter(Boolean))];
}

/** Time da base, sem base/feminino/reserva no nome ("Palmeiras U20", "Palmeiras W", "Estudiantes La Plata Res"). */
export function isSeniorMenName(name: string): boolean {
  return !/(\s(W|U\d{2}|II|III|B|Res\.?|Reserves?|Women|Fem\.?|Femenino|Feminino)|\sSub-?\d{2})$/i.test(
    name.trim(),
  );
}

export interface WinnerInfo {
  qid: string;
  names: string[];
  /** Rótulo para exibição: o do Wikidata em pt, senão es, senão en (null se a consulta não trouxe). */
  label?: string | null;
  /** ISO do país (P297, ou P300 para Inglaterra/Escócia...). */
  countries: string[];
}

export interface CoreTeam {
  id: string;
  name: string;
  country: string | null;
}

/** País do core ("GB-ENG") compatível com o ISO do Wikidata ("GB-ENG" ou "GB"). */
export function countryCompatible(core: string | null, iso: readonly string[]): boolean {
  if (!core || !iso.length) return false;
  return iso.some((c) => c === core || core.startsWith(`${c}-`));
}

export type WinnerResolution =
  | { participantId: string; via: 'provider_map' | 'name' }
  | { ambiguous: string[] }
  /**
   * A ligação do `provider_map` não serve: aponta para um time de base/feminino, ou o nome do vencedor bate
   * exatamente com outro time nosso, ou o único time com o nome exato tem outro QID. `suggested` = o time que o
   * nome indica, para `--corrigir-ligacoes`.
   */
  | { conflict: string; mappedTo: string; suggested?: string }
  | { none: true };

export interface MappedTeam {
  id: string;
  name: string;
}

interface TeamIndex {
  /** Nome inteiro normalizado → times. */
  exact: ReadonlyMap<string, CoreTeam[]>;
  /** Nome sem os tokens genéricos → times. */
  loose: ReadonlyMap<string, CoreTeam[]>;
  /** Time → QID que ele já tem no `provider_map`. */
  qidOf: ReadonlyMap<string, string>;
}

/** Times adultos masculinos do mesmo país cujo nome bate com um rótulo/apelido: exato e solto. */
function nameHits(w: WinnerInfo, index: TeamIndex): { exact: CoreTeam[]; loose: CoreTeam[] } {
  const pick = (map: ReadonlyMap<string, CoreTeam[]>, keys: Iterable<string>) => {
    const hits = new Map<string, CoreTeam>();
    for (const k of keys)
      for (const t of map.get(k) ?? [])
        if (isSeniorMenName(t.name) && countryCompatible(t.country, w.countries)) hits.set(t.id, t);
    return [...hits.values()];
  };
  return {
    exact: pick(index.exact, new Set(w.names.map(normalizeTeamName))),
    loose: pick(index.loose, new Set(w.names.flatMap(teamNameKeys))),
  };
}

/**
 * Vencedor → nosso time.
 * - Já ligado em `provider_map`: vale, salvo se o time ligado é de base/feminino ou se o nome do vencedor bate
 *   exatamente (rótulo/apelido inteiro) com outro time nosso — aí é conflito e não conta.
 * - Sem ligação: nome igual a um rótulo/apelido (primeiro o nome inteiro; sem par exato, sem os tokens
 *   genéricos), mesmo país, time adulto masculino sem outro QID, e um só candidato. O par único dos dois lados
 *   é conferido em `resolveWinners`.
 */
export function resolveWinner(
  w: WinnerInfo,
  mapped: ReadonlyMap<string, MappedTeam>,
  index: TeamIndex,
): WinnerResolution {
  const { exact, loose } = nameHits(w, index);
  const best = exact.length ? exact : loose;
  const free = (t: CoreTeam | undefined) => (t && !index.qidOf.has(t.id) ? t.id : undefined);
  const known = mapped.get(w.qid);
  if (known) {
    if (!isSeniorMenName(known.name)) {
      const suggested = best.length === 1 ? free(best[0]) : undefined;
      return {
        conflict: 'ligado a time de base/feminino',
        mappedTo: known.name,
        ...(suggested ? { suggested } : {}),
      };
    }
    if (exact.length === 1 && exact[0]!.id !== known.id) {
      const suggested = free(exact[0]);
      return {
        conflict: `o nome bate com ${exact[0]!.name}`,
        mappedTo: known.name,
        ...(suggested ? { suggested } : {}),
      };
    }
    return { participantId: known.id, via: 'provider_map' };
  }
  if (best.length > 1) return { ambiguous: best.map((t) => t.id) };
  const only = best[0];
  if (!only) return { none: true };
  // o único time com esse nome já tem outro QID: com nome exato, a ligação antiga é suspeita (ex.: o QID das
  // categorias de base no lugar do clube); com nome solto, é outro clube
  const other = index.qidOf.get(only.id);
  if (other)
    return exact.length === 1
      ? { conflict: `o time já tem outro QID (${other})`, mappedTo: '(sem ligação)', suggested: only.id }
      : { none: true };
  return { participantId: only.id, via: 'name' };
}

export function resolveWinners(
  winners: readonly WinnerInfo[],
  mapped: ReadonlyMap<string, MappedTeam>,
  teams: readonly CoreTeam[],
): Map<string, WinnerResolution> {
  const exact = new Map<string, CoreTeam[]>();
  const loose = new Map<string, CoreTeam[]>();
  for (const t of teams) {
    const full = normalizeTeamName(t.name);
    exact.set(full, [...(exact.get(full) ?? []), t]);
    for (const k of teamNameKeys(t.name)) loose.set(k, [...(loose.get(k) ?? []), t]);
  }
  const qidOf = new Map([...mapped.entries()].map(([qid, m]) => [m.id, qid]));
  const index: TeamIndex = { exact, loose, qidOf };
  const out = new Map<string, WinnerResolution>();
  for (const w of winners) out.set(w.qid, resolveWinner(w, mapped, index));
  // um time indicado para dois vencedores diferentes (casamento novo ou correção): nenhum vale
  const byTeam = new Map<string, string[]>();
  for (const [qid, r] of out) {
    const id =
      'participantId' in r && r.via === 'name' ? r.participantId : 'suggested' in r ? r.suggested : undefined;
    if (id) byTeam.set(id, [...(byTeam.get(id) ?? []), qid]);
  }
  for (const qids of byTeam.values())
    if (qids.length > 1) for (const q of qids) out.set(q, { ambiguous: qids });
  return out;
}

export function winnersInfoQuery(qids: readonly string[]): string {
  return `SELECT ?team ?name ?iso WHERE {
  VALUES ?team { ${qids.map((q) => `wd:${q}`).join(' ')} }
  { ?team rdfs:label ?name FILTER(LANG(?name) IN ("en", "es", "pt")) }
  UNION { ?team skos:altLabel ?name FILTER(LANG(?name) IN ("en", "es", "pt")) }
  OPTIONAL { ?team rdfs:label ?labelPt FILTER(LANG(?labelPt) = "pt") }
  OPTIONAL { ?team rdfs:label ?labelEs FILTER(LANG(?labelEs) = "es") }
  OPTIONAL { ?team rdfs:label ?labelEn FILTER(LANG(?labelEn) = "en") }
  OPTIONAL { ?team wdt:P17 ?c. OPTIONAL { ?c wdt:P297 ?iso2 } OPTIONAL { ?c wdt:P300 ?iso3 } BIND(COALESCE(?iso2, ?iso3) AS ?iso) }
}`;
}

export function parseWinnersInfo(rows: readonly SparqlBinding[]): WinnerInfo[] {
  const by = new Map<string, WinnerInfo>();
  for (const r of rows) {
    const qid = qidOf(r.team);
    if (!qid) continue;
    const w = by.get(qid) ?? { qid, names: [], countries: [] };
    if (r.name?.value && !w.names.includes(r.name.value)) w.names.push(r.name.value);
    const label = r.labelPt?.value ?? r.labelEs?.value ?? r.labelEn?.value;
    if (label && !w.label) w.label = label;
    if (r.iso?.value && !w.countries.includes(r.iso.value)) w.countries.push(r.iso.value);
    by.set(qid, w);
  }
  return [...by.values()];
}

// ─── banco ───────────────────────────────────────────────────────────────────────────────────────

export interface CoreChampion {
  /** Campeão pela final no core (null se não dá para afirmar: pênaltis sem `winner`). */
  participantId: string | null;
  /** Data da última partida da final. */
  decidedOn: string;
}

/** Campeões pelas finais encerradas do core, por competição × ano da temporada. */
export async function loadCoreChampions(
  db: Database,
  competitionIds: readonly string[],
): Promise<Map<string, CoreChampion>> {
  if (!competitionIds.length) return new Map();
  const rows = await db.execute<{
    competition_id: string;
    year: number;
    event_id: string;
    day: string;
    participant_id: string;
    goals: number | null;
    winner: boolean | null;
  }>(sql`
    select e.competition_id, se.year, e.id as event_id, e.starts_at::date::text as day, ep.participant_id,
           (ep.result->>'goals')::int as goals, (ep.result->>'winner')::boolean as winner
    from core.event e
    join core.stage s on s.id = e.stage_id and s.kind = 'final'
    join core.season se on se.id = e.season_id
    join core.event_participant ep on ep.event_id = e.id and ep.side in ('home', 'away')
    where e.status = 'finished' and e.competition_id in (${sql.join(
      competitionIds.map((id) => sql`${id}`),
      sql`, `,
    )})
    order by e.starts_at
  `);
  const groups = new Map<string, (typeof rows)[number][]>();
  for (const r of rows) {
    const key = `${r.competition_id}|${r.year}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const out = new Map<string, CoreChampion>();
  for (const [key, list] of groups) {
    const events = [...new Set(list.map((r) => r.event_id))];
    const last = list.filter((r) => r.event_id === events[events.length - 1]);
    const lastWinner = last.find((r) => r.winner === true)?.participant_id ?? null;
    let champion: string | null = null;
    if (events.length === 1) champion = lastWinner;
    else if (events.length === 2) {
      const agg = new Map<string, number>();
      for (const r of list) agg.set(r.participant_id, (agg.get(r.participant_id) ?? 0) + (r.goals ?? 0));
      const sorted = [...agg.entries()].sort((a, b) => b[1] - a[1]);
      champion = sorted.length === 2 && sorted[0]![1] !== sorted[1]![1] ? sorted[0]![0] : lastWinner;
    }
    out.set(key, { participantId: champion, decidedOn: last[0]!.day });
  }
  return out;
}

/** QIDs do Wikidata já ligados a times de futebol: QID → participante. */
export async function loadMappedTeams(db: Database): Promise<Map<string, MappedTeam>> {
  const rows = await db.execute<{ qid: string; id: string; name: string }>(sql`
    select m.provider_id as qid, m.entity_id as id, p.name from core.provider_map m
    join core.participant p on p.id = m.entity_id
    where m.provider = 'wikidata' and m.sport = 'football' and m.entity_type = 'participant'
  `);
  return new Map([...rows].map((r) => [r.qid, { id: r.id, name: r.name }]));
}

/** Clubes de futebol do core nos países pedidos (candidatos ao casamento por nome). */
export async function loadCoreTeams(db: Database, countries: readonly string[]): Promise<CoreTeam[]> {
  if (!countries.length) return [];
  const rows = await db.execute<{ id: string; name: string; country: string | null }>(sql`
    select id, name, country_code as country from core.participant
    where sport = 'football' and kind = 'club' and (${sql.join(
      countries.map((c) => sql`country_code = ${c} or country_code like ${`${c}-%`}`),
      sql` or `,
    )})
  `);
  return [...rows];
}

export async function loadCompetitionIds(
  db: Database,
  slugs: readonly string[],
): Promise<Map<string, string>> {
  if (!slugs.length) return new Map();
  const rows = await db.execute<{ slug: string; id: string }>(sql`
    select slug, id from core.competition where sport = 'football' and slug in (${sql.join(
      slugs.map((s) => sql`${s}`),
      sql`, `,
    )})
  `);
  return new Map([...rows].map((r) => [r.slug, r.id]));
}

export interface TitleRow {
  competitionId: string;
  participantId: string | null;
  seasonYear: number;
  seasonLabel: string;
  decidedOn: string;
  editionQid: string;
  winnerQid: string;
  /** Nome do vencedor no Wikidata (a galeria mostra quando ele não tem time no catálogo). */
  winnerName: string | null;
  competitionQid: string;
  source: 'wikidata' | 'curated';
  sourceRef: string | null;
}

export interface CoverageIssue {
  year: number;
  reason: RejectReason | 'missing_year';
  editionQid?: string;
}

export interface Coverage {
  competitionId: string;
  competitionQid: string;
  firstYear: number | null;
  latestYear: number | null;
  /** Último ano com a lista completa desde o primeiro (null = nenhum). */
  completeThrough: number | null;
  issues: CoverageIssue[];
}

/**
 * Cobertura de uma competição: anos com edição aceita, edições recusadas e anos faltando entre a primeira e a
 * última edição (fora os `noEditionYears`). A lista vale até o ano anterior à primeira lacuna.
 */
export function coverageOf(
  competition: Pick<TitleCompetition, 'qid' | 'noEditionYears'>,
  competitionId: string,
  editions: readonly Edition[],
): Coverage {
  const accepted = editions.filter((e) => !e.rejected && e.seasonYear !== null);
  const years = accepted.map((e) => e.seasonYear!);
  const issues: CoverageIssue[] = [];
  for (const e of editions) {
    if (!e.rejected) continue;
    const year = e.seasonYear ?? null;
    if (year !== null) issues.push({ year, reason: e.rejected.reason, editionQid: e.qid });
  }
  if (!years.length) {
    return {
      competitionId,
      competitionQid: competition.qid,
      firstYear: null,
      latestYear: null,
      completeThrough: null,
      issues,
    };
  }
  const first = Math.min(...years);
  const latest = Math.max(...years);
  const have = new Set(years);
  const skip = new Set(competition.noEditionYears ?? []);
  for (let y = first; y <= latest; y++)
    if (!have.has(y) && !skip.has(y)) issues.push({ year: y, reason: 'missing_year' });
  // edição recusada sem ano conhecido também quebra a lista
  const undated = editions.some((e) => e.rejected && e.seasonYear === null);
  const firstIssue = Math.min(...issues.map((i) => i.year).filter((y) => y >= first), Infinity);
  const completeThrough = undated ? null : firstIssue === Infinity ? latest : firstIssue - 1;
  issues.sort((a, b) => a.year - b.year);
  return {
    competitionId,
    competitionQid: competition.qid,
    firstYear: first,
    latestYear: latest,
    completeThrough: completeThrough !== null && completeThrough >= first ? completeThrough : null,
    issues,
  };
}

export interface SkippedCompetition {
  competitionId: string;
  reason: string;
}

/**
 * Competições que a gravação vai pular (`suspiciousDrop`: consulta sem edições aceitas, ou com menos da metade
 * dos títulos gravados), com o motivo. O `--plan` mostra a mesma lista sem gravar.
 */
export async function titleDropGuard(
  db: Pick<Database, 'execute'>,
  rows: readonly TitleRow[],
  coverage: readonly Coverage[],
): Promise<SkippedCompetition[]> {
  const ids = coverage.map((c) => c.competitionId);
  if (!ids.length) return [];
  const stored = new Map<string, number>();
  for (const r of await db.execute<{ competition_id: string; n: number }>(sql`
    select competition_id, count(*)::int as n from core.competition_title
    where source in ('wikidata', 'curated') and competition_id in (${sql.join(
      ids.map((id) => sql`${id}`),
      sql`, `,
    )})
    group by competition_id
  `))
    stored.set(r.competition_id, Number(r.n));
  const incoming = new Map<string, number>();
  for (const r of rows) incoming.set(r.competitionId, (incoming.get(r.competitionId) ?? 0) + 1);
  return ids.flatMap((id) => {
    const reason = suspiciousDrop(stored.get(id) ?? 0, incoming.get(id) ?? 0);
    return reason ? [{ competitionId: id, reason }] : [];
  });
}

/**
 * Grava (idempotente): as ligações novas QID → time em `core.provider_map` e, por competição, substitui as
 * linhas `source = 'wikidata'`/`curated` pelas desta importação. Competição cuja consulta veio sem edições
 * aceitas, ou com bem menos que o gravado (`suspiciousDrop`), fica como estava (títulos e cobertura) e volta em
 * `skipped` com o motivo; `allowDrop` (`--aceitar-queda`) aceita a troca assim mesmo.
 */
export async function saveTitles(
  db: Database,
  rows: readonly TitleRow[],
  newLinks: ReadonlyMap<string, string>,
  coverage: readonly Coverage[],
  /** QID → time certo, para ligações do `provider_map` que apontavam para outro time (`--corrigir-ligacoes`). */
  relinks: ReadonlyMap<string, string> = new Map(),
  options: { allowDrop?: boolean } = {},
): Promise<{
  titles: number;
  links: number;
  relinked: number;
  skipped: SkippedCompetition[];
  /** Competições cuja lista de campeões ou cobertura mudou (e tiveram o cache purgado). */
  changed: string[];
}> {
  return db.transaction(async (tx) => {
    const skipped = options.allowDrop ? [] : await titleDropGuard(tx, rows, coverage);
    const skippedIds = new Set(skipped.map((s) => s.competitionId));
    const competitionIds = coverage.map((c) => c.competitionId).filter((id) => !skippedIds.has(id));
    const kept = new Set(competitionIds);
    let links = 0;
    let relinked = 0;
    for (const [qid, participantId] of relinks) {
      const res = await tx.execute(sql`
        insert into core.provider_map (entity_type, entity_id, provider, sport, provider_id)
        values ('participant', ${participantId}, 'wikidata', 'football', ${qid})
        on conflict (provider, sport, entity_type, provider_id) do update set entity_id = excluded.entity_id
      `);
      relinked += res.count ?? 0;
    }
    for (const [qid, participantId] of newLinks) {
      const res = await tx.execute(sql`
        insert into core.provider_map (entity_type, entity_id, provider, sport, provider_id)
        values ('participant', ${participantId}, 'wikidata', 'football', ${qid})
        on conflict do nothing
      `);
      links += res.count ?? 0;
    }
    const before = await titleSignatures(tx, competitionIds);
    if (competitionIds.length)
      await tx.execute(sql`
        delete from core.competition_title where source in ('wikidata', 'curated') and competition_id in (${sql.join(
          competitionIds.map((id) => sql`${id}`),
          sql`, `,
        )})
      `);
    for (const r of rows) {
      if (!kept.has(r.competitionId)) continue;
      await tx.execute(sql`
        insert into core.competition_title
          (competition_id, participant_id, season_year, season_label, decided_on, edition_qid, winner_qid,
           winner_name, competition_qid, source, source_ref)
        values (${r.competitionId}, ${r.participantId}, ${r.seasonYear}, ${r.seasonLabel}, ${r.decidedOn}::date,
                ${r.editionQid}, ${r.winnerQid}, ${r.winnerName}, ${r.competitionQid}, ${r.source}, ${r.sourceRef})
        on conflict (competition_id, edition_qid, winner_qid) do nothing
      `);
    }
    for (const c of coverage) {
      if (!kept.has(c.competitionId)) continue;
      await tx.execute(sql`
        insert into core.competition_title_coverage
          (competition_id, competition_qid, first_year, latest_year, complete_through, issues, checked_at)
        values (${c.competitionId}, ${c.competitionQid}, ${c.firstYear}, ${c.latestYear}, ${c.completeThrough},
                ${JSON.stringify(c.issues)}::jsonb, now())
        on conflict (competition_id) do update set
          competition_qid = excluded.competition_qid, first_year = excluded.first_year,
          latest_year = excluded.latest_year, complete_through = excluded.complete_through,
          issues = excluded.issues, checked_at = now()
      `);
    }
    // purga o cache das respostas que leem os títulos (galeria de campeões, `competition:<id>`) só das
    // competições que mudaram; o NOTIFY sai no commit
    const after = await titleSignatures(tx, competitionIds);
    const changed = competitionIds.filter((id) => before.get(id) !== after.get(id));
    for (const id of changed)
      await publishChange(tx, {
        topic: 'catalog',
        entityType: 'competition',
        entityId: id,
        payload: { reason: 'competition_title', tags: ['competition_title'] },
      });
    return {
      titles: rows.filter((r) => kept.has(r.competitionId)).length,
      links,
      relinked,
      skipped,
      changed,
    };
  });
}

/**
 * Assinatura do que a galeria de campeões lê de cada competição (edições, vencedores, time ligado e cobertura),
 * para publicar a mudança só de quem mudou.
 */
async function titleSignatures(
  tx: Pick<Database, 'execute'>,
  competitionIds: readonly string[],
): Promise<Map<string, string>> {
  if (!competitionIds.length) return new Map();
  const ids = sql.join(
    competitionIds.map((id) => sql`${id}`),
    sql`, `,
  );
  const rows = await tx.execute<{ id: string; sig: string }>(sql`
    select c.id::text as id,
           coalesce((select string_agg(concat_ws('|', t.edition_qid, t.winner_qid, t.winner_name, t.participant_id, t.season_year,
                                                 t.season_label, t.decided_on), ';'
                                       order by t.edition_qid, t.winner_qid)
                     from core.competition_title t where t.competition_id = c.id), '')
           || '#' || coalesce((select concat_ws('|', v.first_year, v.complete_through)
                               from core.competition_title_coverage v where v.competition_id = c.id), '') as sig
    from core.competition c where c.id in (${ids})
  `);
  return new Map([...rows].map((r) => [r.id, r.sig]));
}

// ─── orquestração ────────────────────────────────────────────────────────────────────────────────

export interface CompetitionReport {
  competition: TitleCompetition;
  /** Competições nossas encontradas no core. */
  competitionIds: string[];
  editions: Edition[];
  accepted: Edition[];
  /** Anos sem edição aceita entre a primeira e a última (lacunas). */
  gaps: number[];
  latestYear: number | null;
}

/**
 * Busca as edições de todas as competições no Wikidata (uma consulta por QID), por competição da lista: a que
 * filtra o torneio (`edition`) fica só com as edições cujo rótulo casa.
 */
export async function fetchEditions(
  sparql: SparqlClient,
  competitions: readonly TitleCompetition[],
  log: (m: string) => void = () => {},
): Promise<Map<TitleCompetition, Edition[]>> {
  const out = new Map<TitleCompetition, Edition[]>();
  const byQid = new Map<string, Edition[]>();
  for (const c of competitions) {
    let all = byQid.get(c.qid);
    if (!all) {
      const { data } = await sparql.query(`titles-editions-${c.qid}`, editionsQuery(c.qid), {
        competition: c.qid,
      });
      all = supplementEditions(c.qid, parseEditions(c.qid, data.results.bindings));
      byQid.set(c.qid, all);
    }
    // cada competição com as suas cópias: a recusa por divergência com o core é marcada na edição
    const editions = all.filter((e) => !c.edition || c.edition.test(e.label ?? '')).map((e) => ({ ...e }));
    out.set(c, editions);
    log(`${c.label}: ${editions.length} edições com vencedor`);
    // o filtro do torneio (Paraguai): as edições do QID que ficaram de fora, para conferir o rótulo da fonte
    if (c.edition) {
      const left = all.filter((e) => !c.edition!.test(e.label ?? ''));
      if (left.length)
        log(
          `  fora do filtro ${c.edition}: ${left.length} — ` +
            left.map((e) => `${e.label ?? '(sem rótulo)'} (${e.qid})`).join('; '),
        );
    }
  }
  return out;
}

export async function fetchWinnersInfo(sparql: SparqlClient, qids: readonly string[]): Promise<WinnerInfo[]> {
  const unique = [...new Set(qids)].sort();
  const out: WinnerInfo[] = [];
  for (let i = 0; i < unique.length; i += 150) {
    const batch = unique.slice(i, i + 150);
    const { data } = await sparql.query('titles-winners', winnersInfoQuery(batch), {
      first: batch[0]!,
      n: batch.length,
    });
    out.push(...parseWinnersInfo(data.results.bindings));
  }
  return out;
}
