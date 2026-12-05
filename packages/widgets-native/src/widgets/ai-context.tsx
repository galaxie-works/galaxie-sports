import { useState } from 'react';
import { Pressable, View } from 'react-native';

import {
  AI_CONTEXT_REFRESH_MS,
  aiContextNote,
  aiContextView,
  contextTexts,
  fillText,
  type GsEvent,
  type GsEventContext,
} from '@galaxie/widgets/model';

import { useGalaxieNative } from '../provider.js';
import { useGalaxieQuery } from '../query.js';
import {
  Crest,
  EmptyState,
  ErrorState,
  LoadingState,
  Row,
  StatusBadge,
  T,
  WidgetFrame,
  textStyle,
  useFormatters,
} from '../ui.js';
import { Tag } from './shared.js';

/** As mesmas opções do `AiContext` do web (`WIDGET_OPTIONS.ai_context`). */
export interface AiContextProps {
  /** Id do evento na API Galaxie. */
  eventId: string;
  /** `scenario` (antes do jogo), `recap` (depois) ou `auto` (padrão), que alterna quando os dois estão prontos. */
  show?: 'auto' | 'scenario' | 'recap' | undefined;
  /** Linha com os escudos e o status do jogo (padrão: sim). */
  showHeader?: boolean | undefined;
  /** Hora em que o texto foi escrito (padrão: não). */
  showGeneratedAt?: boolean | undefined;
  /** Foco inicial do controle remoto na troca entre cenário e resumo (TV). */
  autoFocus?: boolean | undefined;
}

/** Contexto de IA do jogo, da corrida ou da luta: o cenário antes e o resumo depois, no idioma do provider. */
export function AiContext({
  eventId,
  show = 'auto',
  showHeader = true,
  showGeneratedAt = false,
  autoFocus = false,
}: AiContextProps) {
  const { texts, theme } = useGalaxieNative();
  const fmt = useFormatters();
  const path = eventId ? `/v1/events/${encodeURIComponent(eventId)}` : null;
  const event = useGalaxieQuery<GsEvent>(path, {}, () => AI_CONTEXT_REFRESH_MS);
  const context = useGalaxieQuery<GsEventContext>(path && `${path}/context`, {}, () => AI_CONTEXT_REFRESH_MS);
  const [picked, setPicked] = useState<'scenario' | 'recap' | null>(null);
  // corrida na F1, luta no MMA, jogo nos demais
  const t = contextTexts(texts.context, event.data?.sport);

  // as palavras dependem do esporte: espera o evento para não trocar "jogo" por "corrida" na tela
  const eventPending = event.loading && !event.data;
  if (!context.data || eventPending) {
    return (
      <WidgetFrame kind="ai_context" busy={context.loading || eventPending}>
        <T tone="strong">{t.title}</T>
        {context.loading || eventPending ? (
          <LoadingState lines={4} />
        ) : (
          <ErrorState error={context.error} onRetry={context.retry} />
        )}
      </WidgetFrame>
    );
  }

  const { kind, current, both, home, away, raceName } = aiContextView(context.data, event.data, show, picked);
  const note = current
    ? aiContextNote(current, showGeneratedAt, t.aiNote, (iso) =>
        fillText(texts.extra.writtenAt, { time: fmt.dateTime(iso) }),
      )
    : null;

  return (
    <WidgetFrame kind="ai_context">
      <Row>
        <T tone="strong" style={{ flex: 1 }}>
          {t.title}
        </T>
        {both ? (
          <Row testID="gs-context-switch">
            {(['scenario', 'recap'] as const).map((k, i) => (
              <Segment
                key={k}
                label={t[k]}
                selected={kind === k}
                onPress={() => setPicked(k)}
                autoFocus={autoFocus && i === 0}
              />
            ))}
          </Row>
        ) : current ? (
          <Tag>{t[current.kind]}</Tag>
        ) : null}
      </Row>
      {showHeader && home && away && event.data ? (
        <Row>
          <Crest src={home.logo} name={home.name} size="sm" />
          <T lines={1} style={{ flex: 1 }}>
            {`${home.short_name ?? home.name} ${texts.versus} ${away.short_name ?? away.name}`}
          </T>
          <Crest src={away.logo} name={away.name} size="sm" />
          <StatusBadge event={event.data} />
        </Row>
      ) : showHeader && raceName && event.data ? (
        <Row>
          <T lines={1} style={{ flex: 1 }}>
            {raceName}
          </T>
          <StatusBadge event={event.data} />
        </Row>
      ) : null}
      {current ? (
        <View style={{ gap: theme.gap / 2 }}>
          <T testID="gs-context-text" style={{ lineHeight: Math.round(theme.fontSize * 1.5) }}>
            {current.text}
          </T>
          {note ? <T tone="small">{note}</T> : null}
        </View>
      ) : (
        <EmptyState>{t.empty}</EmptyState>
      )}
    </WidgetFrame>
  );
}

/** Botão da troca entre cenário e resumo, com a borda de foco do controle remoto. */
function Segment({
  label,
  selected,
  onPress,
  autoFocus,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  autoFocus: boolean;
}) {
  const { theme } = useGalaxieNative();
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      focusable
      {...(autoFocus ? { hasTVPreferredFocus: true } : {})}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={{
        paddingHorizontal: theme.gap / 2,
        borderRadius: theme.radius,
        backgroundColor: selected ? theme.colors.primary : 'transparent',
        borderWidth: theme.focusWidth,
        borderColor: focused ? theme.colors.focus : theme.colors.border,
      }}
    >
      <T
        tone="small"
        style={{
          ...textStyle(theme, 'small'),
          color: selected ? theme.colors.primaryForeground : theme.colors.foreground,
        }}
      >
        {label}
      </T>
    </Pressable>
  );
}
