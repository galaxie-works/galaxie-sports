import { View } from 'react-native';

import {
  STAKES_CONTEXT_REFRESH_MS,
  apiLocale,
  derbyIntensityDots,
  eventRefreshMs,
  localized,
  matchStakesView,
  type GsCompetitionContext,
  type GsEvent,
} from '@galaxie/widgets/model';

import { useGalaxieNative } from '../provider.js';
import { useGalaxieQuery } from '../query.js';
import { Crest, EmptyState, ErrorState, LoadingState, Row, StatusBadge, T, WidgetFrame } from '../ui.js';
import { CompetitionSituation, Tag } from './shared.js';

/** As mesmas opções do `MatchStakes` do web (`WIDGET_OPTIONS.match_stakes`). */
export interface MatchStakesProps {
  /** Id do evento na API Galaxie. */
  eventId: string;
  /** `salient` (padrão): os 3 principais de cada time; `all`: todos. */
  stakes?: 'salient' | 'all' | undefined;
  /** Tags da torcida ("Na briga pelo título") (padrão: sim). */
  showFanTags?: boolean | undefined;
  /** Grito da arquibancada (padrão: sim). */
  showCheer?: boolean | undefined;
  /** Intensidade do clássico, de 1 a 5 (padrão: não). */
  showDerbyIntensity?: boolean | undefined;
  /** Depois do jogo, o que o resultado mudou (padrão: sim); desligado, o que estava em jogo. */
  showResultStakes?: boolean | undefined;
  /** Líder e próximos jogos decisivos do campeonato (padrão: não). */
  showCompetitionContext?: boolean | undefined;
}

/**
 * O que está em jogo, do ponto de vista de cada torcida: o que o time precisa, as tags do torcedor e o grito da
 * torcida. Jogo encerrado mostra o que o resultado mudou. Os textos vêm da API no idioma do provider.
 */
export function MatchStakes({
  eventId,
  stakes: list = 'salient',
  showFanTags = true,
  showCheer = true,
  showDerbyIntensity = false,
  showResultStakes = true,
  showCompetitionContext = false,
}: MatchStakesProps) {
  const { texts, locale, market, theme } = useGalaxieNative();
  const t = texts.stakes;
  const query = useGalaxieQuery<GsEvent>(
    eventId ? `/v1/events/${encodeURIComponent(eventId)}` : null,
    { market, stakes: list === 'all' ? 'all' : undefined },
    (event) => eventRefreshMs(event),
  );
  const competitionId = query.data?.competition?.id;
  const context = useGalaxieQuery<GsCompetitionContext>(
    competitionId && showCompetitionContext
      ? `/v1/competitions/${encodeURIComponent(competitionId)}/context`
      : null,
    {},
    () => STAKES_CONTEXT_REFRESH_MS,
  );

  if (!query.data) {
    return (
      <WidgetFrame kind="match_stakes" busy={query.loading}>
        <T tone="strong">{t.title}</T>
        {query.loading ? (
          <LoadingState lines={4} />
        ) : (
          <ErrorState error={query.error} onRetry={query.retry} />
        )}
      </WidgetFrame>
    );
  }

  const event = query.data;
  const lang = apiLocale(locale, market);
  const { sides, hasContent } = matchStakesView(event, {
    all: list === 'all',
    showResultStakes,
    showFanTags,
    showCheer,
  });

  return (
    <WidgetFrame kind="match_stakes">
      <Row>
        <T tone="strong" style={{ flex: 1 }}>
          {t.title}
        </T>
        <StatusBadge event={event} />
      </Row>
      {event.derby ? (
        <Row style={{ flexWrap: 'wrap' }}>
          <Tag>{`${t.derby} · ${event.derby.name}`}</Tag>
          {showDerbyIntensity ? (
            <Tag>{`${texts.extra.intensity} ${derbyIntensityDots(event.derby.intensity)}`}</Tag>
          ) : null}
        </Row>
      ) : null}
      {hasContent ? (
        <View style={{ gap: theme.gap }}>
          {sides.map(({ side, p, lines }) => (
            <View key={p.id} testID={`gs-side-${side}`} style={{ gap: theme.gap / 2 }}>
              <Row>
                <Crest src={p.logo} name={p.name} size="sm" />
                <T tone="strong" lines={1}>
                  {p.short_name ?? p.name}
                </T>
              </Row>
              {showFanTags && p.fan_tags?.length ? (
                <Row style={{ flexWrap: 'wrap' }}>
                  {p.fan_tags.map((tag) => (
                    <Tag key={tag.code}>{localized(tag.text, lang)}</Tag>
                  ))}
                </Row>
              ) : null}
              {lines.map((s) => (
                <T key={`${s.code}-${s.team}`}>{`• ${localized(s.text, lang)}`}</T>
              ))}
              {showCheer && p.cheer ? (
                <View
                  accessibilityLabel={t.cheer}
                  style={{
                    borderLeftWidth: 3,
                    borderLeftColor: theme.colors.primary,
                    paddingLeft: theme.gap / 2,
                  }}
                >
                  <T style={{ fontStyle: 'italic' }}>{p.cheer.text}</T>
                </View>
              ) : null}
            </View>
          ))}
        </View>
      ) : (
        <EmptyState>{t.empty}</EmptyState>
      )}
      {showCompetitionContext && context.data ? <CompetitionSituation context={context.data} /> : null}
    </WidgetFrame>
  );
}
