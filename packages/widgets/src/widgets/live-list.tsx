'use client';

import {
  LIVE_LIST_FIELD_DEFAULTS,
  LIVE_LIST_LIMIT,
  STARTED_STATUSES,
  apiLocale,
  eventLinkFor,
  isEventLinkTemplate,
  isoDate,
  liveListGroups,
  liveListRequest,
  localTimeZone,
  sidesOf,
  stakeTags,
  type GsEvent,
  type GsEventList,
  type GsParticipant,
  type LiveListOptions,
} from '../core/model.js';
import {
  Crest,
  EmptyState,
  ErrorState,
  LoadingState,
  StatusBadge,
  WidgetFrame,
  useFormatters,
  useGalaxieQuery,
  useGalaxieWidget,
} from '../core/react.js';

export interface LiveListProps extends LiveListOptions {
  /** UUID ou slug da competição; sem ela, todas as competições do plano. */
  competitionId?: string | undefined;
  /** UUID do time: só os jogos dele. */
  teamId?: string | undefined;
  /** Esporte (ex.: football). */
  sport?: string | undefined;
  /** Dia AAAA-MM-DD; `live` = só os jogos ao vivo agora. Tem precedência sobre `day`. */
  date?: string | undefined;
  /** @deprecated use `mode="live"`. */
  liveOnly?: boolean | undefined;
}

/**
 * Jogos de um dia (ou só os ao vivo, os próximos ou os encerrados), agrupados por campeonato ou numa lista
 * só, com polling enquanto houver bola rolando. Recortes: campeonato, time, país e relevância no país. Cada
 * linha pode mostrar rodada, estádio, cidade, árbitro, selo de clássico, o que está em jogo e o link do
 * jogo no site do cliente.
 */
export function LiveList({
  competitionId,
  teamId,
  sport,
  date,
  limit = LIVE_LIST_LIMIT.default,
  liveOnly: liveOnlyProp,
  mode: modeProp,
  day: dayProp = 'today',
  order = 'time',
  minRelevance,
  country,
  teamName = 'full',
  eventLink,
  eventLinkNewTab = false,
  groupByCompetition = true,
  autoRefresh = true,
  showCompetitionLogo = LIVE_LIST_FIELD_DEFAULTS.showCompetitionLogo,
  showRound = LIVE_LIST_FIELD_DEFAULTS.showRound,
  showVenue = LIVE_LIST_FIELD_DEFAULTS.showVenue,
  showCity = LIVE_LIST_FIELD_DEFAULTS.showCity,
  showDerby = LIVE_LIST_FIELD_DEFAULTS.showDerby,
  showStakes = LIVE_LIST_FIELD_DEFAULTS.showStakes,
  showReferee = LIVE_LIST_FIELD_DEFAULTS.showReferee,
  showPenalties = LIVE_LIST_FIELD_DEFAULTS.showPenalties,
}: LiveListProps) {
  const { texts, timeZone, locale, market } = useGalaxieWidget();
  const fmt = useFormatters();
  const today = isoDate(new Date(), timeZone ?? localTimeZone());
  const req = liveListRequest(
    {
      competitionId,
      teamId,
      sport,
      date,
      liveOnly: liveOnlyProp,
      mode: modeProp,
      day: dayProp,
      order,
      minRelevance,
      country,
      market,
      limit,
      autoRefresh,
    },
    today,
    texts,
  );
  const { liveOnly, title } = req;
  const link = isEventLinkTemplate(eventLink) ? eventLink : null;
  const query = useGalaxieQuery<GsEventList>(req.path, req.params, req.refreshMs);

  if (!query.data) {
    return (
      <WidgetFrame kind="live_list" busy={query.loading}>
        <h3 className="gs-title">{title}</h3>
        {query.loading ? (
          <LoadingState lines={5} />
        ) : (
          <ErrorState error={query.error} onRetry={query.retry} />
        )}
      </WidgetFrame>
    );
  }

  const single = Boolean(competitionId);
  const { events, groups } = liveListGroups(query.data.data, {
    liveOnly,
    byRelevance: req.byRelevance,
    minRelevance,
    max: req.max,
    single,
    groupByCompetition,
  });
  const lang = apiLocale(locale, market);
  const row = {
    competitionLogo: showCompetitionLogo,
    venue: showVenue,
    city: showCity,
    derby: showDerby,
    stakes: showStakes,
    referee: showReferee,
    penalties: showPenalties,
    shortNames: teamName === 'short',
    link,
    newTab: eventLinkNewTab,
    lang,
  };

  return (
    <WidgetFrame kind="live_list">
      <h3 className="gs-title">{title}</h3>
      {events.length === 0 ? (
        <EmptyState>{liveOnly ? texts.emptyLive : texts.emptyDay}</EmptyState>
      ) : (
        groups.map((group) => {
          const { sharedRound } = group;
          // vários campeonatos: cabeçalho por grupo; um só: o cabeçalho aparece para levar o logo (ou a rodada)
          const header = Boolean(
            group.name && (single ? showCompetitionLogo || (showRound && sharedRound) : groupByCompetition),
          );
          return (
            <div key={group.key} className="gs-group">
              {header ? (
                <div className="gs-group-title">
                  {showCompetitionLogo ? <Crest src={group.logo} name={group.name} size="xs" /> : null}
                  <span className="gs-truncate">
                    {showRound && sharedRound ? `${group.name} · ${sharedRound}` : group.name}
                  </span>
                </div>
              ) : null}
              <ul className="gs-list">
                {group.events.map((event) => (
                  <EventRow
                    key={event.id}
                    event={event}
                    time={fmt.time(event.starts_at)}
                    competition={!groupByCompetition && !single}
                    round={showRound && !(header && sharedRound)}
                    refereeLabel={texts.referee}
                    {...row}
                  />
                ))}
              </ul>
            </div>
          );
        })
      )}
    </WidgetFrame>
  );
}

function EventRow({
  event,
  time,
  competition,
  competitionLogo,
  round,
  venue,
  city,
  derby,
  stakes,
  referee,
  refereeLabel,
  penalties,
  shortNames,
  link,
  newTab,
  lang,
}: {
  event: GsEvent;
  time: string;
  /** Nome do campeonato na linha (lista sem agrupar). */
  competition: boolean;
  competitionLogo: boolean;
  round: boolean;
  venue: boolean;
  city: boolean;
  derby: boolean;
  stakes: boolean;
  referee: boolean;
  refereeLabel: string;
  penalties: boolean;
  shortNames: boolean;
  link: string | null;
  newTab: boolean;
  lang: string | undefined;
}) {
  const { home, away } = sidesOf(event);
  const started = STARTED_STATUSES.has(event.status);
  const showBadge = started || event.status !== 'scheduled';
  const place = [venue ? event.venue?.name : null, city ? event.venue?.city : null]
    .filter(Boolean)
    .join(', ');
  const comp = competition ? event.competition : null;
  const stage = round ? event.stage?.name : null;
  const ref = referee ? event.referee?.name : null;
  const derbyName = derby ? event.derby?.name : null;
  const tags = stakes ? stakeTags(event, lang) : [];
  const pen =
    penalties && event.score.penalty && event.score.penalty.home !== null ? event.score.penalty : null;
  const content = (
    <>
      <div className="gs-row-status">
        {showBadge ? <StatusBadge event={event} /> : <time dateTime={event.starts_at}>{time}</time>}
      </div>
      <div className="gs-row-teams">
        <Line p={home} short={shortNames} goals={started ? event.score.home : null} pen={pen?.home} />
        <Line p={away} short={shortNames} goals={started ? event.score.away : null} pen={pen?.away} />
        {comp || stage || place || ref ? (
          <div className="gs-row-meta">
            {comp ? (
              <span data-gs-meta="competition">
                {competitionLogo ? <Crest src={comp.logo} name={comp.name} size="xs" /> : null}
                <span className="gs-truncate">{comp.name}</span>
              </span>
            ) : null}
            {stage ? <span data-gs-meta="round">{stage}</span> : null}
            {place ? <span data-gs-meta="venue">{place}</span> : null}
            {ref ? <span data-gs-meta="referee">{`${refereeLabel}: ${ref}`}</span> : null}
          </div>
        ) : null}
        {derbyName || tags.length ? (
          <div className="gs-row-tags">
            {derbyName ? (
              <span className="gs-row-tag" data-tag="derby">
                {derbyName}
              </span>
            ) : null}
            {tags.map((t) => (
              <span key={t.key} className="gs-row-tag" data-tag="stake">
                {t.text}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </>
  );
  if (!link)
    return (
      <li className="gs-row" data-gs-event={event.id}>
        {content}
      </li>
    );
  return (
    <li className="gs-row" data-gs-event={event.id} data-linked="">
      <a
        className="gs-row-link"
        href={eventLinkFor(link, event.id)}
        {...(newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      >
        {content}
      </a>
    </li>
  );
}

function Line({
  p,
  short,
  goals,
  pen,
}: {
  p: GsParticipant | undefined;
  short: boolean;
  goals: number | null;
  pen: number | null | undefined;
}) {
  if (!p) return null;
  const name = short ? p.short_name || p.name : p.name;
  return (
    <div className="gs-line" data-lost={p.winner === false || undefined}>
      <Crest src={p.logo} name={p.name} size="sm" />
      <span className="gs-truncate" title={name === p.name ? undefined : p.name}>
        {name}
      </span>
      {goals !== null ? (
        <span className="gs-line-score">
          {goals}
          {pen !== null && pen !== undefined ? <span className="gs-line-pen">({pen})</span> : null}
        </span>
      ) : null}
    </div>
  );
}
