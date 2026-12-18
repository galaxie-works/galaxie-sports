'use client';

/** Telas de lista: jogos ao vivo, campeonatos com jogo hoje ou amanhã e os ajustes. */
import { useMemo } from 'react';

import { addIsoDays, isoDate, useGalaxieQuery, useGalaxieWidget, type GsEvent } from '@galaxie/widgets';

import { LANGUAGES, type Locale } from '@/lib/i18n/config';
import { competitionsOf } from '@/lib/smarttv/view';

import { CompetitionCard, GameTile } from './cards';
import type { CompetitionRef } from './competition';
import { LoadError, Notice, useTv } from './parts';

type EventList = { data: GsEvent[] };

const LIVE_MS = 30_000;
const LIST_MS = 5 * 60_000;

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
        <div className="tv-grid" data-cols="3">
          {events.map((e) => (
            <GameTile key={e.id} event={e} onSelect={onGame} />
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
  const games = query.data?.data ?? [];
  const gamesOf = (id: string) => {
    const own = games.filter((e) => e.competition?.id === id);
    return { games: own.length, sport: own[0]?.sport };
  };
  const list = competitionsOf(games).filter((c) => c.id !== pinned?.id);
  const items = [
    ...(pinned ? [{ ...pinned, country: null, ...gamesOf(pinned.id) }] : []),
    ...list.map((c) => ({
      id: c.id,
      name: c.name,
      logo: c.logo,
      country: c.country?.name ?? null,
      ...gamesOf(c.id),
    })),
  ];
  return (
    <section className="tv-list" aria-busy={query.loading || context.loading}>
      <h1 className="tv-heading">{t.competitions}</h1>
      {items.length ? (
        <div className="tv-grid">
          {items.map((c) => (
            <CompetitionCard key={c.id} competition={c} onSelect={onCompetition} />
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
