import * as z from 'zod';
import {
  createDocument,
  type ZodOpenApiObject,
  type ZodOpenApiOperationObject,
  type ZodOpenApiPathsObject,
} from 'zod-openapi';
import {
  Competition,
  CompetitionParams,
  CompetitionsQuery,
  CompetitionSummary,
  Country,
  IdParams,
  Sport,
  Standings,
  StandingsParams,
  Venue,
} from './catalog.js';
import { accountPaths } from './account.js';
import { fanPaths } from './fans.js';
import { presencePaths } from './presence.js';
import { gamePaths } from './game.js';
import { moderationPaths } from './moderation.js';
import { chatPaths } from './chat.js';
import { communityPaths } from './communities.js';
import { communityFeedPaths } from './community-feed.js';
import { communityPollPaths } from './community-polls.js';
import { communityTriviaPaths } from './community-trivia.js';
import { ChampionsParams, ChampionsQuery, CompetitionChampions } from './champions.js';
import { ChannelGuide, ChannelGuideParams, ChannelGuideQuery } from './channel-guide.js';
import { channelListPaths } from './channel-list.js';
import { LocaleQuery, list, page } from './common.js';
import { webhookPaths } from './webhook-topics-openapi.js';
import { CompetitionContext, ContextParams, ContextQuery } from './context.js';
import { Bracket, BracketParams } from './bracket.js';
import {
  Event,
  EventLineups,
  EventParams,
  EventQuery,
  EventsQuery,
  EventStats,
  EventTimeline,
  H2hQuery,
  EventFightCard,
  HeadToHead,
  LiveEventsQuery,
  TeamSummary,
} from './events.js';
import { EventContext, EventContextQuery } from './event-context.js';
import { MIRROR_SOURCES, MirrorEnvelope, MirrorParams } from './mirror.js';
import {
  Broadcaster,
  BroadcasterParams,
  BroadcastersQuery,
  Platform,
  PlatformLineup,
  PlatformParams,
  PlatformsQuery,
  WhereToWatch,
  WhereToWatchParams,
  WhereToWatchQuery,
} from './where-to-watch.js';
import { RaceCareer, RaceLegends, RaceLegendsQuery, TeamPhotos, TeamPhotosQuery } from './racing.js';
import { DriverTraits } from './driver-profile.js';
import { CompetitionLeaders, LeadersQuery } from './leaders.js';
import { TeamStatistics, TeamStatisticsQuery } from './team-statistics.js';
import { EventOdds, EventPredictions, OddsQuery } from './markets.js';
import { RealtimeChange, StreamQuery, StreamToken } from './realtime.js';
import { RelatedContent, RelatedQuery, relatedPaths } from './related.js';
import { SearchQuery, SearchResponse } from './search.js';
import { multisportPaths, semanticPaths } from './openapi-semantic.js';
import { errorResponses } from './openapi-ops.js';
import { navigationPaths } from './openapi-navigation.js';
import { equestrianPaths } from './openapi-equestrian.js';
import { sidelinedPaths } from './sidelined.js';
import { shopPaths } from './shop.js';
import { transferPaths } from './openapi-transfers.js';
import {
  Person,
  PersonOverview,
  PersonOverviewQuery,
  Squad,
  SquadQuery,
  Team,
  TeamEventsQuery,
  TeamOverview,
  TeamOverviewQuery,
  TeamParams,
  TeamsQuery,
} from './teams.js';

const okHeaders = z.object({
  etag: z.string().meta({ description: 'Validator for If-None-Match (304).' }),
  'cache-control': z.string().meta({ description: 'TTL per resource type.' }),
  'x-ratelimit-limit': z.string().meta({ description: 'Requests per window (per route).' }),
  'x-ratelimit-remaining': z.string(),
  'x-ratelimit-reset': z.string().meta({ description: 'Seconds until the window resets.' }),
  'x-galaxie-quota-limit': z
    .string()
    .optional()
    .meta({ description: "Your plan's daily production quota (absent = no quota or test key)." }),
  'x-galaxie-quota-remaining': z
    .string()
    .optional()
    .meta({ description: 'Requests remaining in the UTC day.' }),
  'x-galaxie-quota-warning': z
    .string()
    .optional()
    .meta({ description: 'Present from 80% of the quota: how much has been used (e.g. `85%`).' }),
});

const acceptLanguage = z.object({
  'accept-language': z.string().optional().meta({ description: 'Used when `?locale` is not provided.' }),
});

function getOp(
  summary: string,
  tag: string,
  schema: z.ZodType,
  params: Pick<ZodOpenApiOperationObject, 'requestParams'>['requestParams'],
  errors: (400 | 401 | 403 | 404 | 429 | 503)[] = [400, 401, 403, 429],
): ZodOpenApiOperationObject {
  return {
    summary,
    tags: [tag],
    requestParams: { ...params, header: acceptLanguage },
    responses: {
      '200': { description: 'OK', headers: okHeaders, content: { 'application/json': { schema } } },
      '304': { description: 'Not modified (If-None-Match)' },
      ...errorResponses(...errors),
    },
  };
}

/** Rotas `/v1` que só aceitam a chave secreta: conta do tenant e SSE (`assertPublishableRoute` na API). */
const SECRET_KEY_ONLY = ['/v1/account', '/v1/stream'];
/** Leitura de `/v1`: chave secreta ou, no navegador, a publicável (docs/05 §1.3). */
const READ_SECURITY = [{ galaxieKey: [] }, { galaxiePublishableKey: [] }];

/** Declara a chave publicável como alternativa nas operações GET/HEAD de `/v1` que a API aceita com ela. */
function withPublishableKey(paths: ZodOpenApiPathsObject): ZodOpenApiPathsObject {
  return Object.fromEntries(
    Object.entries(paths).map(([path, item]) => {
      const secretOnly =
        !path.startsWith('/v1/') || SECRET_KEY_ONLY.some((p) => path === p || path.startsWith(`${p}/`));
      if (secretOnly) return [path, item];
      const next = { ...item };
      for (const method of ['get', 'head'] as const) {
        const op = next[method];
        if (op && !op.security) next[method] = { ...op, security: READ_SECURITY };
      }
      return [path, next];
    }),
  );
}

export interface OpenApiOptions {
  /** URL base anunciada em `servers` (ex.: http://localhost:8080). */
  serverUrl?: string;
  version?: string;
}

/** Documento OpenAPI 3.1 da API pública, gerado a partir dos schemas Zod deste pacote. */
/**
 * Vídeos relacionados fora da documentação até decisão do dono: as rotas seguem no ar, só não são publicadas
 * no /openapi.json nem na referência.
 */
const HIDDEN_PATHS = ['/v1/events/{id}/related', '/v1/related/playback-errors'];
const HIDDEN_TAG = 'Related content';
const HIDDEN_ENUM_VALUES = new Set(['event.related_content_changed', 'related_content']);

function withoutHiddenEnumValues(node: unknown): void {
  if (Array.isArray(node)) {
    node.forEach(withoutHiddenEnumValues);
    return;
  }
  if (!node || typeof node !== 'object') return;
  const obj = node as Record<string, unknown>;
  if (Array.isArray(obj.enum)) obj.enum = obj.enum.filter((v) => !HIDDEN_ENUM_VALUES.has(String(v)));
  Object.values(obj).forEach(withoutHiddenEnumValues);
}

export function buildOpenApiDocument(options: OpenApiOptions = {}): ReturnType<typeof createDocument> {
  const doc: ZodOpenApiObject = {
    openapi: '3.1.0',
    info: {
      title: 'Galaxie Sports API',
      version: options.version ?? '0.1.0',
      description:
        'Sports data API for Latin America: a compatibility mirror (`/mirror`) and the canonical API ' +
        '(`/v1`). Authenticate with the `x-galaxie-key` header. Errors follow RFC 9457. Browser widgets ' +
        'use the publishable key (`x-galaxie-publishable-key`): GET on `/v1` only, only from the origins ' +
        'registered on the key, and with its own rate limit.\n\n**Sources and attribution.** Formula 1 ' +
        'history (seasons, Grands Prix, sessions, results, grid, pit stops and championships since ' +
        '1950): [F1DB](https://github.com/f1db/f1db), licensed under [CC BY ' +
        '4.0](https://creativecommons.org/licenses/by/4.0/); the data has been adapted to the Galaxie ' +
        'model (normalization, matching with other sources, and estimated times before 2024). When ' +
        'redistributing this data, keep this credit.',
    },
    ...(options.serverUrl ? { servers: [{ url: options.serverUrl }] } : {}),
    security: [{ galaxieKey: [] }],
    tags: [
      { name: 'Catalog', description: 'Sports, countries, competitions, standings and venues.' },
      {
        name: 'Events',
        description: 'Schedule, live, detail, timeline, lineups, statistics.',
      },
      { name: 'Teams and people', description: 'Teams, squads and people.' },
      {
        name: 'Search',
        description: 'Global search across teams, competitions, matches, people, stadiums and countries.',
      },
      { name: 'Mirror', description: 'Compatibility mirror of a widely used sports data API format.' },
      { name: 'Where to watch', description: 'Broadcast options per event × country.' },
      {
        name: 'Related content',
        description: 'Direct video links per event, classified by type and format.',
      },
      { name: 'Real time', description: 'SSE and signed webhooks.' },
      { name: 'Account', description: 'Account self-service: keys and usage.' },
      {
        name: 'Fan',
        description:
          'Fan identity in the engagement modules: short-lived token issued by your server, Profile and ' +
          'deletion.',
      },
      {
        name: 'Live chat',
        description:
          'Match room: one room per match and per client. Reading does not require login; only 18plus ' +
          'fans can write, with the fan token.',
      },
      {
        name: 'Communities',
        description:
          'Your private social network for fans: one Community per sport, competition, team or athlete, ' +
          'created by the scope you enable. Everything uses the fan token; non-members only see the ' +
          'showcase.',
      },
      {
        name: 'Gamification',
        description:
          'Individual Predictions and a single Ranking per client and country, with the fan token. ' +
          'Predicting is always free and never depends on a purchase; nothing is left to chance.',
      },
      {
        name: 'Equestrian',
        description:
          'Athletes, horses, competitions, results, documented rounds and observed rankings. ' +
          'Not yet commercially available: licensing with the FEI and the national federations is in progress.',
      },
    ],
    webhooks: webhookPaths(),
    paths: withPublishableKey({
      ...semanticPaths(),
      ...multisportPaths(),
      ...navigationPaths(),
      ...equestrianPaths(),
      ...sidelinedPaths(),
      ...shopPaths(),
      ...transferPaths(),
      '/v1/sports': {
        get: getOp('Available sports and coverage', 'Catalog', list(Sport), { query: LocaleQuery }),
      },
      '/v1/countries': { get: getOp('Countries', 'Catalog', list(Country), { query: LocaleQuery }) },
      '/v1/search': {
        get: {
          ...getOp('Global search', 'Search', SearchResponse, { query: SearchQuery }),
          description:
            'One call for the search box: teams, competitions, matches (live and the next 14 days for ' +
            'the teams found), people, stadiums and countries. Matches names, nicknames and semantic ' +
            'database names, abbreviations and former names, ignoring case and accents ("verdao" finds ' +
            'Palmeiras through the nickname "Verdão"). Results in a single list, from exact match to ' +
            'partial match.',
        },
      },
      '/v1/competitions': {
        get: getOp('Competitions (cursor-paginated)', 'Catalog', page(CompetitionSummary), {
          query: CompetitionsQuery,
        }),
      },
      '/v1/competitions/{id}': {
        get: getOp(
          'Competition detail with seasons',
          'Catalog',
          Competition,
          { path: CompetitionParams, query: LocaleQuery },
          [400, 401, 403, 404, 429],
        ),
      },
      '/v1/competitions/{id}/seasons/{season}/standings': {
        get: getOp(
          'Season standings/groups',
          'Catalog',
          Standings,
          { path: StandingsParams, query: LocaleQuery },
          [400, 401, 403, 404, 429],
        ),
      },
      '/v1/competitions/{id}/champions': {
        get: {
          ...getOp(
            'Champions gallery: who won each edition and who has the most titles',
            'Catalog',
            CompetitionChampions,
            { path: ChampionsParams, query: ChampionsQuery },
            [400, 401, 403, 404, 429],
          ),
          description:
            'Champion of each edition, most recent first, from the imported and verified list of ' +
            'champions (Wikidata, with curated corrections). `ranking` lists who has the most titles and ' +
            'is returned only when the list is complete, with no missing years; a champion with no team ' +
            'in the catalog (defunct club) appears under its Wikidata name. With `runner_up=true`, each ' +
            "edition's runner-up comes from the season's final or from second place in the finished " +
            'single table, when the season is in our database and the champion matches it. A competition ' +
            'without a list of champions returns 200 with empty lists. Cached for 24 h.',
        },
      },
      '/v1/competitions/{id}/seasons/{season}/leaders': {
        get: {
          ...getOp(
            'Season top scorers and leaders: goals, assists or cards',
            'Catalog',
            CompetitionLeaders,
            { path: StandingsParams, query: LeadersQuery },
            [400, 401, 403, 404, 429],
          ),
          description:
            "Each player's totals in the competition and season, with the team they played most for and " +
            'its crest. For now only football has these figures; for other sports `data` is empty. ' +
            'Cached for 1 h.',
        },
      },
      '/v1/competitions/{id}/seasons/{season}/bracket': {
        get: getOp(
          'Season knockout bracket',
          'Catalog',
          Bracket,
          { path: BracketParams, query: LocaleQuery },
          [400, 401, 403, 404, 429],
        ),
      },
      '/v1/competitions/{id}/context': {
        get: getOp(
          'What is at stake: leader, zones, bracket and upcoming decisive matches',
          'Catalog',
          CompetitionContext,
          { path: ContextParams, query: ContextQuery },
          [400, 401, 403, 404, 429],
        ),
      },
      '/v1/events': {
        get: getOp('Multisport schedule (cursor-paginated)', 'Events', page(Event), {
          query: EventsQuery,
        }),
      },
      '/v1/events/live': {
        get: getOp('Live events', 'Events', list(Event), { query: LiveEventsQuery }),
      },
      '/v1/events/{id}': {
        get: getOp(
          'Full event',
          'Events',
          Event,
          { path: EventParams, query: EventQuery },
          [400, 401, 403, 404, 429],
        ),
      },
      '/v1/events/{id}/timeline': {
        get: getOp(
          'Key moments (goals, cards, VAR, substitutions)',
          'Events',
          EventTimeline,
          { path: EventParams, query: LocaleQuery },
          [400, 401, 403, 404, 429],
        ),
      },
      '/v1/events/{id}/lineups': {
        get: getOp(
          'Lineups and formation',
          'Events',
          EventLineups,
          { path: EventParams, query: LocaleQuery },
          [400, 401, 403, 404, 429],
        ),
      },
      '/v1/events/{id}/predictions': {
        get: {
          ...getOp(
            'Match prediction: chance of each outcome, goal line and team comparison',
            'Events',
            EventPredictions,
            { path: EventParams, query: LocaleQuery },
            [400, 401, 403, 404, 429],
          ),
          description:
            'Statistical match prediction (football): who should win (or "win or draw"), the chance of ' +
            'each outcome, the goal lines and a comparison of the two teams (form, attack, defense, head ' +
            'to head). Updated once a day for matches in the next 48 h; `prediction` is `null` until ' +
            'available. Cached for 1 h.',
        },
      },
      '/v1/events/{id}/odds': {
        get: {
          ...getOp(
            'Pre-match odds: bookmaker consensus per market',
            'Events',
            EventOdds,
            { path: EventParams, query: OddsQuery },
            [400, 401, 403, 404, 429],
          ),
          description:
            'Pre-match decimal odds per market (winner, double chance, goals, both teams to score, exact ' +
            'score, handicap), as a consensus across bookmakers: average odds, highest odds and how many ' +
            'bookmakers offer each selection. Bookmakers are not identified. Requires the `odds` add-on ' +
            'module. Cached for 1 h.',
        },
      },
      '/v1/events/{id}/stats': {
        get: getOp(
          'Team and player statistics',
          'Events',
          EventStats,
          { path: EventParams, query: LocaleQuery },
          [400, 401, 403, 404, 429],
        ),
      },
      '/v1/events/{id}/context': {
        get: {
          ...getOp(
            'AI-generated pre-match scenario / post-match recap, with sources',
            'Events',
            EventContext,
            { path: EventParams, query: EventContextQuery },
            [400, 401, 403, 404, 429],
          ),
          description:
            'Text computed from the facts (regulations, standings, timeline) and only worded by AI; ' +
            'every text goes through guardrails and, if rejected, is replaced by the deterministic text ' +
            '(`origin: fallback`). Requires the `live_intelligence` module. Updates arrive through the ' +
            '`event.context_published` topic (SSE/webhook).',
        },
      },
      '/v1/events/{id}/h2h': {
        get: getOp(
          'Head-to-head history',
          'Events',
          HeadToHead,
          { path: EventParams, query: H2hQuery },
          [400, 401, 403, 404, 429],
        ),
      },
      '/v1/events/{id}/card': {
        get: {
          ...getOp(
            'MMA card of the fight: main card and prelims',
            'Events',
            EventFightCard,
            { path: EventParams, query: LocaleQuery },
            [400, 401, 403, 404, 429],
          ),
          description:
            'The fight night (stage `fight_card`) the fight belongs to, with all fights in running ' +
            'order. MMA events only; other sports return 404.',
        },
      },
      '/v1/events/{id}.ics': {
        get: {
          summary: 'Calendar file (RFC 5545)',
          tags: ['Events'],
          requestParams: { path: EventParams, query: LocaleQuery, header: acceptLanguage },
          responses: {
            '200': {
              description: 'VCALENDAR with one VEVENT (times in UTC)',
              headers: okHeaders,
              content: { 'text/calendar': { schema: z.string() } },
            },
            '304': { description: 'Not modified (If-None-Match)' },
            ...errorResponses(400, 401, 403, 404, 429),
          },
        },
      },
      '/v1/teams': {
        get: getOp('Search teams and national teams (paginated)', 'Teams and people', page(TeamSummary), {
          query: TeamsQuery,
        }),
      },
      '/v1/teams/{id}': {
        get: getOp(
          'Team detail',
          'Teams and people',
          Team,
          { path: TeamParams, query: LocaleQuery },
          [400, 401, 403, 404, 429],
        ),
      },
      '/v1/teams/{id}/overview': {
        get: getOp(
          'Team card: campaign in each competition, position, form, latest results, live and next ' +
            'match, for the current season or a given year (`season`)',
          'Teams and people',
          TeamOverview,
          { path: TeamParams, query: TeamOverviewQuery },
          [400, 401, 403, 404, 429],
        ),
      },
      '/v1/teams/{id}/statistics': {
        get: getOp(
          'Team statistics in a competition and season: matches, wins, draws and losses at home and ' +
            'away, goals for and against (with average, minute ranges and goal lines), form, streaks, ' +
            'biggest scores, clean sheets and failures to score, penalties, formations and cards by ' +
            'minute range. Refreshed every 7 days for tier 1 competitions and every 14 days for tier 2 ' +
            '(tier 3 and below are not collected) (`updated_at` gives the collection time); `data` is ' +
            'null when the sport does not have this data yet',
          'Teams and people',
          TeamStatistics,
          { path: TeamParams, query: TeamStatisticsQuery },
          [400, 401, 403, 404, 429],
        ),
      },
      '/v1/teams/{id}/events': {
        get: getOp(
          'Team matches (paginated)',
          'Teams and people',
          page(Event),
          { path: TeamParams, query: TeamEventsQuery },
          [400, 401, 403, 404, 429],
        ),
      },
      '/v1/teams/{id}/photos': {
        get: getOp(
          'Driver or team photos (freely licensed collection from Wikimedia Commons), each with its ' +
            'required credit',
          'Teams and people',
          TeamPhotos,
          { path: TeamParams, query: TeamPhotosQuery },
          [400, 401, 403, 404, 429],
        ),
      },
      '/v1/teams/{id}/career': {
        get: getOp(
          'Formula 1 career (driver or constructor): season by season (with top 10s, retirements, ' +
            "sprints, car number and the team's livery at the time), current season, titles, best " +
            'results with counts, driver profile (permanent number and birth), first and last race, ' +
            'teams and teammates',
          'Teams and people',
          RaceCareer,
          { path: TeamParams, query: LocaleQuery },
          [400, 401, 403, 404, 429],
        ),
      },
      '/v1/teams/{id}/traits': {
        get: getOp(
          'F1 driver traits, computed from F1DB: favorite tracks (with the criterion), Saturday × ' +
            'Sunday (pole, average grid position, positions gained and the label), head-to-head with ' +
            'teammates per season and over the career, consistency (retirements, points per start and ' +
            'streaks) and the profile level',
          'Teams and people',
          DriverTraits,
          { path: TeamParams, query: LocaleQuery },
          [400, 401, 403, 404, 429],
        ),
      },
      '/v1/sports/formula-1/legends': {
        get: getOp(
          'Formula 1 legends: the 10 on the editorial list (Senna, Schumacher, Hamilton, Fangio, ' +
            'Prost, Lauda, Piquet, Clark, Alonso and Verstappen), in that order, each with their ' +
            'defining season (team, period livery, number and the car in the background) and portrait',
          'Teams and people',
          RaceLegends,
          { query: RaceLegendsQuery },
          [400, 401, 403, 429],
        ),
      },
      '/v1/teams/{id}/squad': {
        get: getOp(
          'Squad and coaching staff (current or for a season, with appearances and goals)',
          'Teams and people',
          Squad,
          { path: TeamParams, query: SquadQuery },
          [400, 401, 403, 404, 429],
        ),
      },
      '/v1/people/{id}': {
        get: getOp(
          'Player, coach or driver',
          'Teams and people',
          Person,
          { path: TeamParams, query: LocaleQuery },
          [400, 401, 403, 404, 429],
        ),
      },
      '/v1/people/{id}/overview': {
        get: getOp(
          'Player profile: current team, season figures per competition, career, transfers and latest ' +
            'matches',
          'Teams and people',
          PersonOverview,
          { path: TeamParams, query: PersonOverviewQuery },
          [400, 401, 403, 404, 429],
        ),
      },
      '/v1/venues/{id}': {
        get: getOp(
          'Stadium/circuit/arena',
          'Catalog',
          Venue,
          { path: IdParams, query: LocaleQuery },
          [400, 401, 403, 404, 429],
        ),
      },
      '/v1/events/{id}/where-to-watch': {
        get: {
          ...getOp(
            'Where to watch the event in a country',
            'Where to watch',
            WhereToWatch,
            { path: WhereToWatchParams, query: WhereToWatchQuery },
            [400, 401, 403, 404, 429],
          ),
          description:
            'Only published options (confidence ≥ 0.7, no conflicts). Without reliable information: ' +
            '`status: unknown`, `options: []` and a localized `message`. Requires the `where_to_watch` ' +
            'module and the country among your markets. Editorial corrections propagate within 5 minutes ' +
            '(with the `where_to_watch.changed` webhook). `availability` groups the same match into ' +
            'free-to-air TV, pay TV channels and platforms (operators and streaming services, with the ' +
            'plan and included streaming services); for accounts with their own operator and ' +
            '`show_other_operators` off, `platforms` only lists your own operator and the streaming ' +
            'services. With your channel list confirmed (`/v1/channel-list`), each option and each ' +
            '`to_confirm` item carries `client_channels`: the channels from your list that carry the ' +
            'broadcaster in the country.',
        },
      },
      '/v1/events/{id}/related': {
        get: {
          ...getOp(
            'Related content: direct videos classified by type',
            'Related content',
            RelatedContent,
            { path: EventParams, query: RelatedQuery },
            [400, 401, 403, 404, 429],
          ),
          description:
            'Direct links and official embeds of videos about the event (highlights, goals, penalties, press ' +
            'conference, behind the scenes, fan reactions, analysis…), with channel, official source badge, format ' +
            '(short/long), aspect ratio (`aspect_ratio` filter: `16:9`, `9:16` or both) and duration. Videos ' +
            'blocked in the country (`country`) or rejected by the player (`POST /v1/related/playback-errors`) are ' +
            'left out. Metadata only: nothing is rehosted. Requires the `related_content` module. Updates arrive ' +
            'through the `event.related_content_changed` topic (SSE/webhook).',
        },
      },
      '/v1/widgets/{id}/channel-guide': {
        get: {
          ...getOp(
            'Sports guide on your channels (widget)',
            'Where to watch',
            ChannelGuide,
            { path: ChannelGuideParams, query: ChannelGuideQuery },
            [400, 401, 403, 404, 429],
          ),
          description:
            'What is on during the day, hour by hour, on the channels of your confirmed list ' +
            '(`/v1/channel-list`), cross-referenced with where to watch (confirmed options and the match ' +
            'channel) in the widget\'s country. Tied to a "Channel guide" widget of your own account: the ' +
            'channels chosen in the Builder are applied here and the response includes only channels ' +
            'with a match that day, never the whole list. Accepts the publishable key (embed); a key ' +
            'tied to another widget gets 404. Requires the `where_to_watch` module.',
        },
      },
      '/v1/broadcasters': {
        get: {
          ...getOp('Broadcaster and platform library', 'Where to watch', list(Broadcaster), {
            query: BroadcastersQuery,
          }),
          description:
            'Free-to-air TV, pay TV and streaming broadcasters used in where-to-watch options, with ' +
            'channels per country and logo (source and license included). Requires the `where_to_watch` ' +
            'module.',
        },
      },
      '/v1/broadcasters/{id}': {
        get: getOp(
          'Broadcaster or platform',
          'Where to watch',
          Broadcaster,
          { path: BroadcasterParams, query: LocaleQuery },
          [400, 401, 403, 404, 429],
        ),
      },
      '/v1/platforms': {
        get: {
          ...getOp(
            'Operators and streaming services with channel lineups',
            'Where to watch',
            list(Platform),
            {
              query: PlatformsQuery,
            },
          ),
          description:
            'Pay TV operators, internet TV, telecom bundles and streaming services with a channel ' +
            'lineup. Accounts with their own operator and `show_other_operators` off: only your own ' +
            'operator and the streaming services. Requires the `where_to_watch` module.',
        },
      },
      '/v1/platforms/{id}/lineup': {
        get: getOp(
          'Channel and streaming lineup of each plan on the platform',
          'Where to watch',
          PlatformLineup,
          { path: PlatformParams, query: LocaleQuery },
          [400, 401, 403, 404, 429],
        ),
      },
      '/v1/stream': {
        get: {
          summary: 'Real-time changes (Server-Sent Events)',
          description:
            '`text/event-stream` stream: each message has an `id` (use it in `Last-Event-ID` to resume), ' +
            '`event` (the topic) and `data` (RealtimeChange). Heartbeat comment every 15 s. Authenticate ' +
            'with `x-galaxie-key` or, in the browser (`EventSource` does not send headers), with the ' +
            'short-lived token in `?token=` (`POST /v1/stream/token`). `?key=` is deprecated: accepted ' +
            'until 2026-12-27 with the `Deprecation` and `Sunset` headers.',
          tags: ['Real time'],
          requestParams: {
            query: StreamQuery,
            header: z.object({
              'last-event-id': z.string().optional().meta({ description: 'Resume after this change.' }),
            }),
          },
          responses: {
            '200': {
              description: 'SSE stream of RealtimeChange',
              content: { 'text/event-stream': { schema: RealtimeChange } },
            },
            ...errorResponses(400, 401, 403, 429, 503),
          },
        },
      },
      '/v1/stream/token': {
        post: {
          summary: 'Short-lived token to open the stream in the browser',
          description:
            'Exchanges the secret key (`x-galaxie-key` header, always on your backend) for a 5-minute ' +
            "token that the browser's `EventSource` uses to open `/v1/stream?token=…`. The token is only " +
            "valid to open your account's stream; an open stream continues past the expiry and closes if " +
            'the key is revoked. When reconnecting after an error, request a new token. No body. Trials ' +
            'do not include real time (403).',
          tags: ['Real time'],
          responses: {
            '201': {
              description: 'Token issued (do not store it: request one per connection)',
              content: { 'application/json': { schema: StreamToken } },
            },
            ...errorResponses(401, 403, 429, 503),
          },
        },
      },
      '/mirror/{sport}/{endpoint}': {
        get: {
          summary: 'Compatibility mirror',
          description:
            'Same relative URL, parameters and envelope as the mirrored sports data API format (the ' +
            'endpoint may contain slashes, e.g. `fixtures/headtohead`). Served from our database: when ' +
            'data is missing, it returns `results: 0` with `x-galaxie-source: miss` and schedules a ' +
            'backfill.',
          tags: ['Mirror'],
          requestParams: { path: MirrorParams },
          responses: {
            '200': {
              description: 'Mirrored envelope',
              headers: z.object({
                'x-galaxie-source': z.enum(MIRROR_SOURCES),
                'x-galaxie-fetched-at': z
                  .string()
                  .optional()
                  .meta({ description: 'When the data was collected.' }),
                'x-galaxie-asset-base': z.string().optional(),
                etag: z.string(),
                'cache-control': z.string(),
              }),
              content: { 'application/json': { schema: MirrorEnvelope } },
            },
            '304': { description: 'Not modified (If-None-Match)' },
            ...errorResponses(400, 401, 403, 404, 429),
          },
        },
      },
      ...accountPaths,
      ...fanPaths,
      ...presencePaths,
      ...gamePaths,
      ...moderationPaths,
      ...chatPaths,
      ...communityPaths,
      ...communityFeedPaths,
      ...communityPollPaths,
      ...communityTriviaPaths,
      ...channelListPaths,
      ...relatedPaths,
    }),
    components: {
      securitySchemes: {
        galaxieKey: { type: 'apiKey', in: 'header', name: 'x-galaxie-key' },
        galaxiePublishableKey: {
          type: 'apiKey',
          in: 'header',
          name: 'x-galaxie-publishable-key',
          description: 'Publishable key (gs_pk_live_...): read access to /v1 from the allowed origins.',
        },
        galaxieFanToken: {
          type: 'http',
          scheme: 'bearer',
          description: 'Fan token (gft_...), issued by POST /v1/fans/tokens; valid for 15 minutes.',
        },
      },
      schemas: { Event, EventContext, TeamSummary, Team, Person },
    },
  };
  for (const path of HIDDEN_PATHS) delete doc.paths?.[path];
  // o webhook de vídeos relacionados segue a mesma regra das rotas
  for (const topic of HIDDEN_ENUM_VALUES) delete doc.webhooks?.[topic];
  if (doc.tags) doc.tags = doc.tags.filter((tag) => tag.name !== HIDDEN_TAG);
  const document = createDocument(doc);
  withoutHiddenEnumValues(document);
  return document;
}
