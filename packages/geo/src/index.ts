export { AUDIENCE_FULL_UNTIL, audienceFor, MarketAudience, type AudienceEntry } from './audience.js';
export {
  COMPETITION_SCOPES,
  GLOBAL_CONFEDERATION,
  INTERNATIONAL_SCOPES,
  MAX_AUDIENCE,
  type CompetitionScope,
  type I18nName,
  type InternationalScope,
} from './schema.js';
export {
  DEFAULT_MAIN_SPORT,
  defaultGeoDir,
  GeoConfig,
  GeoConfigError,
  loadGeoConfig,
  parseGeoConfig,
  type GeoConfederation,
  type GeoCountry,
  type ScopeEntry,
} from './config.js';
export {
  COUNTRIES_WITH_FACTS,
  countryCurrency,
  countryFacts,
  referenceTimeZone,
  singleTimeZone,
  type CountryFacts,
} from './country.js';
export {
  competitionName,
  countryLanguage,
  countryLocale,
  DEFAULT_PORTUGUESE_LOCALE,
  DEFAULT_SPANISH_LOCALE,
  iberianLanguage,
  isNationalCompetition,
  SPANISH_VOICE_COUNTRIES,
  type LabelLanguage,
} from './language.js';
export {
  compareCompetitions,
  groupCompetitions,
  type GroupableCompetition,
  type ScopeGroup,
  type SportGroups,
} from './grouping.js';
export {
  FAN_COUNTRIES,
  FEATURED_COUNTRIES,
  MARKET_CODES,
  PACKAGE_MARKETS,
  type FanCountryCode,
  type MarketCode,
} from './markets.js';
