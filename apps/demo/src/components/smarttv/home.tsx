'use client';

/** Início: o jogo em destaque sobre a maquete do esporte e a faixa dos jogos do dia. Andar na faixa troca o destaque. */
import { useEffect, useState, type KeyboardEvent } from 'react';

import {
  addIsoDays,
  isoDate,
  scoreText,
  useGalaxieQuery,
  useGalaxieWidget,
  type GsEvent,
  type GsHeadToHead,
} from '@galaxie/widgets';

import { fill } from '@/lib/i18n/text';
import { duelOf, headToHeadFact, railOrder, titleSize } from '@/lib/smarttv/view';

import {
  Badge,
  GameTile,
  LoadError,
  Notice,
  hasScore,
  isLive,
  useStatus,
  useTime,
  useTitle,
  useTv,
} from './parts';

export type HomeDay = 'today' | 'tomorrow';
export interface HomeState {
  day: HomeDay;
  /** Jogo no destaque; null = o primeiro da faixa. */
  heroId: string | null;
}

const RAIL_SIZE = 24;
const LIVE_MS = 30_000;
const DAY_MS = 5 * 60_000;
/** Tempo parado num jogo até pedir o confronto: passar pela faixa não gasta uma chamada por cartão. */
const SETTLE_MS = 500;

export function Home({
  state,
  onState,
  onGame,
  onWatch,
  onBackdrop,
}: {
  state: HomeState;
  onState: (next: HomeState) => void;
  onGame: (event: GsEvent) => void;
  onWatch: (event: GsEvent) => void;
  onBackdrop: (sport: string | null) => void;
}) {
  const { t } = useTv();
  const { market } = useGalaxieWidget();
  const today = isoDate(new Date());
  const query = useGalaxieQuery<{ data: GsEvent[] }>(
    '/v1/events',
    {
      date: state.day === 'tomorrow' ? addIsoDays(today, 1) : today,
      order: 'relevance',
      limit: RAIL_SIZE,
      market,
      include: 'broadcasts',
    },
    (list) => (list.data.some(isLive) ? LIVE_MS : DAY_MS),
  );
  const events = railOrder(query.data?.data ?? []);
  const hero = events.find((e) => e.id === state.heroId) ?? events[0] ?? null;
  const sport = hero?.sport ?? null;
  useEffect(() => onBackdrop(sport), [onBackdrop, sport]);

  // a faixa passa da largura da tela: pela distância, Cima pularia do 3º cartão para o menu. Aqui os andares são fixos:
  // botões do destaque, dias e faixa (no jogo do destaque)
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    const up = e.key === 'ArrowUp';
    if (!up && e.key !== 'ArrowDown') return;
    const at = (e.target as HTMLElement).closest('.tv-rail, .tv-tabs, .tv-hero')?.className;
    const to =
      at === 'tv-rail' && up
        ? '.tv-tab[aria-selected=true]'
        : at === 'tv-tabs'
          ? up
            ? '.tv-hero button'
            : `.tv-tile[data-gs-event="${hero?.id ?? ''}"]`
          : at === 'tv-hero' && !up
            ? '.tv-tab[aria-selected=true]'
            : null;
    const next = to ? e.currentTarget.querySelector<HTMLElement>(to) : null;
    if (!next) return;
    e.preventDefault();
    next.focus();
    next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  return (
    <section onKeyDown={onKey} className="tv-home" aria-busy={query.loading && !hero}>
      {hero ? (
        <Hero event={hero} day={state.day} onGame={() => onGame(hero)} onWatch={() => onWatch(hero)} />
      ) : (
        <div className="tv-hero">
          {query.loading ? null : query.error ? (
            <LoadError onRetry={query.retry} />
          ) : (
            <Notice>{t.noGames}</Notice>
          )}
        </div>
      )}
      <div className="tv-tabs" role="tablist">
        {(['today', 'tomorrow'] as const).map((day) => (
          <button
            key={day}
            type="button"
            role="tab"
            aria-selected={state.day === day}
            className="tv-tab"
            onClick={() => onState({ day, heroId: null })}
          >
            {t[day]}
          </button>
        ))}
      </div>
      <div className="tv-rail">
        {events.map((e) => (
          <GameTile
            key={e.id}
            event={e}
            onSelect={() => onGame(e)}
            onFocus={() => {
              if (e.id !== state.heroId) onState({ ...state, heroId: e.id });
            }}
          />
        ))}
        {query.loading && !events.length
          ? Array.from({ length: 5 }, (_, i) => <span key={i} className="tv-tile tv-ghost" />)
          : null}
      </div>
    </section>
  );
}

function Hero({
  event,
  day,
  onGame,
  onWatch,
}: {
  event: GsEvent;
  day: HomeDay;
  onGame: () => void;
  onWatch: () => void;
}) {
  const { t } = useTv();
  const status = useStatus();
  const titleOf = useTitle();
  const { time } = useTime();
  const duel = duelOf(event);
  const title = titleOf(event);
  const [settled, setSettled] = useState<string | null>(null);
  useEffect(() => {
    const id = window.setTimeout(() => setSettled(event.id), SETTLE_MS);
    return () => window.clearTimeout(id);
  }, [event.id]);
  const ready = settled === event.id && duel !== null;
  const h2h = useGalaxieQuery<GsHeadToHead>(ready ? `/v1/events/${encodeURIComponent(event.id)}/h2h` : null, {
    limit: 5,
  });
  const fact = ready && h2h.data?.event_id === event.id ? headToHeadFact(h2h.data) : null;
  const upcoming = event.status === 'scheduled' || event.status === 'starting';
  const when = upcoming
    ? fill(day === 'today' ? t.todayAt : t.tomorrowAt, { time: time(event.starts_at) })
    : status(event);
  return (
    <div className="tv-hero">
      <div className="tv-row tv-hero-top">
        {duel ? (
          <>
            <Badge src={duel.home.logo} name={duel.home.name} size="l" />
            <Badge src={duel.away.logo} name={duel.away.name} size="l" />
          </>
        ) : (
          <Badge src={event.competition?.logo ?? null} name={event.competition?.name ?? ''} size="l" />
        )}
        <span className="tv-when" data-live={isLive(event) || undefined}>
          {when}
        </span>
        {hasScore(event) ? <b className="tv-hero-score">{scoreText(event.score)}</b> : null}
      </div>
      <h1 className="tv-title" data-size={titleSize(title)}>
        {title}
      </h1>
      <p className="tv-lead">
        {[event.competition?.name, duel ? event.stage?.name : null, event.venue?.name]
          .filter(Boolean)
          .join(', ')}
        {fact ? (
          <>
            <br />
            {fill(fact.kind === 'wins' ? t.factWins : t.factEven, { ...fact })}
          </>
        ) : null}
      </p>
      <div className="tv-row tv-actions">
        <button type="button" className="tv-btn" data-main onClick={onGame}>
          {duel ? t.matchCenter : t.details}
        </button>
        <button type="button" className="tv-btn" onClick={onWatch}>
          {t.whereToWatch}
        </button>
      </div>
    </div>
  );
}
