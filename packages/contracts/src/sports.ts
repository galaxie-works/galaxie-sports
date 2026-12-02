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
