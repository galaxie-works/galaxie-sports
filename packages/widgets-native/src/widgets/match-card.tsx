import { ScrollView, View } from 'react-native';

import {
  LIVE_STATUSES,
  MATCH_GOAL_KINDS,
  MATCH_RED_KINDS,
  STARTED_STATUSES,
  aflScoreText,
  eventRefreshMs,
  fillText,
  lineupsRefreshMs,
  incidentSide,
  intlLocale,
  localTimeZone,
  matchStatLines,
  periodLabel,
  sidesOf,
  sportProfile,
  venueTimeText,
  type GsEvent,
  type GsEventStats,
  type GsLineups,
  type GsParticipant,
  type GsTimeline,
} from '@galaxie/widgets/model';

import { Focusable } from '../focus.js';
import { useGalaxieNative } from '../provider.js';
import { useGalaxieQuery } from '../query.js';
import { Crest, ErrorState, LoadingState, Row, StatusBadge, T, WidgetFrame, useFormatters } from '../ui.js';

/** As mesmas opções do `MatchCard` do web (`WIDGET_OPTIONS.match_card`), mais as ações do app. */
export interface MatchCardProps {
  /** Id do evento na API Galaxie. */
  eventId: string;
  showCompetition?: boolean | undefined;
  showCompetitionLogo?: boolean | undefined;
  showCountry?: boolean | undefined;
  showRound?: boolean | undefined;
  showVenue?: boolean | undefined;
  showCity?: boolean | undefined;
  showReferee?: boolean | undefined;
  showHalftime?: boolean | undefined;
  showAggregate?: boolean | undefined;
  showPeriods?: boolean | undefined;
  venueTime?: boolean | undefined;
  showGoals?: boolean | undefined;
  showRedCards?: boolean | undefined;
  showStats?: boolean | undefined;
  showFormation?: boolean | undefined;
  /**
   * O app escolhe o que fazer quando a pessoa aperta o placar (abrir o jogo, ir ao canal). Sem ela, o placar não é
   * focável. Nome provisório até as ações do épico Base (#700).
   */
  onEventPress?: ((event: GsEvent) => void) | undefined;
  /** Foco inicial do controle remoto neste placar (TV). */
  autoFocus?: boolean | undefined;
}

/** Lances e estatísticas mudam só com o jogo rolando: 1 minuto ao vivo, parado depois (o mesmo do web). */
const DETAIL_LIVE_MS = 60_000;
const enc = encodeURIComponent;

/** Placar de um jogo: escudos, placar, minuto ao vivo, competição e horário local. */
export function MatchCard({
  eventId,
  showCompetition = true,
  showCompetitionLogo = true,
  showCountry = false,
  showRound = true,
  showVenue = true,
  showCity = true,
  showReferee = false,
  showHalftime = false,
  showAggregate = false,
  showPeriods,
  venueTime = false,
  showGoals = false,
  showRedCards = false,
  showStats = false,
  showFormation = false,
  onEventPress,
  autoFocus,
}: MatchCardProps) {
  const { texts, locale, market, timeZone, theme } = useGalaxieNative();
  const fmt = useFormatters();
  const query = useGalaxieQuery<GsEvent>(eventId ? `/v1/events/${enc(eventId)}` : null, {}, (event) =>
    eventRefreshMs(event),
  );
  const event = query.data;
  const started = event ? STARTED_STATUSES.has(event.status) : false;
  const live = event ? LIVE_STATUSES.has(event.status) : false;
  const detailMs = () => (live ? DETAIL_LIVE_MS : null);
  const timeline = useGalaxieQuery<GsTimeline>(
    event && started && (showGoals || showRedCards) ? `/v1/events/${enc(event.id)}/timeline` : null,
    {},
    detailMs,
  );
  const stats = useGalaxieQuery<GsEventStats>(
    event && started && showStats ? `/v1/events/${enc(event.id)}/stats` : null,
    {},
    detailMs,
  );
  // a escalação sai ~1 h antes do jogo: consulta na janela até chegar e depois para (#2188)
  const lineups = useGalaxieQuery<GsLineups>(
    event && showFormation ? `/v1/events/${enc(event.id)}/lineups` : null,
    {},
    (data) =>
      event
        ? lineupsRefreshMs(
            event,
            data.available && data.lineups.length >= 2 && data.lineups.every((l) => l.formation),
          )
        : null,
  );
  if (!event) {
    return (
      <WidgetFrame kind="match_card" busy={query.loading}>
        {query.loading ? (
          <LoadingState lines={3} />
        ) : (
          <ErrorState error={query.error} onRetry={query.retry} />
        )}
      </WidgetFrame>
    );
  }
  const { home, away } = sidesOf(event);
  const { score } = event;
  const hasScore = score.home !== null || score.away !== null;
  const penalty = score.penalty && score.penalty.home !== null ? score.penalty : null;
  const ht = showHalftime && started && score.halftime?.home != null ? score.halftime : null;
  const agg = showAggregate && score.aggregate?.home != null ? score.aggregate : null;
  const profile = sportProfile(event.sport);
  const periods =
    (showPeriods ?? profile.periods) && started
      ? (score.periods ?? []).filter((p) => p.home !== null || p.away !== null)
      : [];
  const afl = event.sport === 'afl' && score.goals_behinds ? score.goals_behinds : undefined;
  const rhe = event.sport === 'baseball' && score.hits_errors ? score.hits_errors : undefined;
  const fightResult = event.fight?.result && event.status === 'finished' ? event.fight.result : null;
  const competition = event.competition;
  const title = [
    showCompetition ? (event.fight?.card?.name ?? competition?.name) : null,
    event.fight?.weight_class?.name ?? null,
    showCountry && competition?.country && competition.country.code !== 'WORLD'
      ? competition.country.name
      : null,
    showRound && !event.fight ? event.stage?.name : null,
  ].filter(Boolean);
  const place = [showVenue ? event.venue?.name : null, showCity ? event.venue?.city : null].filter(Boolean);
  const localTime = venueTime
    ? venueTimeText(event, intlLocale(locale, market), timeZone ?? localTimeZone())
    : null;
  const incidents = (timeline.data?.incidents ?? []).filter(
    (i) =>
      (showGoals && MATCH_GOAL_KINDS.has(i.kind) && !i.disallowed) ||
      (showRedCards && MATCH_RED_KINDS.has(i.kind)),
  );
  const formations = showFormation
    ? [home, away].map(
        (p) =>
          lineups.data?.lineups.find((x) => x.team.id === p?.id || x.team.side === p?.side)?.formation ??
          null,
      )
    : [];
  const statRows = showStats ? matchStatLines(stats.data, home?.id, away?.id, texts.extra) : [];
  const sideName = (p: GsParticipant | undefined) => p?.short_name ?? p?.name ?? '?';
  const team = (p: GsParticipant | undefined, formation: string | null | undefined) => (
    <View style={{ flex: 1, alignItems: 'center', gap: 6, minWidth: 0 }}>
      <Crest src={p?.logo} name={p?.name ?? '?'} />
      <T
        tone={event.fight && p?.winner === true ? 'strong' : p?.winner === false ? 'muted' : 'normal'}
        style={{ fontWeight: event.fight && p?.winner === true ? '800' : '600', textAlign: 'center' }}
        lines={2}
      >
        {sideName(p)}
      </T>
      {formation ? <T tone="small">{formation}</T> : null}
    </View>
  );
  const small = (text: string) => <T tone="small">{text}</T>;
  return (
    <Focusable
      onPress={onEventPress ? () => onEventPress(event) : undefined}
      autoFocus={autoFocus}
      label={`${sideName(home)} ${texts.versus} ${sideName(away)}`}
    >
      <WidgetFrame kind="match_card">
        <Row>
          {competition && showCompetitionLogo ? (
            <Crest src={competition.logo} name={competition.name} size="sm" />
          ) : null}
          {showCountry && competition?.country?.flag ? (
            <Crest src={competition.country.flag} name={competition.country.name} size="xs" />
          ) : null}
          <T tone="muted" lines={1} style={{ flex: 1 }}>
            {title.join(' · ')}
          </T>
          <StatusBadge event={event} />
        </Row>
        <Row style={{ alignItems: 'center', gap: theme.gap }}>
          {team(home, formations[0])}
          {started && hasScore ? (
            <View
              testID="gs-score"
              accessibilityLiveRegion={live ? 'polite' : 'none'}
              style={{ alignItems: 'center', gap: 2 }}
            >
              <T
                style={{
                  fontSize: Math.round(theme.fontSize * 1.9),
                  fontWeight: '800',
                  fontVariant: ['tabular-nums'],
                }}
              >
                {`${score.home ?? 0} – ${score.away ?? 0}`}
              </T>
              {afl ? small(`${aflScoreText(afl, 'home', null)} – ${aflScoreText(afl, 'away', null)}`) : null}
              {penalty ? small(`(${penalty.home} – ${penalty.away} ${texts.penalties})`) : null}
              {ht ? small(fillText(texts.extra.halftime, { home: ht.home ?? 0, away: ht.away ?? 0 })) : null}
              {agg
                ? small(fillText(texts.extra.aggregate, { home: agg.home ?? 0, away: agg.away ?? 0 }))
                : null}
            </View>
          ) : fightResult ? (
            <View style={{ alignItems: 'center', maxWidth: '40%' }}>
              <T tone="strong">{fightResult.method_name}</T>
              {small(
                [
                  fightResult.detail,
                  fightResult.round
                    ? fillText(texts.fights.roundTime, {
                        round: fightResult.round,
                        time: fightResult.time ?? '',
                      }).replace(/ · $/, '')
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · '),
              )}
            </View>
          ) : (
            <View style={{ alignItems: 'center' }}>
              <T tone="muted">{texts.versus}</T>
              {agg
                ? small(fillText(texts.extra.aggregate, { home: agg.home ?? 0, away: agg.away ?? 0 }))
                : null}
            </View>
          )}
          {team(away, formations[1])}
        </Row>
        {periods.length ? (
          // beisebol com 9 entradas e R/H/E passa da largura do celular: a tabela rola para o lado, como no web
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ flexGrow: 1 }}
          >
            <View testID="gs-periods" style={{ gap: 4, flexGrow: 1 }}>
              <Row>
                <T tone="small" style={{ flex: 1, minWidth: theme.fontSize * 6 }}>
                  {' '}
                </T>
                {periods.map((p) => (
                  <T key={p.code} tone="small" style={{ minWidth: theme.fontSize * 2, textAlign: 'center' }}>
                    {periodLabel(p.code, texts)}
                  </T>
                ))}
                <T tone="small" style={{ minWidth: theme.fontSize * 2, textAlign: 'center' }}>
                  {rhe ? texts.sport.rhe.r : texts.sport.total}
                </T>
                {rhe ? (
                  <T tone="small" style={{ minWidth: theme.fontSize * 2, textAlign: 'center' }}>
                    {texts.sport.rhe.h}
                  </T>
                ) : null}
                {rhe ? (
                  <T tone="small" style={{ minWidth: theme.fontSize * 2, textAlign: 'center' }}>
                    {texts.sport.rhe.e}
                  </T>
                ) : null}
              </Row>
              {(['home', 'away'] as const).map((side) => {
                const p = side === 'home' ? home : away;
                const cell = { minWidth: theme.fontSize * 2, textAlign: 'center' as const };
                return (
                  <Row key={side}>
                    <T lines={1} style={{ flex: 1, minWidth: theme.fontSize * 6 }}>
                      {sideName(p)}
                    </T>
                    {periods.map((pe) => (
                      <T key={pe.code} style={cell}>
                        {String(
                          pe.goals_behinds
                            ? (aflScoreText(pe.goals_behinds, side, null) ?? pe[side] ?? '–')
                            : (pe[side] ?? '–'),
                        )}
                      </T>
                    ))}
                    <T tone="strong" style={cell}>
                      {String(score[side] ?? '–')}
                    </T>
                    {rhe ? <T style={cell}>{String(rhe[side].hits ?? '–')}</T> : null}
                    {rhe ? <T style={cell}>{String(rhe[side].errors ?? '–')}</T> : null}
                  </Row>
                );
              })}
            </View>
          </ScrollView>
        ) : null}
        {incidents.length ? (
          <View testID="gs-incidents" style={{ gap: 2 }}>
            {incidents.map((i) => {
              const minute = i.minute === null ? '' : `${i.minute}${i.extra ? `+${i.extra}` : ''}'`;
              const note =
                i.kind === 'own_goal'
                  ? ` (${texts.extra.ownGoal})`
                  : i.kind === 'penalty_goal'
                    ? ` (${texts.extra.penalty})`
                    : '';
              const right = incidentSide(i, home?.id) === 'away';
              return (
                <Row key={i.sequence} style={{ justifyContent: right ? 'flex-end' : 'flex-start' }}>
                  {MATCH_RED_KINDS.has(i.kind) ? (
                    <View style={{ width: 8, height: 11, borderRadius: 1, backgroundColor: '#e5383b' }} />
                  ) : null}
                  <T tone="small">{`${i.player?.name ?? '?'}${note} ${minute}`.trim()}</T>
                </Row>
              );
            })}
          </View>
        ) : null}
        {statRows.map((row) => (
          <Row key={row.label} style={{ justifyContent: 'space-between' }}>
            <T tone="strong">{row.home}</T>
            <T tone="muted">{row.label}</T>
            <T tone="strong">{row.away}</T>
          </Row>
        ))}
        <View style={{ gap: 2 }}>
          <T tone="small">
            {fmt.dateTime(event.starts_at)}
            {localTime ? ` · ${fillText(texts.extra.venueTime, { time: localTime })}` : ''}
          </T>
          {place.length ? (
            <T tone="small" lines={1}>
              {place.join(', ')}
            </T>
          ) : null}
          {showReferee && event.referee?.name ? (
            <T tone="small" lines={1}>{`${texts.extra.referee}: ${event.referee.name}`}</T>
          ) : null}
        </View>
      </WidgetFrame>
    </Focusable>
  );
}
