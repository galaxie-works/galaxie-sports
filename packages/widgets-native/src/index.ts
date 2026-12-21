// @galaxie/widgets-native: os widgets da Galaxie Sports em React Native (celular e TV).
// O núcleo (tipos, textos, horários, regras de atualização, cores das zonas, opções) é o mesmo arquivo do
// @galaxie/widgets (`@galaxie/widgets/model`), sem cópia; aqui fica só o que muda no React Native.

export {
  DEFAULT_THEMES,
  LIVE_STATUSES,
  STANDINGS_ZONE_TONES,
  apiLocale,
  intlLocale,
  sidesOf,
  textsFor,
  type GsEvent,
  type WidgetLocale,
  type WidgetTexts,
  type WidgetTheme,
} from '@galaxie/widgets/model';

export {
  GalaxieNativeProvider,
  useGalaxieNative,
  type GalaxieNativeContextValue,
  type GalaxieNativeProviderProps,
} from './provider.js';
export {
  ERROR_RETRY_MS,
  GalaxieNativeError,
  useGalaxieQuery,
  type GalaxieNativeQueryState,
} from './query.js';
export {
  NATIVE_PRESETS,
  PRESET_SCALE,
  firstFont,
  nativeTheme,
  type NativePreset,
  type NativeTheme,
} from './theme.js';

export { Focusable } from './focus.js';
export {
  GalaxieScreen,
  NATIVE_SCREEN_KINDS,
  blockEntities,
  type GalaxieScreenData,
  type GalaxieScreenProps,
  type ScreenFallbackBlock,
} from './screen.js';
export { Crest, StatusBadge, WidgetFrame, useFormatters } from './ui.js';
export { AiContext, type AiContextProps } from './widgets/ai-context.js';
export { HeadToHead, type HeadToHeadProps } from './widgets/head-to-head.js';
export { LiveList, type LiveListProps } from './widgets/live-list.js';
export { MatchCard, type MatchCardProps } from './widgets/match-card.js';
export { MatchStakes, type MatchStakesProps } from './widgets/match-stakes.js';
export { RelatedVideos, type RelatedVideoTarget, type RelatedVideosProps } from './widgets/related-videos.js';
export { StandingsTable, type StandingsTableProps } from './widgets/standings-table.js';
export { TeamSchedule, type TeamScheduleProps } from './widgets/team-schedule.js';
export { WhereToWatch, type WatchChoice, type WhereToWatchProps } from './widgets/where-to-watch.js';
