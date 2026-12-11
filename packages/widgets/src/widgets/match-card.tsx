'use client';

import {
  LIVE_STATUSES,
  MATCH_GOAL_KINDS,
  MATCH_RED_KINDS,
  STARTED_STATUSES,
  aflScoreText,
  eventRefreshMs,
  lineupsRefreshMs,
  fillText,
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
  type GsTimeline,
  type GsTimelineIncident,
} from '../core/model.js';
import {
  CalendarButton,
  Crest,
  ErrorState,
  LoadingState,
  StatusBadge,
  WidgetFrame,
  useFormatters,
  useGalaxieQuery,
  useGalaxieWidget,
  nameShown,
} from '../core/react.js';

export interface MatchCardProps {
  /** Id do evento na API Galaxie. */
  eventId: string;
  /** Nome do campeonato no topo (padrão: sim). */
  showCompetition?: boolean | undefined;
  /** Logo do campeonato no topo (padrão: sim). */
  showCompetitionLogo?: boolean | undefined;
  /** País do campeonato, com a bandeira (padrão: não). */
  showCountry?: boolean | undefined;
  /** Rodada ou fase ("Rodada 32", "Semifinal · Volta") (padrão: sim). */
  showRound?: boolean | undefined;
  /** Estádio no rodapé (padrão: sim). */
  showVenue?: boolean | undefined;
  /** Cidade do estádio no rodapé (padrão: sim). */
  showCity?: boolean | undefined;
  /** Árbitro principal (padrão: não). */
  showReferee?: boolean | undefined;
  /** Placar do 1º tempo (padrão: não). */
  showHalftime?: boolean | undefined;
  /** Placar agregado no jogo de volta (padrão: não). */
  showAggregate?: boolean | undefined;
  /** Parciais por set, quarto, tempo ou entrada nos outros esportes (padrão: sim fora do futebol). */
  showPeriods?: boolean | undefined;
  /** Hora local do jogo quando o estádio está em outro fuso (padrão: não). */
  venueTime?: boolean | undefined;
  /** Gols com autor e minuto (minuto a minuto; padrão: não). */
  showGoals?: boolean | undefined;
  /** Cartões vermelhos (minuto a minuto; padrão: não). */
  showRedCards?: boolean | undefined;
  /** Posse, finalizações e no alvo (padrão: não). */
  showStats?: boolean | undefined;
  /** Formação tática de cada time (padrão: não). */
  showFormation?: boolean | undefined;
  /** Botão "adicionar ao calendário" antes do jogo (padrão: não). */
  showCalendar?: boolean | undefined;
}

/** Lances e estatísticas mudam só com o jogo rolando: 1 minuto ao vivo, parado depois. */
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
  showCalendar = false,
}: MatchCardProps) {
  const { texts, locale, market, timeZone } = useGalaxieWidget();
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
  // AFL: "12.14 (86)" embaixo do placar
  const afl = event.sport === 'afl' && score.goals_behinds ? score.goals_behinds : undefined;
  // beisebol: rebatidas e erros ao lado das corridas (R/H/E)
  const rhe = event.sport === 'baseball' && score.hits_errors ? score.hits_errors : undefined;
  // MMA: sem placar; o desfecho (método, round e tempo) fica no meio, e a categoria no topo
  const fightResult = event.fight?.result && event.status === 'finished' ? event.fight.result : null;
  const competition = event.competition;
  const title = [
    // MMA: o card ("UFC 300: …") já diz a organização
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
  return (
    <WidgetFrame kind="match_card">
      <header className="gs-header">
        {competition && showCompetitionLogo ? (
          <Crest
            decorative={showCompetition && !event.fight?.card?.name}
            src={competition.logo}
            name={competition.name}
            size="sm"
          />
        ) : null}
        {showCountry && competition?.country?.flag ? (
          <Crest src={competition.country.flag} name={competition.country.name} size="xs" />
        ) : null}
        <span className="gs-truncate">{title.join(' · ')}</span>
        <span className="gs-spacer" />
        <StatusBadge event={event} />
      </header>
      <div className="gs-match">
        <div
          className="gs-team"
          data-lost={home?.winner === false || undefined}
          data-won={(event.fight && home?.winner === true) || undefined}
        >
          <Crest decorative={nameShown(home)} src={home?.logo} name={home?.name ?? '?'} />
          <span>{home?.short_name ?? home?.name}</span>
          {formations[0] ? <span className="gs-meta">{formations[0]}</span> : null}
        </div>
        {started && hasScore ? (
          <div className="gs-score" data-live={live || undefined} aria-live={live ? 'polite' : undefined}>
            <span>
              {score.home ?? 0} – {score.away ?? 0}
            </span>
            {afl ? (
              <small>
                {aflScoreText(afl, 'home', null)} – {aflScoreText(afl, 'away', null)}
              </small>
            ) : null}
            {penalty ? (
              <small>
                ({penalty.home} – {penalty.away} {texts.penalties})
              </small>
            ) : null}
            {ht ? (
              <small>{fillText(texts.extra.halftime, { home: ht.home ?? 0, away: ht.away ?? 0 })}</small>
            ) : null}
            {agg ? (
              <small>{fillText(texts.extra.aggregate, { home: agg.home ?? 0, away: agg.away ?? 0 })}</small>
            ) : null}
          </div>
        ) : fightResult ? (
          <span className="gs-versus" data-gs-fight="">
            <strong>{fightResult.method_name}</strong>
            <small className="gs-meta">
              {[
                fightResult.detail,
                fightResult.round
                  ? fillText(texts.fights.roundTime, {
                      round: fightResult.round,
                      time: fightResult.time ?? '',
                    }).replace(/ · $/, '')
                  : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </small>
          </span>
        ) : (
          <span className="gs-versus">
            {texts.versus}
            {agg ? (
              <small className="gs-meta">
                {fillText(texts.extra.aggregate, { home: agg.home ?? 0, away: agg.away ?? 0 })}
              </small>
            ) : null}
          </span>
        )}
        <div
          className="gs-team"
          data-lost={away?.winner === false || undefined}
          data-won={(event.fight && away?.winner === true) || undefined}
        >
          <Crest decorative={nameShown(away)} src={away?.logo} name={away?.name ?? '?'} />
          <span>{away?.short_name ?? away?.name}</span>
          {formations[1] ? <span className="gs-meta">{formations[1]}</span> : null}
        </div>
      </div>
      {periods.length || incidents.length || statRows.length ? (
        <div className="gs-extras">
          {periods.length ? (
            <div className="gs-scroll">
              <table className="gs-table gs-linescore" data-gs-periods="">
                <thead>
                  <tr>
                    <th className="gs-left" scope="col">
                      <span className="gs-sr-only">{texts.columns.team}</span>
                    </th>
                    {periods.map((p) => (
                      <th key={p.code} scope="col">
                        {periodLabel(p.code, texts)}
                      </th>
                    ))}
                    <th scope="col">{rhe ? texts.sport.rhe.r : texts.sport.total}</th>
                    {rhe ? <th scope="col">{texts.sport.rhe.h}</th> : null}
                    {rhe ? <th scope="col">{texts.sport.rhe.e}</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {(['home', 'away'] as const).map((side) => {
                    const team = side === 'home' ? home : away;
                    return (
                      <tr key={side}>
                        <th className="gs-left" scope="row">
                          <span className="gs-truncate">{team?.short_name ?? team?.name}</span>
                        </th>
                        {periods.map((p) => (
                          <td key={p.code}>
                            {/* AFL: gols.behinds do quarto, com os pontos no título */}
                            {p.goals_behinds ? (
                              <span title={String(p[side] ?? '')}>
                                {aflScoreText(p.goals_behinds, side, null) ?? p[side] ?? '–'}
                              </span>
                            ) : (
                              (p[side] ?? '–')
                            )}
                          </td>
                        ))}
                        <td className="gs-strong">{score[side] ?? '–'}</td>
                        {rhe ? <td>{rhe[side].hits ?? '–'}</td> : null}
                        {rhe ? <td>{rhe[side].errors ?? '–'}</td> : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
          {incidents.length ? (
            <ul className="gs-incidents">
              {incidents.map((i) => (
                <Incident key={i.sequence} incident={i} homeId={home?.id} texts={texts.extra} />
              ))}
            </ul>
          ) : null}
          {statRows.map((row) => (
            <div key={row.label} className="gs-statrow">
              <span>{row.home}</span>
              <span>{row.label}</span>
              <span>{row.away}</span>
            </div>
          ))}
        </div>
      ) : null}
      <footer className="gs-footer">
        <time dateTime={event.starts_at}>
          {fmt.dateTime(event.starts_at)}
          {localTime ? ` · ${fillText(texts.extra.venueTime, { time: localTime })}` : null}
        </time>
        {place.length ? <span className="gs-truncate">{place.join(', ')}</span> : null}
        {showReferee && event.referee?.name ? (
          <span className="gs-truncate">{`${texts.extra.referee}: ${event.referee.name}`}</span>
        ) : null}
        {showCalendar ? <CalendarButton event={event} /> : null}
      </footer>
    </WidgetFrame>
  );
}

function Incident({
  incident: i,
  homeId,
  texts,
}: {
  incident: GsTimelineIncident;
  homeId: string | undefined;
  texts: { ownGoal: string; penalty: string };
}) {
  const minute = i.minute === null ? '' : `${i.minute}${i.extra ? `+${i.extra}` : ''}'`;
  const note =
    i.kind === 'own_goal' ? ` (${texts.ownGoal})` : i.kind === 'penalty_goal' ? ` (${texts.penalty})` : '';
  return (
    <li data-side={incidentSide(i, homeId)} data-kind={i.kind}>
      {MATCH_RED_KINDS.has(i.kind) ? <span className="gs-card-red" aria-hidden /> : null}
      {`${i.player?.name ?? '?'}${note} ${minute}`.trim()}
    </li>
  );
}
