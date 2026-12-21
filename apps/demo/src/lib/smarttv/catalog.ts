/**
 * Catálogo da tela Campeonatos, na ordem de relevância do país escolhido nos Ajustes: a audiência de cada competição no
 * país (config/geo/market-audience.yaml, a mesma da relevância dos jogos), o tier e se a competição é do próprio país.
 * Módulo puro.
 */

/** Pontos de audiência no país, por "esporte|slug". */
export type Audience = Readonly<Record<string, number>>;

export interface CatalogCompetition {
  id: string;
  slug: string;
  sport: string;
  name: string;
  logo: string | null;
  tier?: number | undefined;
  country: { code: string; name: string } | null;
}

export interface CatalogCountry {
  code: string;
  name: string;
  flag: string | null;
  confederation: { code: string };
}

/** Os mesmos pesos da relevância dos jogos (docs/06 §3.2). */
const TIER_POINTS: Record<number, number> = { 1: 40, 2: 25 };
const HOME_POINTS = 5;

/** O código do país pertence ao mercado? (GB cobre GB-ENG, GB-SCT…) */
const inMarket = (code: string | null | undefined, market: string) =>
  code === market || Boolean(code?.startsWith(`${market}-`));

/** Países de verdade (BR, GB-ENG); a API usa WORLD e EUROPE nas competições internacionais. */
export const isCountry = (code: string) => /^[A-Z]{2}(-[A-Z]{3})?$/.test(code);

const audienceOf = (c: CatalogCompetition, audience: Audience) => audience[`${c.sport}|${c.slug}`] ?? 0;

/** Nota da competição no país. */
export function competitionScore(c: CatalogCompetition, market: string, audience: Audience): number {
  return (
    audienceOf(c, audience) +
    (TIER_POINTS[c.tier ?? 3] ?? 0) +
    (inMarket(c.country?.code, market) ? HOME_POINTS : 0)
  );
}

/** Mais relevantes no país primeiro; empate fica com quem tem jogo até amanhã, depois a ordem recebida. */
export function rankCompetitions<T extends CatalogCompetition>(
  list: readonly T[],
  market: string,
  audience: Audience,
  games: (id: string) => number,
): T[] {
  return list
    .map((c, i) => ({ c, i, score: competitionScore(c, market, audience), soon: Math.min(1, games(c.id)) }))
    .sort((a, b) => b.score - a.score || b.soon - a.soon || a.i - b.i)
    .map((x) => x.c);
}

/** Esportes na ordem da competição mais vista de cada um no país; empate fica com a ordem do menu da API. */
export function rankSports<T extends { slug: string }>(sports: readonly T[], audience: Audience): T[] {
  const best = (slug: string) =>
    Math.max(0, ...Object.entries(audience).map(([k, n]) => (k.startsWith(`${slug}|`) ? n : 0)));
  return sports
    .map((s, i) => ({ s, i, score: best(s.slug) }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((x) => x.s);
}

/**
 * Países do filtro: o próprio país, os das competições mais vistas nele, os da mesma confederação e os demais, na ordem
 * da API (peso da liga principal).
 */
export function rankCountries<T extends CatalogCountry>(
  countries: readonly T[],
  competitions: readonly CatalogCompetition[],
  market: string,
  audience: Audience,
): T[] {
  const best = new Map<string, number>();
  for (const c of competitions)
    if (c.country) best.set(c.country.code, Math.max(best.get(c.country.code) ?? 0, audienceOf(c, audience)));
  const home = countries.find((c) => inMarket(c.code, market))?.confederation.code;
  const rank = (c: T) => [
    inMarket(c.code, market) ? 1 : 0,
    best.get(c.code) ?? 0,
    c.confederation.code === home ? 1 : 0,
  ];
  return countries
    .map((c, i) => ({ c, i, r: rank(c) }))
    .sort((a, b) => b.r[0]! - a.r[0]! || b.r[1]! - a.r[1]! || b.r[2]! - a.r[2]! || a.i - b.i)
    .map((x) => x.c);
}
