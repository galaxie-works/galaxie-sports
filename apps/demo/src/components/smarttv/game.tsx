'use client';

/**
 * Jogo, sobre a maquete do esporte. Antes: horário, forma recente, confronto e tabela. Depois do apito: placar,
 * estatísticas e os momentos com a foto de quem fez. Os botões abrem os detalhes, com os widgets da Galaxie.
 */
import { useEffect, useRef, useState } from 'react';

import {
  AiContext,
  HeadToHead,
  Lineups,
  MatchPrediction,
  MatchStakes,
  MatchStats,
  MatchTimeline,
  Sidelined,
  WhereToWatch,
  headToHeadView,
  matchStatRows,
  scoreText,
  standingsForm,
  useGalaxieQuery,
  useGalaxieWidget,
  type GsEvent,
  type GsEventStats,
  type GsHeadToHead,
  type GsStandings,
} from '@galaxie/widgets';

import { fill } from '@/lib/i18n/text';
import { duelOf, hasStakes, shortName, standingsAround, topMoments, type Moment } from '@/lib/smarttv/view';

import { standingsPath, useMomentName, useMoments } from './cards';
import { Story, useStory } from './story';
import { VideoCard, VideoList, useVideos } from './videos';
import {
  Badge,
  LoadError,
  Widgets,
  hasScore,
  hasStarted,
  isLive,
  useFightResult,
  useScrollKeys,
  useStatus,
  useTime,
  useTitle,
  useTv,
} from './parts';

export type DetailsTab =
  'watch' | 'videos' | 'timeline' | 'lineups' | 'stats' | 'h2h' | 'prediction' | 'sidelined' | 'context';

const LIVE_MS = 20_000;
const TABS_MS = 2 * 60_000;
const IDLE_MS = 5 * 60_000;

function useEvent(eventId: string) {
  const { market } = useGalaxieWidget();
  return useGalaxieQuery<GsEvent>(`/v1/events/${encodeURIComponent(eventId)}`, { market }, (e) =>
    isLive(e) || e.status === 'starting' ? LIVE_MS : IDLE_MS,
  );
}

const isOver = (e: GsEvent) => e.status === 'finished' || e.status === 'abandoned';

/** Abas que têm o que mostrar neste jogo, na ordem em que interessam antes e depois do apito inicial. */
function useDetailTabs(event: GsEvent | null | undefined, open?: DetailsTab) {
  const { t } = useTv();
  const base = event && duelOf(event) ? `/v1/events/${encodeURIComponent(event.id)}` : null;
  // corrida e luta também têm texto de IA e vídeos
  const { story, loading: storyLoading } = useStory(event);
  const { videos, loading: videosLoading } = useVideos(event?.id ?? null);
  const started = event ? hasStarted(event) : false;
  const over = event ? isOver(event) : false;
  // a escalação sai perto do jogo e os lances aparecem com ele em andamento: a aba nova entra sem reabrir a tela
  const lineups = useGalaxieQuery<{ available: boolean }>(base && `${base}/lineups`, {}, (d) =>
    d.available || over ? null : TABS_MS,
  );
  const stats = useGalaxieQuery<GsEventStats>(base && started ? `${base}/stats` : null, {}, (d) =>
    d.available || over ? null : TABS_MS,
  );
  const timeline = useGalaxieQuery<{ incidents: unknown[] }>(
    base && started ? `${base}/timeline` : null,
    {},
    (d) => (d.incidents.length || over ? null : TABS_MS),
  );
  const h2h = useGalaxieQuery<GsHeadToHead>(base && `${base}/h2h`, { limit: 5 });
  const prediction = useGalaxieQuery<{ prediction: unknown }>(
    base && !started ? `${base}/predictions` : null,
  );
  const sidelined = useGalaxieQuery<{ available: boolean; teams: { players: unknown[] }[] }>(
    base && !over ? `${base}/sidelined` : null,
  );
  const stakes = event ? hasStakes(event) : false;
  const loading =
    storyLoading ||
    videosLoading ||
    [lineups, stats, timeline, h2h, prediction, sidelined].some((q) => q.loading && !q.data);
  const tabs: { id: DetailsTab; label: string; on: boolean }[] = [
    { id: 'watch', label: t.whereToWatch, on: Boolean(event) && !over },
    {
      id: 'context',
      label: story ? (story.kind === 'recap' ? t.postGame : t.preGame) : t.context,
      on: Boolean(story) || (stakes && !over),
    },
    { id: 'videos', label: t.videos, on: videos.length > 0 },
    { id: 'timeline', label: t.timeline, on: Boolean(timeline.data?.incidents.length) },
    { id: 'lineups', label: t.lineups, on: Boolean(lineups.data?.available) },
    { id: 'stats', label: t.stats, on: Boolean(stats.data?.available) },
    { id: 'h2h', label: t.headToHead, on: Boolean(h2h.data?.summary.played) },
    { id: 'prediction', label: t.prediction, on: Boolean(prediction.data?.prediction) },
    { id: 'sidelined', label: t.sidelined, on: Boolean(sidelined.data?.teams.some((x) => x.players.length)) },
  ];
  // aba que já apareceu fica até sair da tela: o jogo que acaba não tira o foco de quem está nela
  const on = tabs
    .filter((x) => x.on)
    .map((x) => x.id)
    .join();
  const [seen, setSeen] = useState('');
  useEffect(() => {
    setSeen((s) => [...new Set([...s.split(','), ...on.split(',')])].join());
  }, [on]);
  const shown = seen.split(',');
  return {
    tabs: tabs.filter((x) => x.on || x.id === open || shown.includes(x.id)),
    story,
    stakes,
    videos,
    loading,
  };
}

export function Game({
  eventId,
  onDetails,
  onVideo,
  onCompetition,
  onBackdrop,
}: {
  eventId: string;
  onDetails: (tab: DetailsTab) => void;
  onVideo: (id: string) => void;
  onCompetition: (c: { id: string; name: string }) => void;
  onBackdrop: (sport: string | null) => void;
}) {
  const { t } = useTv();
  const query = useEvent(eventId);
  const event = query.data;
  const { tabs, story, videos, loading } = useDetailTabs(event);
  const moments = useMoments(event);
  const sport = event?.sport;
  useEffect(() => {
    if (sport) onBackdrop(sport);
  }, [onBackdrop, sport]);
  if (!event) return query.error ? <LoadError onRetry={query.retry} /> : null;
  const competition = event.competition;
  const duel = duelOf(event) !== null;
  const started = hasStarted(event);
  return (
    <section className="tv-game" aria-busy={loading}>
      <div className="tv-game-left">
        <Score event={event} />
        {duel && !started ? <Form event={event} /> : null}
        <Story event={event} />
        {/* com o texto da IA na coluna, o resto encolhe para caber: a lista inteira está na aba */}
        {duel && started ? <KeyStats eventId={eventId} short={Boolean(story)} /> : null}
        {duel && !started ? <Meetings eventId={eventId} short={Boolean(story)} /> : null}
      </div>
      <div className="tv-game-right">
        {moments.length ? (
          <Moments event={event} moments={moments} room={videos.length ? 6 : 8} />
        ) : duel && competition ? (
          <Around event={event} />
        ) : null}
        {videos[0] ? <VideoCard video={videos[0]} onPlay={onVideo} /> : null}
      </div>
      <div className="tv-row tv-actions tv-game-actions">
        {tabs.map((x, i) => (
          <button
            key={x.id}
            type="button"
            className="tv-btn"
            data-main={i === 0 || undefined}
            onClick={() => onDetails(x.id)}
          >
            {x.label}
          </button>
        ))}
        {competition ? (
          <button type="button" className="tv-btn" onClick={() => onCompetition(competition)}>
            {t.seeCompetition}
          </button>
        ) : null}
      </div>
    </section>
  );
}

const KEY_STATS = 'possession_pct,xg,shots_total,shots_on_goal,corners';

/** As estatísticas que contam o jogo, com a fatia de cada lado. */
function KeyStats({ eventId, short }: { eventId: string; short: boolean }) {
  const { t, locale } = useTv();
  const query = useGalaxieQuery<GsEventStats>(
    `/v1/events/${encodeURIComponent(eventId)}/stats`,
    {},
    () => LIVE_MS * 3,
  );
  const rows = matchStatRows(query.data, { stats: KEY_STATS }).slice(0, short ? 2 : undefined);
  if (!rows.length) return query.loading ? null : <Meetings eventId={eventId} short={short} />;
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const value = (n: number | null, percent: boolean) =>
    n === null ? '–' : `${number.format(n)}${percent ? '%' : ''}`;
  return (
    <section>
      <h2 className="tv-label">{t.stats}</h2>
      <ul className="tv-stats">
        {rows.map((r) => (
          <li key={r.key}>
            <b>{value(r.home, r.percent)}</b>
            <span>{r.label}</span>
            <b>{value(r.away, r.percent)}</b>
            <i aria-hidden>
              <i style={{ width: `${(r.share ?? 0.5) * 100}%` }} />
            </i>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Gols, cartões e pênaltis perdidos, com a foto de quem fez. */
function Moments({ event, moments, room }: { event: GsEvent; moments: Moment[]; room: number }) {
  const { t } = useTv();
  const name = useMomentName();
  const duel = duelOf(event);
  const { shown, hidden } = topMoments(moments, room);
  const note = (m: Moment) =>
    m.kind === 'yellow_card'
      ? t.yellowCard
      : m.kind === 'penalty_missed'
        ? t.penaltyMissed
        : m.kind === 'red_card' || m.kind === 'second_yellow'
          ? t.sentOff
          : null;
  return (
    <section>
      <h2 className="tv-label">{t.moments}</h2>
      <ol className="tv-story">
        {hidden ? <li className="tv-mut">{fill(t.moreMoments, { n: hidden })}</li> : null}
        {shown.map((m) => (
          <li key={m.id} data-kind={m.kind}>
            <b className="tv-story-min">{m.minute}</b>
            <Badge src={m.photo} name={m.name ?? ''} size="t" photo />
            <span className="tv-story-who">
              <strong className="tv-cut">{m.kind === 'penalty_missed' ? m.name : name(m)}</strong>
              {m.score || !note(m) ? (
                m.assist ? (
                  <small className="tv-cut">{fill(t.assistBy, { name: m.assist })}</small>
                ) : null
              ) : (
                <small>{note(m)}</small>
              )}
            </span>
            {duel ? <Badge src={duel[m.side].logo} name={duel[m.side].name} size="xs" /> : null}
            <b className="tv-story-score">{m.score}</b>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Últimos cinco resultados de cada time no campeonato. */
function Form({ event }: { event: GsEvent }) {
  const { t } = useTv();
  const query = useGalaxieQuery<GsStandings>(standingsPath(event));
  const duel = duelOf(event);
  if (!duel) return null;
  const rows = (query.data?.groups ?? []).flatMap((g) => g.rows);
  const formOf = (id: string) => {
    const row = rows.find((r) => r.participant.id === id);
    return row ? standingsForm(row) : [];
  };
  const home = formOf(duel.home.id);
  const away = formOf(duel.away.id);
  if (!home.length && !away.length) return null;
  const chips = (form: ('W' | 'D' | 'L')[]) => (
    <span className="tv-form">
      {form.map((r, i) => (
        <b key={i} data-r={r}>
          {t.formLetters['WDL'.indexOf(r)]}
        </b>
      ))}
    </span>
  );
  return (
    <div className="tv-form-row">
      {chips(home)}
      <span className="tv-mut">{t.lastFive}</span>
      {chips(away)}
    </div>
  );
}

function Score({ event }: { event: GsEvent }) {
  const { t } = useTv();
  const status = useStatus();
  const title = useTitle();
  const fight = useFightResult()(event);
  const { day } = useTime();
  const duel = duelOf(event);
  const scored = hasScore(event);
  const main = scored ? scoreText(event.score) : status(event);
  const { halftime, penalty } = event.score;
  const full = (x: typeof penalty | undefined) =>
    x && x.home !== null && x.away !== null ? scoreText(x) : null;
  const shootout = full(penalty);
  const half = event.status === 'finished' ? full(halftime) : null;
  const extra = [
    fight,
    shootout ? fill(t.shootout, { score: shootout }) : null,
    half ? fill(t.halftime, { score: half }) : null,
    event.venue?.name,
    event.referee ? fill(t.referee, { name: event.referee.name }) : null,
  ]
    .filter(Boolean)
    .join(', ');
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
        {scored || !duel ? (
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
      {extra ? <p className="tv-mut">{extra}</p> : null}
    </header>
  );
}

function Meetings({ eventId, short }: { eventId: string; short: boolean }) {
  const { t } = useTv();
  const { texts } = useGalaxieWidget();
  const { date } = useTime();
  const query = useGalaxieQuery<GsHeadToHead>(`/v1/events/${encodeURIComponent(eventId)}/h2h`, { limit: 5 });
  if (!query.data) return null;
  const { a, b, draws, winsA, winsB, showDraws, events, empty } = headToHeadView(query.data, 3, texts);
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
        {(short ? [] : events).map((e) => {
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

function Around({ event }: { event: GsEvent }) {
  const { t } = useTv();
  const query = useGalaxieQuery<GsStandings>(standingsPath(event));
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
  onVideo,
  onBackdrop,
}: {
  eventId: string;
  tab: DetailsTab;
  market: string;
  zoom: number;
  onTab: (tab: DetailsTab) => void;
  onVideo: (id: string) => void;
  onBackdrop: (sport: string | null) => void;
}) {
  const { data: event } = useEvent(eventId);
  const sport = event?.sport;
  useEffect(() => {
    if (sport) onBackdrop(sport);
  }, [onBackdrop, sport]);
  const { tabs, story, stakes } = useDetailTabs(event, tab);
  const scroller = useRef<HTMLDivElement>(null);
  const onTabsKey = useScrollKeys(scroller);
  return (
    <section className="tv-details">
      <div className="tv-game-left">{event ? <Score event={event} /> : null}</div>
      <div className="tv-panel">
        <div className="tv-tabs tv-tabs-rail" role="tablist" onKeyDown={onTabsKey}>
          {tabs.map((x) => (
            <button
              key={x.id}
              type="button"
              role="tab"
              aria-selected={tab === x.id}
              data-main={tab === x.id || undefined}
              className="tv-tab"
              onClick={() => onTab(x.id)}
            >
              {x.label}
            </button>
          ))}
        </div>
        <div className="tv-scroll" ref={scroller}>
          {tab === 'videos' ? <VideoList eventId={eventId} onPlay={onVideo} /> : null}
          <Widgets zoom={zoom}>
            {tab === 'watch' ? (
              <WhereToWatch eventId={eventId} market={market} showWatchLinks={false} />
            ) : null}
            {tab === 'context' ? (
              <>
                {story ? (
                  <AiContext
                    eventId={eventId}
                    showHeader={false}
                    show={story.kind === 'recap' ? 'auto' : 'scenario'}
                  />
                ) : null}
                {stakes && event && !isOver(event) ? <MatchStakes eventId={eventId} /> : null}
              </>
            ) : null}
            {tab === 'stats' ? <MatchStats eventId={eventId} limit={0} /> : null}
            {tab === 'timeline' ? <MatchTimeline eventId={eventId} order="oldest" showMatch={false} /> : null}
            {tab === 'lineups' ? <Lineups eventId={eventId} /> : null}
            {tab === 'h2h' ? <HeadToHead eventId={eventId} /> : null}
            {tab === 'prediction' ? <MatchPrediction eventId={eventId} /> : null}
            {tab === 'sidelined' ? <Sidelined eventId={eventId} /> : null}
          </Widgets>
        </div>
      </div>
    </section>
  );
}
