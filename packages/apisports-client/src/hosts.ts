import { SPORTS, type SportSlug } from '@galaxie/contracts/sports';

/** Bases das 12 APIs da api-sports (uma por esporte da lista única). Uma chave do dashboard vale para todas; a cota é separada por API. */
export const API_HOSTS = {
  football: { base: 'https://v3.football.api-sports.io', version: 'v3' },
  afl: { base: 'https://v1.afl.api-sports.io', version: 'v1' },
  baseball: { base: 'https://v1.baseball.api-sports.io', version: 'v1' },
  basketball: { base: 'https://v1.basketball.api-sports.io', version: 'v1' },
  'formula-1': { base: 'https://v1.formula-1.api-sports.io', version: 'v1' },
  handball: { base: 'https://v1.handball.api-sports.io', version: 'v1' },
  hockey: { base: 'https://v1.hockey.api-sports.io', version: 'v1' },
  mma: { base: 'https://v1.mma.api-sports.io', version: 'v1' },
  nba: { base: 'https://v2.nba.api-sports.io', version: 'v2' },
  'american-football': { base: 'https://v1.american-football.api-sports.io', version: 'v1' },
  rugby: { base: 'https://v1.rugby.api-sports.io', version: 'v1' },
  volleyball: { base: 'https://v1.volleyball.api-sports.io', version: 'v1' },
} as const satisfies Record<SportSlug, { base: string; version: string }>;

export type ApiSport = keyof typeof API_HOSTS;

export const API_SPORTS: readonly ApiSport[] = SPORTS;

/** Cabeçalho em que a api-sports recebe a chave. */
export const API_KEY_HEADER = 'x-apisports-key';

/**
 * `GET /status` da API de futebol: não consome cota. O painel usa para o "Testar antes de salvar" da chave (#1087) sem
 * escrever o host fora deste pacote (regra so-o-apisports-client-fala-com-a-api-sports).
 */
export const API_STATUS_URL = `${API_HOSTS.football.base}/status`;
