import { View } from 'react-native';

import {
  LIVE_STATUSES,
  PROBLEM_STATUSES,
  TEAM_SCHEDULE_REFRESH_MS,
  fillText,
  localTimeZone,
  teamFixture,
  teamScheduleRequest,
  teamScheduleView,
  teamStanding,
  type GsEvent,
  type GsEventList,
  type GsTeamOverview,
} from '@galaxie/widgets/model';

import { Focusable } from '../focus.js';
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
  useFormatters,
} from '../ui.js';
import { CalendarButton, GroupTitle, ResultBadge } from './shared.js';

/** As mesmas opções do `TeamSchedule` do web (`WIDGET_OPTIONS.team_schedule`), mais as ações do app. */
export interface TeamScheduleProps {
  /** Id do time na API Galaxie. */
  teamId: string;
  /** Quantos próximos jogos mostrar (padrão 3). */
  next?: number | undefined;
  /** Quantos resultados recentes mostrar (padrão 3; 0 esconde). */
  recent?: number | undefined;
  /** UUID ou slug de um campeonato: só os jogos dele. */
  competitionId?: string | undefined;
  showCompetitionLogo?: boolean | undefined;
  showRound?: boolean | undefined;
  showVenue?: boolean | undefined;
  showCity?: boolean | undefined;
  /** Posição na tabela e forma recente no cabeçalho (padrão: não). */
  showStanding?: boolean | undefined;
  /**
   * "Adicionar ao calendário" nos próximos jogos (padrão: não). No app, o botão só aparece com `onAddToCalendar`, que
   * recebe o jogo e o .ics pronto para abrir o calendário do aparelho.
   */
  showCalendar?: boolean | undefined;
  onAddToCalendar?: ((event: GsEvent, ics: string) => void) | undefined;
  /** O app escolhe o que fazer quando a pessoa aperta um jogo. Sem ela, os jogos não são focáveis. */
  onEventPress?: ((event: GsEvent) => void) | undefined;
  /** Foco inicial do controle remoto no primeiro jogo (TV). */
  autoFocus?: boolean | undefined;
}

interface FixtureMeta {
  competitionLogo: boolean;
  round: boolean;
  venue: boolean;
  city: boolean;
  onAddToCalendar: ((event: GsEvent, ics: string) => void) | undefined;
}

/** Agenda do time: os próximos jogos (com o ao vivo no topo) e os últimos resultados, com V/E/D. */
export function TeamSchedule({
  teamId,
  next = 3,
  recent = 3,
  competitionId,
  showCompetitionLogo = false,
  showRound = false,
  showVenue = false,
  showCity = false,
  showStanding = false,
  showCalendar = false,
  onAddToCalendar,
  onEventPress,
  autoFocus = false,
}: TeamScheduleProps) {
  const { texts, timeZone, theme } = useGalaxieNative();
  const fmt = useFormatters();
  const t = texts.schedule;
  const req = teamScheduleRequest(teamId, competitionId, Date.now(), timeZone ?? localTimeZone());
  const query = useGalaxieQuery<GsEventList>(req.path, req.params, req.refreshMs);
  const overview = useGalaxieQuery<GsTeamOverview>(
    teamId && showStanding ? `/v1/teams/${encodeURIComponent(teamId)}/overview` : null,
    {},
    () => TEAM_SCHEDULE_REFRESH_MS,
  );
  const meta: FixtureMeta = {
    competitionLogo: showCompetitionLogo,
    round: showRound,
    venue: showVenue,
    city: showCity,
    onAddToCalendar: showCalendar ? onAddToCalendar : undefined,
  };

  if (!query.data) {
    return (
      <WidgetFrame kind="team_schedule" busy={query.loading}>
        <T tone="strong">{t.title}</T>
        {query.loading ? (
          <LoadingState lines={5} />
        ) : (
          <ErrorState error={query.error} onRetry={query.retry} />
        )}
      </WidgetFrame>
    );
  }

  const { upcoming, results, team } = teamScheduleView(query.data.data, teamId, next, recent);
  const press = (e: GsEvent) => (onEventPress ? () => onEventPress(e) : undefined);

  return (
    <WidgetFrame kind="team_schedule">
      <Row>
        {team ? <Crest src={team.logo} name={team.name} size="sm" /> : null}
        <T tone="strong" lines={1} style={{ flex: 1 }}>
          {team ? team.name : t.title}
        </T>
      </Row>
      {showStanding && overview.data ? (
        <Standing overview={overview.data} competitionId={competitionId} />
      ) : null}
      {upcoming.length === 0 && results.length === 0 ? <EmptyState>{t.empty}</EmptyState> : null}
      {upcoming.length ? (
        <View style={{ gap: theme.gap / 2 }} testID="gs-schedule-next">
          <GroupTitle>{t.next}</GroupTitle>
          {upcoming.map((e, i) => (
            <Fixture
              key={e.id}
              event={e}
              teamId={teamId}
              date={fmt.dayMonth(e.starts_at)}
              time={fmt.time(e.starts_at)}
              meta={meta}
              onPress={press(e)}
              autoFocus={autoFocus && i === 0}
            />
          ))}
        </View>
      ) : null}
      {results.length ? (
        <View style={{ gap: theme.gap / 2 }} testID="gs-schedule-recent">
          <GroupTitle>{t.recent}</GroupTitle>
          {results.map((e, i) => (
            <Fixture
              key={e.id}
              event={e}
              teamId={teamId}
              date={fmt.date(e.starts_at)}
              meta={{ ...meta, onAddToCalendar: undefined }}
              onPress={press(e)}
              autoFocus={autoFocus && !upcoming.length && i === 0}
            />
          ))}
        </View>
      ) : null}
    </WidgetFrame>
  );
}

function Fixture({
  event,
  teamId,
  date,
  time,
  meta,
  onPress,
  autoFocus,
}: {
  event: GsEvent;
  teamId: string;
  date: string;
  time?: string | undefined;
  meta: FixtureMeta;
  onPress: (() => void) | undefined;
  autoFocus: boolean;
}) {
  const { texts } = useGalaxieNative();
  const t = texts.schedule;
  const { rival, home, result, started, mine, theirs } = teamFixture(event, teamId);
  if (!rival) return null;
  const place = [meta.venue ? event.venue?.name : null, meta.city ? event.venue?.city : null].filter(Boolean);
  const details = [meta.round ? event.stage?.name : null, place.join(', ')].filter(Boolean) as string[];
  return (
    <Row testID="gs-fixture">
      <Focusable
        onPress={onPress}
        autoFocus={autoFocus}
        label={`${rival.name} · ${date}`}
        style={{ flex: 1, minWidth: 0, gap: 2 }}
      >
        <T tone="small">{time && !started ? `${date} · ${time}` : date}</T>
        <Row>
          <Crest src={rival.logo} name={rival.name} size="xs" />
          <T lines={1} style={{ flexShrink: 1 }}>
            {rival.short_name ?? rival.name}
          </T>
          <T tone="small">{home ? t.home : t.away}</T>
        </Row>
        {details.length || (meta.competitionLogo && event.competition) ? (
          <Row>
            {meta.competitionLogo && event.competition ? (
              <Crest src={event.competition.logo} name={event.competition.name} size="xs" />
            ) : null}
            {details.length ? (
              <T tone="small" lines={1}>
                {details.join(' · ')}
              </T>
            ) : null}
          </Row>
        ) : null}
      </Focusable>
      {meta.onAddToCalendar ? <CalendarButton event={event} onAddToCalendar={meta.onAddToCalendar} /> : null}
      {started && mine !== null && theirs !== null ? <T tone="strong">{`${mine} – ${theirs}`}</T> : null}
      {result ? (
        <ResultBadge result={result} />
      ) : LIVE_STATUSES.has(event.status) || PROBLEM_STATUSES.has(event.status) ? (
        <StatusBadge event={event} />
      ) : null}
    </Row>
  );
}

/** Posição na tabela (do campeonato filtrado, ou o primeiro) e a forma dos últimos 5. */
function Standing({
  overview,
  competitionId,
}: {
  overview: GsTeamOverview;
  competitionId: string | undefined;
}) {
  const { texts } = useGalaxieNative();
  const { standing, form } = teamStanding(overview, competitionId);
  if (!(standing && standing.rank) && !form.length) return null;
  return (
    <Row testID="gs-team-standing">
      {standing && standing.rank ? (
        <T tone="small" lines={1} style={{ flexShrink: 1 }}>
          {fillText(texts.extra.position, { rank: standing.rank, competition: standing.competition.name })}
        </T>
      ) : null}
      {form.length ? (
        <View accessibilityLabel={texts.extra.form} style={{ flexDirection: 'row', gap: 2 }}>
          {form.map((f) => (
            <ResultBadge key={f.event_id} result={f.result} />
          ))}
        </View>
      ) : null}
    </Row>
  );
}
