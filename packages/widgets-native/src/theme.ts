// ─── Tema em objeto de estilo (sem CSS) ─────────────────────────────────────────────────────────
// O mesmo `WidgetTheme` do Builder e do embed, convertido nos números e cores que o StyleSheet do React Native usa.
// O preset `tv` aumenta letra, espaços e escudos para a leitura a três metros (interface de 10 pés).

import { liveColorFor, readableOn, warnColorFor, type WidgetTheme } from '@galaxie/widgets/model';

/** Onde o widget roda: celular (e tablet) ou TV (Android TV, Fire TV, Apple TV). */
export type NativePreset = 'phone' | 'tv';

export const NATIVE_PRESETS: readonly NativePreset[] = ['phone', 'tv'];

/** Escala do preset sobre os tamanhos do celular. */
export const PRESET_SCALE: Record<NativePreset, number> = { phone: 1, tv: 1.5 };

export interface NativeTheme {
  preset: NativePreset;
  mode: WidgetTheme['mode'];
  colors: {
    primary: string;
    primaryForeground: string;
    background: string;
    surface: string;
    foreground: string;
    mutedForeground: string;
    border: string;
    live: string;
    /** Aviso (adiado, suspenso…) com 4,5:1 sobre o fundo e o cartão, como o `--gs-warn` do web (#2190). */
    warn: string;
    /** Borda do item com foco do controle remoto. */
    focus: string;
  };
  /** Raio dos cantos (0 a 32, como no web). */
  radius: number;
  /** Família da fonte: a primeira do tema (o React Native não aceita lista de fallback). */
  fontFamily: string | undefined;
  fontSize: number;
  smallFontSize: number;
  gap: number;
  pad: number;
  crest: number;
  /** Largura da borda de foco: só a TV mostra foco. */
  focusWidth: number;
}

/** Primeira fonte da lista do tema, sem aspas; as genéricas do CSS (system-ui...) ficam com a do sistema. */
export function firstFont(fontFamily: string): string | undefined {
  const first = fontFamily
    .split(',')[0]
    ?.trim()
    .replace(/^["']|["']$/g, '');
  if (!first || /^(ui-|system-ui|-apple-system|sans-serif|serif|monospace)/.test(first)) return undefined;
  return first;
}

/** Converte o tema salvo no objeto de estilo do preset. */
export function nativeTheme(theme: WidgetTheme, preset: NativePreset = 'phone'): NativeTheme {
  const compact = theme.density === 'compact';
  const scale = PRESET_SCALE[preset];
  const radius = Number.isFinite(theme.radius) ? Math.min(Math.max(theme.radius, 0), 32) : 12;
  const px = (n: number) => Math.round(n * scale);
  return {
    preset,
    mode: theme.mode,
    colors: {
      primary: theme.primary,
      primaryForeground: readableOn(theme.primary, theme.background),
      background: theme.background,
      surface: theme.surface,
      foreground: theme.foreground,
      mutedForeground: theme.mutedForeground,
      border: theme.border,
      live: liveColorFor(theme.background, theme.surface, theme.mode),
      warn: warnColorFor(theme.background, theme.surface, theme.mode),
      focus: theme.primary,
    },
    radius: px(radius),
    fontFamily: firstFont(theme.fontFamily),
    fontSize: px(compact ? 13 : 14),
    smallFontSize: px(compact ? 11 : 12),
    gap: px(compact ? 8 : 12),
    pad: px(compact ? 12 : 16),
    crest: px(compact ? 32 : 44),
    focusWidth: preset === 'tv' ? 3 : 0,
  };
}
