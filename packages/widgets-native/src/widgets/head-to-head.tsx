import type { ReactNode } from 'react';
import { View } from 'react-native';

import {
  H2H_REFRESH_MS,
  headToHeadLimit,
  headToHeadView,
  sidesOf,
  type GsEvent,
  type GsHeadToHead,
} from '@galaxie/widgets/model';

import { Focusable } from '../focus.js';
import { useGalaxieNative } from '../provider.js';
import { useGalaxieQuery } from '../query.js';
import { Crest, EmptyState, ErrorState, LoadingState, Row, T, WidgetFrame, useFormatters } from '../ui.js';
import { GroupTitle, Tag } from './shared.js';

/** As mesmas opções do `HeadToHead` do web (`WIDGET_OPTIONS.head_to_head`), mais as ações do app. */
export interface HeadToHeadProps {
  /** Id do evento na API Galaxie (o confronto é entre os dois times dele). */
  eventId: string;
  /** Quantos confrontos recentes listar (padrão 5). */
  limit?: number | undefined;
  /** Barra de vitórias e empates (padrão: sim). */
  showBar?: boolean | undefined;
  /** Campeonato e rodada de cada confronto listado (padrão: não). */
  showMeetingCompetition?: boolean | undefined;
  /** Nome do clássico no topo (padrão: sim). */
  showDerbyName?: boolean | undefined;
  /** O app escolhe o que fazer quando a pessoa aperta um confronto antigo. Sem ela, a lista não é focável. */
  onEventPress?: ((event: GsEvent) => void) | undefined;
  /** Foco inicial do controle remoto no primeiro confronto (TV). */
  autoFocus?: boolean | undefined;
}

/** Confronto direto: vitórias de cada lado, empates (o histórico geral, num clássico curado) e os últimos jogos. */
export function HeadToHead({
  eventId,
  limit = 5,
  showBar = true,
  showMeetingCompetition = false,
  showDerbyName = true,
  onEventPress,
  autoFocus = false,
}: HeadToHeadProps) {
  const { texts, theme } = useGalaxieNative();
  const fmt = useFormatters();
  const t = texts.h2h;
  const max = headToHeadLimit(limit);
  const query = useGalaxieQuery<GsHeadToHead>(
    eventId ? `/v1/events/${encodeURIComponent(eventId)}/h2h` : null,
    { limit: max },
    () => H2H_REFRESH_MS,
  );

  if (!query.data) {
    return (
      <WidgetFrame kind="head_to_head" busy={query.loading}>
        <T tone="strong">{t.title}</T>
        {query.loading ? (
          <LoadingState lines={4} />
        ) : (
          <ErrorState error={query.error} onRetry={query.retry} />
        )}
      </WidgetFrame>
    );
  }

  const { a, b, draws, winsA, winsB, share, caption, derby, showDraws, events, empty } = headToHeadView(
    query.data,
    max,
    texts,
  );
  const stat = (key: string, top: ReactNode, n: number, label: string) => (
    <View key={key} style={{ flex: 1, alignItems: 'center', gap: 2, minWidth: 0 }} testID={`gs-h2h-${key}`}>
      {top}
      <T style={{ fontSize: Math.round(theme.fontSize * 1.6), fontWeight: '800' }}>{String(n)}</T>
      <T tone="small" lines={1}>
        {label}
      </T>
    </View>
  );
  const part = (n: number, color: string, key: string) =>
    n > 0 ? <View key={key} style={{ flex: share(n), backgroundColor: color }} /> : null;

  return (
    <WidgetFrame kind="head_to_head">
      <Row>
        <T tone="strong" style={{ flex: 1 }}>
          {t.title}
        </T>
        {showDerbyName && derby ? <Tag>{derby}</Tag> : null}
      </Row>
      {empty || !a || !b ? (
        <EmptyState>{t.empty}</EmptyState>
      ) : (
        <>
          <Row style={{ alignItems: 'flex-end' }}>
            {stat('a', <Crest src={a.logo} name={a.name} size="sm" />, winsA, a.name)}
            {showDraws ? stat('draws', null, draws, t.draws) : null}
            {stat('b', <Crest src={b.logo} name={b.name} size="sm" />, winsB, b.name)}
          </Row>
          {showBar ? (
            <View
              testID="gs-h2h-bar"
              accessibilityRole="image"
              accessibilityLabel={
                showDraws
                  ? `${a.name} ${winsA} · ${t.draws} ${draws} · ${b.name} ${winsB}`
                  : `${a.name} ${winsA} · ${b.name} ${winsB}`
              }
              style={{
                flexDirection: 'row',
                height: 8,
                borderRadius: 4,
                overflow: 'hidden',
                backgroundColor: theme.colors.border,
              }}
            >
              {part(winsA, theme.colors.primary, 'a')}
              {showDraws ? part(draws, theme.colors.mutedForeground, 'd') : null}
              {part(winsB, theme.colors.foreground, 'b')}
            </View>
          ) : null}
          <T tone="small">{caption}</T>
        </>
      )}
      {events.length ? (
        <View style={{ gap: theme.gap / 2 }}>
          <GroupTitle>{t.recent}</GroupTitle>
          {events.map((e, i) => (
            <Meeting
              key={e.id}
              event={e}
              date={fmt.date(e.starts_at)}
              showCompetition={showMeetingCompetition}
              onPress={onEventPress ? () => onEventPress(e) : undefined}
              autoFocus={autoFocus && i === 0}
            />
          ))}
        </View>
      ) : null}
    </WidgetFrame>
  );
}

function Meeting({
  event,
  date,
  showCompetition,
  onPress,
  autoFocus,
}: {
  event: GsEvent;
  date: string;
  showCompetition: boolean;
  onPress: (() => void) | undefined;
  autoFocus: boolean;
}) {
  const { texts } = useGalaxieNative();
  const { home, away } = sidesOf(event);
  if (!home || !away) return null;
  const hasScore = event.score.home !== null || event.score.away !== null;
  const name = (p: typeof home) => (
    <T tone={p.winner === false ? 'muted' : 'normal'} lines={1} style={{ flexShrink: 1 }}>
      {p.short_name ?? p.name}
    </T>
  );
  return (
    <Focusable
      onPress={onPress}
      autoFocus={autoFocus}
      label={`${home.name} ${texts.versus} ${away.name}`}
      testID="gs-meeting"
    >
      <T tone="small">{date}</T>
      {showCompetition && event.competition ? (
        <Row testID="gs-meeting-competition">
          <Crest src={event.competition.logo} name={event.competition.name} size="xs" />
          <T tone="small" lines={1}>
            {[event.competition.name, event.stage?.name].filter(Boolean).join(' · ')}
          </T>
        </Row>
      ) : null}
      <Row>
        <Crest src={home.logo} name={home.name} size="xs" />
        {name(home)}
        {/* sem placar (MMA, por exemplo): o vencedor fica no nome; nada de um 0 – 0 inventado */}
        {hasScore ? (
          <T tone="strong">{`${event.score.home ?? 0} – ${event.score.away ?? 0}`}</T>
        ) : (
          <T tone="muted">{texts.versus}</T>
        )}
        {name(away)}
        <Crest src={away.logo} name={away.name} size="xs" />
      </Row>
    </Focusable>
  );
}
