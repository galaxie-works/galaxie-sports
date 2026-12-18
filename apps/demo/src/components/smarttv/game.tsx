'use client';

/**
 * Jogo: placar ou horário, confronto direto e a tabela em volta dos dois times, sobre a maquete do esporte. Os botões
 * abrem os detalhes, com os widgets da Galaxie: onde assistir, o que está em jogo e estatísticas.
 */
import { useEffect, useRef, type KeyboardEvent } from 'react';

import {
  AiContext,
  FOCUSABLE_SELECTOR,
  MatchStakes,
  MatchStats,
  WhereToWatch,
  headToHeadView,
  scoreText,
  useGalaxieQuery,
  useGalaxieWidget,
  type GsEvent,
  type GsHeadToHead,
  type GsStandings,
} from '@galaxie/widgets';

import { fill } from '@/lib/i18n/text';
import { duelOf, hasStakes, shortName, standingsAround } from '@/lib/smarttv/view';

import {
  Badge,
  LoadError,
  Widgets,
  hasScore,
  hasStarted,
  isLive,
  useStatus,
  useTime,
  useTitle,
  useTv,
} from './parts';

export type DetailsTab = 'watch' | 'context' | 'stats';

const LIVE_MS = 20_000;
const IDLE_MS = 5 * 60_000;

function useEvent(eventId: string) {
  const { market } = useGalaxieWidget();
  return useGalaxieQuery<GsEvent>(`/v1/events/${encodeURIComponent(eventId)}`, { market }, (e) =>
    isLive(e) || e.status === 'starting' ? LIVE_MS : IDLE_MS,
  );
}

/** O texto da IA sobre o jogo, quando já existe: sem ele e sem nada em jogo, a aba de contexto não aparece. */
function useContextTab(event: GsEvent | null | undefined) {
  const query = useGalaxieQuery<{ data: unknown[] }>(
    event ? `/v1/events/${encodeURIComponent(event.id)}/context` : null,
  );
  const ai = Boolean(query.data?.data.length);
  const stakes = event ? hasStakes(event) : false;
  return { ai, stakes, shown: ai || stakes, loading: query.loading };
}

export function Game({
  eventId,
  onDetails,
  onCompetition,
  onBackdrop,
}: {
  eventId: string;
  onDetails: (tab: DetailsTab) => void;
  onCompetition: (c: { id: string; name: string }) => void;
  onBackdrop: (sport: string | null) => void;
}) {
  const { t } = useTv();
  const query = useEvent(eventId);
  const event = query.data;
  const context = useContextTab(event);
  const sport = event?.sport;
  useEffect(() => {
    if (sport) onBackdrop(sport);
  }, [onBackdrop, sport]);
  if (!event) return query.error ? <LoadError onRetry={query.retry} /> : null;
  const competition = event.competition;
  const duel = duelOf(event) !== null;
  return (
    <section className="tv-game" aria-busy={context.loading}>
      <div className="tv-game-left">
        <Score event={event} />
        {duel ? <Meetings eventId={eventId} /> : null}
      </div>
      <div>{duel && competition ? <Around event={event} competitionId={competition.id} /> : null}</div>
      <div className="tv-row tv-actions tv-game-actions">
        <button type="button" className="tv-btn" onClick={() => onDetails('watch')}>
          {t.whereToWatch}
        </button>
        {context.shown ? (
          <button type="button" className="tv-btn" onClick={() => onDetails('context')}>
            {t.context}
          </button>
        ) : null}
        {duel && hasStarted(event) ? (
          <button type="button" className="tv-btn" onClick={() => onDetails('stats')}>
            {t.stats}
          </button>
        ) : null}
        {competition ? (
          <button type="button" className="tv-btn" onClick={() => onCompetition(competition)}>
            {t.seeCompetition}
          </button>
        ) : null}
      </div>
    </section>
  );
}

function Score({ event }: { event: GsEvent }) {
  const status = useStatus();
  const title = useTitle();
  const { day } = useTime();
  const duel = duelOf(event);
  const scored = hasScore(event);
  const main = scored ? scoreText(event.score) : status(event);
  return (
    <header className="tv-score">
      {duel ? (
        <>
          <h1 className="tv-sr">{title(event)}</h1>
          <div className="tv-row tv-score-row">
            <Badge src={duel.home.logo} name={duel.home.name} size="xl" />
            <b className="tv-score-main" data-long={main.length > 6 || undefined}>
              {main}
            </b>
            <Badge src={duel.away.logo} name={duel.away.name} size="xl" />
          </div>
        </>
      ) : (
        <h1 className="tv-title" data-size="sm">
          {title(event)}
        </h1>
      )}
      <p className="tv-mut">
        {scored ? (
          <b className="tv-score-state" data-live={isLive(event) || undefined}>
            {status(event)}
          </b>
        ) : null}
        {/* "Rodada 16" não quebra no meio */}
        {[
          event.competition?.name,
          duel ? event.stage?.name?.replaceAll(' ', '\u00a0') : null,
          day(event.starts_at),
        ]
          .filter(Boolean)
          .join(', ')}
      </p>
    </header>
  );
}

function Meetings({ eventId }: { eventId: string }) {
  const { t } = useTv();
  const { texts } = useGalaxieWidget();
  const { date } = useTime();
  const query = useGalaxieQuery<GsHeadToHead>(`/v1/events/${encodeURIComponent(eventId)}/h2h`, { limit: 5 });
  if (!query.data) return null;
  const { a, b, draws, winsA, winsB, showDraws, events, empty } = headToHeadView(query.data, 4, texts);
  if (empty || !a || !b) return null;
  const since = query.data.all_time ? null : query.data.summary.since;
  return (
    <section>
      <h2 className="tv-label">{since ? fill(t.headToHeadSince, { year: since }) : t.headToHead}</h2>
      <div className="tv-h2h-bar" aria-hidden>
        {winsA ? <i style={{ flex: winsA }} data-part="home" /> : null}
        {showDraws && draws ? <i style={{ flex: draws }} data-part="draw" /> : null}
        {winsB ? <i style={{ flex: winsB }} data-part="away" /> : null}
      </div>
      <p className="tv-h2h-sum">
        <span>
          <b>{winsA}</b> {a.name}
        </span>
        {showDraws ? (
          <span>
            <b>{draws}</b> {fill(t.draws, { n: draws })}
          </span>
        ) : null}
        <span>
          <b>{winsB}</b> {b.name}
        </span>
      </p>
      <ul className="tv-meetings">
        {events.map((e) => {
          const duel = duelOf(e);
          return duel ? (
            <li key={e.id}>
              <time className="tv-mut" dateTime={e.starts_at}>
                {date(e.starts_at)}
              </time>
              <span>{shortName(duel.home)}</span>
              <b>{hasScore(e) ? scoreText(e.score) : texts.versus}</b>
              <span>{shortName(duel.away)}</span>
            </li>
          ) : null;
        })}
      </ul>
    </section>
  );
}

function Around({ event, competitionId }: { event: GsEvent; competitionId: string }) {
  const { t } = useTv();
  const query = useGalaxieQuery<GsStandings>(
    `/v1/competitions/${encodeURIComponent(competitionId)}/seasons/${event.season?.year ?? 'current'}/standings`,
  );
  const teams = event.participants.map((p) => p.id);
  const rows = query.data ? standingsAround(query.data, teams) : [];
  if (!rows.length) return null;
  return (
    <section>
      <h2 className="tv-label">{t.standings}</h2>
      <ol className="tv-table">
        {rows.map((r) => (
          <li key={r.participant.id} data-mine={teams.includes(r.participant.id) || undefined}>
            <span className="tv-mut">{r.rank}</span>
            <Badge src={r.participant.logo} name={r.participant.name} size="s" />
            <span className="tv-cut">{shortName(r.participant)}</span>
            <b>{r.points ?? r.won}</b>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function Details({
  eventId,
  tab,
  market,
  zoom,
  onTab,
  onBackdrop,
}: {
  eventId: string;
  tab: DetailsTab;
  market: string;
  zoom: number;
  onTab: (tab: DetailsTab) => void;
  onBackdrop: (sport: string | null) => void;
}) {
  const { t } = useTv();
  const { data: event } = useEvent(eventId);
  const sport = event?.sport;
  useEffect(() => {
    if (sport) onBackdrop(sport);
  }, [onBackdrop, sport]);
  const context = useContextTab(event);
  const duel = !event || duelOf(event) !== null;
  const scroller = useRef<HTMLDivElement>(null);
  const tabs: { id: DetailsTab; label: string }[] = [{ id: 'watch', label: t.whereToWatch }];
  if (tab === 'context' || context.shown) tabs.push({ id: 'context', label: t.context });
  if (tab === 'stats' || (event && duel && hasStarted(event))) tabs.push({ id: 'stats', label: t.stats });
  // texto mais alto que a tela: com o foco nas abas, as setas rolam até o próximo item aparecer
  const onTabsKey = (e: KeyboardEvent) => {
    const box = scroller.current;
    if (!box || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    const down = e.key === 'ArrowDown';
    const room = down ? box.scrollHeight - box.clientHeight - box.scrollTop > 1 : box.scrollTop > 0;
    const next = down ? box.querySelector(FOCUSABLE_SELECTOR) : null;
    if (!room || (next && next.getBoundingClientRect().top < box.getBoundingClientRect().bottom)) return;
    e.preventDefault();
    box.scrollBy({ top: (down ? 0.6 : -0.6) * box.clientHeight, behavior: 'smooth' });
  };
  return (
    <section className="tv-details">
      <div className="tv-game-left">{event ? <Score event={event} /> : null}</div>
      <div className="tv-panel">
        <div className="tv-tabs" role="tablist" onKeyDown={onTabsKey}>
          {tabs.map((x) => (
            <button
              key={x.id}
              type="button"
              role="tab"
              aria-selected={tab === x.id}
              className="tv-tab"
              onClick={() => onTab(x.id)}
            >
              {x.label}
            </button>
          ))}
        </div>
        <div className="tv-scroll" ref={scroller}>
          <Widgets zoom={zoom}>
            {tab === 'watch' ? (
              <WhereToWatch eventId={eventId} market={market} showWatchLinks={false} />
            ) : null}
            {tab === 'context' ? (
              <>
                {context.stakes ? <MatchStakes eventId={eventId} /> : null}
                {context.ai ? <AiContext eventId={eventId} /> : null}
              </>
            ) : null}
            {tab === 'stats' ? <MatchStats eventId={eventId} /> : null}
          </Widgets>
        </div>
      </div>
    </section>
  );
}
