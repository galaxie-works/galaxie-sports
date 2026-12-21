// ─── Peças visuais do React Native ──────────────────────────────────────────────────────────────
// As mesmas peças do web (moldura, escudo com iniciais de reserva, selo do estado do jogo, carregando, erro, vazio),
// desenhadas com View, Text, Image e Pressable a partir do tema em objeto de estilo.

import { useMemo, useState, type ReactNode } from 'react';
import { Image, Pressable, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';

import {
  LIVE_STATUSES,
  PROBLEM_STATUSES,
  createFormatters,
  initials,
  liveClockText,
  type GsEvent,
  type WidgetKind,
} from '@galaxie/widgets/model';

import { useGalaxieNative } from './provider.js';
import type { GalaxieNativeError } from './query.js';
import type { NativeTheme } from './theme.js';

/** Datas, horas e números no idioma e no fuso do provider. */
export function useFormatters() {
  const { locale, market, timeZone } = useGalaxieNative();
  return useMemo(() => createFormatters(locale, market, timeZone), [locale, market, timeZone]);
}

/** Estilo de texto do tema: tamanho, cor e fonte. */
export function textStyle(
  theme: NativeTheme,
  tone: 'normal' | 'muted' | 'small' | 'strong' = 'normal',
): TextStyle {
  return {
    color: tone === 'muted' || tone === 'small' ? theme.colors.mutedForeground : theme.colors.foreground,
    fontSize: tone === 'small' ? theme.smallFontSize : theme.fontSize,
    fontWeight: tone === 'strong' ? '700' : '400',
    ...(theme.fontFamily ? { fontFamily: theme.fontFamily } : {}),
  };
}

/** Texto com o estilo do tema. */
export function T({
  tone = 'normal',
  style,
  children,
  lines,
  testID,
}: {
  tone?: 'normal' | 'muted' | 'small' | 'strong';
  style?: StyleProp<TextStyle>;
  children: ReactNode;
  /** Corta em N linhas com reticências. */
  lines?: number;
  testID?: string;
}) {
  const { theme } = useGalaxieNative();
  return (
    <Text
      style={[textStyle(theme, tone), style]}
      {...(lines ? { numberOfLines: lines } : {})}
      {...(testID ? { testID } : {})}
    >
      {children}
    </Text>
  );
}

/** Moldura do widget (o cartão com borda e fundo do tema). */
export function WidgetFrame({
  kind,
  busy = false,
  children,
}: {
  kind: WidgetKind;
  busy?: boolean;
  children: ReactNode;
}) {
  const { theme } = useGalaxieNative();
  return (
    <View
      testID={`gs-${kind}`}
      accessibilityState={{ busy }}
      style={{
        gap: theme.gap,
        padding: theme.pad,
        backgroundColor: theme.colors.surface,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: theme.radius,
      }}
    >
      {children}
    </View>
  );
}

/** Linha com os filhos lado a lado. */
export function Row({
  children,
  style,
  testID,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const { theme } = useGalaxieNative();
  return (
    <View
      style={[{ flexDirection: 'row', alignItems: 'center', gap: theme.gap / 2 }, style]}
      {...(testID ? { testID } : {})}
    >
      {children}
    </View>
  );
}

const CREST_SIZE = { lg: 1.3, md: 1, sm: 0.5, xs: 0.36 } as const;

/** Escudo, logo ou bandeira com as iniciais como reserva (sem logo ou com a imagem quebrada). */
export function Crest({
  src,
  name,
  size = 'md',
}: {
  src: string | null | undefined;
  name: string;
  size?: keyof typeof CREST_SIZE;
}) {
  const { theme } = useGalaxieNative();
  const [broken, setBroken] = useState(false);
  const side = Math.round(theme.crest * CREST_SIZE[size]);
  if (!src || broken) {
    return (
      <View
        accessibilityRole="image"
        accessibilityLabel={name}
        style={{
          width: side,
          height: side,
          borderRadius: side / 2,
          backgroundColor: theme.colors.border,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={{ ...textStyle(theme, 'strong'), fontSize: Math.max(side * 0.36, 8) }}>
          {initials(name)}
        </Text>
      </View>
    );
  }
  return (
    <Image
      source={{ uri: src }}
      accessibilityLabel={name}
      resizeMode="contain"
      style={{ width: side, height: side }}
      onError={() => setBroken(true)}
    />
  );
}

/** Estado do jogo: minuto ao vivo, intervalo, encerrado, adiado… */
export function StatusBadge({
  event,
}: {
  event: Pick<GsEvent, 'status' | 'clock'> & { sport?: string | undefined };
}) {
  const { texts, theme } = useGalaxieNative();
  const label = texts.status[event.status] ?? event.status;
  const live = LIVE_STATUSES.has(event.status) || event.status === 'starting';
  const minute = event.status === 'live' ? liveClockText(event, texts) : null;
  const tone = live
    ? 'live'
    : PROBLEM_STATUSES.has(event.status)
      ? 'warn'
      : event.status === 'finished'
        ? 'done'
        : 'idle';
  const color = live ? theme.colors.live : tone === 'warn' ? theme.colors.warn : theme.colors.mutedForeground;
  return (
    <View
      testID="gs-status"
      accessibilityLabel={minute ? `${minute} ${label}` : label}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: theme.gap / 2,
        paddingVertical: 2,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: color,
      }}
    >
      {live ? (
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: theme.colors.live }} />
      ) : null}
      <Text style={{ ...textStyle(theme, 'small'), color, fontWeight: '600' }}>{minute ?? label}</Text>
    </View>
  );
}

export function LoadingState({ lines = 3 }: { lines?: number }) {
  const { texts, theme } = useGalaxieNative();
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={texts.loading} style={{ gap: theme.gap / 2 }}>
      {Array.from({ length: lines }, (_, i) => (
        <View
          key={i}
          style={{
            height: theme.fontSize,
            width: `${92 - ((i * 17) % 40)}%`,
            borderRadius: 4,
            backgroundColor: theme.colors.border,
          }}
        />
      ))}
    </View>
  );
}

/** Botão do tema; na TV ganha a borda de foco do controle remoto. */
export function Button({
  label,
  onPress,
  hasTVPreferredFocus,
}: {
  label: string;
  onPress: () => void;
  hasTVPreferredFocus?: boolean;
}) {
  const { theme } = useGalaxieNative();
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      focusable
      {...(hasTVPreferredFocus ? { hasTVPreferredFocus } : {})}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={{
        alignSelf: 'flex-start',
        paddingHorizontal: theme.pad,
        paddingVertical: theme.gap / 2,
        borderRadius: theme.radius,
        backgroundColor: theme.colors.primary,
        borderWidth: theme.focusWidth,
        borderColor: focused ? theme.colors.foreground : 'transparent',
      }}
    >
      <Text style={{ ...textStyle(theme, 'strong'), color: theme.colors.primaryForeground }}>{label}</Text>
    </Pressable>
  );
}

export function ErrorState({ error, onRetry }: { error: GalaxieNativeError | null; onRetry: () => void }) {
  const { texts, theme } = useGalaxieNative();
  const message =
    error?.status === 401
      ? texts.invalidKey
      : error?.status === 403
        ? texts.forbidden
        : error?.status === 404
          ? texts.notFound
          : texts.error;
  // chave inválida ou sem módulo: tentar de novo não resolve
  const retryable = error?.status !== 401 && error?.status !== 403;
  return (
    <View accessibilityRole="alert" testID={`gs-error-${error?.status ?? 0}`} style={{ gap: theme.gap }}>
      <T tone="muted">{message}</T>
      {retryable ? <Button label={texts.retry} onPress={onRetry} /> : null}
    </View>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <T tone="muted">{children}</T>;
}
