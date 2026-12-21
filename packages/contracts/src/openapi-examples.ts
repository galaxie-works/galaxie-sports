import * as z from 'zod';
import {
  AgeVerificationLatest,
  AgeVerificationStart,
  GuardianConsentDecision,
  GuardianConsentLatest,
  GuardianConsentProof,
  GuardianConsentRequestResponse,
  GuardianConsentRevoked,
  GuardianConsentSettings,
  GuardianConsentVerifyStart,
  GuardianConsentView,
} from './fans.js';
import { CommunityPollList, CommunityPollResponse } from './community-polls.js';

import { FanLedger, FanMe, FanTokenResponse, FanWallet } from './fans.js';
import { FanAppealResponse, FanBlocks, FanSanctions, ModerationReportResponse } from './moderation.js';
import { EventPresence, FanPresenceResponse } from './presence.js';
import { ChannelGuide } from './channel-guide.js';
import { PublicScreen } from './screens.js';
import { ChannelList, ChannelListUpload } from './channel-list.js';
import { Broadcast, BroadcastList } from './broadcasts.js';
import { ShopEntity } from './shop.js';
import { ExploreAgenda, ExploreSummary } from './explore.js';
import { DriverEditorial, DriverTraits } from './driver-profile.js';
import { RaceCareer, RaceLegends, TeamPhotos } from './racing.js';
import { PersonOverview, TeamOverview } from './teams.js';
import { CompetitionContext } from './context.js';
import { EventContext } from './event-context.js';
import { TeamStatistics } from './team-statistics.js';
import { TransferList } from './transfers.js';
import {
  CopySuggestion,
  Derby,
  DerbySummary,
  Glossary,
  TeamRivals,
  TeamSemantic,
  UpcomingDerby,
} from './semantic.js';
import {
  Delegation,
  GamesDetail,
  GamesSummary,
  MedalHistory,
  MedalTable,
  MsEventDetail,
  NocToday,
  ScheduleUnit,
} from './multisport.js';
import {
  EqAthleteDetail,
  EqAthleteSummary,
  EqChampionship,
  EqCompetitionDetail,
  EqCompetitionSummary,
  EqHorseDetail,
  EqHorseSummary,
  EqOverview,
  EqRankingObservation,
  EqResult,
} from './equestrian.js';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { Account, AccountKey, RotatedKey, UsageReport } from './account.js';
import { Bracket } from './bracket.js';
import { CompetitionChampions } from './champions.js';
import { CompetitionLeaders } from './leaders.js';
import { EventSidelined, TeamSidelined } from './sidelined.js';
import { Competition, CompetitionSummary, Country, Sport, Standings, Venue } from './catalog.js';
import {
  ChatConfig,
  ChatFeed,
  ChatGuidelines,
  ChatMessageResponse,
  ChatReactionResponse,
  ChatRoom,
  ChatSponsor,
} from './chat.js';
import {
  CommunityBracketContest,
  CommunityBracketContestList,
  CommunityBracketContestResponse,
  CommunityBracketResponse,
} from './community-bracket.js';
import { CommunityAppHandoffResponse, CommunityAppSiteResponse } from './community-app.js';
import {
  CommunityDetail,
  CommunityGameList,
  CommunityJoinResponse,
  CommunityList,
  CommunityMemberList,
  CommunityTerms,
} from './communities.js';
import {
  CommunityCommentResponse,
  CommunityComments,
  CommunityFeed,
  CommunityModerationMe,
  CommunityModerationResult,
  CommunityPostResponse,
  CommunityReactionResponse,
} from './community-feed.js';
import {
  CommunityTrivia,
  CommunityTriviaAnswerResult,
  CommunityTriviaList,
  CommunityTriviaResponse,
  CommunityTriviaSuggestResult,
} from './community-trivia.js';
import { list, page } from './common.js';
import {
  Event,
  EventFightCard,
  EventLineups,
  EventStats,
  EventTimeline,
  HeadToHead,
  TeamSummary,
} from './events.js';
import { EventOdds, EventPredictions } from './markets.js';
import {
  AchievementCatalog,
  AchievementEarners,
  CampaignRegulation,
  Campaigns,
  FanAchievements,
  FanCards,
  FanCollections,
  FanCosmetics,
  FanEquippedCosmetics,
  FanGameSummary,
  FanPrizes,
  FanPublicProfile,
  FanShowcase,
  MyRanking,
  OpenPredictions,
  PickemStandings,
  PickemWeek,
  Ranking,
  SavedPredictions,
} from './game.js';
import { CountryCompetitions, CountryDetail, Navigation } from './navigation.js';
import { SearchResponse } from './search.js';
import { Person, Squad, Team } from './teams.js';
import { Broadcaster, Platform, PlatformLineup, WhereToWatch } from './where-to-watch.js';
import { StreamToken } from './realtime.js';

/**
 * Exemplos de resposta publicados no OpenAPI, por operação (`MÉTODO /caminho`). Cada exemplo é tipado pelo
 * schema da resposta e conferido nos testes contra o mesmo schema: um exemplo que deixa de bater com o
 * contrato quebra o build. Dados ilustrativos, coerentes entre si (Série A 2026, Palmeiras × Flamengo).
 */
const ex = <T extends z.ZodType>(_schema: T, value: z.input<T>): z.input<T> => value;

const broadcastExample = {
  id: 'gsb_019b0e7c4d2a7f3e9a1b2c3d4e5f6a7b',
  event_id: '019b0e7c-0000-7000-8000-00000000e001',
  country: 'BR',
  broadcaster_id: 'globo',
  channel: 'TV Globo',
  status: 'confirmed' as const,
  confidence: 0.95,
  first_confirmed_at: '2026-12-08T12:00:00Z',
  confirmed_at: '2026-12-13T09:00:00Z',
  post_match_confirmed: false,
  external_ids: [{ scheme: 'tenant' as const, value: 'EP-2026-12-14-FLAxPAL' }],
};

const ASSETS = 'https://assets.galaxiesports.com';
const ID = {
  serieA: '01a15fb0-3c2e-7a10-8a01-5b3e0f7c2d01',
  libertadores: '01a15fb0-3c2e-7a10-8a01-5b3e0f7c2d02',
  palmeiras: '01a15fc2-0000-7000-8000-000000000000',
  flamengo: '01a15fc2-0000-7000-8000-000000000001',
  botafogo: '01a15fc2-0000-7000-8000-000000000002',
  saoPaulo: '01a15fc2-0000-7000-8000-000000000003',
  event: '0192c7e2-6c1f-7a33-9a51-5b3e0f7c2d10',
  event2: '0192c7e2-6c1f-7a33-9a51-5b3e0f7c2d11',
  allianz: '01a15fd0-1b2c-7d3e-8f40-000000000001',
  maracana: '01a15fd0-1b2c-7d3e-8f40-000000000002',
  veiga: '01a15fe0-7a8b-7c9d-8e0f-000000000023',
  coach: '01a15fe0-7a8b-7c9d-8e0f-000000000100',
  nfl: '01a15fb0-3c2e-7a10-8a01-5b3e0f7c2d30',
  chiefs: '01a15fc2-0000-7000-8000-000000000030',
  broncos: '01a15fc2-0000-7000-8000-000000000031',
  packers: '01a15fc2-0000-7000-8000-000000000032',
  bears: '01a15fc2-0000-7000-8000-000000000033',
};
const pickemWeek = {
  key: '2026-12-08',
  starts_at: '2026-12-08T05:00:00.000Z',
  ends_at: '2026-12-15T05:00:00.000Z',
  previous: '2026-12-01',
  next: '2026-12-15',
};
const BR = { code: 'BR', name: 'Brazil' };
const teamLogo = (id: string) => `${ASSETS}/acervo/football/teams/${id}.png`;

const serieA = {
  id: ID.serieA,
  slug: 'brasileirao-serie-a',
  sport: 'football',
  name: 'Brasileirão Série A',
  official_name: 'Campeonato Brasileiro Série A',
  nicknames: ['Brasileirão'],
  type: 'league',
  tier: 1,
  country: BR,
  level: 'national',
  order: 0,
  logo: `${ASSETS}/acervo/football/competitions/${ID.serieA}.png`,
  current_season: { year: 2026, label: '2026' },
} satisfies z.input<typeof CompetitionSummary>;

const palmeirasTeam = {
  id: ID.palmeiras,
  sport: 'football',
  kind: 'club',
  name: 'Palmeiras',
  short_name: 'Palmeiras',
  code: 'PAL',
  country: 'BR',
  logo: teamLogo(ID.palmeiras),
  nicknames: ['Verdão', 'Porco'],
} satisfies z.input<typeof TeamSummary>;

const weverton = {
  id: '01a15fe0-7a8b-7c9d-8e0f-000000000021',
  name: 'Weverton',
  photo: `${ASSETS}/people/01a15fe0-7a8b-7c9d-8e0f-000000000021.webp`,
  nationality: 'Brazil',
  nationality_ref: BR,
  birth_date: '1987-12-13',
  age: 38,
};

const homeSide = { id: ID.palmeiras, name: 'Palmeiras', side: 'home' as const, logo: teamLogo(ID.palmeiras) };
const awaySide = { id: ID.flamengo, name: 'Flamengo', side: 'away' as const, logo: teamLogo(ID.flamengo) };
const player = (n: number, name: string, number: number, position: string) => ({
  id: `01a15fe0-7a8b-7c9d-8e0f-${String(n).padStart(12, '0')}`,
  name,
  number,
  position,
});
const veigaP = player(23, 'Raphael Veiga', 23, 'M');
const floresP = player(24, 'José Manuel López', 42, 'F');
const arrascaetaP = player(214, 'Giorgian de Arrascaeta', 10, 'M');
const pedroP = player(209, 'Pedro', 9, 'F');
const clock = (period: 'first_half' | 'second_half', minute: number, display: string) => ({
  period,
  minute,
  extra_minute: null,
  display,
});
const incidentBase = {
  extra: null,
  comments: null,
  assist: null,
  occurred_at_source: 'provider',
  var_outcome: null,
  disallowed: false,
  cancelled_by: null,
  player_in: null,
  player_out: null,
} as const;
const globo = {
  id: '01a16000-0000-7000-8000-000000000001',
  name: 'Globo',
  logo: `${ASSETS}/broadcasters/globo.svg`,
  logo_dark: null,
};
const premiere = {
  id: '01a16000-0000-7000-8000-000000000002',
  name: 'Premiere',
  logo: `${ASSETS}/broadcasters/premiere.svg`,
  logo_dark: `${ASSETS}/broadcasters/premiere-dark.svg`,
};

const espn = {
  id: 'espn',
  name: 'ESPN',
  aliases: ['ESPN Brasil'],
  kind: 'pay_tv',
  countries: ['AR', 'BR', 'MX', 'US'],
  channels: ['ESPN', 'ESPN 2', 'ESPN 4'],
  website: 'https://www.espn.com.br/',
  logo: {
    url: `${ASSETS}/broadcasters/espn.svg`,
    dark_url: `${ASSETS}/broadcasters/espn-dark.svg`,
    source_url: 'https://upload.wikimedia.org/wikipedia/commons/2/2f/ESPN_wordmark.svg',
    source_page: 'https://commons.wikimedia.org/wiki/File:ESPN_wordmark.svg',
    license: 'Public domain',
  },
  channel_logos: [{ channel: 'ESPN 2', url: `${ASSETS}/broadcasters/espn-2.svg`, dark_url: null }],
  markets: [
    {
      country: 'BR',
      name: 'ESPN',
      medium: 'pay_tv',
      access_model: 'subscription',
      channels: ['ESPN', 'ESPN 2', 'ESPN 4'],
    },
    { country: 'BR', name: 'Disney+', medium: 'streaming_svod', access_model: 'subscription', channels: [] },
  ],
} satisfies z.input<typeof Broadcaster>;

const brazil = {
  code: 'BR',
  name: 'Brazil',
  ioc_code: 'BRA',
  flag: `${ASSETS}/flags/br.svg`,
  confederation: { code: 'CONMEBOL', name: 'CONMEBOL (South America)' },
  in_navigation: true,
};
const liveKey = {
  id: 'key_01a15f01',
  prefix: '3f9a0c1b2d4e',
  env: 'live',
  label: 'Production',
  scopes: null,
  createdAt: '2026-10-21T12:00:00.000Z',
  expiresAt: null,
  revokedAt: null,
  lastUsedAt: '2026-11-22T21:04:57.000Z',
  status: 'active',
} as const;

const injured = {
  person: { id: veigaP.id, name: veigaP.name, photo: `${ASSETS}/people/${veigaP.id}.webp` },
  position: 'Midfielder',
  number: 23,
  status: 'doubtful',
  category: 'injury',
  reason: 'Hamstring Injury',
  reason_label: 'Hamstring injury',
  since: '2026-11-23',
  until: null,
  source: 'history',
} as const;

const palmeiras = { id: ID.palmeiras, name: 'Palmeiras', short_name: 'PAL', logo: teamLogo(ID.palmeiras) };
const flamengo = { id: ID.flamengo, name: 'Flamengo', short_name: 'FLA', logo: teamLogo(ID.flamengo) };

const event = {
  id: ID.event,
  sport: 'football',
  competition: {
    id: ID.serieA,
    slug: serieA.slug,
    name: serieA.name,
    nickname: 'Brasileirão',
    logo: serieA.logo,
    country: { ...BR, flag: `${ASSETS}/flags/br.svg` },
  },
  stage: { kind: 'regular_season', leg: null, name: 'Round 34' },
  starts_at: '2026-11-22T19:00:00.000Z',
  status: 'finished',
  status_detail: 'Full time',
  clock: null,
  momentum: null,
  importance: 92,
  importance_breakdown: { tier: 30, phase: 20, derby: 0, decisive: 30, prestige: 12, flags: ['title'] },
  relevance: {
    market: 'BR',
    score: 95,
    bonus: 10,
    reasons: ['team_from_market', 'domestic_competition'],
    details: [
      { code: 'team_from_market', points: 5, text: 'Two teams from the market', participant: null },
      { code: 'domestic_competition', points: 5, text: 'Domestic competition', participant: null },
    ],
  },
  relevance_by_market: null,
  participants: [
    {
      side: 'home',
      ...palmeiras,
      nickname: 'Verdão',
      colors: {
        primary: '#006937',
        secondary: '#ffffff',
        monochrome: false,
        gradient: 'linear-gradient(9deg, #000 0%, #006937 100%)',
      },
      winner: true,
      fan_tags: [
        {
          code: 'in_title_race',
          priority: 15,
          text: { 'pt-BR': 'Na briga pelo título', en: 'In the title race' },
        },
      ],
      cheer: { text: 'Avanti, Palestra!' },
    },
    {
      side: 'away',
      ...flamengo,
      nickname: 'Mengão',
      colors: {
        primary: '#c4161c',
        secondary: '#000000',
        monochrome: false,
        gradient: 'linear-gradient(9deg, #000 0%, #c4161c 100%)',
      },
      winner: false,
      fan_tags: [
        {
          code: 'in_title_race',
          priority: 15,
          text: { 'pt-BR': 'Na briga pelo título', en: 'In the title race' },
        },
      ],
      cheer: null,
    },
  ],
  score: {
    home: 2,
    away: 1,
    halftime: { home: 1, away: 0 },
    extratime: null,
    penalty: null,
    aggregate: null,
    periods: null,
  },
  venue: { id: ID.allianz, name: 'Allianz Parque', city: 'São Paulo', timezone: 'America/Sao_Paulo' },
  referee: { name: 'Wilton Pereira Sampaio', country: 'Brazil' },
  derby: null,
  competition_context: ['title'],
  stakes: [
    {
      team: 'home',
      team_id: ID.palmeiras,
      code: 'win_takes_lead',
      text: { 'pt-BR': 'Vitória deixa o time na liderança', en: 'A win takes the lead' },
      phase: 'pre_match',
      salient: true,
    },
  ],
  data_freshness: { last_valid_at: '2026-11-22T21:02:11.000Z', is_stale: false },
  provisional: null,
} satisfies z.input<typeof Event>;

const upcoming = {
  ...event,
  id: ID.event2,
  stage: { kind: 'regular_season', leg: null, name: 'Round 35' },
  starts_at: '2026-11-29T22:00:00.000Z',
  status: 'scheduled',
  status_detail: null,
  momentum: 'D-3+',
  participants: event.participants.map((p) => ({ ...p, winner: null })),
  score: {
    home: null,
    away: null,
    halftime: null,
    extratime: null,
    penalty: null,
    aggregate: null,
    periods: null,
  },
  stakes: [],
  data_freshness: { last_valid_at: null, is_stale: false },
} satisfies z.input<typeof Event>;

const live = {
  ...event,
  status: 'live',
  status_detail: 'Second half',
  clock: { minute: 67, extra: null, period: '2H' },
  momentum: 'live',
  participants: event.participants.map((p) => ({ ...p, winner: null })),
} satisfies z.input<typeof Event>;

const COMMUNITY_ID = '01a160a0-5b1c-7d2e-8f30-000000000001';
const triviaCommunity = {
  id: '01a160b0-6c2d-7e3f-8a40-000000000001',
  scope: 'community',
  community_id: COMMUNITY_ID,
  fixture_id: null,
  question: 'In which year did Palmeiras win its first Libertadores?',
  options: ['1999', '2000', '2020', '2021'],
  source: 'staff',
  status: 'published',
  open: true,
  closes_at: '2026-05-31T23:59:00Z',
  total_answers: 1240,
  correct_answers: 812,
  my_option_index: null,
  correct_index: null,
  explanation: null,
  created_at: '2026-05-28T15:00:00Z',
} satisfies z.input<typeof CommunityTrivia>;
const triviaRoom = {
  ...triviaCommunity,
  id: '01a160b0-6c2d-7e3f-8a40-000000000002',
  scope: 'room',
  community_id: null,
  fixture_id: ID.event,
  question: 'Who scored the first goal of the last Palmeiras × Flamengo match?',
  options: ['Raphael Veiga', 'Pedro', 'Estêvão'],
  closes_at: '2026-05-31T20:15:00Z',
  total_answers: 318,
  correct_answers: 140,
} satisfies z.input<typeof CommunityTrivia>;
const triviaAnswered = {
  ...triviaCommunity,
  total_answers: 1241,
  correct_answers: 813,
  my_option_index: 0,
  correct_index: 0,
  explanation: 'Palmeiras beat Deportivo Cali on penalties in the 1999 final.',
} satisfies z.input<typeof CommunityTrivia>;
const triviaStaff = { ...triviaCommunity, correct_index: 0, explanation: triviaAnswered.explanation };
const moderated = ex(CommunityModerationResult, { data: { ok: true } });

const communityAppSite = {
  slug: 'meuclube',
  url: 'https://meuclube.community.galaxiesports.com',
  brand_name: 'Meu Clube',
  logo_url: `${ASSETS}/clients/meuclube/logo.png`,
  primary_color: '#0B5FFF',
  accent_color: null,
  login_url: 'https://www.meuclube.com/login',
  publishable_key: 'gs_pk_live_example',
  shop_widget_id: null,
  default_locale: 'pt-BR',
  enabled: true,
  updated_at: '2026-08-01T12:00:00Z',
} satisfies z.input<typeof CommunityAppSiteResponse>['data'];

const bracketContest = {
  id: '01a160c0-7d3e-7f40-8b50-000000000001',
  competition_id: ID.libertadores,
  season_id: '01a160c0-7d3e-7f40-8b50-0000000000aa',
  sport: 'football',
  slots: [
    { home_id: ID.palmeiras, away_id: ID.botafogo },
    { home_id: ID.flamengo, away_id: ID.saoPaulo },
  ],
  rounds: 2,
  round_points: [10, 20],
  locks_at: '2026-08-11T22:30:00Z',
  open: true,
  scored_rounds: 0,
  winners: [],
  finished: false,
  created_at: '2026-08-01T12:00:00Z',
} satisfies z.input<typeof CommunityBracketContest>;

// ─── hipismo ─────────────────────────────────────────────────────────────────────────────────────

const EQ_ID = {
  werthein: '01a16700-0000-7000-8000-000000000001',
  pessoa: '01a16700-0000-7000-8000-000000000002',
  warren: '01a16710-0000-7000-8000-000000000001',
  gp: '01a16720-0000-7000-8000-000000000001',
  athens: '01a16720-0000-7000-8000-000000000002',
};
const eqSource = {
  provider: 'fei-public',
  kind: 'athlete_performance_history',
  url: 'https://data.fei.org/Person/Performance.aspx?p=10000380',
  observed_at: '2026-11-20T10:00:00.000Z',
};
const eqNotice = {
  license: 'fei_public_pages_unlicensed',
  commercial: false,
  message:
    'We are working on licensing with the FEI and the national federations, but the processes and access are ' +
    'extremely difficult and expensive. For that reason, equestrian is not part of the Galaxie offer at the ' +
    'moment, but it can be quoted if a partner is interested.',
};
const eqArg = { code: 'ARG', iso2: 'AR', name: 'Argentina', flag_url: `${ASSETS}/flags/ar.svg` };
const eqBra = { code: 'BRA', iso2: 'BR', name: 'Brazil', flag_url: `${ASSETS}/flags/br.svg` };
const eqWerthein = { id: EQ_ID.werthein, fei_id: '10000380', name: 'Lucas Werthein', country: eqArg };
const eqWarren = {
  id: EQ_ID.warren,
  fei_id: 'NED04702',
  name: 'WARREN',
  breed: 'KWPN',
  born_year: 2012,
  age: 14,
  profile: 'detailed' as const,
};
const eqGp = {
  id: EQ_ID.gp,
  name: 'Longines Grand Prix',
  level: 'CSI5*-W',
  stars: 5,
  date: '2026-10-18',
  venue: 'Buenos Aires',
  country: eqArg,
  height_cm: 160,
  is_grand_prix: true,
};
const eqGpSummary = {
  ...eqGp,
  level_kind: 'CSI',
  judging: 'Table A',
  article: '238.2.2',
  show: { start: '2026-10-15', end: '2026-10-18' },
  prize: { total: 200000, currency: 'USD', raw: 'USD 200,000' },
  entries_in_base: 40,
  latam_entries: 12,
  all_entries_observed: true,
};
const eqRanking = {
  id: '01a16730-0000-7000-8000-000000000001',
  ranking: 'Longines Rankings',
  athlete: eqWerthein,
  horse: null,
  horse_name_as_published: null,
  rank: 87,
  rank_raw: '87',
  points: 1215,
  edition: '2026-11',
  coverage: 'top_1000',
  source: { ...eqSource, kind: 'ranking', url: 'https://data.fei.org/Ranking/Search.aspx' },
};
const eqResult = {
  id: '01a16740-0000-7000-8000-000000000001',
  kind: 'competition_entry' as const,
  date: '2026-10-18',
  competition: eqGp,
  athlete: eqWerthein,
  athlete_name_as_published: 'Lucas Werthein',
  horse: eqWarren,
  horse_name_as_published: 'WARREN',
  country: eqArg,
  country_basis: 'published_in_result',
  position: 1,
  position_raw: '1',
  status: 'classified' as const,
  score: {
    raw: '0/0/38.12',
    parse_status: 'raw_preserved_requires_article_specific_parser',
    penalties: 0,
    penalties_jumping: 0,
    penalties_time: 0,
    time_seconds: 38.12,
    parts: [
      { sequence: 1, raw: '0', kind: 'penalties', value: 0 },
      { sequence: 2, raw: '0', kind: 'penalties', value: 0 },
      { sequence: 3, raw: '38.12', kind: 'time', value: 38.12 },
    ],
  },
  rounds_raw: null,
  published_breakdown: null,
  prize: { amount: 66000, currency: 'USD', raw: '66,000.00' },
  quality_flags: null,
  source: { ...eqSource, kind: 'competition_entry', url: 'https://data.fei.org/Result/ResultList.aspx' },
};

// ─── multiesporte ────────────────────────────────────────────────────────────────────────────────

const msQuality = { level: 'complete' as const, coverage: 1, publishable: true, notice: null };
const paris = {
  slug: 'og-summer-2024',
  type: 'OG' as const,
  season: 'summer' as const,
  year: 2024,
  edition: 33,
  name: 'Olympic Games Paris 2024',
  host_city: 'Paris',
  host_noc: 'FRA',
  start_date: '2024-07-26',
  end_date: '2024-08-11',
  tz: 'Europe/Paris',
  status: 'completed' as const,
  medal_data_quality: msQuality,
};
const nocBra = { code: 'BRA', name: 'Brazil', iso2: 'BR' };
const msSources = [{ source: 'wikidata', license: 'CC0-1.0', url: 'https://www.wikidata.org/wiki/Q995653' }];
const MS_ID = {
  floor: '01a16800-0000-7000-8000-000000000001',
  floorUnit: '01a16810-0000-7000-8000-000000000001',
  rebeca: '01a16820-0000-7000-8000-000000000001',
  biles: '01a16820-0000-7000-8000-000000000002',
};
const floorEvent = {
  id: MS_ID.floor,
  name: "Women's Floor Exercise",
  gender: 'W' as const,
  is_team: false,
  discipline: { code: 'GAR', name: 'Artistic Gymnastics', sport: { code: 'GYM', name: 'Gymnastics' } },
};
const floorUnit = {
  id: MS_ID.floorUnit,
  name: "Women's Floor Exercise Final",
  starts_at: '2024-08-05T14:23:00+02:00',
  ends_at: '2024-08-05T15:10:00+02:00',
  status: 'finished' as const,
  venue: 'Bercy Arena',
  is_medal_unit: true,
  core_event_id: null,
};
const rebecaGold = {
  medal: 'G' as const,
  noc: nocBra,
  participant: { id: MS_ID.rebeca, kind: 'athlete' as const, name: 'Rebeca Andrade', members: [] },
  awarded_at: '2024-08-05',
  revoked: false,
};

// ─── camada semântica ────────────────────────────────────────────────────────────────────────────

const SAO_PAULO_ID = '01a15fc2-0000-7000-8000-000000000003';
const semPalmeiras = {
  slug: 'palmeiras',
  participant_id: ID.palmeiras,
  name: 'Palmeiras',
  country: 'BR',
  kind: 'club' as const,
};
const semSaoPaulo = {
  slug: 'sao-paulo',
  participant_id: SAO_PAULO_ID,
  name: 'São Paulo',
  country: 'BR',
  kind: 'club' as const,
};
const choqueRei = {
  slug: 'choque-rei',
  name: 'Choque-Rei',
  aliases: ['San-Pal'],
  scope: 'state' as const,
  intensity: 5,
  teams: [semPalmeiras, semSaoPaulo],
  review_status: 'approved' as const,
};
const choqueReiNext = {
  event_id: '01a16900-0000-7000-8000-000000000001',
  starts_at: '2026-12-06T16:00:00-03:00',
  status: 'scheduled',
  competition: { id: ID.serieA, slug: serieA.slug, name: serieA.name },
  participants: [
    { side: 'home', id: SAO_PAULO_ID, name: 'São Paulo', slug: 'sao-paulo' },
    { side: 'away', id: ID.palmeiras, name: 'Palmeiras', slug: 'palmeiras' },
  ],
};
const choqueReiMatch = {
  event_id: '01a16900-0000-7000-8000-000000000002',
  starts_at: '2026-07-19T16:00:00-03:00',
  competition: { id: ID.serieA, slug: serieA.slug, name: serieA.name },
  home: { slug: 'palmeiras', participant_id: ID.palmeiras, name: 'Palmeiras', score: 2 },
  away: { slug: 'sao-paulo', participant_id: SAO_PAULO_ID, name: 'São Paulo', score: 0 },
  winner: 'palmeiras',
  penalties: null,
};
const rivalSaoPaulo = {
  team: semSaoPaulo,
  derby: { slug: 'choque-rei', name: 'Choque-Rei', intensity: 5 },
  intensity: 5,
  mutual: true,
};

// ─── times, competições e pessoas (detalhes) ─────────────────────────────────────────────────────

const compRef = { id: ID.serieA, slug: serieA.slug, name: serieA.name, logo: serieA.logo };
const season2026 = { year: 2026, label: '2026' };
const hah = (home: number, away: number) => ({ home, away, total: home + away });
const transferPlayer = {
  id: '01a15fe0-7a8b-7c9d-8e0f-000000000301',
  name: 'Vitor Roque',
  photo: `${ASSETS}/people/01a15fe0-7a8b-7c9d-8e0f-000000000301.webp`,
};
const transferIn = {
  person: transferPlayer,
  date: '2026-01-15',
  direction: 'in' as const,
  kind: 'fee' as const,
  fee: '€ 25M',
  type: 'Transfer',
  from: {
    id: '01a15fc2-0000-7000-8000-000000000101',
    name: 'Barcelona',
    logo: teamLogo('01a15fc2-0000-7000-8000-000000000101'),
  },
  to: { id: ID.palmeiras, name: 'Palmeiras', logo: teamLogo(ID.palmeiras) },
};

const palmeirasFull = ex(Team, {
  ...palmeirasTeam,
  logo_source: 'acervo',
  logo_formats: {
    svg: `${ASSETS}/acervo/football/teams/${ID.palmeiras}.svg`,
    png: teamLogo(ID.palmeiras),
    webp: `${ASSETS}/acervo/football/teams/${ID.palmeiras}.webp`,
  },
  logo_sizes: null,
  logo_credit: null,
  country_ref: BR,
  founded: 1914,
  venue: { id: ID.allianz, name: 'Allianz Parque', city: 'São Paulo', image: null },
  colors: {
    primary: '#006937',
    secondary: '#ffffff',
    monochrome: false,
    gradient: 'linear-gradient(9deg, #000 0%, #006937 100%)',
  },
  external_ids: { wikidata: 'Q80964' },
  former_names: [],
});

const wevertonPerson = ex(Person, {
  id: weverton.id,
  name: weverton.name,
  first_name: 'Weverton',
  last_name: 'Pereira da Silva',
  birth_date: weverton.birth_date,
  birth_place: 'Rio Branco',
  birth_country: 'Brazil',
  age: weverton.age,
  nationality: 'Brazil',
  height_cm: 189,
  weight_kg: 88,
  photo: weverton.photo,
  teams: [{ team: palmeiras, role: 'player', number: 21, position: 'Goalkeeper', season: 2026 }],
  external_ids: { wikidata: 'Q2621330' },
});

// ─── automobilismo e MMA ─────────────────────────────────────────────────────────────────────────

const SENNA_ID = '01a17200-0000-7000-8000-000000000001';
const sennaPhoto = (file: string, role: 'portrait' | 'car', season: number | null) => ({
  url: `${ASSETS}/acervo/motorsport/drivers/${SENNA_ID}/${role}-${season ?? 'career'}.webp`,
  width: 1200,
  height: 800,
  role,
  season,
  credit: {
    source: 'Wikimedia Commons' as const,
    title: `File:${file}`,
    page_url: `https://commons.wikimedia.org/wiki/File:${file.replace(/ /g, '_')}`,
    author: 'Gabriele',
    author_url: null,
    license: 'CC BY 2.0',
    license_url: 'https://creativecommons.org/licenses/by/2.0/',
    credit: null,
    share_alike: false,
    text: 'Photo: Gabriele / Wikimedia Commons · CC BY 2.0',
  },
});
const mclaren = {
  id: '01a17200-0000-7000-8000-000000000101',
  name: 'McLaren',
  logo: `${ASSETS}/acervo/motorsport/constructors/mclaren.png`,
};
const prost = { id: '01a17200-0000-7000-8000-000000000002', name: 'Alain Prost' };
const sennaRace = (n: number, name: string, date: string, position: number | null) => ({
  event_id: `01a17210-0000-7000-8000-${String(n).padStart(12, '0')}`,
  name,
  date,
  position,
});
const mmaFight = {
  ...upcoming,
  id: '01a17300-0000-7000-8000-000000000001',
  sport: 'mma',
  stage: { kind: 'main_event', leg: null, name: 'Main event' },
  participants: upcoming.participants.map((p, i) => ({
    ...p,
    id: `01a17300-0000-7000-8000-00000000010${i}`,
    name: i === 0 ? 'Alex Pereira' : 'Jamahal Hill',
    short_name: null,
    logo: null,
    nickname: null,
    fan_tags: [],
  })),
  venue: null,
  referee: null,
  derby: null,
};

// ─── navegação, plataformas e Explorar ───────────────────────────────────────────────────────────

const conmebol = { code: 'CONMEBOL', name: 'CONMEBOL (South America)' };
const claroTv = {
  id: 'claro-tv-plus-br',
  slug: 'claro-tv-plus',
  name: 'Claro tv+',
  kind: 'pay_tv_operator' as const,
  country: 'BR',
  broadcaster_id: null,
  logo: `${ASSETS}/platforms/claro-tv-plus.svg`,
  logo_dark: null,
  logo_credit: null,
};
const exploreWindow = { from: '2026-11-28T03:00:00.000Z', to: '2026-12-05T03:00:00.000Z' };
const serieAFacet = {
  id: ID.serieA,
  slug: serieA.slug,
  sport: 'football',
  name: serieA.name,
  type: 'league' as const,
  tier: 1,
  logo: serieA.logo,
};

// ─── lista de canais e loja ──────────────────────────────────────────────────────────────────────

const channelMatch = {
  country: 'BR',
  provider_id: premiere.id,
  provider: 'Premiere',
  access: 'linear' as const,
  match: 'exact' as const,
  channels: [
    { index: 12, name: 'Premiere FC HD', operator_channel_id: 'premiere.fc', operator_channel_number: '121' },
  ],
  origin: 'code' as const,
  note: null,
  note_code: null,
};
const shopEntity = {
  entity: { kind: 'participant' as const, id: ID.palmeiras },
  stores: [
    {
      store: { id: 'loja-oficial-palmeiras', name: 'Palmeiras Store', country: 'BR' },
      products: [
        {
          id: '01a17400-0000-7000-8000-000000000001',
          product_type: 'home_kit',
          title: 'Palmeiras Home Jersey 2026',
          season: '2026',
          price: 349.99,
          currency: 'BRL',
          image_url: 'https://store.example.com/images/palmeiras-home-2026.jpg',
          fetched_at: '2026-11-28T09:00:00.000Z',
          source: 'live' as const,
          buy_url:
            'https://api.galaxiesports.com/go/shop/01a17400-0000-7000-8000-000000000001?origin=site&t=v1.k3J9xQ2mZ8',
        },
      ],
    },
  ],
  disclosure: 'affiliate' as const,
};

// ─── torcedor: conta, carteira e moderação ───────────────────────────────────────────────────────

const FAN_ID = '01a17500-0000-7000-8000-000000000001';
const fanMe = {
  data: {
    profile_id: FAN_ID,
    nickname: 'verdao_92',
    avatar_url: `${ASSETS}/fans/${FAN_ID}/avatar.webp`,
    avatar_status: 'visible' as const,
    age_band: '18plus' as const,
    age_band_detail: '18plus' as const,
    age_assurance: { method: 'self' as const, at: '2026-03-02T14:10:00.000Z' },
    guardian: { status: 'none' as const, linked_account: false },
    age_status: 'can_write' as const,
    age_proof_due_at: null,
    country: 'BR',
    locale: 'pt-BR',
    favorite_team_id: ID.palmeiras,
    favorite_person_id: null,
    time_zone: 'America/Sao_Paulo',
    visibility: { avatar: 'public' as const, favorite_team: 'public' as const, level: 'public' as const },
    minor_protections: [],
    capabilities: ['read' as const, 'predict' as const, 'write' as const],
    holder_adult: 'yes' as const,
    daily_limit: null,
  },
};
const channelListBase = {
  status: 'review' as const,
  ai_status: 'not_needed' as const,
  source: 'm3u' as const,
  default_country: 'BR',
  markets: ['BR'],
  processed_at: '2026-11-28T12:00:00.000Z',
  confirmed_at: null,
  channels: [
    {
      index: 11,
      name: 'Globo SP HD',
      group: 'Open TV',
      operator_channel_id: 'globo.sp',
      operator_channel_number: '5',
    },
    {
      index: 12,
      name: 'Premiere FC HD',
      group: 'Sports',
      operator_channel_id: 'premiere.fc',
      operator_channel_number: '121',
    },
  ],
  matches: [channelMatch],
  confirmed_matches: [],
};

// ─── gamificação ─────────────────────────────────────────────────────────────────────────────────

const ACH_ID = '01a17600-0000-7000-8000-000000000001';
const CAMPAIGN_ID = '01a17610-0000-7000-8000-000000000001';
const fanAchievement = {
  achievement_id: ACH_ID,
  season: '2026',
  count: 12,
  steps: 2,
  next_threshold: 20,
  rarity: 0.18,
  ends_at: null,
};
const fanCard = {
  card_key: 'football.loyalty.favorite_games.2',
  achievement_id: ACH_ID,
  season: '2026',
  step: 2,
  granted_at: '2026-11-22T23:58:00.000Z',
};
const level4 = { level: 4, min_points: 1500, next_min_points: 2500 };
const exactScore = {
  kind: 'exact_score' as const,
  value: { kind: 'exact_score' as const, home: 2, away: 1 },
  state: 'open' as const,
  points: 0,
  full_hit: false,
};

// ─── chat ao vivo e enquetes ─────────────────────────────────────────────────────────────────────

const ROOM_ID = '01a17700-0000-7000-8000-000000000001';
const fanAuthor = { profile_id: FAN_ID, nickname: 'verdao_92', avatar_url: fanMe.data.avatar_url };
const chatMessage = {
  id: '01a17710-0000-7000-8000-000000000001',
  body: 'Vamos, Verdão! Hoje é dia!',
  author: fanAuthor,
  created_at: '2026-11-29T21:58:00.000Z',
};
const roomPoll = {
  id: '01a17720-0000-7000-8000-000000000001',
  scope: 'room' as const,
  community_id: null,
  fixture_id: ID.event2,
  kind: 'free' as const,
  question: null,
  auto_kind: 'first_scorer' as const,
  question_i18n: {
    'pt-BR': 'Quem marca o primeiro gol?',
    es: '¿Quién marca el primer gol?',
    en: 'Who scores the first goal?',
  },
  open: true,
  closes_at: '2026-11-29T22:45:00.000Z',
  total_votes: 812,
  my_option_id: null,
  options: [
    {
      id: '01a17730-0000-7000-8000-000000000001',
      label: null,
      person: { id: ID.veiga, name: 'Raphael Veiga' },
      team: null,
      votes: 503,
      share: 0.62,
    },
    {
      id: '01a17730-0000-7000-8000-000000000002',
      label: null,
      person: { id: pedroP.id, name: 'Pedro' },
      team: null,
      votes: 309,
      share: 0.38,
    },
  ],
  created_at: '2026-11-29T21:00:00.000Z',
};
const chatRoom = {
  data: {
    room_id: ROOM_ID,
    fixture_id: ID.event2,
    state: 'open' as const,
    opens_at: '2026-11-29T21:00:00.000Z',
    closes_at: '2026-11-30T00:30:00.000Z',
    settings: { slow_mode_seconds: 5, strictness: 'standard' as const, max_chars: 280 },
    messages: [chatMessage],
    pinned: null,
    reactions: { fire: 1204, clap: 380 },
    game_messages: [
      {
        id: '01a17740-0000-7000-8000-000000000001',
        kind: 'goal' as const,
        minute: 23,
        extra: null,
        team: { id: ID.palmeiras, name: 'Palmeiras', crest_url: teamLogo(ID.palmeiras) },
        player: 'Raphael Veiga',
        score: { home: 1, away: 0 },
        cancelled: false,
        text: {
          'pt-BR': "GOL do Palmeiras! Raphael Veiga, aos 23'.",
          es: "¡GOL de Palmeiras! Raphael Veiga, a los 23'.",
          en: "GOAL for Palmeiras! Raphael Veiga, 23'.",
        },
        created_at: '2026-11-29T22:24:00.000Z',
        updated_at: '2026-11-29T22:24:00.000Z',
      },
    ],
    highlights: [
      {
        id: '0193a8f2-7c41-7d10-9e6b-3f2a1c4d5e66',
        body: 'Big chance for Palmeiras! Who scores next? Vote in the poll.',
        host_label: 'Your Brand',
        minute: 23,
        created_at: '2026-11-29T22:24:30.000Z',
      },
    ],
  },
};
const chatConfig = {
  data: {
    open_before_minutes: 60,
    close_after_minutes: 30,
    slow_mode_seconds: 5,
    strictness: 'standard' as const,
    event_kinds: [
      'kickoff' as const,
      'goal' as const,
      'red_card' as const,
      'half_time' as const,
      'full_time' as const,
    ],
    flood_max_per_minute: 10,
    flood_block_seconds: 180,
    auto_polls: true,
    custom: [],
  },
};
const chatSponsor = {
  data: {
    scope: 'competition' as const,
    sponsor: {
      id: '01a17750-0000-7000-8000-000000000001',
      name: 'Example Sponsor',
      link_url: 'https://sponsor.example.com',
      logo_light_url: `${ASSETS}/sponsors/example-light.svg`,
      logo_dark_url: `${ASSETS}/sponsors/example-dark.svg`,
    },
    pinned_text: 'This room is presented by Example Sponsor.',
    brand_color: '#0057b8',
  },
};

// ─── Comunidades, consentimento do responsável e verificação de idade (#1629, 5ª leva) ───
const PAL_COMMUNITY_ID = '01a17800-0000-7000-8000-000000000001';
const palmeirasCommunity = {
  id: PAL_COMMUNITY_ID,
  name: 'Palmeiras',
  anchor: { type: 'participant' as const, id: ID.palmeiras, sport: 'football' },
  join_mode: 'open' as const,
  members: 48213,
  terms_version: 2,
  me: {
    membership: 'active' as const,
    pending_request: false,
    accepted_terms_version: 2,
    needs_acceptance: false,
  },
};
const teamsPF = {
  home: { id: ID.palmeiras, name: 'Palmeiras' },
  away: { id: ID.flamengo, name: 'Flamengo' },
};
const goalPost = {
  id: '01a17810-0000-7000-8000-000000000001',
  author: { kind: 'system' as const, profile_id: null, nickname: null, avatar_url: null },
  body: null,
  auto: {
    kind: 'goal',
    data: {
      ...teamsPF,
      minute: 23,
      extra: null,
      team: teamsPF.home,
      player: 'Raphael Veiga',
      score: { home: 1, away: 0 },
      cancelled: false,
      text: {
        'pt-BR': "23' ⚽ Gol: Palmeiras (Raphael Veiga). 1-0",
        es: "23' ⚽ Gol: Palmeiras (Raphael Veiga). 1-0",
        en: "23' ⚽ Goal: Palmeiras (Raphael Veiga). 1-0",
      },
    },
  },
  attachment: { type: 'event' as const, id: ID.event2 },
  photo_url: null,
  pinned: false,
  status: 'published' as const,
  likes: 1204,
  comments: 87,
  liked_by_me: true,
  created_at: '2026-11-29T22:23:41.000Z',
};
const memberPost = {
  id: '01a17810-0000-7000-8000-000000000002',
  author: { kind: 'member' as const, ...fanAuthor },
  body: 'Who is going to the stadium on Saturday? Meeting point at the usual spot, 2 hours before kickoff.',
  auto: null,
  attachment: { type: 'event' as const, id: ID.event2 },
  photo_url: null,
  pinned: false,
  status: 'published' as const,
  likes: 36,
  comments: 2,
  liked_by_me: false,
  created_at: '2026-11-27T14:05:00.000Z',
};
const pinnedPost = {
  id: '01a17810-0000-7000-8000-000000000003',
  author: { kind: 'staff' as const, profile_id: null, nickname: null, avatar_url: null },
  body: 'Welcome! Read the Community rules before posting. Match rooms open 1 hour before kickoff.',
  auto: null,
  attachment: null,
  photo_url: null,
  pinned: true,
  status: 'published' as const,
  likes: 412,
  comments: 0,
  liked_by_me: false,
  created_at: '2026-11-01T12:00:00.000Z',
};
const postComment = {
  id: '01a17820-0000-7000-8000-000000000001',
  author: { profile_id: '01a17500-0000-7000-8000-000000000003', nickname: 'porco_sp', avatar_url: null },
  body: "I'm in! See you there.",
  status: 'published' as const,
  created_at: '2026-11-27T14:31:12.000Z',
};
const guardianRequest = {
  request_id: '01a17900-0000-7000-8000-000000000001',
  status: 'pending' as const,
  expires_at: '2026-12-08T13:00:00.000Z',
  decided_at: null,
  created_at: '2026-12-01T13:00:00.000Z',
};
const guardianRevoked = { data: { revoked: true as const, revoked_at: '2026-12-03T09:12:00.000Z' } };
const GUARDIAN_TEXT = '2026-12-rascunho-4';
const ageCheck = {
  verification_id: '01a17910-0000-7000-8000-000000000001',
  status: 'pending' as const,
  method: null,
  decided_at: null,
  created_at: '2026-12-01T13:00:00.000Z',
};
const rankingNov = {
  data: {
    period: '2026-11',
    program_country: 'BR',
    provisional: false,
    entries: [
      { position: 1, profile_id: FAN_ID, nickname: 'verdao_92', points: 1840, full_hits: 9 },
      {
        position: 2,
        profile_id: '01a17500-0000-7000-8000-000000000002',
        nickname: 'mengao_10',
        points: 1795,
        full_hits: 8,
      },
    ],
  },
};

export const RESPONSE_EXAMPLES: Record<string, unknown> = {
  'GET /v1/communities': ex(CommunityList, {
    data: [
      palmeirasCommunity,
      {
        id: '01a17800-0000-7000-8000-000000000002',
        name: 'Brasileirão Série A',
        anchor: { type: 'competition', id: ID.serieA, sport: 'football' },
        join_mode: 'approval',
        members: 12890,
        terms_version: null,
        me: {
          membership: null,
          pending_request: true,
          accepted_terms_version: null,
          needs_acceptance: false,
        },
      },
    ],
  }),
  'GET /v1/communities/{communityId}': ex(CommunityDetail, {
    data: { ...palmeirasCommunity, features: { member_posts: true, chat: true, member_photos: false } },
  }),
  'GET /v1/communities/{communityId}/games': ex(CommunityGameList, {
    data: [
      {
        fixture_id: ID.event2,
        sport: 'football',
        competition: { id: ID.serieA, name: 'Brasileirão Série A' },
        starts_at: '2026-11-29T22:00:00.000Z',
        status: 'scheduled',
        participants: [
          { id: ID.palmeiras, name: 'Palmeiras', side: 'home' },
          { id: ID.flamengo, name: 'Flamengo', side: 'away' },
        ],
        room: {
          state: 'scheduled',
          opens_at: '2026-11-29T21:00:00.000Z',
          closes_at: '2026-11-30T01:00:00.000Z',
          href: `/v1/chat/rooms/${ID.event2}`,
        },
      },
    ],
  }),
  'GET /v1/communities/{communityId}/polls': ex(CommunityPollList, {
    data: [
      {
        ...roomPoll,
        id: '01a17720-0000-7000-8000-000000000002',
        scope: 'community',
        community_id: PAL_COMMUNITY_ID,
        fixture_id: null,
        auto_kind: null,
        question: 'Which kit should we wear in the derby?',
        question_i18n: null,
        closes_at: '2026-12-10T03:00:00.000Z',
        total_votes: 3120,
        my_option_id: '01a17730-0000-7000-8000-000000000011',
        options: [
          {
            id: '01a17730-0000-7000-8000-000000000011',
            label: 'Green home kit',
            person: null,
            team: null,
            votes: 1966,
            share: 0.63,
          },
          {
            id: '01a17730-0000-7000-8000-000000000012',
            label: 'White away kit',
            person: null,
            team: null,
            votes: 1154,
            share: 0.37,
          },
        ],
        created_at: '2026-12-01T15:00:00.000Z',
      },
    ],
    next: null,
  }),
  'GET /v1/communities/{communityId}/posts': ex(CommunityFeed, {
    data: { pinned: [pinnedPost], posts: [goalPost, memberPost] },
    next: memberPost.id,
  }),
  'POST /v1/communities/{communityId}/posts': ex(CommunityPostResponse, {
    data: { ...memberPost, likes: 0, comments: 0, created_at: '2026-11-27T14:05:00.000Z' },
  }),
  'GET /v1/communities/{communityId}/terms/{version}': ex(CommunityTerms, {
    data: {
      version: 2,
      text: 'Be respectful to other fans. No insults, discrimination, spam or links to other groups. Posts that break these rules are removed and may lead to removal from the Community.',
      published_at: '2026-11-15T12:00:00.000Z',
    },
  }),
  'POST /v1/communities/{communityId}/join': ex(CommunityJoinResponse, { data: { result: 'joined' } }),
  'GET /v1/posts/{postId}/comments': ex(CommunityComments, { data: [postComment], next: null }),
  'POST /v1/posts/{postId}/comments': ex(CommunityCommentResponse, { data: postComment }),
  'PUT /v1/posts/{postId}/like': ex(CommunityReactionResponse, { data: { liked: true, likes: 37 } }),
  'DELETE /v1/posts/{postId}/like': ex(CommunityReactionResponse, { data: { liked: false, likes: 36 } }),
  'GET /v1/fans/me/guardian-consent': ex(GuardianConsentLatest, { data: guardianRequest }),
  'POST /v1/fans/me/guardian-consent': ex(GuardianConsentRequestResponse, { data: guardianRequest }),
  'DELETE /v1/fans/me/guardian-consent': ex(GuardianConsentRevoked, guardianRevoked),
  'GET /v1/fans/{externalAccountId}/profiles/{externalProfileId}/guardian-consent': ex(GuardianConsentProof, {
    data: {
      consents: [
        {
          consent_id: '01a17920-0000-7000-8000-000000000001',
          request_id: guardianRequest.request_id,
          country: 'BR',
          locale: 'pt-BR',
          text_version: GUARDIAN_TEXT,
          features: ['read', 'predict', 'earnPoints'],
          method: 'self_declared',
          method_provider: null,
          age_confirmed_at: null,
          minor_voice: null,
          requested_at: '2026-12-01T13:00:00.000Z',
          granted_at: '2026-12-01T20:41:00.000Z',
          revoked: null,
          active: true,
          settings: [
            {
              changed_at: '2026-12-01T20:41:00.000Z',
              features: ['read', 'predict', 'earnPoints'],
              daily_minutes: 120,
            },
          ],
        },
      ],
      denials: [],
    },
  }),
  'POST /v1/guardian-consent/view': ex(GuardianConsentView, {
    data: {
      client: 'Example Sports',
      privacy_url: 'https://example-sports.com/privacy',
      country: 'BR',
      locale: 'pt-BR',
      method: 'self_declared',
      verification: 'not_needed',
      verification_methods: ['face', 'document'],
      features: ['read', 'predict', 'earnPoints', 'ranking'],
      text_version: GUARDIAN_TEXT,
      expires_at: guardianRequest.expires_at,
      status: 'pending',
      granted: null,
      estimation: null,
    },
  }),
  'POST /v1/guardian-consent/settings': ex(GuardianConsentSettings, {
    data: { features: ['read', 'predict'], daily_minutes: 60 },
  }),
  'POST /v1/guardian-consent/decide': ex(GuardianConsentDecision, { data: { decision: 'granted' } }),
  'POST /v1/guardian-consent/verify': ex(GuardianConsentVerifyStart, {
    data: {
      url: 'https://verify.didit.me/session/3b1f6c0e-8d2a-4f57-9c1e-2a7d5b9e4f10',
      expires_at: '2026-12-01T21:00:00.000Z',
    },
  }),
  'POST /v1/guardian-consent/revoke': ex(GuardianConsentRevoked, guardianRevoked),
  'GET /v1/fans/me/age-verification': ex(AgeVerificationLatest, {
    methods: ['face', 'document'],
    available_in_country: true,
    client: { name: 'Example Sports', privacy_url: 'https://example-sports.com/privacy' },
    data: { ...ageCheck, status: 'approved', method: 'estimated', decided_at: '2026-12-01T13:04:10.000Z' },
  }),
  'POST /v1/fans/me/age-verification': ex(AgeVerificationStart, {
    data: {
      ...ageCheck,
      url: 'https://verify.didit.me/session/9e2c4a71-5b0d-4c3e-8f6a-1d7b2e9c0a35',
      expires_at: '2026-12-01T14:00:00.000Z',
    },
  }),
  'GET /v1/game/rankings/{period}': ex(Ranking, rankingNov),
  'GET /v1/chat/config': ex(ChatConfig, chatConfig),
  'PUT /v1/chat/config': ex(ChatConfig, chatConfig),
  'GET /v1/chat/guidelines': ex(ChatGuidelines, {
    data: {
      version: 1,
      accepted_version: null,
      title: 'How the chat works',
      intro:
        'The chat is for cheering together. Teasing the rival is part of the game. Insulting people is not.',
      not_allowed_title: 'Not allowed here:',
      not_allowed: [
        'insulting anyone for their race, origin, religion, gender, sexual orientation, disability or any other trait',
        'threatening, harassing or humiliating another person',
        'betting, odds or sportsbook ads',
      ],
      who_writes:
        "Only people aged 18 or over can write. If you are 13 to 17, you can read and react. Children under 13 can't join.",
      consequences:
        'If you break a rule, your message may be blocked or removed, and you may be paused from writing for a while, suspended or banned. You can see penalties and ask for a review from your Profile.',
      report:
        'Saw something wrong? Tap "Report" on the message. Racism, threats and anything involving children are handled first.',
      accept: 'I have read and accept',
    },
  }),
  'GET /v1/chat/rooms/{fixtureId}': ex(ChatRoom, chatRoom),
  'PATCH /v1/chat/rooms/{fixtureId}': ex(ChatRoom, chatRoom),
  'GET /v1/chat/rooms/{fixtureId}/sponsor': ex(ChatSponsor, chatSponsor),
  'GET /v1/chat/rooms/{fixtureId}/sponsor/me': ex(ChatSponsor, chatSponsor),
  'POST /v1/chat/rooms/{fixtureId}/messages': ex(ChatMessageResponse, {
    data: { ...chatMessage, status: 'published' },
  }),
  'POST /v1/chat/rooms/{fixtureId}/reactions': ex(ChatReactionResponse, { data: { accepted: true } }),
  'GET /v1/chat/rooms/{fixtureId}/polls': ex(CommunityPollList, { data: [roomPoll], next: null }),
  'GET /v1/polls/{pollId}': ex(CommunityPollResponse, { data: roomPoll }),
  'POST /v1/polls': ex(CommunityPollResponse, {
    data: {
      ...roomPoll,
      total_votes: 0,
      options: roomPoll.options.map((o) => ({ ...o, votes: 0, share: 0 })),
    },
  }),
  'PATCH /v1/polls/{pollId}': ex(CommunityPollResponse, { data: { ...roomPoll, open: false } }),
  'POST /v1/polls/{pollId}/votes': ex(CommunityPollResponse, {
    data: { ...roomPoll, total_votes: 813, my_option_id: roomPoll.options[0]!.id },
  }),
  'GET /v1/achievements': ex(AchievementCatalog, {
    data: {
      program_country: 'BR',
      achievements: [
        {
          id: ACH_ID,
          sport: 'football',
          category: 'participation',
          family: 'loyalty',
          stepped: true,
          seasonal: true,
          name: { pt: 'Fiel ao time', es: 'Fiel al equipo', en: 'Faithful fan' },
          description: {
            pt: 'Assista aos jogos do seu time do coração.',
            es: 'Mira los partidos de tu equipo.',
            en: "Watch your favorite team's matches.",
          },
          steps: [
            { step: 1, threshold: 5, card_key: 'football.loyalty.favorite_games.1' },
            { step: 2, threshold: 10, card_key: 'football.loyalty.favorite_games.2' },
            { step: 3, threshold: 20, card_key: 'football.loyalty.favorite_games.3' },
          ],
          ends_at: null,
        },
      ],
    },
  }),
  'GET /v1/achievements/{achievementId}/earners': ex(AchievementEarners, {
    data: {
      achievement_id: ACH_ID,
      season: '2026',
      total: 214,
      earners: [{ profile_id: FAN_ID, nickname: 'verdao_92', avatar_url: fanMe.data.avatar_url, step: 2 }],
    },
  }),
  'GET /v1/fans/me/achievements': ex(FanAchievements, {
    data: { program_country: 'BR', achievements: [fanAchievement] },
  }),
  'GET /v1/fans/me/cards': ex(FanCards, { data: { program_country: 'BR', cards: [fanCard] } }),
  'GET /v1/fans/me/prizes': ex(FanPrizes, {
    data: {
      program_country: 'BR',
      prizes: [
        {
          award_id: '01a17620-0000-7000-8000-000000000001',
          campaign_id: CAMPAIGN_ID,
          campaign_title: { pt: 'Ranking de novembro', en: 'November ranking' },
          prize_id: '01a17630-0000-7000-8000-000000000001',
          kind: 'physical',
          name: { pt: 'Camisa oficial autografada', en: 'Signed official jersey' },
          status: 'awarded',
          position: 1,
          awarded_at: '2026-12-01T03:10:00.000Z',
          code: null,
        },
      ],
    },
  }),
  'GET /v1/rankings/{period}': ex(Ranking, rankingNov),
  'GET /v1/rankings/{period}/me': ex(MyRanking, {
    data: {
      period: '2026-11',
      program_country: 'BR',
      position: 1,
      points: 1840,
      full_hits: 9,
      provisional: false,
    },
  }),
  'GET /v1/predictions/open': ex(OpenPredictions, {
    data: {
      event_id: ID.event2,
      sport: 'football',
      lock_at: '2026-11-29T22:00:00.000Z',
      open: true,
      kinds: ['exact_score', 'winner', 'quantity'],
      winner_picks: ['home', 'draw', 'away'],
      floors: { corners: 8, cards: 3 },
      predictions: [exactScore],
      server_time: '2026-11-29T18:00:00.000Z',
    },
  }),
  'GET /v1/pickem/{competitionId}': ex(PickemWeek, {
    data: {
      competition_id: ID.nfl,
      program_country: 'US',
      time_zone: 'America/New_York',
      week: pickemWeek,
      games: [
        {
          event_id: ID.event,
          starts_at: '2026-12-11T01:15:00.000Z',
          lock_at: '2026-12-11T01:15:00.000Z',
          status: 'finished',
          open: false,
          home: { id: ID.chiefs, name: 'Kansas City Chiefs', short_name: 'Chiefs' },
          away: { id: ID.broncos, name: 'Denver Broncos', short_name: 'Broncos' },
          score: { home: 27, away: 20 },
          pick: 'home',
          result: 'home',
          is_tiebreak: false,
        },
        {
          event_id: ID.event2,
          starts_at: '2026-12-15T01:15:00.000Z',
          lock_at: '2026-12-15T01:15:00.000Z',
          status: 'scheduled',
          open: true,
          home: { id: ID.packers, name: 'Green Bay Packers', short_name: 'Packers' },
          away: { id: ID.bears, name: 'Chicago Bears', short_name: 'Bears' },
          score: null,
          pick: 'away',
          result: null,
          is_tiebreak: true,
        },
      ],
      tiebreak: { event_id: ID.event2, subject: 'total_score', floor: 20, guess: 44, total: null },
      server_time: '2026-12-12T15:00:00.000Z',
    },
  }),
  'GET /v1/pickem/{competitionId}/standings': ex(PickemStandings, {
    data: {
      competition_id: ID.nfl,
      program_country: 'US',
      week: pickemWeek,
      standings: [
        {
          position: 1,
          profile_id: FAN_ID,
          nickname: 'blitz88',
          correct: 12,
          picks: 16,
          tiebreak_guess: 44,
          tiebreak_distance: 3,
          is_me: true,
        },
      ],
      me: {
        position: 1,
        profile_id: FAN_ID,
        nickname: 'blitz88',
        correct: 12,
        picks: 16,
        tiebreak_guess: 44,
        tiebreak_distance: 3,
        is_me: true,
      },
    },
  }),
  'PUT /v1/predictions/{eventId}': ex(SavedPredictions, {
    data: { event_id: ID.event2, predictions: [exactScore] },
  }),
  'GET /v1/fans/{externalAccountId}/profiles/{externalProfileId}/game': ex(FanGameSummary, {
    data: {
      profile_id: FAN_ID,
      program_country: 'BR',
      points: 1840,
      level: level4,
      achievements: [fanAchievement],
      cards: [fanCard],
    },
  }),
  'GET /v1/campaigns': ex(Campaigns, {
    data: {
      program_country: 'BR',
      time_zone: 'America/Sao_Paulo',
      campaigns: [
        {
          id: CAMPAIGN_ID,
          status: 'published',
          basis: 'ranking_month',
          period: '2026-11',
          starts_at: '2026-11-01T03:00:00.000Z',
          ends_at: '2026-12-01T03:00:00.000Z',
          title: { pt: 'Ranking de novembro', en: 'November ranking' },
          description: {
            pt: 'Os 3 primeiros do mês ganham prêmios.',
            en: 'The top 3 of the month win prizes.',
          },
          currency: 'BRL',
          sponsor_id: null,
          competition_id: null,
          prizes: [
            {
              id: '01a17630-0000-7000-8000-000000000001',
              kind: 'physical',
              name: { pt: 'Camisa oficial autografada', en: 'Signed official jersey' },
              description: { pt: 'Entregue pelo clube.', en: 'Delivered by the club.' },
              unit_value: 500,
              trigger: 'rank',
              rank_from: 1,
              rank_to: 1,
              level: null,
              achievement_id: null,
              step: null,
              quantity: 1,
            },
          ],
        },
      ],
    },
  }),
  'GET /v1/campaigns/{campaignId}/regulation': ex(CampaignRegulation, {
    data: {
      campaign_id: CAMPAIGN_ID,
      version: 1,
      locale: 'pt',
      body: '# Regulamento\n\n1. Participam torcedores maiores de 18 anos com Perfil no Brasil.\n2. …',
    },
  }),
  'GET /v1/broadcasts': ex(BroadcastList, {
    event_id: '019b0e7c-0000-7000-8000-00000000e001',
    country: 'BR',
    data: [
      {
        id: 'gsb_019b0e7c4d2a7f3e9a1b2c3d4e5f6a7b',
        event_id: '019b0e7c-0000-7000-8000-00000000e001',
        country: 'BR',
        broadcaster_id: 'globo',
        channel: 'TV Globo',
        status: 'confirmed',
        confidence: 0.95,
        first_confirmed_at: '2026-12-08T12:00:00Z',
        confirmed_at: '2026-12-13T09:00:00Z',
        post_match_confirmed: false,
        external_ids: [{ scheme: 'tenant', value: 'EP-2026-12-14-FLAxPAL' }],
      },
    ],
  }),
  'GET /v1/broadcasts/{id}': ex(Broadcast, broadcastExample),
  'PUT /v1/broadcasts/{id}/external-ids': ex(Broadcast, broadcastExample),
  'PUT /v1/channel-list': ex(ChannelListUpload, { ...channelListBase, duplicates: 0, truncated: 0 }),
  'POST /v1/channel-list/reprocess': ex(ChannelList, channelListBase),
  'POST /v1/channel-list/confirm': ex(ChannelList, {
    ...channelListBase,
    status: 'confirmed',
    confirmed_at: '2026-11-28T12:05:00.000Z',
    confirmed_matches: [channelMatch],
  }),
  'POST /v1/account/keys/rotate': ex(RotatedKey, {
    key: {
      id: 'key_01a15f02',
      prefix: '7b1e2c9d0a4f',
      key: 'gs_live_7b1e2c9d0a4f_••••••••',
      notice: 'Store this key now: it will not be shown again.',
    },
    previous: { ...liveKey, expiresAt: '2026-12-05T12:00:00.000Z' },
  }),
  'GET /v1/fans/me': ex(FanMe, fanMe),
  'PATCH /v1/fans/me': ex(FanMe, fanMe),
  'POST /v1/fans/tokens': ex(FanTokenResponse, {
    data: {
      token: 'gft_eyJ2IjoxLCJraWQiOi….Zm9v',
      expires_at: '2026-11-28T19:15:00.000Z',
      expires_in: 900,
      profile_id: FAN_ID,
    },
  }),
  'GET /v1/fans/me/wallet': ex(FanWallet, {
    data: [
      {
        program_country: 'BR',
        points: 1840,
        level: { level: 4, min_points: 1500, next_min_points: 2500 },
      },
    ],
  }),
  'GET /v1/fans/me/wallet/ledger': ex(FanLedger, {
    data: [
      {
        id: '01a17510-0000-7000-8000-000000000002',
        reason: 'prediction',
        points_delta: 30,
        points_after: 1840,
        reverts_id: null,
        note: null,
        created_at: '2026-11-23T00:05:00.000Z',
      },
      {
        id: '01a17510-0000-7000-8000-000000000001',
        reason: 'presence',
        points_delta: 10,
        points_after: 1810,
        reverts_id: null,
        note: null,
        created_at: '2026-11-22T23:55:00.000Z',
      },
    ],
    program_country: 'BR',
    next_before: null,
  }),
  'GET /v1/fans/me/blocks': ex(FanBlocks, {
    data: [{ profile_id: '01a17500-0000-7000-8000-000000000009', created_at: '2026-11-20T21:30:00.000Z' }],
  }),
  'GET /v1/fans/me/sanctions': ex(FanSanctions, {
    data: [
      {
        id: '01a17520-0000-7000-8000-000000000001',
        level: 'mute',
        scope: 'place',
        scope_id: '01a17530-0000-7000-8000-000000000001',
        reason: 'Repeated messages (flood).',
        starts_at: '2026-11-22T22:40:00.000Z',
        ends_at: '2026-11-22T22:43:00.000Z',
        revoked_at: null,
        active: false,
        appeals: [],
      },
    ],
  }),
  'POST /v1/fans/me/sanctions/{sanctionId}/appeals': ex(FanAppealResponse, {
    data: {
      appeal_id: '01a17540-0000-7000-8000-000000000001',
      stage: 1,
      route: 'team',
      due_at: '2026-11-25T22:40:00.000Z',
    },
  }),
  'POST /v1/fans/me/presence': ex(FanPresenceResponse, {
    data: {
      counted: true,
      reason: null,
      interaction_due: false,
      heartbeat_s: 60,
      present: 1284,
      server_time: '2026-11-29T22:31:00.000Z',
    },
  }),
  'GET /v1/events/{eventId}/presence': ex(EventPresence, { data: { event_id: ID.event2, present: 1284 } }),
  'POST /v1/moderation/reports': ex(ModerationReportResponse, {
    data: { case_id: '01a17550-0000-7000-8000-000000000001', hidden: false, duplicate: false },
  }),
  'GET /v1/channel-list': ex(ChannelList, {
    status: 'review',
    ai_status: 'not_needed',
    source: 'm3u',
    default_country: 'BR',
    markets: ['BR'],
    processed_at: '2026-11-28T12:00:00.000Z',
    confirmed_at: null,
    channels: [
      {
        index: 11,
        name: 'Globo SP HD',
        group: 'Open TV',
        operator_channel_id: 'globo.sp',
        operator_channel_number: '5',
      },
      {
        index: 12,
        name: 'Premiere FC HD',
        group: 'Sports',
        operator_channel_id: 'premiere.fc',
        operator_channel_number: '121',
      },
    ],
    matches: [channelMatch],
    confirmed_matches: [],
  }),
  'GET /v1/screens/{id}': ex(PublicScreen, {
    id: '01a17410-0000-7000-8000-00000000c001',
    version: 3,
    theme: null,
    ref_kinds: {},
    screen: {
      schema: 1,
      context: 'event',
      sport: 'football',
      locale: 'pt-BR',
      market: 'BR',
      blocks: [
        { id: 'b1', type: 'widget', kind: 'match_card' },
        {
          id: 'b2',
          type: 'tabs',
          tabs: [
            {
              id: 't1',
              label: { 'pt-BR': 'Minuto a minuto', en: 'Live' },
              blocks: [{ id: 'b3', type: 'widget', kind: 'match_timeline' }],
            },
            {
              id: 't2',
              label: { 'pt-BR': 'Confronto', en: 'Head to head' },
              blocks: [{ id: 'b4', type: 'widget', kind: 'head_to_head' }],
            },
          ],
        },
      ],
    },
  }),
  'GET /v1/widgets/{id}/channel-guide': ex(ChannelGuide, {
    widget_id: '01a17410-0000-7000-8000-000000000001',
    date: '2026-11-29',
    country: 'BR',
    status: 'ok',
    channels: ['Premiere FC HD'],
    entries: [{ event: upcoming, channels: ['Premiere FC HD'] }],
  }),
  'GET /v1/shop/{kind}/{id}': ex(ShopEntity, shopEntity),
  'GET /v1/widgets/{id}/shop': ex(ShopEntity, shopEntity),
  'GET /v1/navigation': ex(Navigation, {
    sports: [
      {
        slug: 'football',
        name: 'Football',
        competitions: 76,
        events: 2413,
        has_data: true,
        mirror: null,
      },
    ],
    countries: [{ code: 'BR', name: 'Brazil', flag: `${ASSETS}/flags/br.svg`, confederation: conmebol }],
    confederations: [{ ...conmebol, countries: ['AR', 'BR', 'UY'] }],
  }),
  'GET /v1/platforms': ex(list(Platform), { data: [claroTv] }),
  'GET /v1/platforms/{id}/lineup': ex(PlatformLineup, {
    platform: claroTv,
    plans: [
      {
        id: 'claro-tv-plus-br-top',
        name: 'Top HD',
        channels: [
          { ...globo, id: globo.id, access: 'included' },
          { ...premiere, access: 'addon' },
        ],
        services: [],
      },
    ],
  }),
  'GET /v1/explore/agenda': ex(ExploreAgenda, {
    generated_at: '2026-11-28T12:00:00.000Z',
    window: exploreWindow,
    total: 2413,
    days: [
      { date: '2026-11-28', count: 312 },
      { date: '2026-11-29', count: 455 },
    ],
    day: null,
    facets: {
      sports: [{ slug: 'football', count: 1980 }],
      countries: [{ code: 'BR', count: 140 }],
      competitions: [{ id: ID.serieA, slug: serieA.slug, sport: 'football', name: serieA.name, count: 10 }],
    },
    highlights: [upcoming],
    data: [upcoming],
    next_cursor: 'eyJvZmZzZXQiOjUwfQ',
  }),
  'GET /v1/explore/summary': ex(ExploreSummary, {
    generated_at: '2026-11-28T12:00:00.000Z',
    window: exploreWindow,
    sports: [
      {
        slug: 'football',
        name: 'Football',
        competitions: 76,
        participants: 9094,
        upcoming: 1980,
        live: 14,
        top_competitions: [serieAFacet],
      },
    ],
    countries: [
      {
        code: 'BR',
        name: 'Brazil',
        flag: `${ASSETS}/flags/br.svg`,
        confederation: conmebol,
        competitions: 14,
        main_competition: serieAFacet,
        top_teams: [{ ...palmeiras, colors: palmeirasFull.colors }],
        upcoming: 140,
        live: 2,
        highlight: upcoming,
        announced: [],
      },
    ],
    confederations: [{ ...conmebol, countries: ['AR', 'BR', 'UY'] }],
  }),
  'GET /v1/teams/{id}/career': ex(RaceCareer, {
    participant_id: SENNA_ID,
    kind: 'driver',
    profile: {
      first_name: 'Ayrton',
      last_name: 'Senna',
      number: 12,
      birth_date: '1960-03-21',
      birth_place: 'São Paulo',
      birth_country: BR,
    },
    current_season: null,
    competition: { id: '01a17200-0000-7000-8000-000000000201', slug: 'formula-1', name: 'Formula 1' },
    totals: {
      seasons: 11,
      races: 161,
      wins: 41,
      poles: 65,
      podiums: 80,
      fastest_laps: 19,
      points: 614,
      titles: 3,
      top10: 96,
      dnfs: 63,
      best_finish: { position: 1, count: 41 },
      best_grid: { position: 1, count: 65 },
      sprint: { races: 0, points: 0, wins: 0, podiums: 0, poles: 0, top10: 0 },
    },
    titles: [1988, 1990, 1991],
    best_finish: 1,
    first_race: sennaRace(1, 'Brazilian Grand Prix', '1984-03-25', null),
    first_win: sennaRace(2, 'Portuguese Grand Prix', '1985-04-21', 1),
    last_race: sennaRace(3, 'San Marino Grand Prix', '1994-05-01', null),
    teams: [{ ...mclaren, from: 1988, to: 1993 }],
    teammates: [{ ...prost, logo: null, races: 32, seasons: [1988, 1989] }],
    seasons: [
      {
        year: 1988,
        position: 1,
        final: true,
        points: 90,
        races: 16,
        wins: 8,
        poles: 13,
        podiums: 11,
        fastest_laps: 3,
        top10: 14,
        dnfs: 2,
        sprint: { races: 0, points: 0, wins: 0, podiums: 0, poles: 0, top10: 0 },
        number: 12,
        teams: [mclaren],
        car: sennaPhoto('Senna mclaren 1988.jpg', 'car', 1988),
      },
    ],
    portrait: sennaPhoto('Senna imola89.jpg', 'portrait', null),
    highlight: { season: 1988, car: sennaPhoto('Senna mclaren 1988.jpg', 'car', 1988) },
  }),
  'GET /v1/teams/{id}/editorial': ex(DriverEditorial, {
    participant_id: SENNA_ID,
    slug: 'f1-ayrton-senna',
    locale: 'en',
    text_locale: 'pt-BR',
    tier: 'legend',
    bio: {
      text: 'Três vezes campeão mundial de Fórmula 1 (1988, 1990 e 1991), todas pela McLaren.',
      sources: ['https://www.formula1.com/en/information/drivers-hall-of-fame-ayrton-senna'],
    },
    style: {
      kind: 'aggressive',
      text: 'Agressivo nas ultrapassagens e implacável na classificação.',
      sources: ['https://www.formula1.com/en/information/drivers-hall-of-fame-ayrton-senna'],
    },
    strengths: [
      { key: 'qualifying', text: '65 pole positions na carreira.', source: null },
      { key: 'wet_weather', text: 'Referência em pista molhada.', source: null },
    ],
    moments: [
      {
        year: 1985,
        race: 'Portuguese Grand Prix',
        event_id: '01a17210-0000-7000-8000-000000000002',
        wet: true,
        text: 'Primeira vitória, sob chuva forte no Estoril.',
        source: null,
      },
    ],
    rivalries: [
      {
        driver: { id: prost.id, f1db_id: 'alain-prost', name: prost.name },
        text: 'Companheiros na McLaren em 1988 e 1989, decidiram dois títulos entre si.',
        source: null,
      },
    ],
    review_status: 'approved',
  }),
  'GET /v1/teams/{id}/traits': ex(DriverTraits, {
    participant_id: SENNA_ID,
    tier: 'legend',
    circuits: {
      criterion: { order: ['wins', 'podiums'], min_races: 3 },
      favorites: [
        {
          circuit: { id: 'monaco', venue_id: null, name: 'Circuit de Monaco' },
          races: 10,
          wins: 6,
          poles: 5,
          podiums: 8,
          best_finish: 1,
          avg_finish: 2.1,
        },
      ],
      all: [],
    },
    qualifying_vs_race: {
      races: 161,
      poles: 65,
      pole_rate: 0.4,
      avg_grid: 3.1,
      avg_finish: 3.4,
      avg_positions_gained: -0.3,
      label: 'qualifier',
      grid_duel_rate: 0.77,
      race_duel_rate: 0.66,
    },
    teammates: {
      career: { grid: { won: 124, lost: 37 }, race: { won: 70, lost: 36 } },
      by_teammate: [
        {
          teammate: prost,
          seasons: [1988, 1989],
          races: 32,
          grid: { won: 25, lost: 7 },
          race: { won: 14, lost: 11 },
        },
      ],
      by_season: [
        {
          year: 1988,
          teammate: prost,
          team: { id: mclaren.id, name: mclaren.name },
          races: 16,
          grid: { won: 14, lost: 2 },
          race: { won: 8, lost: 6 },
        },
      ],
    },
    consistency: {
      races: 161,
      dnfs: 63,
      dnf_rate: 0.39,
      points: 614,
      points_per_start: 3.81,
      streaks: {
        wins: {
          length: 4,
          from: {
            event_id: '01a17210-0000-7000-8000-000000000004',
            name: 'United States Grand Prix',
            year: 1991,
          },
          to: { event_id: '01a17210-0000-7000-8000-000000000005', name: 'Monaco Grand Prix', year: 1991 },
        },
        podiums: {
          length: 8,
          from: { event_id: '01a17210-0000-7000-8000-000000000006', name: 'Mexican Grand Prix', year: 1988 },
          to: { event_id: '01a17210-0000-7000-8000-000000000007', name: 'Belgian Grand Prix', year: 1988 },
        },
        points: {
          length: 8,
          from: { event_id: '01a17210-0000-7000-8000-000000000006', name: 'Mexican Grand Prix', year: 1988 },
          to: { event_id: '01a17210-0000-7000-8000-000000000007', name: 'Belgian Grand Prix', year: 1988 },
        },
      },
    },
  }),
  'GET /v1/sports/formula-1/legends': ex(RaceLegends, {
    data: [
      {
        id: SENNA_ID,
        name: 'Ayrton Senna',
        first_name: 'Ayrton',
        last_name: 'Senna',
        country: BR,
        titles: [1988, 1990, 1991],
        wins: 41,
        races: 161,
        podiums: 80,
        seasons: { from: 1984, to: 1994 },
        active: false,
        criteria: ['titles', 'wins'],
        highlight: {
          season: 1988,
          team: {
            ...mclaren,
            constructor_name: 'McLaren',
            livery: {
              primary: '#e4002b',
              secondary: '#ffffff',
              gradient: 'linear-gradient(9deg, #000 0%, #e4002b 100%)',
              source: 'https://commons.wikimedia.org/wiki/File:McLaren_MP4-4.jpg',
            },
          },
          number: 12,
          car: sennaPhoto('Senna mclaren 1988.jpg', 'car', 1988),
        },
        portrait: sennaPhoto('Senna imola89.jpg', 'portrait', null),
      },
    ],
  }),
  'GET /v1/events/{id}/card': ex(EventFightCard, {
    card: {
      id: '01a17300-0000-7000-8000-000000000201',
      name: 'UFC 300: Pereira vs. Hill',
      starts_at: '2024-04-13T22:00:00.000Z',
      ends_at: '2024-04-14T06:00:00.000Z',
    },
    fights: [mmaFight],
  }),
  'GET /v1/teams/{id}/overview': ex(TeamOverview, {
    team: palmeirasFull,
    season: null,
    seasons: [{ year: 2026, labels: ['2026'], events: 64, has_incidents: true, current: true }],
    standings: [
      {
        competition: compRef,
        season: season2026,
        group: null,
        rank: 1,
        points: 74,
        played: 36,
        won: 22,
        drawn: 8,
        lost: 6,
        goal_diff: 31,
        form: 'WWDLW',
        description: 'Libertadores group stage',
      },
    ],
    competitions: [
      {
        competition: compRef,
        season: season2026,
        group: null,
        campaign: {
          status: 'league',
          stage_kind: null,
          label: { en: '1st place' },
          detail: null,
          rank: 1,
          points: 74,
          opponent: null,
          decided_by_event_id: null,
          ongoing: true,
        },
      },
    ],
    form: [
      { event_id: ID.event, result: 'W', score: '2-1' },
      { event_id: '01a17100-0000-7000-8000-000000000001', result: 'W', score: '3-0' },
    ],
    last_events: [event],
    live_event: null,
    next_event: upcoming,
  }),
  'GET /v1/people/{id}/overview': ex(PersonOverview, {
    person: wevertonPerson,
    nationality_ref: BR,
    role: 'player',
    position: 'Goalkeeper',
    number: 21,
    current_team: { ...palmeiras, colors: palmeirasFull.colors },
    season: 2026,
    seasons: [
      { year: 2026, appearances: 41, goals: 0 },
      { year: 2025, appearances: 58, goals: 0 },
    ],
    totals: {
      appearances: 41,
      starts: 41,
      minutes: 3690,
      goals: 0,
      assists: 0,
      yellow_cards: 3,
      red_cards: 0,
      rating: 7.02,
    },
    stats: [
      {
        appearances: 33,
        starts: 33,
        minutes: 2970,
        goals: 0,
        assists: 0,
        yellow_cards: 2,
        red_cards: 0,
        rating: 7.05,
        competition: compRef,
        season: season2026,
        team: palmeiras,
        source: 'provider',
      },
    ],
    career: [
      {
        team: palmeiras,
        from: 2018,
        to: 2026,
        seasons: [2026, 2025, 2024],
        appearances: 480,
        goals: 0,
        current: true,
      },
    ],
    transfers: [
      {
        date: '2018-01-10',
        type: 'Transfer',
        from: {
          id: '01a15fc2-0000-7000-8000-000000000102',
          name: 'Athletico Paranaense',
          logo: teamLogo('01a15fc2-0000-7000-8000-000000000102'),
        },
        to: { id: ID.palmeiras, name: 'Palmeiras', logo: teamLogo(ID.palmeiras) },
      },
    ],
    trophies: [{ league: 'Copa Libertadores', country: 'World', season: '2021', place: 'Winner' }],
    sidelined: [],
    media: [{ kind: 'photo', url: weverton.photo, mirrored: true }],
    recent_matches: [
      {
        event,
        team_id: ID.palmeiras,
        started: true,
        minutes: 90,
        rating: 7.4,
        goals: 0,
        assists: 0,
        yellow_cards: 0,
        red_cards: 0,
      },
    ],
  }),
  'GET /v1/teams/{id}/statistics': ex(TeamStatistics, {
    team_id: ID.palmeiras,
    sport: 'football',
    data: {
      competition: compRef,
      season: season2026,
      form: 'WWDLW',
      record: { played: hah(18, 18), won: hah(12, 9), drawn: hah(4, 5), lost: hah(2, 4) },
      goals: {
        scored: hah(34, 25),
        conceded: hah(12, 17),
        scored_average: { home: 1.89, away: 1.39, total: 1.64 },
        conceded_average: { home: 0.67, away: 0.94, total: 0.81 },
        scored_by_minute: [
          { from: 0, to: 15, count: 8 },
          { from: 76, to: 90, count: 14 },
        ],
        conceded_by_minute: [
          { from: 0, to: 15, count: 4 },
          { from: 76, to: 90, count: 7 },
        ],
        scored_lines: [{ line: 2.5, over: 14, under: 22 }],
        conceded_lines: [{ line: 1.5, over: 9, under: 27 }],
      },
      clean_sheets: hah(10, 7),
      failed_to_score: hah(1, 4),
      streaks: { wins: 6, draws: 2, losses: 1 },
      biggest: {
        win: { home: { for: 4, against: 0 }, away: { for: 3, against: 0 } },
        loss: { home: { for: 0, against: 1 }, away: { for: 1, against: 3 } },
        scored: { home: 4, away: 3 },
        conceded: { home: 2, away: 3 },
      },
      penalties: { scored: 5, missed: 1, total: 6 },
      formations: [
        { formation: '4-2-3-1', played: 24 },
        { formation: '4-3-3', played: 12 },
      ],
      cards: {
        yellow: 71,
        red: 3,
        yellow_by_minute: [{ from: 76, to: 90, count: 22 }],
        red_by_minute: [{ from: 76, to: 90, count: 2 }],
      },
      updated_at: '2026-11-28T23:10:00.000Z',
    },
    available: [{ competition: compRef, season: season2026 }],
  }),
  'GET /v1/teams/{id}/transfers': ex(TransferList, {
    scope: { type: 'team', id: ID.palmeiras, name: 'Palmeiras', logo: teamLogo(ID.palmeiras) },
    since: '2025-11-28',
    data: [transferIn],
  }),
  'GET /v1/competitions/{id}/transfers': ex(TransferList, {
    scope: { type: 'competition', id: ID.serieA, name: serieA.name, logo: serieA.logo },
    since: '2025-11-28',
    data: [transferIn],
  }),
  'GET /v1/teams/{id}/photos': ex(TeamPhotos, {
    photos: [
      {
        url: `${ASSETS}/acervo/football/teams/${ID.palmeiras}/squad-2026.webp`,
        width: 1600,
        height: 900,
        role: 'portrait',
        season: 2026,
        credit: {
          source: 'Wikimedia Commons',
          title: 'File:Palmeiras squad 2026.jpg',
          page_url: 'https://commons.wikimedia.org/wiki/File:Palmeiras_squad_2026.jpg',
          author: 'Example Author',
          author_url: null,
          license: 'CC BY-SA 4.0',
          license_url: 'https://creativecommons.org/licenses/by-sa/4.0/',
          credit: null,
          share_alike: true,
          text: 'Photo: Example Author / Wikimedia Commons · CC BY-SA 4.0',
        },
      },
    ],
  }),
  'GET /v1/competitions/{id}/context': ex(CompetitionContext, {
    competition: {
      id: ID.serieA,
      slug: serieA.slug,
      name: serieA.name,
      nickname: 'Brasileirão',
      logo: serieA.logo,
      type: 'league',
    },
    season: season2026,
    format: 'league',
    groups: [
      {
        name: null,
        leader: { rank: 1, points: 74, played: 36, participant: palmeiras },
        zones: [
          {
            id: 'libertadores_group_stage',
            kind: 'qualification',
            label: 'the Libertadores group stage',
            from: 1,
            to: 4,
            teams: [
              { rank: 1, points: 74, played: 36, participant: palmeiras },
              { rank: 2, points: 71, played: 36, participant: flamengo },
            ],
          },
        ],
      },
    ],
    bracket: [],
    decisive_events: [upcoming],
  }),
  'GET /v1/events/{id}/context': ex(EventContext, {
    event_id: ID.event2,
    locale: 'en',
    data: [
      {
        kind: 'scenario',
        locale: 'en',
        text: 'Palmeiras lead by three points with two rounds left: a win at home seals the title.',
        sentences: ['Palmeiras lead by three points with two rounds left.', 'A win at home seals the title.'],
        origin: 'llm',
        model: 'deepseek-chat',
        confidence: 0.92,
        review_status: 'auto',
        generated_at: '2026-11-28T12:00:00.000Z',
        fits: { tv: true, mobile: true, web: true },
        sources: [{ kind: 'core', ref: 'core.standings', url: null }],
      },
    ],
  }),
  'GET /v1/derbies': ex(list(DerbySummary), { data: [choqueRei] }),
  'GET /v1/derbies/upcoming': ex(list(UpcomingDerby), { data: [{ ...choqueReiNext, derby: choqueRei }] }),
  'GET /v1/derbies/{slug}': ex(Derby, {
    ...choqueRei,
    labels: { 'pt-BR': 'Choque-Rei', en: 'Choque-Rei' },
    first_match: null,
    origin: "Rivalry between two of São Paulo's biggest clubs.",
    trivia: ['One of the four big derbies in São Paulo state.'],
    text_locale: 'en',
    sources: ['https://pt.wikipedia.org/wiki/Choque-Rei'],
    next_event: choqueReiNext,
    all_time: {
      matches: 340,
      draws: 105,
      teams: [
        { slug: 'palmeiras', wins: 120, goals: 470 },
        { slug: 'sao-paulo', wins: 115, goals: 455 },
      ],
      basis: 'all',
      as_of: '2026-07-19',
      sources: ['https://pt.wikipedia.org/wiki/Choque-Rei'],
      review_status: 'approved',
    },
    retrospect: {
      available: true,
      source: 'core',
      scope: 'database',
      since: 2013,
      matches: 40,
      draws: 12,
      teams: [
        { slug: 'palmeiras', wins: 16, goals: 52 },
        { slug: 'sao-paulo', wins: 12, goals: 41 },
      ],
      biggest_wins: [choqueReiMatch],
      last_5: [choqueReiMatch],
      first_match_at: '2013-02-03T17:00:00-02:00',
      last_match_at: choqueReiMatch.starts_at,
    },
  }),
  'GET /v1/teams/{id}/semantic': ex(TeamSemantic, {
    slug: 'palmeiras',
    participant_id: ID.palmeiras,
    kind: 'club',
    country: 'BR',
    name: 'Palmeiras',
    official_name: 'Sociedade Esportiva Palmeiras',
    short_name: 'Palmeiras',
    abbreviation: 'PAL',
    logo: teamLogo(ID.palmeiras),
    city: 'São Paulo',
    region: 'SP',
    founded: '1914-08-26',
    colors: ['green', 'white'],
    nicknames: ['Verdão', 'Porco'],
    mascot: 'Periquito',
    fans: { demonym: 'palmeirense', group_nicknames: ['Família Palmeiras'] },
    rallying_cries: ['Avanti, Palestra!'],
    stadium: {
      name: 'Allianz Parque',
      nicknames: ['Arena Palmeiras'],
      former_names: [{ name: 'Palestra Itália', until: '2010-07-09' }],
      city: 'São Paulo',
    },
    rivals: [rivalSaoPaulo],
    identity: ['Founded by Italian immigrants as Palestra Itália.'],
    text_locale: 'en',
    copy_hints: { locale: 'pt-BR', cheer: ['Vai, Verdão!'], nicknames: ['Verdão'] },
    world_cup_titles: null,
    sources: ['https://www.palmeiras.com.br'],
    review_status: 'approved',
  }),
  'GET /v1/teams/{id}/rivals': ex(TeamRivals, { team: semPalmeiras, data: [rivalSaoPaulo] }),
  'GET /v1/glossary': ex(Glossary, {
    locale: 'pt-BR',
    source_locale: 'pt-BR',
    data: [
      {
        key: 'secar',
        term: 'secar',
        meaning: 'To root against a rival in a match it is playing.',
        example: 'Hoje é dia de secar o rival.',
        category: 'rivalry',
        copy_intents: ['rivalry'],
        requires: 'declared_rival',
        regions: [],
        note: null,
        sources: ['editorial'],
        review_status: 'approved',
      },
    ],
  }),
  'GET /v1/copy': ex(CopySuggestion, {
    locale: 'pt-BR',
    permission: {
      allowed_intents: ['inform', 'anticipate', 'cheer'],
      max_tone: 3,
      rule: 'Afinidade declarada: torcida liberada até o tom 3.',
    },
    selection: {
      key: 'pt-BR.cheer-3',
      template: 'Vai, {team}!',
      text: 'Vai, Verdão!',
      intent: 'cheer',
      tone: 3,
      max_tone: 3,
      downgraded: false,
      confidence: 'HIGH',
      review_status: 'approved',
    },
  }),
  'GET /v1/multisport/games': ex(list(GamesSummary), { data: [paris] }),
  'GET /v1/multisport/games/{slug}': ex(GamesDetail, {
    ...paris,
    competitions: [
      {
        id: '01a16830-0000-7000-8000-000000000001',
        slug: 'olympics-football-women',
        name: 'Olympic Football Tournament, Women',
        sport: 'football',
        gender: 'W',
        season: { year: 2024, label: '2024' },
        provider_league_id: '524',
      },
    ],
  }),
  'GET /v1/multisport/games/{slug}/medals': ex(MedalTable, {
    games: paris,
    sort: 'gold',
    data_quality: msQuality,
    sources: msSources,
    data: [
      {
        rank: 1,
        noc: { code: 'USA', name: 'United States', iso2: 'US' },
        gold: 40,
        silver: 44,
        bronze: 42,
        total: 126,
        rank_by_gold: 1,
        rank_by_total: 1,
      },
      {
        rank: 20,
        noc: nocBra,
        gold: 3,
        silver: 7,
        bronze: 10,
        total: 20,
        rank_by_gold: 20,
        rank_by_total: 12,
      },
    ],
  }),
  'GET /v1/multisport/games/{slug}/schedule': ex(page(ScheduleUnit), {
    data: [{ ...floorUnit, phase: { code: 'FNL', name: 'Final' }, event: floorEvent }],
    next_cursor: null,
  }),
  'GET /v1/multisport/games/{slug}/events/{id}': ex(MsEventDetail, {
    ...floorEvent,
    games: { slug: paris.slug, name: paris.name },
    event_date: '2024-08-05',
    phases: [
      {
        code: 'FNL',
        name: 'Final',
        units: [
          {
            ...floorUnit,
            results: [
              {
                participant: { id: MS_ID.rebeca, kind: 'athlete', name: 'Rebeca Andrade', noc: 'BRA' },
                rank: 1,
                value: '14.166',
                type: 'POINTS',
                irm: null,
                records: [],
              },
              {
                participant: { id: MS_ID.biles, kind: 'athlete', name: 'Simone Biles', noc: 'USA' },
                rank: 2,
                value: '14.133',
                type: 'POINTS',
                irm: null,
                records: [],
              },
            ],
          },
        ],
      },
    ],
    medals: [rebecaGold],
  }),
  'GET /v1/multisport/games/{slug}/nocs/{noc}/athletes': ex(Delegation, {
    games: paris,
    noc: nocBra,
    basis: 'medals_and_results',
    data: [
      {
        person_id: MS_ID.rebeca,
        name: 'Rebeca Andrade',
        gender: 'F',
        birth_date: '1999-05-08',
        medals: { gold: 1, silver: 2, bronze: 1, total: 4 },
        events: [{ id: MS_ID.floor, name: floorEvent.name, medal: 'G' }],
      },
    ],
  }),
  'GET /v1/multisport/games/{slug}/today/{noc}': ex(NocToday, {
    games: paris,
    noc: nocBra,
    date: '2024-08-05',
    tz: 'Europe/Paris',
    units: [{ ...floorUnit, phase: { code: 'FNL', name: 'Final' }, event: floorEvent }],
    medals: [{ ...rebecaGold, event: floorEvent }],
    medal_data_quality: msQuality,
    medal_chances: null,
    where_to_watch: null,
  }),
  'GET /v1/multisport/history/medals': ex(MedalHistory, {
    nocs: [nocBra],
    data: [
      {
        games: { slug: paris.slug, type: 'OG', season: 'summer', year: 2024, name: paris.name },
        noc: 'BRA',
        gold: 3,
        silver: 7,
        bronze: 10,
        total: 20,
        rank_by_gold: 20,
        rank_by_total: 12,
        data_quality: msQuality,
      },
    ],
    totals: [{ noc: 'BRA', gold: 3, silver: 7, bronze: 10, total: 20 }],
    withheld: [],
    withheld_total: 0,
    sources: msSources,
  }),
  'GET /v1/equestrian/overview': ex(EqOverview, {
    notice: eqNotice,
    dataset: {
      provider: 'fei-public',
      package: 'latam-jumping-2026-11',
      package_sha256: null,
      imported_at: '2026-11-20T12:00:00.000Z',
    },
    coverage: {
      athletes: { complete: 120, partial: 35, not_collected: 410 },
      by_country: [
        { country: eqBra, athletes: 180, results: 5400, first: '2001-03-10', last: '2026-11-16' },
        { country: eqArg, athletes: 95, results: 2900, first: '2002-04-21', last: '2026-10-18' },
      ],
      horses: { detailed: 640, pending: 1210 },
      competitions: { total: 2300, full_standings: 410 },
      results: 18500,
      rounds: 3200,
      note: 'Public FEI pages; coverage varies by athlete.',
    },
    highlights: [
      {
        ...eqWerthein,
        history_coverage: 'complete',
        results: 210,
        first_result: '2009-05-02',
        last_result: '2026-10-18',
        horses: 14,
        wins: 18,
      },
    ],
    recent_competitions: [eqGpSummary],
    championships: [
      { key: 'athens_2004_jumping', name: 'Athens 2004 Jumping', start: '2004-08-20', rounds: 380 },
    ],
    rankings: [eqRanking],
  }),
  'GET /v1/equestrian/athletes': ex(page(EqAthleteSummary), {
    data: [
      {
        ...eqWerthein,
        history_coverage: 'complete',
        results: 210,
        first_result: '2009-05-02',
        last_result: '2026-10-18',
        horses: 14,
        wins: 18,
      },
    ],
    next_cursor: null,
  }),
  'GET /v1/equestrian/athletes/{id}': ex(EqAthleteDetail, {
    ...eqWerthein,
    name_as_published: 'WERTHEIN Lucas',
    gender: 'male',
    birth_date: '1980-01-01',
    nationality: 'ARG',
    registry_status: 'active',
    coverage: {
      history: 'complete',
      displayed_total_raw: '210 Competition(s) / 11 Page(s)',
      collected_results: 210,
      results_in_base: 210,
      note: 'All pages shown by the source were read.',
    },
    stats: {
      results: 210,
      classified: 188,
      wins: 18,
      podiums: 41,
      first_result: '2009-05-02',
      last_result: '2026-10-18',
      by_year: [
        { year: 2026, results: 24, wins: 3 },
        { year: 2025, results: 31, wins: 2 },
      ],
      prize_by_currency: [{ currency: 'USD', amount: 412000, results: 63 }],
    },
    horses: [{ ...eqWarren, results: 42, first: '2021-02-14', last: '2026-10-18', best_position: 1 }],
    rankings: [eqRanking],
    rounds: 6,
    championships: [{ key: 'athens_2004_jumping', name: 'Athens 2004 Jumping', rounds: 6 }],
    disagreements: [],
    source: eqSource,
    notice: eqNotice,
  }),
  'GET /v1/equestrian/horses': ex(page(EqHorseSummary), {
    data: [{ ...eqWarren, results: 42, riders: 2, last_result: '2026-10-18' }],
    next_cursor: null,
  }),
  'GET /v1/equestrian/horses/{id}': ex(EqHorseDetail, {
    ...eqWarren,
    birth_name: 'WARREN',
    birth_date: '2012-01-01',
    gender: 'gelding',
    color: 'bay',
    studbook: 'KWPN',
    breeder: null,
    sire: 'Cornet Obolensky',
    dam: 'Odessa',
    dam_sire: 'Nabab de Reve',
    birth_country: 'NED',
    admin_nf: 'ARG',
    owners: [{ name: 'Werthein Stables', nationality: 'ARG', since_raw: '2020', percentage_raw: '100%' }],
    riders: [{ ...eqWerthein, results: 42, first: '2021-02-14', last: '2026-10-18' }],
    stats: { results: 42, wins: 6, podiums: 13 },
    rankings: [],
    source: { ...eqSource, kind: 'horse_profile', url: 'https://data.fei.org/Horse/Details.aspx?p=NED04702' },
    notice: eqNotice,
  }),
  'GET /v1/equestrian/competitions': ex(page(EqCompetitionSummary), {
    data: [eqGpSummary],
    next_cursor: null,
  }),
  'GET /v1/equestrian/competitions/{id}': ex(EqCompetitionDetail, {
    ...eqGpSummary,
    article_text: 'Two rounds, the second one against the clock.',
    schedule_number: '12',
    fei_reference_code: '2026_CI_0123_S_S_01',
    completeness: {
      all_entries_observed: true,
      displayed_entries: 40,
      entries_in_base: 40,
      note: 'Full results list read.',
    },
    standings: [eqResult],
    championship_key: null,
    source: { ...eqSource, kind: 'competition_entry', url: 'https://data.fei.org/Result/ResultList.aspx' },
    notice: eqNotice,
  }),
  'GET /v1/equestrian/championships/{key}': ex(EqChampionship, {
    key: 'athens_2004_jumping',
    name: 'Athens 2004 Jumping',
    start: '2004-08-20',
    end: '2004-08-27',
    competition_id: EQ_ID.athens,
    stages: [{ stage: 'qualifier_1', date: '2004-08-20', observations: 77 }],
    rounds: [
      {
        id: '01a16750-0000-7000-8000-000000000001',
        event_key: 'athens_2004_jumping',
        stage: 'qualifier_1',
        date: '2004-08-20',
        date_precision: 'day',
        athlete: { id: EQ_ID.pessoa, fei_id: '10002321', name: 'Rodrigo Pessoa', country: eqBra },
        athlete_name_as_published: 'PESSOA Rodrigo',
        horse: null,
        horse_name_as_published: 'BALOUBET DU ROUET',
        country: eqBra,
        bib: '18',
        rank_raw: '1',
        status: 'completed',
        penalties_jumping: 0,
        penalties_time: 0,
        score: 0,
        score_raw: '0',
        score_semantics: 'penalties',
        time_seconds: 77.41,
        source: { ...eqSource, kind: 'official_report', url: null, pdf_page: 112 },
      },
    ],
    teams: [],
    disagreements: [],
    notice: eqNotice,
  }),
  'GET /v1/equestrian/rankings': ex(list(EqRankingObservation), { data: [eqRanking] }),
  'GET /v1/equestrian/results': ex(page(EqResult), { data: [eqResult], next_cursor: null }),
  'GET /v1/sports': ex(list(Sport), {
    data: [
      { slug: 'football', name: 'Football', competitions: 412, mirror: null },
      { slug: 'basketball', name: 'Basketball', competitions: 96, mirror: null },
      { slug: 'formula-1', name: 'Formula 1', competitions: 1, mirror: null },
    ],
  }),
  'GET /v1/countries': ex(list(Country), {
    data: [
      {
        code: 'AR',
        name: 'Argentina',
        ioc_code: 'ARG',
        confederation: 'CONMEBOL',
        flag: `${ASSETS}/flags/ar.svg`,
      },
      {
        code: 'BR',
        name: 'Brazil',
        ioc_code: 'BRA',
        confederation: 'CONMEBOL',
        flag: `${ASSETS}/flags/br.svg`,
      },
    ],
  }),
  'GET /v1/competitions': ex(page(CompetitionSummary), {
    data: [
      serieA,
      {
        ...serieA,
        id: ID.libertadores,
        slug: 'libertadores',
        name: 'Libertadores',
        official_name: 'CONMEBOL Libertadores',
        nicknames: ['Glória Eterna', 'Liberta'],
        type: 'cup',
        country: null,
        level: null,
        order: null,
        logo: `${ASSETS}/acervo/football/competitions/${ID.libertadores}.png`,
      },
    ],
    next_cursor: 'eyJvZmZzZXQiOjJ9',
  }),
  'GET /v1/competitions/{id}': ex(Competition, {
    ...serieA,
    logo_source: 'acervo',
    logo_formats: {
      svg: null,
      png: serieA.logo,
      webp: `${ASSETS}/acervo/football/competitions/${ID.serieA}.webp`,
    },
    logo_sizes: null,
    logo_credit: null,
    trophy_nickname: 'Taça do Brasileirão',
    external_ids: { wikidata: 'Q206813' },
    seasons: [
      {
        year: 2026,
        label: '2026',
        start_date: '2026-01-28',
        end_date: '2026-12-06',
        current: true,
        coverage: null,
      },
      {
        year: 2025,
        label: '2025',
        start_date: '2025-03-29',
        end_date: '2025-12-07',
        current: false,
        coverage: null,
      },
    ],
  }),
  'GET /v1/competitions/{id}/seasons/{season}/standings': ex(Standings, {
    competition_id: ID.serieA,
    sport: 'football',
    season: { year: 2026, label: '2026' },
    groups: [
      {
        name: null,
        display_name: null,
        table: null,
        table_key: null,
        current: null,
        source: 'provider',
        rows: [
          {
            rank: 1,
            participant: palmeiras,
            points: 71,
            played: 34,
            won: 21,
            drawn: 8,
            lost: 5,
            ot_won: null,
            ot_lost: null,
            goals_for: 58,
            goals_against: 26,
            goal_diff: 32,
            form: 'WWDWW',
            description: 'Promotion - CONMEBOL Libertadores',
          },
          {
            rank: 2,
            participant: flamengo,
            points: 68,
            played: 34,
            won: 20,
            drawn: 8,
            lost: 6,
            ot_won: null,
            ot_lost: null,
            goals_for: 61,
            goals_against: 29,
            goal_diff: 32,
            form: 'LWWDW',
            description: 'Promotion - CONMEBOL Libertadores',
          },
        ],
      },
    ],
    source: 'provider',
    updated_at: '2026-11-22T21:05:00.000Z',
  }),
  'GET /v1/events': ex(page(Event), {
    data: [event, upcoming],
    next_cursor: 'eyJzdGFydHNfYXQiOiIyMDI2LTExLTI5In0',
  }),
  'GET /v1/events/live': ex(list(Event), { data: [live] }),
  'GET /v1/events/{id}': ex(Event, event),
  'GET /v1/events/{id}/timeline': ex(EventTimeline, {
    event_id: ID.event,
    status: 'finished',
    status_detail: 'Full time',
    live: false,
    clock: null,
    score: { home: 2, away: 1 },
    incidents: [
      {
        ...incidentBase,
        sequence: 1,
        minute: 27,
        type: 'Goal',
        detail: 'Normal Goal',
        team: homeSide,
        player: veigaP,
        assist: floresP,
        kind: 'goal',
        clock: clock('first_half', 27, "27'"),
        occurred_at: '2026-11-22T19:28:41Z',
        weight: 90,
        key_moment: true,
        flags: ['opener'],
        score_after: { home: 1, away: 0 },
        scoring_team: homeSide,
        narration: 'Palmeiras score! Raphael Veiga opens the scoring. Palmeiras 1–0 Flamengo.',
      },
      {
        ...incidentBase,
        sequence: 2,
        minute: 58,
        type: 'Goal',
        detail: 'Normal Goal',
        team: awaySide,
        player: pedroP,
        assist: arrascaetaP,
        kind: 'goal',
        clock: clock('second_half', 58, "58'"),
        occurred_at: '2026-11-22T20:16:05Z',
        weight: 90,
        key_moment: true,
        flags: ['equalizer'],
        score_after: { home: 1, away: 1 },
        scoring_team: awaySide,
        narration: 'Flamengo level it! Pedro scores. Palmeiras 1–1 Flamengo.',
      },
      {
        ...incidentBase,
        sequence: 3,
        minute: 81,
        type: 'Goal',
        detail: 'Normal Goal',
        team: homeSide,
        player: floresP,
        kind: 'goal',
        clock: clock('second_half', 81, "81'"),
        occurred_at: '2026-11-22T20:39:12Z',
        weight: 100,
        key_moment: true,
        flags: ['go_ahead', 'decisive'],
        score_after: { home: 2, away: 1 },
        scoring_team: homeSide,
        narration: 'Palmeiras ahead again! José Manuel López makes it 2–1.',
      },
    ],
    markers: [
      {
        kind: 'kickoff',
        clock: clock('first_half', 0, "0'"),
        occurred_at: '2026-11-22T19:01:04Z',
        occurred_at_source: 'provider',
      },
      {
        kind: 'full_time',
        clock: clock('second_half', 90, "90+5'"),
        occurred_at: '2026-11-22T20:54:30Z',
        occurred_at_source: 'provider',
      },
    ],
    shootout: null,
    venue_timezone: 'America/Sao_Paulo',
    data_freshness: { last_valid_at: '2026-11-22T21:02:11.000Z', is_stale: false },
    generated_at: '2026-11-22T21:02:12.000Z',
  }),
  'GET /v1/events/{id}/lineups': ex(EventLineups, {
    event_id: ID.event,
    available: true,
    lineups: [
      {
        team: homeSide,
        formation: '4-2-3-1',
        coach: { id: ID.coach, name: 'Abel Ferreira' },
        start_xi: [
          { person: { id: weverton.id, name: weverton.name }, number: 21, position: 'G', grid: '1:1' },
          { person: { id: veigaP.id, name: veigaP.name }, number: 23, position: 'M', grid: '4:2' },
          { person: { id: floresP.id, name: floresP.name }, number: 42, position: 'F', grid: '5:1' },
        ],
        substitutes: [{ person: { id: null, name: 'Marcelo Lomba' }, number: 1, position: 'G', grid: null }],
      },
      {
        team: awaySide,
        formation: '4-3-3',
        coach: { id: null, name: 'Filipe Luís' },
        start_xi: [
          { person: { id: arrascaetaP.id, name: arrascaetaP.name }, number: 10, position: 'M', grid: '3:2' },
          { person: { id: pedroP.id, name: pedroP.name }, number: 9, position: 'F', grid: '4:2' },
        ],
        substitutes: [],
      },
    ],
  }),
  'GET /v1/events/{id}/stats': ex(EventStats, {
    event_id: ID.event,
    available: true,
    teams: [
      {
        team: homeSide,
        statistics: [
          {
            type: 'Ball Possession',
            value: '46%',
            code: 'possession_pct',
            label: 'Ball possession',
            numeric: 46,
            source: 'provider',
          },
          {
            type: 'Total Shots',
            value: 14,
            code: 'shots_total',
            label: 'Total shots',
            numeric: 14,
            source: 'provider',
          },
          {
            type: 'expected_goals',
            value: '1.84',
            code: 'xg',
            label: 'Expected goals (xG)',
            numeric: 1.84,
            source: 'provider',
          },
        ],
      },
      {
        team: awaySide,
        statistics: [
          {
            type: 'Ball Possession',
            value: '54%',
            code: 'possession_pct',
            label: 'Ball possession',
            numeric: 54,
            source: 'provider',
          },
          {
            type: 'Total Shots',
            value: 11,
            code: 'shots_total',
            label: 'Total shots',
            numeric: 11,
            source: 'provider',
          },
          {
            type: 'expected_goals',
            value: '1.12',
            code: 'xg',
            label: 'Expected goals (xG)',
            numeric: 1.12,
            source: 'provider',
          },
        ],
      },
    ],
    players: [
      {
        team: homeSide,
        players: [
          {
            person: { id: floresP.id, name: floresP.name },
            statistics: { minutes: 90, rating: '8.1', goals: 1, assists: 1, shots: 4 },
          },
        ],
      },
    ],
  }),
  'GET /v1/events/{id}/where-to-watch': ex(WhereToWatch, {
    event_id: ID.event2,
    country: 'BR',
    status: 'resolved',
    message: null,
    options: [
      {
        id: '01a16010-0000-7000-8000-000000000001',
        provider: 'Globo',
        provider_id: globo.id,
        channel: 'TV Globo',
        medium: 'free_tv',
        access_model: 'free',
        region: 'SP, RJ, MG',
        watch_url: 'https://globoplay.globo.com/',
        confidence: 0.95,
        status: 'confirmed',
        last_verified_at: '2026-11-27T14:10:00.000Z',
        sources: [{ publisher: 'ge.globo.com', url: 'https://ge.globo.com/' }],
        logo: globo.logo,
        logo_dark: null,
      },
      {
        id: '01a16010-0000-7000-8000-000000000002',
        provider: 'Premiere',
        provider_id: premiere.id,
        channel: 'Premiere',
        medium: 'pay_tv',
        access_model: 'subscription',
        region: null,
        watch_url: null,
        confidence: 0.9,
        status: 'confirmed',
        last_verified_at: '2026-11-27T14:10:00.000Z',
        sources: [{ publisher: 'ge.globo.com', url: 'https://ge.globo.com/' }],
        logo: premiere.logo,
        logo_dark: premiere.logo_dark,
      },
    ],
    to_confirm: [],
    availability: {
      free_tv: [globo],
      pay_tv_channels: [premiere],
      platforms: [
        {
          platform: {
            id: '01a16020-0000-7000-8000-000000000001',
            slug: 'claro-tv-plus',
            name: 'Claro TV+',
            kind: 'pay_tv_operator',
            country: 'BR',
            broadcaster_id: null,
            logo: `${ASSETS}/platforms/claro-tv-plus.svg`,
            logo_dark: null,
            logo_credit: null,
          },
          plans: [
            {
              id: '01a16030-0000-7000-8000-000000000001',
              name: 'Claro TV+ Top',
              access: 'addon',
              via_channels: [{ ...premiere, access: 'addon' }],
              included_services: [],
            },
          ],
        },
      ],
      your_operator: null,
      channel_status: 'confirmed',
      match_channel: {
        phase: 'pre',
        state: 'confirmed',
        headline: 'Broadcast by Globo and Premiere',
        hint: null,
        channels: [
          {
            ...globo,
            channel: 'TV Globo',
            medium: 'free_tv',
            confirmed_at: '2026-11-27T14:10:00.000Z',
            post_match: false,
            source: {
              publisher: 'ge.globo.com',
              url: 'https://ge.globo.com/',
              excerpt: 'Globo (for SP, RJ and MG) and Premiere broadcast the match.',
              kind: 'press',
            },
          },
        ],
      },
    },
    updated_at: '2026-11-27T14:10:00.000Z',
  }),
  'GET /v1/broadcasters': ex(list(Broadcaster), { data: [espn] }),
  'GET /v1/broadcasters/{id}': ex(Broadcaster, espn),
  'POST /v1/stream/token': ex(StreamToken, {
    data: {
      token: 'gst_eyJ2IjoxLCJ0Ijoi….Zm9v',
      expires_at: '2026-11-22T19:05:00.000Z',
      expires_in: 300,
    },
  }),
  'GET /v1/chat/rooms/{fixtureId}/feed': ex(ChatFeed, {
    data: {
      fixture_id: ID.event,
      state: 'open',
      batches: [
        {
          id: 'b_000184',
          messages: [
            {
              id: '01a16100-0000-7000-8000-000000000001',
              body: 'What a goal from Veiga!',
              author: {
                profile_id: '01a16200-0000-7000-8000-000000000001',
                nickname: 'verdao_1914',
                avatar_url: null,
              },
              created_at: '2026-11-22T19:28:55.000Z',
            },
          ],
        },
        { id: 'b_000185', crowd: true, omitted: 37, messages: [] },
      ],
      removed: [],
      polls: [],
      reactions: { ball: 412, fire: 128 },
      highlights: [
        {
          id: '0194f3a2-7b10-7c3e-9f1a-2b3c4d5e6f70',
          body: 'Goal! Tell us in the chat who was the best on the pitch.',
          host_label: 'Your Brand',
          minute: 63,
          created_at: '2026-06-14T20:03:12.000Z',
        },
      ],
      game_messages: [
        {
          id: '01a16300-0000-7000-8000-000000000001',
          kind: 'goal',
          minute: 27,
          extra: null,
          team: { id: ID.palmeiras, name: 'Palmeiras', crest_url: teamLogo(ID.palmeiras) },
          player: 'Raphael Veiga',
          score: { home: 1, away: 0 },
          cancelled: false,
          text: {
            'pt-BR': "27' Gol do Palmeiras! Raphael Veiga. Palmeiras 1 x 0 Flamengo",
            es: "27' ¡Gol de Palmeiras! Raphael Veiga. Palmeiras 1-0 Flamengo",
            en: "27' Palmeiras goal! Raphael Veiga. Palmeiras 1–0 Flamengo",
          },
          created_at: '2026-11-22T19:28:45.000Z',
          updated_at: '2026-11-22T19:28:45.000Z',
        },
      ],
    },
  }),
  'GET /v1/events/{id}/h2h': ex(HeadToHead, {
    event_id: ID.event2,
    participants: [
      { id: ID.palmeiras, name: 'Palmeiras', logo: palmeiras.logo, colors: event.participants[0]!.colors },
      { id: ID.flamengo, name: 'Flamengo', logo: flamengo.logo, colors: event.participants[1]!.colors },
    ],
    summary: {
      scope: 'database',
      since: 2022,
      played: 10,
      draws: 3,
      teams: [
        { id: ID.palmeiras, wins: 4, goals: 13 },
        { id: ID.flamengo, wins: 3, goals: 11 },
      ],
    },
    all_time: null,
    events: [event],
  }),
  'GET /v1/events/{id}/odds': ex(EventOdds, {
    event_id: ID.event2,
    sport: 'football',
    home: palmeiras,
    away: flamengo,
    markets: [
      {
        key: 'match_winner',
        selections: [
          { key: 'home', line: null, average: 2.1, best: 2.25, bookmakers: 14 },
          { key: 'draw', line: null, average: 3.3, best: 3.45, bookmakers: 14 },
          { key: 'away', line: null, average: 3.4, best: 3.6, bookmakers: 14 },
        ],
      },
      {
        key: 'goals_over_under',
        selections: [
          { key: 'over', line: 2.5, average: 2.05, best: 2.15, bookmakers: 12 },
          { key: 'under', line: 2.5, average: 1.75, best: 1.8, bookmakers: 12 },
        ],
      },
    ],
    bookmakers: 14,
    updated_at: '2026-11-28T12:00:00.000Z',
  }),
  'GET /v1/events/{id}/predictions': ex(EventPredictions, {
    event_id: ID.event2,
    sport: 'football',
    home: palmeiras,
    away: flamengo,
    prediction: {
      winner: { side: 'home', participant_id: ID.palmeiras, win_or_draw: true },
      probabilities: { home: 45, draw: 28, away: 27 },
      goals: { total: { side: 'under', line: 2.5 }, home: null, away: null },
      comparison: [
        { key: 'form', home: 62, away: 38 },
        { key: 'attack', home: 55, away: 45 },
        { key: 'total', home: 56, away: 44 },
      ],
      recent_form: {
        home: {
          form: 80,
          attack: 70,
          defense: 75,
          goals_for: 9,
          goals_against: 3,
          goals_for_average: 1.8,
          goals_against_average: 0.6,
        },
        away: {
          form: 60,
          attack: 75,
          defense: 55,
          goals_for: 10,
          goals_against: 6,
          goals_for_average: 2,
          goals_against_average: 1.2,
        },
      },
    },
    updated_at: '2026-11-28T12:00:00.000Z',
  }),
  'GET /v1/countries/{code}': ex(CountryDetail, brazil),
  'GET /v1/countries/{code}/competitions': ex(CountryCompetitions, {
    country: brazil,
    sports: [
      {
        sport: { slug: 'football', name: 'Football' },
        groups: [
          {
            scope: 'domestic',
            label: 'Domestic competitions',
            competitions: [{ ...serieA, scope: 'domestic', confederations: [] }],
          },
          {
            scope: 'continental_clubs',
            label: 'Continental club cups',
            competitions: [
              {
                ...serieA,
                id: ID.libertadores,
                slug: 'libertadores',
                name: 'Libertadores',
                official_name: 'CONMEBOL Libertadores',
                nicknames: ['Glória Eterna'],
                type: 'cup',
                country: null,
                level: null,
                order: null,
                logo: `${ASSETS}/acervo/football/competitions/${ID.libertadores}.png`,
                scope: 'continental_clubs',
                confederations: ['CONMEBOL'],
              },
            ],
          },
        ],
      },
    ],
  }),
  'GET /v1/venues/{id}': ex(Venue, {
    id: ID.allianz,
    name: 'Allianz Parque',
    city: 'São Paulo',
    country: BR,
    capacity: 43713,
    surface: 'artificial turf',
    image: `${ASSETS}/venues/${ID.allianz}.webp`,
    provider_name: 'Allianz Parque',
    former_names: [
      { name: 'Palestra Itália', from: null, until: '2010-07-09', origin: 'curated', confidence: 'high' },
    ],
    home_teams: [{ ...palmeiras, provider_name: 'Palmeiras' }],
  }),
  'GET /v1/account': ex(Account, {
    tenant: {
      id: 'tn_01a15f',
      slug: 'acme-sports',
      name: 'Acme Sports',
      plan: 'fan_experience',
      modules: ['core_data', 'where_to_watch', 'engage'],
      markets: ['BR', 'AR'],
      sports: ['football', 'basketball'],
      rateLimitPerMinute: 600,
      dailyRequestQuota: 200000,
      coverage: { packages: ['sport.nba'], countries: ['AR', 'BR', 'GB-ENG'], competitions: [] },
    },
    key: { ...liveKey, effectiveModules: ['core_data', 'where_to_watch', 'engage'] },
  }),
  'GET /v1/account/keys': ex(z.object({ data: z.array(AccountKey) }), {
    data: [
      liveKey,
      {
        ...liveKey,
        id: 'key_01a15f02',
        prefix: '7b21e04c9a3f',
        env: 'test',
        label: 'Staging',
        lastUsedAt: null,
      },
    ],
  }),
  'GET /v1/account/usage': ex(UsageReport, {
    from: '2026-11-21',
    to: '2026-11-22',
    dailyRequestQuota: 200000,
    total: 48210,
    days: [
      {
        day: '2026-11-21',
        total: 21877,
        routes: [
          { route: 'GET /v1/events', requests: 12040 },
          { route: 'GET /v1/events/:id', requests: 9837 },
        ],
      },
      {
        day: '2026-11-22',
        total: 26333,
        routes: [
          { route: 'GET /v1/events/live', requests: 15112 },
          { route: 'GET /v1/events/:id/timeline', requests: 11221 },
        ],
      },
    ],
  }),
  'GET /v1/teams/{id}/events': ex(page(Event), { data: [upcoming, event], next_cursor: null }),
  'GET /v1/events/{id}/sidelined': ex(EventSidelined, {
    event_id: ID.event2,
    available: true,
    teams: [
      { team: homeSide, available: true, players: [injured] },
      { team: awaySide, available: true, players: [] },
    ],
  }),
  'GET /v1/teams/{id}/sidelined': ex(TeamSidelined, {
    team: homeSide,
    as_of: '2026-11-28',
    available: true,
    next_event_id: ID.event2,
    players: [injured],
  }),
  'GET /v1/competitions/{id}/champions': ex(CompetitionChampions, {
    competition: {
      id: ID.serieA,
      slug: serieA.slug,
      sport: 'football',
      name: serieA.name,
      logo: serieA.logo,
    },
    editions: [
      {
        season_year: 2025,
        season_label: '2025',
        decided_on: '2025-12-07',
        champion: flamengo,
        champion_name: 'Flamengo',
        runner_up: palmeiras,
      },
      {
        season_year: 2024,
        season_label: '2024',
        decided_on: '2024-12-08',
        champion: { id: ID.botafogo, name: 'Botafogo', short_name: 'BOT', logo: teamLogo(ID.botafogo) },
        champion_name: 'Botafogo',
        runner_up: palmeiras,
      },
    ],
    total_editions: 70,
    unlisted_champions: 0,
    ranking: [
      {
        rank: 1,
        name: 'Palmeiras',
        participant: palmeiras,
        titles: 12,
        seasons: ['2023', '2022', '2018', '2016'],
      },
      { rank: 2, name: 'Flamengo', participant: flamengo, titles: 9, seasons: ['2025', '2020', '2019'] },
    ],
    ranking_complete: true,
    coverage: { first_year: 1959, complete_through: 2025 },
  }),
  'GET /v1/competitions/{id}/seasons/{season}/leaders': ex(CompetitionLeaders, {
    competition_id: ID.serieA,
    sport: 'football',
    season: { year: 2026, label: '2026' },
    category: 'goals',
    data: [
      {
        rank: 1,
        person: { id: pedroP.id, name: pedroP.name, photo: `${ASSETS}/people/${pedroP.id}.webp` },
        team: flamengo,
        value: 21,
        appearances: 31,
        minutes: 2510,
        goals: 21,
        assists: 4,
        yellow_cards: 3,
        red_cards: 0,
      },
      {
        rank: 2,
        person: { id: floresP.id, name: floresP.name, photo: `${ASSETS}/people/${floresP.id}.webp` },
        team: palmeiras,
        value: 17,
        appearances: 32,
        minutes: 2388,
        goals: 17,
        assists: 6,
        yellow_cards: 5,
        red_cards: 0,
      },
    ],
    updated_at: '2026-11-22T21:05:00.000Z',
  }),
  'GET /v1/competitions/{id}/seasons/{season}/bracket': ex(Bracket, {
    competition_id: ID.libertadores,
    sport: 'football',
    season: { year: 2026, label: '2026' },
    rounds: [
      {
        stage_id: '01a16400-0000-7000-8000-000000000004',
        kind: 'semi_final',
        name: 'Semi-finals',
        ties: [
          {
            id: 'sf-1',
            home: palmeiras,
            away: flamengo,
            format: 'two_legs',
            legs: [
              {
                event_id: '01a16500-0000-7000-8000-000000000001',
                leg: 1,
                starts_at: '2026-10-21T00:30:00.000Z',
                status: 'finished',
                home_id: ID.palmeiras,
                score: { home: 2, away: 0 },
                penalty: null,
              },
              {
                event_id: '01a16500-0000-7000-8000-000000000002',
                leg: 2,
                starts_at: '2026-10-28T00:30:00.000Z',
                status: 'finished',
                home_id: ID.flamengo,
                score: { home: 1, away: 1 },
                penalty: null,
              },
            ],
            aggregate: { home: 3, away: 1 },
            wins: null,
            penalties: null,
            winner_id: ID.palmeiras,
            status: 'decided',
          },
        ],
      },
      {
        stage_id: '01a16400-0000-7000-8000-000000000005',
        kind: 'final',
        name: 'Final',
        ties: [
          {
            id: 'final',
            home: palmeiras,
            away: null,
            format: 'single',
            legs: [],
            aggregate: null,
            wins: null,
            penalties: null,
            winner_id: null,
            status: 'scheduled',
          },
        ],
      },
    ],
    updated_at: '2026-10-28T02:40:00.000Z',
  }),
  'GET /v1/teams': ex(page(TeamSummary), { data: [palmeirasTeam], next_cursor: null }),
  'GET /v1/teams/{id}': palmeirasFull,
  'GET /v1/teams/{id}/squad': ex(Squad, {
    team_id: ID.palmeiras,
    season: 2026,
    players: [
      {
        person: weverton,
        number: 21,
        position: 'Goalkeeper',
        stats: { appearances: 30, starts: 30, minutes: 2700, goals: 0, assists: 0 },
      },
      {
        person: {
          id: ID.veiga,
          name: 'Raphael Veiga',
          photo: `${ASSETS}/people/${ID.veiga}.webp`,
          nationality: 'Brazil',
          nationality_ref: BR,
          birth_date: '1995-06-19',
          age: 31,
        },
        number: 23,
        position: 'Midfielder',
        stats: { appearances: 31, starts: 26, minutes: 2245, goals: 9, assists: 7 },
      },
    ],
    coaches: [
      {
        person: {
          id: ID.coach,
          name: 'Abel Ferreira',
          photo: `${ASSETS}/people/${ID.coach}.webp`,
          nationality: 'Portugal',
          nationality_ref: { code: 'PT', name: 'Portugal' },
          birth_date: '1978-12-22',
          age: 47,
        },
        number: null,
        position: 'Coach',
        stats: null,
      },
    ],
    staff: [],
  }),
  'GET /v1/people/{id}': wevertonPerson,
  'GET /v1/search': ex(SearchResponse, {
    q: 'verdao',
    data: [
      {
        type: 'team',
        id: ID.palmeiras,
        slug: 'palmeiras',
        name: 'Palmeiras',
        matched: 'Verdão',
        match: 'exact',
        sport: 'football',
        country: 'BR',
        image: teamLogo(ID.palmeiras),
        detail: 'Brazil',
        event: null,
      },
      {
        type: 'event',
        id: ID.event2,
        slug: null,
        name: 'Palmeiras × Flamengo',
        matched: 'Verdão',
        match: 'contains',
        sport: 'football',
        country: 'BR',
        image: null,
        detail: 'Brasileirão Série A',
        event: {
          starts_at: upcoming.starts_at,
          status: 'scheduled',
          live: false,
          provisional: false,
          competition: 'Brasileirão Série A',
          participants: [palmeiras, flamengo],
        },
      },
    ],
  }),
  'GET /v1/fans/me/showcase': ex(FanShowcase, {
    data: {
      program_country: 'BR',
      level: 4,
      slots: 5,
      custom: true,
      items: [
        {
          kind: 'collection',
          id: 'football.comebacks',
          ref: 'collection:football.comebacks',
          name: { pt: 'Viradas', es: 'Remontadas', en: 'Comebacks' },
          step: null,
          at: '2026-11-30T23:41:00Z',
        },
        {
          kind: 'achievement',
          id: 'predictions.exact_score',
          ref: 'achievement:predictions.exact_score',
          name: { pt: 'Na mosca', es: 'En el blanco', en: 'Spot on' },
          step: 3,
          at: '2026-11-22T21:58:00Z',
        },
        {
          kind: 'achievement',
          id: 'loyalty.watched',
          ref: 'achievement:loyalty.watched',
          name: { pt: 'Fiel', es: 'Fiel', en: 'Loyal' },
          step: 2,
          at: '2026-11-09T22:05:00Z',
        },
      ],
    },
  }),
  'PUT /v1/fans/me/profile/showcase': ex(FanShowcase, {
    data: {
      program_country: 'BR',
      level: 4,
      slots: 5,
      custom: true,
      items: [
        {
          kind: 'collection',
          id: 'football.comebacks',
          ref: 'collection:football.comebacks',
          name: { pt: 'Viradas', es: 'Remontadas', en: 'Comebacks' },
          step: null,
          at: '2026-11-30T23:41:00Z',
        },
        {
          kind: 'achievement',
          id: 'predictions.exact_score',
          ref: 'achievement:predictions.exact_score',
          name: { pt: 'Na mosca', es: 'En el blanco', en: 'Spot on' },
          step: 3,
          at: '2026-11-22T21:58:00Z',
        },
        {
          kind: 'achievement',
          id: 'loyalty.watched',
          ref: 'achievement:loyalty.watched',
          name: { pt: 'Fiel', es: 'Fiel', en: 'Loyal' },
          step: 2,
          at: '2026-11-09T22:05:00Z',
        },
      ],
    },
  }),
  'GET /v1/fans/profiles/{profileId}': ex(FanPublicProfile, {
    data: {
      profile_id: '0193a4c1-5e2f-7b10-9c3d-4a5b6c7d8e9f',
      nickname: 'verdao_1914',
      frame: 'frame.derby',
      background: 'background.common.level_3',
      title: {
        id: 'title.never_give_up',
        name: { pt: 'Nunca se entrega', es: 'Nunca se entrega', en: 'Never Give Up' },
      },
      showcase: {
        level: null,
        slots: null,
        custom: true,
        items: [
          {
            kind: 'collection',
            id: 'football.comebacks',
            ref: 'collection:football.comebacks',
            name: { pt: 'Viradas', es: 'Remontadas', en: 'Comebacks' },
            step: null,
            at: '2026-11-30T23:41:00Z',
          },
          {
            kind: 'achievement',
            id: 'predictions.exact_score',
            ref: 'achievement:predictions.exact_score',
            name: { pt: 'Na mosca', es: 'En el blanco', en: 'Spot on' },
            step: 3,
            at: '2026-11-22T21:58:00Z',
          },
          {
            kind: 'achievement',
            id: 'loyalty.watched',
            ref: 'achievement:loyalty.watched',
            name: { pt: 'Fiel', es: 'Fiel', en: 'Loyal' },
            step: 2,
            at: '2026-11-09T22:05:00Z',
          },
        ],
      },
    },
  }),
  'GET /v1/fans/me/cosmetics': ex(FanCosmetics, {
    data: {
      program_country: 'BR',
      equipped: { frame: 'frame.derby', background: 'background.common.level_3', title: null },
      cosmetics: [
        {
          id: 'frame.derby',
          kind: 'frame',
          name: { pt: 'Dia de clássico', es: 'Día de clásico', en: 'Derby Day' },
          animated: false,
          unlock: { kind: 'collection', ref: 'football.derby_days', step: null },
          owned: true,
          equipped: true,
        },
        {
          id: 'frame.ever_present',
          kind: 'frame',
          name: { pt: 'Sempre presente', es: 'Siempre presente', en: 'Ever Present' },
          animated: true,
          unlock: { kind: 'achievement', ref: 'loyalty.watched', step: 5 },
          owned: false,
          equipped: false,
        },
        {
          id: 'background.common.level_3',
          kind: 'background',
          name: { pt: 'Amanhecer no campo', es: 'Amanecer en el campo', en: 'Dawn on the Field' },
          animated: false,
          unlock: { kind: 'level', ref: '3', step: null },
          owned: true,
          equipped: true,
        },
        {
          id: 'title.never_give_up',
          kind: 'title',
          name: { pt: 'Nunca se entrega', es: 'Nunca se entrega', en: 'Never Give Up' },
          animated: false,
          unlock: { kind: 'collection', ref: 'football.comebacks', step: null },
          owned: false,
          equipped: false,
        },
      ],
    },
  }),
  'PUT /v1/fans/me/profile/cosmetics': ex(FanEquippedCosmetics, {
    data: {
      program_country: 'BR',
      equipped: { frame: 'frame.derby', background: 'background.common.level_3', title: null },
    },
  }),
  'GET /v1/fans/me/collections': ex(FanCollections, {
    data: {
      program_country: 'BR',
      collections: [
        {
          collection_id: 'football.comebacks',
          sport: 'football',
          name: { pt: 'Viradas', es: 'Remontadas', en: 'Comebacks' },
          description: {
            pt: 'Dois gols atrás, três gols atrás, decisão nos pênaltis: quem não desiste merece uma Carta.',
            es: 'Dos goles abajo, tres goles abajo, definición por penales: quien no se rinde merece una Carta.',
            en: 'Two down, three down, settled on penalties: those who never give up earn a Card.',
          },
          unlock: { kind: 'title', id: 'title.never_give_up' },
          cards_total: 3,
          cards_owned: 2,
          completable: true,
          completed_at: null,
          cards: [
            {
              card_key: 'football.moments.comeback_three.1',
              rarity: 'legendary',
              owned: false,
              available: true,
            },
            { card_key: 'football.moments.comeback_two.1', rarity: 'historic', owned: true, available: true },
            { card_key: 'football.results.penalties_win.1', rarity: 'rare', owned: true, available: true },
          ],
        },
      ],
    },
  }),
  'GET /v1/communities/{communityId}/moderation/me': ex(CommunityModerationMe, {
    data: { role: 'volunteer', hide: true, mute_max_minutes: 60 },
  }),
  'POST /v1/posts/{postId}/hide': moderated,
  'POST /v1/comments/{commentId}/hide': moderated,
  'POST /v1/communities/{communityId}/members/{profileId}/mute': moderated,
  'POST /v1/trivia': ex(CommunityTriviaResponse, { data: triviaStaff }),
  'POST /v1/communities/{communityId}/trivia/suggestions': ex(CommunityTriviaSuggestResult, {
    data: [
      {
        ...triviaStaff,
        id: '01a160b0-6c2d-7e3f-8a40-000000000004',
        question: 'In which stadium does Palmeiras play its home games?',
        options: ['Allianz Parque', 'Morumbis', 'Neo Química Arena'],
        source: 'cosmos',
        status: 'draft',
        open: false,
        closes_at: null,
        total_answers: 0,
        correct_answers: 0,
        explanation: 'Allianz Parque, in São Paulo, is the home ground of Palmeiras.',
      },
    ],
    rejected: 1,
    credits: 5.312,
  }),
  'GET /v1/trivia': ex(CommunityTriviaList, {
    data: [
      triviaStaff,
      {
        ...triviaStaff,
        id: '01a160b0-6c2d-7e3f-8a40-000000000003',
        status: 'draft',
        source: 'cosmos',
        open: false,
        total_answers: 0,
        correct_answers: 0,
      },
    ],
    next: null,
  }),
  'GET /v1/trivia/{questionId}': ex(CommunityTriviaResponse, { data: triviaCommunity }),
  'PATCH /v1/trivia/{questionId}': ex(CommunityTriviaResponse, {
    data: { ...triviaStaff, status: 'closed', open: false },
  }),
  'POST /v1/trivia/{questionId}/answers': ex(CommunityTriviaAnswerResult, {
    data: {
      correct: true,
      correct_index: 0,
      explanation: triviaAnswered.explanation,
      question: triviaAnswered,
    },
  }),
  'GET /v1/communities/{communityId}/trivia': ex(CommunityTriviaList, {
    data: [triviaCommunity],
    next: null,
  }),
  'GET /v1/chat/rooms/{fixtureId}/trivia': ex(CommunityTriviaList, { data: [triviaRoom], next: null }),
  'POST /v1/brackets': ex(CommunityBracketContestResponse, { data: bracketContest }),
  'GET /v1/brackets': ex(CommunityBracketContestList, { data: [bracketContest], next: null }),
  'GET /v1/brackets/{contestId}': ex(CommunityBracketResponse, {
    data: {
      contest: bracketContest,
      entry: {
        picks: [[ID.palmeiras, ID.flamengo], [ID.palmeiras]],
        points: 0,
        hits: [],
        updated_at: '2026-08-05T19:40:00Z',
      },
    },
  }),
  'PUT /v1/brackets/{contestId}/entry': ex(CommunityBracketResponse, {
    data: {
      contest: bracketContest,
      entry: {
        picks: [[ID.palmeiras, ID.saoPaulo], [ID.saoPaulo]],
        points: 0,
        hits: [],
        updated_at: '2026-08-06T10:15:00Z',
      },
    },
  }),
  'GET /v1/communities/{communityId}/members': ex(CommunityMemberList, {
    total: 1284,
    data: [
      {
        profile_id: '01a160c0-7d3e-7f40-8b50-000000000c01',
        nickname: 'verdao_1914',
        avatar_url: null,
        joined_at: '2026-08-04T21:12:00Z',
      },
    ],
    next: 'eyJqIjoiMjAyNi0wOC0wNFQyMToxMjowMFoifQ',
  }),
  'GET /v1/community-app/site': ex(CommunityAppSiteResponse, { data: communityAppSite }),
  'PUT /v1/community-app/site': ex(CommunityAppSiteResponse, { data: communityAppSite }),
  'POST /v1/community-app/handoffs': ex(CommunityAppHandoffResponse, {
    data: {
      code: 'gch_4Q2xV9mK7pL3sT8wZ1rY6nB5',
      expires_at: '2026-08-05T19:41:00Z',
      url: 'https://meuclube.community.galaxiesports.com/entrar?code=gch_4Q2xV9mK7pL3sT8wZ1rY6nB5',
      profiles: 1,
    },
  }),
};

const METHODS = ['get', 'put', 'post', 'patch', 'delete'] as const;
const OK = ['200', '201', '202'] as const;

/** Põe o exemplo de cada operação no corpo JSON da primeira resposta de sucesso, sem mexer nos objetos originais. */
export function withResponseExamples(paths: ZodOpenApiPathsObject): ZodOpenApiPathsObject {
  return Object.fromEntries(
    Object.entries(paths).map(([path, item]) => {
      const next = { ...item };
      for (const method of METHODS) {
        const op = next[method];
        const example = RESPONSE_EXAMPLES[`${method.toUpperCase()} ${path}`];
        if (!op || example === undefined) continue;
        const status = OK.find((s) => op.responses?.[s]);
        const response = status ? op.responses?.[status] : undefined;
        if (!status || !response || !('content' in response) || !response.content?.['application/json'])
          continue;
        const content = {
          ...response.content,
          'application/json': { ...response.content['application/json'], example },
        };
        next[method] = { ...op, responses: { ...op.responses, [status]: { ...response, content } } };
      }
      return [path, next];
    }),
  );
}
