/**
 * Os 12 esportes da api-sports, numa lista só (#1450). Os slugs são os prefixos do fornecedor (docs/05 §2) e os de
 * `core.sport`; a ordem é a das bases da api-sports (apisports-client/hosts) e do compose (`APISPORTS_PLAN_<ESPORTE>`).
 *
 * Cada esporte tem o seu `config/competitions/<slug>.yaml` e uma linha em `navigation.sports` de
 * config/geo/confederations.yaml (nome localizado e ordem do menu). Os testes deste pacote e do packages/geo reprovam
 * se a lista e a config divergirem. Esporte novo: entra aqui, ganha o yaml e a linha de navegação.
 *
 * Arquivo sem dependência (nem zod): o runtime-config, que roda no navegador, importa por `@galaxie/contracts/sports`.
 */
export const SPORTS = [
  'football',
  'afl',
  'baseball',
  'basketball',
  'formula-1',
  'handball',
  'hockey',
  'mma',
  'nba',
  'american-football',
  'rugby',
  'volleyball',
] as const;
export type SportSlug = (typeof SPORTS)[number];

/** O futebol tem pipeline próprio (API v3); os outros 11 dividem o catálogo, a normalização e a agenda diária. */
export type OtherSportSlug = Exclude<SportSlug, 'football'>;
export const OTHER_SPORTS: readonly OtherSportSlug[] = SPORTS.filter(
  (s): s is OtherSportSlug => s !== 'football',
);

export function isSport(value: string): value is SportSlug {
  return (SPORTS as readonly string[]).includes(value);
}

export function isOtherSport(value: string): value is OtherSportSlug {
  return value !== 'football' && isSport(value);
}

/**
 * Dados que só alguns esportes têm (#1452). A fonte é o campo `capabilities` de cada config/competitions/<esporte>.yaml;
 * esta cópia existe porque os pacotes de base (db, rules) e a API não leem yaml no caminho da requisição. O teste do
 * ingestor (competitions-config.test.ts) reprova se as duas divergirem.
 *
 * - `rules`: regulamento do campeonato (packages/rules) e o "o que está em jogo";
 * - `sidelined`: desfalques (lesões e suspensões);
 * - `fixture_detail`: detalhe da partida guardado no core (escalações, eventos, estatísticas) e o espelho reconstruído;
 * - `people`: técnicos, elencos por temporada e transferências;
 * - `titles`: títulos dos times (Wikidata);
 * - `match_statistics`: estatística por jogo do time ou do jogador (`/stats`);
 * - `lineups`: titulares e banco (`/lineups`);
 * - `match_events`: lances do jogo (`/timeline`).
 *
 * `fixture_detail` é o formato do futebol (`core.football_fixture`). Nos outros esportes as três últimas vêm de
 * `core.sport_event_detail` (#2704), e só entram onde o fornecedor tem o dado. Ligar em outro esporte é mudar o yaml
 * e esta cópia, e escrever o leitor do dado daquele esporte. A capacidade diz que sabemos ler, não que foi coletado.
 */
export const SPORT_CAPABILITIES = [
  'rules',
  'sidelined',
  'fixture_detail',
  'people',
  'titles',
  'match_statistics',
  'lineups',
  'match_events',
] as const;
export type SportCapability = (typeof SPORT_CAPABILITIES)[number];

export const SPORT_CAPABILITIES_BY_SPORT: Readonly<Record<SportSlug, readonly SportCapability[]>> = {
  football: SPORT_CAPABILITIES,
  afl: ['match_statistics', 'match_events'],
  baseball: [],
  basketball: ['match_statistics', 'lineups'],
  'formula-1': [],
  handball: [],
  hockey: ['match_events'],
  mma: ['match_statistics'],
  nba: ['match_statistics', 'lineups'],
  'american-football': ['sidelined', 'match_statistics', 'match_events'],
  rugby: [],
  volleyball: [],
};

/** O esporte tem o dado? Esporte fora da lista não tem nenhum. */
export function sportHas(sport: string, capability: SportCapability): boolean {
  return isSport(sport) && SPORT_CAPABILITIES_BY_SPORT[sport].includes(capability);
}

/**
 * Desempate quando o mesmo slug de competição existe em mais de um esporte: vale o primeiro da lista única (o futebol
 * primeiro). Posição de 1 a 12; esporte fora da lista vai para o fim.
 */
export function sportPreference(sport: string): number {
  const i = (SPORTS as readonly string[]).indexOf(sport);
  return i < 0 ? SPORTS.length + 1 : i + 1;
}
