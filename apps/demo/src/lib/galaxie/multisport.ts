/**
 * Leituras das Olimpíadas e do Pan (`/v1/multisport/*`, docs/08) e os descritores do botão "Ver código" (#70).
 * Mesmo padrão de `equestrian.ts`: cada fetcher é cacheado e tem ao lado o descritor da mesma requisição.
 */
import type { GamesDetail, GamesSummary, MedalTable, ScheduleUnit } from '@galaxie/contracts';
import { cacheLife, cacheTag } from 'next/cache';
import { notFound } from 'next/navigation';

import { apiLocale, apiTimeZone, type Locale } from '../i18n/config';
import { getDictionary } from '../i18n/dictionary';

import type { ApiQueryValue, ApiRequest } from './request';
import { GalaxieApiError, galaxieGet } from './server';

type Query = Record<string, ApiQueryValue | undefined>;

const text = (locale: Locale) => getDictionary(locale).multisport.requests;

const clean = (q: Query) =>
  Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== '')) as Record<
    string,
    string | number | boolean
  >;

async function orNotFound<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (err) {
    if (err instanceof GalaxieApiError && err.status === 404) notFound();
    throw err;
  }
}

/** Filtros da agenda que a tela manda à API (vêm da URL, já validados por `scheduleFilters`). */
export interface ScheduleFilters {
  sport?: string | undefined;
  noc?: string | undefined;
  medal_only?: boolean | undefined;
  cursor?: string | undefined;
}

/** Lê os filtros da agenda da URL; o que não tem o formato da API é ignorado. */
export function scheduleFilters(sp: Record<string, string | string[] | undefined>): ScheduleFilters {
  const one = (k: string) => {
    const v = sp[k];
    return Array.isArray(v) ? v[0] : v;
  };
  const sport = one('sport')?.toUpperCase();
  const noc = one('noc')?.toUpperCase();
  const cursor = one('cursor');
  return {
    sport: sport && /^[A-Z0-9]{2,10}$/.test(sport) ? sport : undefined,
    noc: noc && /^[A-Z]{3}$/.test(noc) ? noc : undefined,
    medal_only: one('medal') === '1' ? true : undefined,
    cursor: cursor && cursor.length <= 512 ? cursor : undefined,
  };
}

// ─── edições ─────────────────────────────────────────────────────────────────────────────────────

export const gamesRequest = (locale: Locale): ApiRequest => ({
  method: 'GET',
  route: '/v1/multisport/games',
  query: { locale: apiLocale(locale) },
  description: text(locale).games,
});

export async function getGames(locale: Locale): Promise<GamesSummary[]> {
  'use cache';
  cacheLife('hours');
  cacheTag('games');
  const res = await galaxieGet<{ data: GamesSummary[] }>('/v1/multisport/games', {
    locale: apiLocale(locale),
  });
  return res.data;
}

export async function getGamesDetail(slug: string, locale: Locale): Promise<GamesDetail> {
  'use cache';
  cacheLife('hours');
  cacheTag('games', `games:${slug}`);
  return orNotFound(
    galaxieGet<GamesDetail>(`/v1/multisport/games/${encodeURIComponent(slug)}`, {
      locale: apiLocale(locale),
    }),
  );
}

// ─── quadro de medalhas ──────────────────────────────────────────────────────────────────────────

export const medalsRequest = (slug: string, locale: Locale): ApiRequest => ({
  method: 'GET',
  route: '/v1/multisport/games/{slug}/medals',
  params: { slug },
  query: { locale: apiLocale(locale), sort: 'gold' },
  description: text(locale).medals,
});

/** O quadro inteiro, uma vez: a ordem (ouro ou total) e o filtro de país ficam no navegador. */
export async function getMedals(slug: string, locale: Locale): Promise<MedalTable> {
  'use cache';
  cacheLife('hours');
  cacheTag('games', `games:${slug}`, 'medal');
  return orNotFound(
    galaxieGet<MedalTable>(`/v1/multisport/games/${encodeURIComponent(slug)}/medals`, {
      locale: apiLocale(locale),
      sort: 'gold',
    }),
  );
}

/** Códigos dos países da América Latina no quadro, pelo recorte da própria API (`region=latam`). */
export async function getLatamNocs(slug: string, locale: Locale): Promise<string[]> {
  'use cache';
  cacheLife('hours');
  cacheTag('games', `games:${slug}`, 'medal');
  const res = await galaxieGet<MedalTable>(`/v1/multisport/games/${encodeURIComponent(slug)}/medals`, {
    locale: apiLocale(locale),
    region: 'latam',
  }).catch(() => null);
  return res?.data.map((r) => r.noc.code) ?? [];
}

// ─── agenda ──────────────────────────────────────────────────────────────────────────────────────

export const SCHEDULE_PAGE = 50;

const scheduleQuery = (locale: Locale, f: ScheduleFilters): Query => ({
  locale: apiLocale(locale),
  tz: apiTimeZone(locale),
  sport: f.sport,
  noc: f.noc,
  medal_only: f.medal_only ? 'true' : undefined,
  cursor: f.cursor,
  limit: SCHEDULE_PAGE,
});

export const scheduleRequest = (slug: string, locale: Locale, f: ScheduleFilters): ApiRequest => ({
  method: 'GET',
  route: '/v1/multisport/games/{slug}/schedule',
  params: { slug },
  query: clean({ ...scheduleQuery(locale, f), cursor: undefined }),
  description: text(locale).schedule,
});

export async function getSchedule(
  slug: string,
  locale: Locale,
  f: ScheduleFilters,
): Promise<{ data: ScheduleUnit[]; next_cursor: string | null }> {
  'use cache';
  cacheLife('minutes');
  cacheTag('games', `games:${slug}`, 'unit');
  return galaxieGet<{ data: ScheduleUnit[]; next_cursor: string | null }>(
    `/v1/multisport/games/${encodeURIComponent(slug)}/schedule`,
    clean(scheduleQuery(locale, f)),
  );
}

/**
 * Modalidades da edição para o filtro, lidas da agenda inteira sem filtro (a API não tem a lista à parte).
 * Segue o cursor até o fim, com teto de páginas para não prender a página numa edição enorme.
 */
export async function getScheduleSports(
  slug: string,
  locale: Locale,
): Promise<{ code: string; name: string }[]> {
  'use cache';
  cacheLife('hours');
  cacheTag('games', `games:${slug}`, 'unit');
  const units: ScheduleUnit[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 30; i++) {
    const res = await galaxieGet<{ data: ScheduleUnit[]; next_cursor: string | null }>(
      `/v1/multisport/games/${encodeURIComponent(slug)}/schedule`,
      clean({ locale: apiLocale(locale), limit: 200, cursor }),
    ).catch(() => null);
    if (!res) break;
    units.push(...res.data);
    if (!res.next_cursor) break;
    cursor = res.next_cursor;
  }
  const res = { data: units };
  const sports = new Map<string, string>();
  for (const u of res.data) {
    const s = u.event.discipline?.sport;
    if (s && !sports.has(s.code)) sports.set(s.code, s.name);
  }
  return [...sports].map(([code, name]) => ({ code, name })).sort((a, b) => a.name.localeCompare(b.name));
}
