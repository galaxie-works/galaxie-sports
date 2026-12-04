import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { list, LocaleQuery, page } from './common.js';
import {
  EqAthleteDetail,
  EqAthleteSummary,
  EqAthletesQuery,
  EqChampionship,
  EqChampionshipParams,
  EqCompetitionDetail,
  EqCompetitionSummary,
  EqCompetitionsQuery,
  EqHorseDetail,
  EqHorseSummary,
  EqHorsesQuery,
  EqIdParams,
  EqOverview,
  EqRankingObservation,
  EqResult,
  EqResultsQuery,
} from './equestrian.js';
import { getOp } from './openapi-ops.js';

const withDescription = <T extends object>(op: T, description: string) => ({ ...op, description });
const TAG = 'Equestrian';
const e404 = [400, 401, 403, 404, 429] as (400 | 401 | 403 | 404 | 429)[];
const RULES =
  ' Overall results and rounds are separate records; `null` means "not published" (never zero); each row ' +
  'carries `source`. Not yet commercially available while licensing is in progress (`notice`).';

/** Hipismo (docs/13-hipismo.md §5) — módulo `core_data`. */
export function equestrianPaths(): ZodOpenApiPathsObject {
  return {
    '/v1/equestrian/overview': {
      get: withDescription(
        getOp('Equestrian summary: coverage, highlights and recent competitions', TAG, EqOverview, {
          query: LocaleQuery,
        }),
        'Coverage by country and type of history, Latin American highlights, recent competitions and ' +
          'championships with documented rounds.' +
          RULES,
      ),
    },
    '/v1/equestrian/athletes': {
      get: withDescription(
        getOp('Riders', TAG, page(EqAthleteSummary), { query: EqAthletesQuery }),
        'Search by name or FEI ID, filter by country (current representation) and by history coverage.' +
          RULES,
      ),
    },
    '/v1/equestrian/athletes/{id}': {
      get: getOp(
        'Athlete profile, horses, rankings and coverage',
        TAG,
        EqAthleteDetail,
        { path: EqIdParams, query: LocaleQuery },
        e404,
      ),
    },
    '/v1/equestrian/horses': {
      get: getOp('Horses', TAG, page(EqHorseSummary), { query: EqHorsesQuery }),
    },
    '/v1/equestrian/horses/{id}': {
      get: getOp(
        'Horse record, owners and riders',
        TAG,
        EqHorseDetail,
        { path: EqIdParams, query: LocaleQuery },
        e404,
      ),
    },
    '/v1/equestrian/results': {
      get: withDescription(
        getOp('Results history (overall results)', TAG, page(EqResult), {
          query: EqResultsQuery,
        }),
        'Filters by athlete, horse, competition, country of the combination or of the show, period, ' +
          'level and status. Ordered from most recent to oldest.' +
          RULES,
      ),
    },
    '/v1/equestrian/competitions': {
      get: getOp('Competitions', TAG, page(EqCompetitionSummary), { query: EqCompetitionsQuery }),
    },
    '/v1/equestrian/competitions/{id}': {
      get: withDescription(
        getOp(
          'Competition and results',
          TAG,
          EqCompetitionDetail,
          { path: EqIdParams, query: LocaleQuery },
          e404,
        ),
        'Competition results. When the full list has not been read, only the combinations in the ' +
          'database appear and `completeness.all_entries_observed` is false.',
      ),
    },
    '/v1/equestrian/championships/{key}': {
      get: withDescription(
        getOp(
          'Documented rounds and teams of a championship',
          TAG,
          EqChampionship,
          {
            path: EqChampionshipParams,
            query: LocaleQuery,
          },
          e404,
        ),
        'Rounds/legs observed in official documents (e.g. athens_2004_jumping, jerez_2002_jumping), ' +
          'teams and discrepancies between sources.',
      ),
    },
    '/v1/equestrian/rankings': {
      get: withDescription(
        getOp('Positions observed in rankings', TAG, list(EqRankingObservation), { query: LocaleQuery }),
        'Point-in-time observations (no edition is inferred when the source does not show it); this is ' +
          'not the full ranking.',
      ),
    },
  };
}
