'use client';

/**
 * Campeonatos: o catálogo na ordem de relevância do país dos Ajustes, com filtro de esporte (abas) e de país (tela
 * própria, porque são dezenas). Com país escolhido, a lista e a ordem são as da página do país na API: nacionais,
 * copas continentais, seleção e regionais.
 */
import { useMemo } from 'react';

import { addIsoDays, isoDate, useGalaxieQuery, useGalaxieWidget, type GsEvent } from '@galaxie/widgets';

import { fill } from '@/lib/i18n/text';
import {
  isCountry,
  rankCompetitions,
  rankCountries,
  rankSports,
  type Audience,
  type CatalogCompetition,
  type CatalogCountry,
} from '@/lib/smarttv/catalog';
import { competitionsOf } from '@/lib/smarttv/view';

import { CompetitionCard } from './cards';
import type { CompetitionRef } from './competition';
import { Badge, LoadError, Notice, useCountryName, useTv } from './parts';

const LIST_MS = 5 * 60_000;
/** Sem filtro, a tela mostra as mais relevantes; o resto se acha pelos filtros. */
const UNFILTERED = 60;

export interface CatalogFilter {
  sport: string | null;
  country: { code: string; name: string; flag: string | null } | null;
}
export const NO_FILTER: CatalogFilter = { sport: null, country: null };

interface SportRef {
  slug: string;
  name: string;
}
type CompetitionPage = { data: CatalogCompetition[] };

function useNavigation() {
  return useGalaxieQuery<{ sports: (SportRef & { has_data: boolean })[]; countries: CatalogCountry[] }>(
    '/v1/navigation',
  );
}

/** Competições com cobertura (tiers 1 e 2) de todos os países. */
function useCovered(enabled = true) {
  const path = enabled ? '/v1/competitions' : null;
  const first = useGalaxieQuery<CompetitionPage>(path, { tier: 1, limit: 200 });
  const second = useGalaxieQuery<CompetitionPage>(path, { tier: 2, limit: 200 });
  const list = useMemo(
    () => [...(first.data?.data ?? []), ...(second.data?.data ?? [])],
    [first.data, second.data],
  );
  return {
    list,
    queries: [first, second],
    loading: (first.loading && !first.data) || (second.loading && !second.data),
  };
}

export function Competitions({
  featured,
  filter,
  audience,
  onFilter,
  onRetry,
  onCountries,
  onCompetition,
}: {
  /** Campeonato sempre presente (`SMARTTV_COMPETITION_ID`), mesmo sem jogo no dia. */
  featured: string | null;
  filter: CatalogFilter;
  audience: Audience;
  onFilter: (filter: CatalogFilter) => void;
  /** Chamado ao repetir as consultas que falharam: o app recoloca o foco. */
  onRetry: () => void;
  onCountries: () => void;
  onCompetition: (c: CompetitionRef) => void;
}) {
  const { t } = useTv();
  const { market = 'BR' } = useGalaxieWidget();
  const marketName = useCountryName()(market);
  const { sport, country } = filter;
  const today = isoDate(new Date());
  const navigation = useNavigation();
  const events = useGalaxieQuery<{ data: GsEvent[] }>(
    '/v1/events',
    { from: today, to: addIsoDays(today, 1), order: 'relevance', limit: 100, market },
    () => LIST_MS,
  );
  const context = useGalaxieQuery<{ competition?: { id: string; name: string; logo: string | null } }>(
    featured ? `/v1/competitions/${encodeURIComponent(featured)}/context` : null,
  );
  const covered = useCovered(!country);
  // o esporte traz também as competições menores dele
  const ofSport = useGalaxieQuery<CompetitionPage>(sport && !country ? '/v1/competitions' : null, {
    sport: sport ?? undefined,
    limit: 200,
  });
  const ofCountry = useGalaxieQuery<{
    sports: { sport: SportRef; groups: { competitions: CatalogCompetition[] }[] }[];
  }>(country ? `/v1/countries/${encodeURIComponent(country.code)}/competitions` : null, { max_tier: 3 });

  const games = events.data?.data ?? [];
  const gamesOf = (id: string) => games.filter((e) => e.competition?.id === id).length;
  const pinned = context.data?.competition;

  let list: CatalogCompetition[];
  if (country) {
    list = (ofCountry.data?.sports ?? []).flatMap((s) => s.groups.flatMap((g) => g.competitions));
    if (sport) list = list.filter((c) => c.sport === sport);
  } else {
    // as com jogo até amanhã entram mesmo sem cobertura completa
    const all = new Map<string, CatalogCompetition>();
    for (const c of [...covered.list, ...(ofSport.data?.data ?? []), ...competitionsOf(games)])
      if (!all.has(c.id) && (!sport || c.sport === sport)) all.set(c.id, c as CatalogCompetition);
    list = rankCompetitions([...all.values()], market, audience, gamesOf);
    if (!sport) list = list.slice(0, UNFILTERED);
    if (pinned && !sport) {
      const own = list.find((c) => c.id === pinned.id);
      list = [
        own ?? { ...pinned, slug: '', sport: '', country: null },
        ...list.filter((c) => c.id !== pinned.id),
      ];
    }
  }

  // com país escolhido, só os esportes que ele tem; o esporte em uso nunca some
  const menu = navigation.data?.sports.filter((s) => s.has_data) ?? [];
  const sports = country
    ? menu.filter((s) => s.slug === sport || ofCountry.data?.sports.some((x) => x.sport.slug === s.slug))
    : rankSports(menu, audience);
  // a lista junta várias consultas: se uma falha, a tela não pode afirmar que não há campeonato
  const failed = (country ? [ofCountry] : [...covered.queries, ofSport, events]).filter(
    (q) => q.error && !q.data,
  );
  const retry = () => {
    failed.forEach((q) => q.retry());
    onRetry();
  };
  const loading = country
    ? ofCountry.loading && !ofCountry.data
    : covered.loading || (ofSport.loading && !ofSport.data) || (events.loading && !events.data);
  const name = country?.name ?? t.allCountries;

  return (
    <section className="tv-list" aria-busy={loading || (context.loading && !context.data)}>
      <header className="tv-comp-head tv-filter-head">
        <div>
          <h1 className="tv-heading">{t.competitions}</h1>
          <p className="tv-mut">{country ? country.name : fill(t.relevantIn, { country: marketName })}</p>
        </div>
        {navigation.data?.countries.length ? (
          <button
            type="button"
            className="tv-btn tv-country-btn"
            data-key="pais"
            aria-label={`${t.country}: ${name}`}
            onClick={onCountries}
          >
            {country ? <Badge src={country.flag} name={country.name} size="xs" photo /> : null}
            {name}
          </button>
        ) : null}
      </header>
      {sports.length > 1 ? (
        <div className="tv-tabs tv-tabs-rail" role="tablist" aria-label={t.sport}>
          {[{ slug: null, name: t.allSports }, ...sports].map((s) => (
            <button
              key={s.slug ?? 'todos'}
              type="button"
              role="tab"
              aria-selected={s.slug === sport}
              className="tv-tab"
              data-key={`esporte-${s.slug ?? 'todos'}`}
              onClick={() => onFilter({ ...filter, sport: s.slug })}
            >
              {s.name}
            </button>
          ))}
        </div>
      ) : navigation.loading && !navigation.data ? (
        // guarda o lugar das abas: quando o menu chega depois da lista, os cartões não descem
        <div className="tv-tabs tv-tabs-rail" style={{ visibility: 'hidden' }} aria-hidden>
          <span className="tv-tab">{t.allSports}</span>
        </div>
      ) : null}
      {list.length ? (
        <div className="tv-grid">
          {list.map((c, i) => (
            <CompetitionCard
              key={c.id}
              main={i === 0}
              competition={{
                id: c.id,
                name: c.name,
                logo: c.logo,
                country:
                  c.country && !isCountry(c.country.code) ? t.international : (c.country?.name ?? null),
                sport: c.sport,
                games: gamesOf(c.id),
              }}
              onSelect={onCompetition}
            />
          ))}
          {/* 404 é rota que este ambiente não tem (a prévia), não uma falha que valha repetir */}
          {failed.some((q) => q.error?.status !== 404) ? <LoadError onRetry={retry} /> : null}
        </div>
      ) : loading ? null : failed.length ? (
        <LoadError main onRetry={retry} />
      ) : (
        <Notice
          action={
            sport || country ? (
              <button type="button" className="tv-btn" onClick={() => onFilter(NO_FILTER)}>
                {t.clearFilters}
              </button>
            ) : undefined
          }
        >
          {sport || country ? t.noMatch : t.noCompetitions}
        </Notice>
      )}
    </section>
  );
}

/** Escolha do país do filtro, com os mais relevantes para quem assiste no começo. */
export function Countries({
  current,
  audience,
  onCountry,
}: {
  current: string | null;
  audience: Audience;
  onCountry: (country: CatalogFilter['country']) => void;
}) {
  const { t } = useTv();
  const { market = 'BR' } = useGalaxieWidget();
  const navigation = useNavigation();
  const covered = useCovered();
  const countries = rankCountries(navigation.data?.countries ?? [], covered.list, market, audience);
  const loading = (navigation.loading && !navigation.data) || covered.loading;
  return (
    <section className="tv-list" aria-busy={loading}>
      <h1 className="tv-heading">{t.chooseCountry}</h1>
      {loading ? null : countries.length ? (
        <div className="tv-grid tv-countries">
          <button
            type="button"
            className="tv-country"
            aria-pressed={current === null}
            data-main={current === null || undefined}
            onClick={() => onCountry(null)}
          >
            <strong>{t.allCountries}</strong>
          </button>
          {countries.map((c) => (
            <button
              key={c.code}
              type="button"
              className="tv-country"
              aria-pressed={current === c.code}
              data-main={current === c.code || undefined}
              onClick={() => onCountry({ code: c.code, name: c.name, flag: c.flag })}
            >
              <Badge src={c.flag} name={c.name} size="s" photo />
              <strong className="tv-cut">{c.name}</strong>
            </button>
          ))}
        </div>
      ) : (
        <LoadError onRetry={navigation.retry} />
      )}
    </section>
  );
}
