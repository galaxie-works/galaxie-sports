'use client';

/** Telas de lista: jogos ao vivo e os ajustes. */
import { useMemo } from 'react';

import { useGalaxieQuery, useGalaxieWidget, type GsEvent } from '@galaxie/widgets';

import { LANGUAGES, type Locale } from '@/lib/i18n/config';

import { GameTile } from './cards';
import { LoadError, Notice, useCountryName, useTv } from './parts';

type EventList = { data: GsEvent[] };

const LIVE_MS = 30_000;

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
  const countryName = useCountryName();
  // nome de cada país no idioma da página (o navegador da TV já tem a lista)
  const countries = useMemo(() => {
    return markets
      .map((code) => ({ code, name: countryName(code) }))
      .sort((a, b) => a.name.localeCompare(b.name, locale));
  }, [countryName, locale, markets]);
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
