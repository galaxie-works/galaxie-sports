/**
 * Listas de país de config/geo que o navegador precisa (a demo não lê yaml no cliente). Este arquivo não importa
 * nada (roda no navegador pelo subcaminho `@galaxie/geo/markets`) e é espelho do yaml: o teste do pacote cobra
 * cada lista igual à de `loadGeoConfig()`. Mudou o yaml, mude aqui.
 */

/** Mercados ativos (`markets`): relevância por país, mercados do Builder e da landing. */
export const MARKET_CODES = [
  'BR',
  'AR',
  'UY',
  'CL',
  'CO',
  'PY',
  'PE',
  'EC',
  'BO',
  'VE',
  'MX',
  'US',
  'CA',
] as const;
export type MarketCode = (typeof MARKET_CODES)[number];

/** Países em destaque na home do Explorar (`featured_countries`). */
export const FEATURED_COUNTRIES: readonly string[] = ['BR', 'AR'];

/** Mercados com tabela própria de pacotes da Cosmos (`package_markets`); o primeiro é o padrão. */
export const PACKAGE_MARKETS: readonly string[] = ['BR', 'US', 'CA'];

/** Países do perfil do torcedor: os mercados e os de `fan_extra_countries`. */
export const FAN_COUNTRIES = [...MARKET_CODES, 'PT', 'ES', 'IT', 'DE', 'FR', 'GB'] as const;
export type FanCountryCode = (typeof FAN_COUNTRIES)[number];
