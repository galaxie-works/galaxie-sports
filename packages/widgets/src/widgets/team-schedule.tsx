'use client';

import type { ReactNode } from 'react';

import {
  LIVE_STATUSES,
  PROBLEM_STATUSES,
  TEAM_SCHEDULE_REFRESH_MS,
  fillText,
  localTimeZone,
  sliceGroups,
  teamFixture,
  teamScheduleRequest,
  teamScheduleView,
  teamStanding,
  type GsEvent,
  type GsEventList,
  type GsTeamOverview,
} from '../core/model.js';
import {
  CalendarButton,
  Crest,
  EmptyState,
  ErrorState,
  LoadingState,
  StatusBadge,
  TvPaged,
  WidgetFrame,
  useFormatters,
  useGalaxieQuery,
  useGalaxieWidget,
  useScreenNav,
  nameShown,
} from '../core/react.js';

export interface TeamScheduleProps {
  /** Id do time na API Galaxie. */
  teamId: string;
  /** Quantos próximos jogos mostrar (padrão 3). */
  next?: number | undefined;
  /** Quantos resultados recentes mostrar (padrão 3; 0 esconde). */
  recent?: number | undefined;
  /** UUID ou slug de um campeonato: só os jogos dele. */
  competitionId?: string | undefined;
  /** Logo do campeonato em cada jogo (padrão: não). */
  showCompetitionLogo?: boolean | undefined;
  /** Rodada ou fase de cada jogo (padrão: não). */
  showRound?: boolean | undefined;
  /** Estádio de cada jogo (padrão: não). */
  showVenue?: boolean | undefined;
  /** Cidade do estádio (padrão: não). */
  showCity?: boolean | undefined;
  /** Posição na tabela e forma recente no cabeçalho (padrão: não). */
  showStanding?: boolean | undefined;
  /** Botão "adicionar ao calendário" nos próximos jogos (padrão: não). */
  showCalendar?: boolean | undefined;
}

interface FixtureMeta {
  competitionLogo: boolean;
  round: boolean;
  venue: boolean;
  city: boolean;
  calendar: boolean;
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
}: TeamScheduleProps) {
  const { texts, timeZone } = useGalaxieWidget();
  const fmt = useFormatters();
  const t = texts.schedule;
  const tz = timeZone ?? localTimeZone();
  const req = teamScheduleRequest(teamId, competitionId, Date.now(), tz);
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
    calendar: showCalendar,
  };

  if (!query.data) {
    return (
      <WidgetFrame kind="team_schedule" busy={query.loading}>
        <h3 className="gs-title">{t.title}</h3>
        {query.loading ? (
          <LoadingState lines={5} />
        ) : (
          <ErrorState error={query.error} onRetry={query.retry} />
        )}
      </WidgetFrame>
    );
  }

  const { upcoming, results, team } = teamScheduleView(query.data.data, teamId, next, recent);

  return (
    <WidgetFrame kind="team_schedule">
      <header className="gs-header">
        {team ? <Crest decorative src={team.logo} name={team.name} size="sm" /> : null}
        <h3 className="gs-title gs-truncate">{team ? team.name : t.title}</h3>
        {showStanding && overview.data ? (
          <Standing overview={overview.data} competitionId={competitionId} />
        ) : null}
      </header>
      {upcoming.length === 0 && results.length === 0 ? <EmptyState>{t.empty}</EmptyState> : null}
      <TvPaged total={upcoming.length + results.length} resetKey={req.path ?? undefined}>
        {(start, end) =>
          sliceGroups(
            [
              { key: 'next', title: t.next, events: upcoming },
              { key: 'recent', title: t.recent, events: results },
            ],
            (g) => g.events,
            start,
            end,
          ).map(({ group, items }) => (
            <div key={group.key} className="gs-group">
              <div className="gs-group-title">{group.title}</div>
              <ul className="gs-list">
                {items.map((e) =>
                  group.key === 'next' ? (
                    <Fixture
                      key={e.id}
                      event={e}
                      teamId={teamId}
                      date={fmt.dayMonth(e.starts_at)}
                      time={fmt.time(e.starts_at)}
                      meta={meta}
                    />
                  ) : (
                    <Fixture
                      key={e.id}
                      event={e}
                      teamId={teamId}
                      date={fmt.date(e.starts_at)}
                      meta={{ ...meta, calendar: false }}
                    />
                  ),
                )}
              </ul>
            </div>
          ))
        }
      </TvPaged>
    </WidgetFrame>
  );
}

function Fixture({
  event,
  teamId,
  date,
  time,
  meta,
}: {
  event: GsEvent;
  teamId: string;
  date: string;
  time?: string | undefined;
  meta: FixtureMeta;
}) {
  const { texts } = useGalaxieWidget();
  const t = texts.schedule;
  const { rival, home, result, started, mine, theirs } = teamFixture(event, teamId);
  // Screen de time que navega (#2545): o jogo abre dentro dela
  const open = useScreenNav();
  if (!rival) return null;
  const place = [meta.venue ? event.venue?.name : null, meta.city ? event.venue?.city : null].filter(Boolean);
  const details = [meta.round ? event.stage?.name : null, place.join(', ')].filter(Boolean) as string[];
  return (
    <li className="gs-fixture" data-gs-event={event.id}>
      <time className="gs-fixture-date" dateTime={event.starts_at}>
        {date}
        {time && !started ? ` · ${time}` : null}
      </time>
      <ScheduleOpen open={open} eventId={event.id}>
        <span className="gs-line">
          <Crest decorative={nameShown(rival)} src={rival.logo} name={rival.name} size="xs" />
          <span className="gs-truncate">{rival.short_name ?? rival.name}</span>
          <span className="gs-muted gs-small">{home ? t.home : t.away}</span>
        </span>
        {details.length || (meta.competitionLogo && event.competition) ? (
          <span className="gs-line gs-meta">
            {meta.competitionLogo && event.competition ? (
              <Crest src={event.competition.logo} name={event.competition.name} size="xs" />
            ) : null}
            {details.length ? <span className="gs-truncate">{details.join(' · ')}</span> : null}
          </span>
        ) : null}
      </ScheduleOpen>
      {meta.calendar ? <CalendarButton event={event} compact /> : null}
      {started && mine !== null && theirs !== null ? (
        <span className="gs-line-score">
          {mine} – {theirs}
        </span>
      ) : null}
      {result ? (
        <span className="gs-result" data-r={result}>
          {t.result[result]}
        </span>
      ) : LIVE_STATUSES.has(event.status) || PROBLEM_STATUSES.has(event.status) ? (
        <StatusBadge event={event} />
      ) : null}
    </li>
  );
}

/** Adversário e detalhes do jogo; na Screen que navega, um botão que abre o jogo nela. */
function ScheduleOpen({
  open,
  eventId,
  children,
}: {
  open: ((eventId: string) => void) | null;
  eventId: string;
  children: ReactNode;
}) {
  if (!open)
    return (
      <span className="gs-grow" style={{ minWidth: 0 }}>
        {children}
      </span>
    );
  return (
    <button
      type="button"
      className="gs-grow gs-row-button"
      style={{ minWidth: 0, display: 'block', padding: 0 }}
      onClick={() => open(eventId)}
    >
      {children}
    </button>
  );
}

/** Posição na tabela (do campeonato filtrado, ou o primeiro) e a forma dos últimos 5, no cabeçalho. */
function Standing({
  overview,
  competitionId,
}: {
  overview: GsTeamOverview;
  competitionId: string | undefined;
}) {
  const { texts } = useGalaxieWidget();
  const { standing, form } = teamStanding(overview, competitionId);
  return (
    <span className="gs-line gs-small" style={{ marginLeft: 'auto' }}>
      {standing && standing.rank ? (
        <span className="gs-muted gs-truncate">
          {fillText(texts.extra.position, { rank: standing.rank, competition: standing.competition.name })}
        </span>
      ) : null}
      {form.length ? (
        <span className="gs-form" aria-label={texts.extra.form}>
          {form.map((f) => (
            <span key={f.event_id} className="gs-result" data-r={f.result}>
              {texts.schedule.result[f.result]}
            </span>
          ))}
        </span>
      ) : null}
    </span>
  );
}
