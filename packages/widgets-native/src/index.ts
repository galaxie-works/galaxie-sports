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
