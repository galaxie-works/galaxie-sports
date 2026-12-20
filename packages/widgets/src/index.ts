// @galaxie/widgets — widgets React da Galaxie Sports e o gerador do item de registry shadcn do Builder.

// modelo (sem React; seguro em Server Components)
export {
  BROADCAST_MEDIA,
  DEFAULT_THEMES,
  DEFAULT_ZONE_COLORS,
  LIVE_LIST_FIELDS,
  LIVE_LIST_FIELD_DEFAULTS,
  LIVE_LIST_DAYS,
  LIVE_LIST_LIMIT,
  LIVE_LIST_MODES,
  LIVE_LIST_ORDERS,
  LIVE_LIST_TEAM_NAMES,
  isEventLinkTemplate,
  PUBLISHABLE_KEY_HEADER,
  STANDINGS_ZONE_TONES,
  THEME_PRESET_IDS,
  THEME_PRESET_LABELS,
  WIDGET_CSS,
  WIDGET_KINDS,
  WIDGET_LOCALES,
  normalizeLocale,
  BUILDER_LOCALES,
  builderLocale,
  parseLiveListOptions,
  parseStandingsOptions,
  readableOn,
  standingsZoneColor,
  standingsZoneLabel,
  standingsZoneTone,
  textsFor,
  themeToCssVars,
  type GsCssVars,
  type GsEvent,
  type GsEventContext,
  type GsHeadToHead,
  type GsEventSidelined,
  type GsSidelinedPlayer,
  type GsTeamSidelined,
  type GsRelated,
  type GsRelatedItem,
  type GsStandings,
  type GsCompetitionLeaders,
  type GsLeaderCategory,
  type GsLeaderRow,
  LEADER_CATEGORIES,
  type GsBracket,
  BRACKET_PHASES,
  type GsWhereToWatch,
  type LiveListDay,
  type LiveListField,
  type LiveListMode,
  type LiveListOrder,
  type LiveListTeamName,
  type LiveListOptions,
  type StandingsOptions,
  type StandingsZoneColors,
  type StandingsZoneTone,
  type ThemePresetId,
  type WidgetConfig,
  type WidgetDefaults,
  type WidgetDensity,
  type WidgetKind,
  type WidgetLocale,
  type BuilderLocale,
  type WidgetMode,
  type WidgetTexts,
  type WidgetTheme,
  TEAM_SPORTS,
  sportProfile,
  type SportProfile,
  type SportScoreUnit,
  AGE_CHECK_CONSENT_VERSION,
  FAN_CAPABILITIES,
  fanGateMessage,
  fanTokenExpiresAt,
  FAN_TOKEN_CHANGED_EVENT,
  isFanToken,
  fanTokenSubject,
  type FanCapability,
  type FanStatus,
  type GsAgeVerification,
  type GsFanMe,
  GS_STEP_NAMES,
  type GsStepName,
  type GsAchievementCatalogEntry,
  type GsFanAchievement,
  type GsRanking,
  type GsMyRanking,
  type GsAchievementEarners,
  buildShelf,
  gameText,
  // leitura dos jogos para quem monta a própria tela (o app de smart TV da demo)
  LIVE_STATUSES,
  STARTED_STATUSES,
  addIsoDays,
  clockText,
  headToHeadView,
  isoDate,
  aiContextView,
  durationText,
  safeEmbedUrl,
  safeImage,
  matchStakesView,
  periodLabel,
  scoreText,
  standingsForm,
  sidesOf,
  type GsTimeline,
  type GsTimelineIncident,
  type GsEventStats,
  type GsParticipant,
  type GsStandingRow,
} from './core/model.js';

// exibição fora do site: TV, celular e site (#697, #699)
export {
  DISPLAY_PARAMS,
  MAX_PAGE_SIZE,
  MAX_SCALE,
  MIN_REFRESH_SECONDS,
  MIN_SCALE,
  SCREEN_SCALE,
  WIDGET_SCREENS,
  displayFromSearchParams,
  displayScale,
  parseWidgetDisplay,
  type WidgetDisplay,
  type WidgetRefresh,
  type WidgetScreen,
  WIDGET_ACTIONS,
  WIDGET_ACTION_EVENT,
  WIDGET_ACTION_SOURCE,
  WIDGET_ACTION_VERSION,
  WIDGET_NAVIGATIONS,
  deliverWidgetAction,
  gameSelectedData,
  parseWidgetNavigation,
  widgetAction,
  type ChannelSelectedData,
  type ErrorActionData,
  type GameSelectedData,
  type VideoSelectedData,
  type WidgetAction,
  type WidgetActionDataMap,
  type WidgetActionType,
  type WidgetNavigation,
  FOCUS_KEYS,
  FOCUSABLE_SELECTOR,
  isBackKey,
  nextFocusIndex,
  TV_PAGE_SIZE,
  TV_TABLE_PAGE_SIZE,
  sliceGroups,
  tvPageCount,
  type FocusDirection,
  type FocusRect,
} from './core/model.js';

// componentes (client components)
export {
  GalaxieWidgetError,
  GalaxieWidgetProvider,
  AgeCheck,
  FanGate,
  useFanSession,
  useGalaxieQuery,
  useGalaxieWidget,
  useWidgetAction,
  TvPaged,
  errorActionCode,
  type FanTokenResult,
  type GalaxieFanSession,
  type GalaxieWidgetProviderProps,
} from './core/react.js';
export { MatchCard, type MatchCardProps } from './widgets/match-card.js';
export { LiveList, type LiveListProps } from './widgets/live-list.js';
export {
  SCORE_TICKER_LIMIT,
  ScoreTicker,
  type ScoreTickerMode,
  type ScoreTickerProps,
  type ScoreTickerSpeed,
} from './widgets/score-ticker.js';
export { StandingsTable, type StandingsTableProps } from './widgets/standings-table.js';
export { WhereToWatch, type WhereToWatchProps } from './widgets/where-to-watch.js';
export { AiContext, type AiContextProps } from './widgets/ai-context.js';
export { MatchStakes, type MatchStakesProps } from './widgets/match-stakes.js';
export { RelatedVideos, type RelatedVideosProps } from './widgets/related-videos.js';
export { HeadToHead, type HeadToHeadProps } from './widgets/head-to-head.js';
export { TeamSchedule, type TeamScheduleProps } from './widgets/team-schedule.js';
export { TeamCard, type TeamCardProps } from './widgets/team-card.js';
export { RaceResult, type RaceResultProps } from './widgets/race-result.js';
export { RaceWeekend, type RaceWeekendProps } from './widgets/race-weekend.js';
export { SeasonCalendar, type SeasonCalendarProps } from './widgets/season-calendar.js';
export { CompetitionFixtures, type CompetitionFixturesProps } from './widgets/competition-fixtures.js';
export { AthleteProfile, type AthleteProfileProps } from './widgets/athlete-profile.js';
export { FightCard, type FightCardProps } from './widgets/fight-card.js';
export { MatchTimeline, type MatchTimelineProps } from './widgets/match-timeline.js';
export { EquestrianResults, type EquestrianResultsProps } from './widgets/equestrian-results.js';
export { EquestrianRanking, type EquestrianRankingProps } from './widgets/equestrian-ranking.js';
export { EquestrianCalendar, type EquestrianCalendarProps } from './widgets/equestrian-calendar.js';
export { RiderProfile, type RiderProfileProps } from './widgets/rider-profile.js';
export { HorseProfile, type HorseProfileProps } from './widgets/horse-profile.js';
export { MedalTable, type MedalTableProps } from './widgets/medal-table.js';
export {
  MATCH_STATS_DEFAULT_ORDER,
  MatchStats,
  matchStatRows,
  type MatchStatRow,
  type MatchStatsProps,
} from './widgets/match-stats.js';
export { CountryToday, type CountryTodayProps } from './widgets/country-today.js';
export { GamesSchedule, type GamesScheduleProps } from './widgets/games-schedule.js';
export { CountryAthletes, type CountryAthletesProps } from './widgets/country-athletes.js';
export { MedalHistory, type MedalHistoryProps } from './widgets/medal-history.js';
export { Sidelined, type SidelinedProps } from './widgets/sidelined.js';
export { ChampionsGallery, type ChampionsGalleryProps } from './widgets/champions-gallery.js';
export { CompetitionLeaders, type CompetitionLeadersProps } from './widgets/competition-leaders.js';
export { Countdown, type CountdownProps } from './widgets/countdown.js';
export { TeamSquad, type TeamSquadProps } from './widgets/team-squad.js';
export { PlayerProfile, type PlayerProfileProps } from './widgets/player-profile.js';
export { Lineups, type LineupsProps, type GsEventLineups } from './widgets/lineups.js';
export { MatchPrediction, type MatchPredictionProps } from './widgets/match-prediction.js';
export { MatchOdds, type MatchOddsProps } from './widgets/match-odds.js';
export { TeamStats, type TeamStatsProps } from './widgets/team-stats.js';
export { UpcomingDerbies, type UpcomingDerbiesProps } from './widgets/upcoming-derbies.js';
export { ShopTheGame, type ShopTheGameProps } from './widgets/shop-the-game.js';
export {
  TransferMarket,
  type TransferMarketDirection,
  type TransferMarketProps,
} from './widgets/transfer-market.js';
export { Bracket, type BracketPhase, type BracketProps } from './widgets/bracket.js';
export { ChannelGuide, type ChannelGuideProps } from './widgets/channel-guide.js';

// opções de conteúdo de cada widget (Builder, embed e registry)
export {
  CHANNEL_GUIDE_MAX_CHANNELS,
  GAMES_NOCS,
  VIDEO_TYPES,
  WIDGET_OPTIONS,
  widgetOptionsFor,
  optionProps,
  parseChannelNames,
  parseOptionUrl,
  parseWidgetOptions,
  publicWidgetOptions,
  type LookupSource,
  type WidgetOptionSpec,
  type WidgetOptions,
} from './options.js';

// catálogo, preview e registry
export {
  WIDGET_CATALOG,
  widgetKindIsAllSports,
  widgetKindIsMultiSport,
  widgetKindSupportsSport,
  type WidgetCatalogEntry,
  type WidgetPropsByKind,
} from './catalog.js';
export { PREVIEW_CHANNELS } from './fixtures-channel-guide.js';
export { PREVIEW_IDS, createPreviewFetch, createPreviewFixtures, type PreviewFixtures } from './fixtures.js';
export { PREVIEW_FAN_TOKEN } from './fixtures-game.js';
export {
  PUBLISHABLE_KEY_ENV,
  REGISTRY_ITEM_SCHEMA_URL,
  buildRegistryItem,
  toRegistryName,
  type BuildRegistryItemInput,
  type RegistryItem,
  type RegistryItemFile,
} from './registry/build-registry-item.js';
export { LiveChat, type LiveChatProps } from './widgets/live-chat.js';
export { AchievementShelf, type AchievementShelfProps } from './widgets/achievement-shelf.js';
export { CardAlbum, type CardAlbumProps } from './widgets/card-album.js';
export { CardFrame } from './core/react.js';
export {
  GS_CARD_FRAME_COLORS,
  GS_CARD_PRISM,
  GS_CARD_RARITIES,
  isCardRarity,
  type GsCardRarity,
} from './core/model.js';
export { CommunityFeed, type CommunityFeedProps } from './widgets/community-feed.js';
export { CommunityPlay, type CommunityPlayProps } from './widgets/community-play.js';
export { CampaignBoard, type CampaignBoardProps } from './widgets/campaign-board.js';

// Screens (docs/17): documento, validação e leitura dos blocos
export {
  SCREEN_CONTEXTS,
  SCREEN_LIMITS,
  SCREEN_REF_KINDS,
  SCREEN_SCHEMA,
  parseScreen,
  screenLeaves,
  tabLabel,
  type ScreenBinding,
  type ScreenBlock,
  type ScreenColumnsBlock,
  type ScreenContext,
  type ScreenDocument,
  type ScreenInnerBlock,
  type ScreenLeafBlock,
  type ScreenParseResult,
  type ScreenProblemCode,
  type ScreenTab,
  type ScreenTabsBlock,
  type ScreenWidgetBlock,
  type ScreenWidgetRefBlock,
} from './screen/document.js';
export {
  ScreenView,
  blockConfig,
  screenEventContext,
  screenCompetitionContext,
  screenTeamContext,
  type ScreenEventTarget,
  type ScreenEventContext,
  type ScreenViewProps,
} from './screen/render.js';
