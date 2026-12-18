'use client';

/** Telas de lista: jogos ao vivo, campeonatos com jogo hoje ou amanhã, um campeonato e os ajustes. */
import { useEffect, useMemo } from 'react';

import {
  StandingsTable,
  addIsoDays,
  isoDate,
  useGalaxieQuery,
  useGalaxieWidget,
  type GsEvent,
} from '@galaxie/widgets';

import { LANGUAGES, type Locale } from '@/lib/i18n/config';
import { competitionsOf, railOrder } from '@/lib/smarttv/view';

import { Badge, GameTile, LoadError, Notice, Widgets, useTv } from './parts';

type EventList = { data: GsEvent[] };
export interface CompetitionRef {
  id: string;
  name: string;
}

const LIVE_MS = 30_000;
const LIST_MS = 5 * 60_000;
const COMPETITION_DAYS = 7;

const relevanceOf = (e: GsEvent) => e.relevance?.score ?? e.importance ?? 0;

export function Live({ onGame, onHome }: { onGame: (event: GsEvent) => void; onHome: () => void }) {
  const { t } = useTv();
  const { market } = useGalaxieWidget();
  const query = useGalaxieQuery<EventList>(
    '/v1/events/live',
    { market, include: 'broadcasts' },
    () => LIVE_MS,
  );
  // a rota ao vivo não tem ordem por relevância
  const events = [...(query.data?.data ?? [])].sort((a, b) => relevanceOf(b) - relevanceOf(a));
  return (
    <section className="tv-list">
      <h1 className="tv-heading">{t.live}</h1>
      {events.length ? (
        <div className="tv-grid">
          {events.map((e) => (
            <GameTile key={e.id} event={e} onSelect={() => onGame(e)} />
          ))}
        </div>
      ) : query.loading ? null : query.error ? (
        <LoadError onRetry={query.retry} />
      ) : (
        <Notice
          action={
            <button type="button" className="tv-btn" onClick={onHome}>
              {t.goHome}
            </button>
          }
        >
          {t.noLive}
        </Notice>
      )}
    </section>
  );
}

export function Competitions({
  featured,
  onCompetition,
}: {
  /** Campeonato sempre presente (`SMARTTV_COMPETITION_ID`), mesmo sem jogo no dia. */
  featured: string | null;
  onCompetition: (c: CompetitionRef) => void;
}) {
  const { t } = useTv();
  const { market } = useGalaxieWidget();
  const today = isoDate(new Date());
  const query = useGalaxieQuery<EventList>(
    '/v1/events',
    { from: today, to: addIsoDays(today, 1), order: 'relevance', limit: 100, market },
    () => LIST_MS,
  );
  const context = useGalaxieQuery<{ competition?: { id: string; name: string; logo: string | null } }>(
    featured ? `/v1/competitions/${encodeURIComponent(featured)}/context` : null,
  );
  const pinned = context.data?.competition;
  const list = competitionsOf(query.data?.data ?? []).filter((c) => c.id !== pinned?.id);
  const items = [
    ...(pinned ? [{ id: pinned.id, name: pinned.name, logo: pinned.logo, country: null }] : []),
    ...list.map((c) => ({ id: c.id, name: c.name, logo: c.logo, country: c.country?.name ?? null })),
  ];
  return (
    <section className="tv-list" aria-busy={query.loading || context.loading}>
      <h1 className="tv-heading">{t.competitions}</h1>
      {items.length ? (
        <div className="tv-grid">
          {items.map((c) => (
            <button key={c.id} type="button" className="tv-comp" onClick={() => onCompetition(c)}>
              <Badge src={c.logo} name={c.name} size="l" />
              <span>
                <strong>{c.name}</strong>
                {c.country ? <small className="tv-mut">{c.country}</small> : null}
              </span>
            </button>
          ))}
        </div>
      ) : query.loading || context.loading ? null : query.error ? (
        <LoadError onRetry={query.retry} />
      ) : (
        <Notice>{t.noCompetitions}</Notice>
      )}
    </section>
  );
}

export function Competition({
  competition,
  zoom,
  onGame,
  onBackdrop,
}: {
  competition: CompetitionRef;
  zoom: number;
  onGame: (event: GsEvent) => void;
  onBackdrop: (sport: string | null) => void;
}) {
  const { t } = useTv();
  const { market } = useGalaxieWidget();
  const today = isoDate(new Date());
  const query = useGalaxieQuery<EventList>(
    '/v1/events',
    {
      competition: competition.id,
      from: today,
      to: addIsoDays(today, COMPETITION_DAYS),
      limit: 12,
      market,
      include: 'broadcasts',
    },
    () => LIST_MS,
  );
  const events = railOrder(query.data?.data ?? []);
  const sport = events[0]?.sport;
  useEffect(() => {
    if (sport) onBackdrop(sport);
  }, [onBackdrop, sport]);
  return (
    <section className="tv-list" aria-busy={query.loading && !events.length}>
      <h1 className="tv-heading">{competition.name}</h1>
      <div className="tv-split">
        <Widgets zoom={zoom}>
          <StandingsTable competitionId={competition.id} />
        </Widgets>
        {events.length ? (
          <div>
            <h2 className="tv-label">{t.nextGames}</h2>
            <div className="tv-grid" data-cols="2">
              {events.map((e, i) => (
                <GameTile key={e.id} event={e} withDay main={i === 0} onSelect={() => onGame(e)} />
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}

export function Settings({
  market,
  markets,
  onMarket,
  onLanguage,
}: {
  market: string;
  markets: readonly string[];
  onMarket: (code: string) => void;
  onLanguage: (value: Locale) => void;
}) {
  const { t, locale } = useTv();
  // nome de cada país no idioma da página (o navegador da TV já tem a lista)
  const countries = useMemo(() => {
    const names = new Intl.DisplayNames([locale], { type: 'region' });
    return markets
      .map((code) => ({ code, name: names.of(code) ?? code }))
      .sort((a, b) => a.name.localeCompare(b.name, locale));
  }, [locale, markets]);
  return (
    <section className="tv-list">
      <h1 className="tv-heading">{t.settings}</h1>
      <h2 className="tv-label">{t.language}</h2>
      <div className="tv-options">
        {LANGUAGES.map((l) => (
          <button
            key={l.value}
            type="button"
            className="tv-option"
            aria-pressed={locale === l.value}
            onClick={() => onLanguage(l.value)}
          >
            {l.label}
          </button>
        ))}
      </div>
      <h2 className="tv-label">{t.country}</h2>
      <p className="tv-mut">{t.countryHint}</p>
      <div className="tv-options">
        {countries.map((c) => (
          <button
            key={c.code}
            type="button"
            className="tv-option"
            aria-pressed={market === c.code}
            onClick={() => onMarket(c.code)}
          >
            {c.name}
          </button>
        ))}
      </div>
    </section>
  );
}
