import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { list, LocaleQuery, page } from './common.js';
import {
  Delegation,
  GamesDetail,
  GamesEventParams,
  GamesListQuery,
  GamesNocParams,
  GamesParams,
  GamesSummary,
  MedalHistory,
  MedalHistoryQuery,
  MedalsQuery,
  MedalTable,
  MsEventDetail,
  NocToday,
  ScheduleQuery,
  ScheduleUnit,
  TodayQuery,
} from './multisport.js';
import { getOp } from './openapi-ops.js';
import { DriverEditorial } from './driver-profile.js';
import {
  CopyQuery,
  CopySuggestion,
  DerbiesQuery,
  Derby,
  DerbyParams,
  DerbySummary,
  Glossary,
  GlossaryQuery,
  ReviewQuery,
  SemanticTeamParams,
  TeamRivals,
  TeamSemantic,
  UpcomingDerbiesQuery,
  UpcomingDerby,
} from './semantic.js';

const REVIEW_NOTE =
  ' Items below the minimum editorial status (`min_review_status`, never below the server minimum) are ' +
  'not served.';

const withDescription = <T extends object>(op: T, description: string) => ({ ...op, description });

/** Rotas da camada semântica (docs/06 §5) — módulo `semantic`. */
export function semanticPaths(): ZodOpenApiPathsObject {
  return {
    '/v1/derbies': {
      get: withDescription(
        getOp('Derbies', 'Semantic', list(DerbySummary), { query: DerbiesQuery }),
        'Derbies from the semantic database, filterable by country and by team (UUID or slug).' + REVIEW_NOTE,
      ),
    },
    '/v1/derbies/upcoming': {
      get: withDescription(
        getOp('Upcoming derbies', 'Semantic', list(UpcomingDerby), {
          query: UpcomingDerbiesQuery,
        }),
        'Events with a `derby_id` between now and `days` days ahead (default 7), in start order, plus ' +
          'those already started and still in progress (`starting`, `live`, `break`, `suspended`). Empty ' +
          'list when there are no synced events.',
      ),
    },
    '/v1/derbies/{slug}': {
      get: withDescription(
        getOp(
          'Derby with head-to-head record',
          'Semantic',
          Derby,
          { path: DerbyParams, query: ReviewQuery },
          [400, 401, 403, 404, 429],
        ),
        'Head-to-head record (wins, draws, goals, biggest wins, last 5) computed from finished events in ' +
          'our database. Penalties do not change the result. `origin` and `trivia` follow `es-XX → es → ' +
          'original` (`text_locale`).',
      ),
    },
    '/v1/teams/{id}/semantic': {
      get: withDescription(
        getOp(
          'Team identity card',
          'Semantic',
          TeamSemantic,
          { path: SemanticTeamParams, query: ReviewQuery },
          [400, 401, 403, 404, 429],
        ),
        'Nicknames, mascot, fans, chants, stadium, rivals, facts and copy tips for the requested market. ' +
          '`{id}` accepts the participant UUID or the profile slug. Facts, mascot, colors and fans follow ' +
          '`es-XX → es → original`, field by field; `text_locale` says where they came from.' +
          REVIEW_NOTE,
      ),
    },
    '/v1/teams/{id}/rivals': {
      get: withDescription(
        getOp(
          'Team rivals and derbies',
          'Semantic',
          TeamRivals,
          { path: SemanticTeamParams, query: ReviewQuery },
          [400, 401, 403, 404, 429],
        ),
        'Team → rivals/derbies mapping for segmentation (rivals declared by the team and derbies that ' +
          'include it), by intensity.',
      ),
    },
    '/v1/teams/{id}/editorial': {
      get: withDescription(
        getOp(
          'F1 driver editorial profile (bio, style, strengths, defining moments and rivalries, with ' +
            'sources)',
          'Semantic',
          DriverEditorial,
          { path: SemanticTeamParams, query: ReviewQuery },
          [400, 401, 403, 404, 429],
        ),
        'Legends (champions and top 20 in wins or Grands Prix) have the full profile; regulars (Grand ' +
          'Prix winner or 3 or more seasons), the short bio. Each item carries its research source; ' +
          'figures were checked against F1DB before review. The text follows `es-XX → es → pt-BR` ' +
          '(`text_locale`). No profile: 404.' +
          REVIEW_NOTE,
      ),
    },
    '/v1/glossary': {
      get: withDescription(
        getOp('Glossary per market', 'Semantic', Glossary, { query: GlossaryQuery }),
        'Sports terms for the locale (e.g. "secar", "hinchar por", "le voy al", "hacer fuerza"), with ' +
          'the copy_permission usage restriction. With no glossary for the locale, falls back to the ' +
          'language (es-XX → es).' +
          REVIEW_NOTE,
      ),
    },
    '/v1/copy': {
      get: withDescription(
        getOp('Contextual copy', 'Semantic', CopySuggestion, { query: CopyQuery }),
        'Market microcopy chosen according to copy_permission: inferred affinity only gets informative ' +
          'copy; rivalry copy only with a declared rival. `team`/`rival` (UUID or slug) fill the ' +
          'placeholders. No fallback between locales.' +
          REVIEW_NOTE,
      ),
    },
  };
}

const QUALITY_NOTE =
  ' Tables and rankings are returned only with `medal_data_quality` complete or partial; otherwise the ' +
  'response is 200 with `publishable: false`, a localized notice and an empty list.';

/** Rotas do módulo multiesportivo (docs/08 §4) — módulo `multisport`. */
export function multisportPaths(): ZodOpenApiPathsObject {
  const e404 = [400, 401, 403, 404, 429] as (400 | 401 | 403 | 404 | 429)[];
  return {
    '/v1/multisport/games': {
      get: getOp('Games editions', 'Multisport', list(GamesSummary), { query: GamesListQuery }),
    },
    '/v1/multisport/games/{slug}': {
      get: getOp(
        'Games edition and linked team tournaments',
        'Multisport',
        GamesDetail,
        { path: GamesParams, query: LocaleQuery },
        e404,
      ),
    },
    '/v1/multisport/games/{slug}/medals': {
      get: withDescription(
        getOp('Medal table', 'Multisport', MedalTable, { path: GamesParams, query: MedalsQuery }, e404),
        'Table derived from the medal table (excluding revoked medals), by gold or by total.' + QUALITY_NOTE,
      ),
    },
    '/v1/multisport/games/{slug}/schedule': {
      get: withDescription(
        getOp(
          'Schedule by day/sport/country',
          'Multisport',
          page(ScheduleUnit),
          { path: GamesParams, query: ScheduleQuery },
          e404,
        ),
        'Units (sessions/heats/matches) of the edition. Empty until the official schedule is loaded.',
      ),
    },
    '/v1/multisport/games/{slug}/events/{id}': {
      get: getOp(
        'Event: phases, units, results and medals',
        'Multisport',
        MsEventDetail,
        { path: GamesEventParams, query: LocaleQuery },
        e404,
      ),
    },
    '/v1/multisport/games/{slug}/nocs/{noc}/athletes': {
      get: getOp('Delegation', 'Multisport', Delegation, { path: GamesNocParams, query: LocaleQuery }, e404),
    },
    '/v1/multisport/games/{slug}/today/{noc}': {
      get: withDescription(
        getOp(
          'Country day view ("Brasil hoje" / "Argentina hoy")',
          'Multisport',
          NocToday,
          { path: GamesNocParams, query: TodayQuery },
          e404,
        ),
        "The NOC's units and medals on the day." + QUALITY_NOTE,
      ),
    },
    '/v1/multisport/history/medals': {
      get: withDescription(
        getOp('Medal history by country', 'Multisport', MedalHistory, { query: MedalHistoryQuery }),
        'Medals per edition for one or more NOCs.' + QUALITY_NOTE + ' Omitted editions come in `withheld`.',
      ),
    },
  };
}
