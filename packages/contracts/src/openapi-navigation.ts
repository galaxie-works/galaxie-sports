import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { LocaleQuery } from './common.js';
import {
  EXPLORE_WINDOW_DAYS,
  ExploreAgenda,
  ExploreAgendaQuery,
  ExploreSummary,
  ExploreSummaryQuery,
} from './explore.js';
import {
  CountryCompetitions,
  CountryCompetitionsQuery,
  CountryDetail,
  CountryParams,
  Navigation,
} from './navigation.js';
import { getOp } from './openapi-ops.js';

const withDescription = <T extends object>(op: T, description: string) => ({ ...op, description });

/** Navegação por país e menu de esportes (docs/05 §3.1.1) — módulo `core_data`. */
export function navigationPaths(): ZodOpenApiPathsObject {
  return {
    '/v1/navigation': {
      get: withDescription(
        getOp('Navigation menu: sports and countries', 'Catalog', Navigation, { query: LocaleQuery }),
        'Side menu model in a single call: the 12 sports (competitions, events and `has_data`) and the ' +
          'navigation countries with flag and confederation.',
      ),
    },
    '/v1/explore/summary': {
      get: withDescription(
        getOp('Home summary: sports and countries with counters', 'Catalog', ExploreSummary, {
          query: ExploreSummaryQuery,
        }),
        'Everything the home page needs in a single call, with no N+1: per sport, catalog competitions, ' +
          `participants, matches in the next ${EXPLORE_WINDOW_DAYS} days, live now and the 4 featured ` +
          'competitions; per country (the navigation countries, grouped by confederation), domestic ' +
          'competitions, main league, the 5 most important clubs, matches and live (competition of the country ' +
          'or participant from the country, as in `/v1/events?country=`) and the next match with the highest ' +
          "relevance in the country's market. Cached for 60 s.",
      ),
    },
    '/v1/explore/agenda': {
      get: withDescription(
        getOp('Upcoming schedule: the matches the summary counts', 'Catalog', ExploreAgenda, {
          query: ExploreAgendaQuery,
        }),
        `Matches in the next ${EXPLORE_WINDOW_DAYS} days, with the same query and rules as the summary ` +
          '(`/v1/explore/summary`): without filters, `total` is the sum of `upcoming` across sports, and `country` ' +
          "counts like the country's `upcoming`. Includes the count per day in the `tz` time zone, counts for the " +
          'filters (sport, country and competition), highlights by relevance in the market and the matches of one ' +
          'day, by time. Cached for 60 s.',
      ),
    },
    '/v1/countries/{code}': {
      get: getOp(
        'Country with confederation and flag',
        'Catalog',
        CountryDetail,
        { path: CountryParams, query: LocaleQuery },
        [400, 401, 403, 404, 429],
      ),
    },
    '/v1/countries/{code}/competitions': {
      get: withDescription(
        getOp(
          "A country's competitions by sport and scope",
          'Catalog',
          CountryCompetitions,
          { path: CountryParams, query: CountryCompetitionsQuery },
          [400, 401, 403, 404, 429],
        ),
        'By sport (football first), in groups: domestic (leagues, cups, state championships), ' +
          'continental club cups, national teams and club world cups. A country appears in an ' +
          'international competition when it is a member of a participating confederation (Libertadores ' +
          'and Sudamericana for the ten CONMEBOL countries) or is listed as a participant. Order: tier, ' +
          'editorial position and name.',
      ),
    },
  };
}
