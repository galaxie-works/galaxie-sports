/**
 * Leituras da API Galaxie Sports para as páginas (Server Components).
 * Cada função é cacheada (`use cache`): os metadados mudam pouco e a demo precisa navegar sem espera.
 */
import { createGalaxieClient, GalaxieApiError } from '@galaxie/contracts';
import { cacheLife, cacheTag } from 'next/cache';
import { notFound } from 'next/navigation';

import type { Event, ShopEntity, SupportedLocale } from '@galaxie/contracts';

import { apiLocale, apiTimeZone, defaultMarket, type ContentLocale, type Locale } from '../i18n/config';
import { getDictionary } from '../i18n/dictionary';
import { fill } from '../i18n/text';

import { taggedFetch } from './cache-tags';
import { RELATED_CACHE_TAG } from './related-cache';
import type { ApiRequest } from './request';
import { API_URL, galaxieGet } from './server';

/**
 * `locale` e `tz` da API para o idioma da demo (`en` incluído, também no contexto de IA). Cada fetcher recebe o
 * idioma, que entra na chave do cache.
 */
export const localeQuery = (locale: ContentLocale) => ({
  locale: apiLocale(locale),
  tz: apiTimeZone(locale),
});

/**
 * Descritores das chamadas (botão "Ver código" das seções): cada um fica ao lado do fetcher que faz a
 * mesma requisição, com o mesmo `locale` e `tz`, e a descrição no idioma da demo.
 */
const text = (locale: Locale) => getDictionary(locale).requests;

/**
 * Cliente da API. Cada fetcher é `'use cache'` e leva as tags da resposta (`surrogate-key`, via
 * `taggedFetch`) mais as tags explícitas de `cacheTag`, no vocabulário da API e do `ops.change_feed`
 * (docs/05 §7): o seguidor do change feed revalida na hora o que a API purgou (lib/cache/follower.ts), e o
 * `cacheLife` fica como rede de segurança.
 */
const api = createGalaxieClient({
  baseUrl: API_URL,
  apiKey: process.env.GALAXIE_DEMO_KEY ?? '',
  fetch: taggedFetch,
});

/** 404 da API vira a página "não encontrado"; os demais erros sobem. */
async function orNotFound<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (err) {
    if (err instanceof GalaxieApiError && err.status === 404) notFound();
    throw err;
  }
}

/** Para blocos opcionais da página: sem dado (404) não é erro, só ausência. */
async function orNull<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch (err) {
    if (err instanceof GalaxieApiError && err.status === 404) return null;
    throw err;
  }
}

// ─── home "Explorar" ─────────────────────────────────────────────────────────────────────────────

export const exploreSummaryRequest = (locale: Locale): ApiRequest => ({
  method: 'GET',
  route: '/v1/explore/summary',
  query: localeQuery(locale),
  description: text(locale).exploreSummary,
  note: text(locale).exploreSummaryNote,
});

/** Resumo da home em uma chamada: contadores e destaques por esporte e por país (a API guarda 60 s). */
export async function getExploreSummary(locale: Locale) {
  'use cache';
  cacheLife('minutes');
  cacheTag('sport', 'competition', 'country');
  return api.exploreSummary(localeQuery(locale));
}

/** Filtros e página da agenda (`/v1/explore/agenda`); o mercado da relevância é o do idioma. */
export interface AgendaQuery {
  sport?: string | undefined;
  country?: string | undefined;
  competition?: string | undefined;
  day?: string | undefined;
  limit?: number | undefined;
}

const agendaQuery = (locale: Locale, q: AgendaQuery) => ({
  ...localeQuery(locale),
  market: defaultMarket(locale),
  ...Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== '')),
});

export const exploreAgendaRequest = (locale: Locale, q: AgendaQuery = {}): ApiRequest => ({
  method: 'GET',
  route: '/v1/explore/agenda',
  query: agendaQuery(locale, q),
  description: text(locale).exploreAgenda,
});

/** Agenda dos próximos 7 dias: os jogos que o resumo conta, com a mesma consulta (a API guarda 60 s). */
export async function getExploreAgenda(locale: Locale, q: AgendaQuery = {}) {
  'use cache';
  cacheLife('minutes');
  cacheTag('sport', 'competition', 'country');
  return api.exploreAgenda(agendaQuery(locale, q));
}

// ─── país ────────────────────────────────────────────────────────────────────────────────────────

export const countryCompetitionsRequest = (
  code: string,
  locale: Locale,
  content?: SupportedLocale,
): ApiRequest => ({
  method: 'GET',
  route: '/v1/countries/{code}/competitions',
  params: { code: code.toUpperCase() },
  query: localeQuery(content ?? locale),
  description: text(locale).countryCompetitions,
});

export async function getCountryCompetitions(code: string, locale: ContentLocale) {
  'use cache';
  cacheLife('hours');
  cacheTag('country', 'competition', 'competition_profile');
  return orNotFound(api.countryCompetitions(code, localeQuery(locale)));
}

// ─── esporte ─────────────────────────────────────────────────────────────────────────────────────

export const sportCompetitionsRequest = (
  sport: string,
  locale: Locale,
  content?: SupportedLocale,
): ApiRequest => ({
  method: 'GET',
  route: '/v1/competitions',
  query: { sport, tier: 1, limit: 200, ...localeQuery(content ?? locale) },
  description: text(locale).sportCompetitions,
  note: text(locale).sportCompetitionsNote,
});

/** Competições catalogadas (tier 1–2) de um esporte; o tier 3 é só espelho e fica de fora da vitrine. */
export async function getSportCompetitions(sport: string, locale: ContentLocale) {
  'use cache';
  cacheLife('hours');
  cacheTag('competition', 'competition_profile');
  const all = [];
  for (const tier of [1, 2]) {
    let cursor: string | undefined;
    do {
      const page = await api.competitions({ sport, tier, limit: 200, cursor, ...localeQuery(locale) });
      all.push(...page.data);
      cursor = page.next_cursor ?? undefined;
    } while (cursor);
  }
  return all;
}

// ─── competição ──────────────────────────────────────────────────────────────────────────────────

export const competitionRequest = (
  idOrSlug: string,
  locale: Locale,
  content?: SupportedLocale,
): ApiRequest => ({
  method: 'GET',
  route: '/v1/competitions/{id}',
  params: { id: idOrSlug },
  query: localeQuery(content ?? locale),
  description: text(locale).competition,
});

export async function getCompetition(idOrSlug: string, locale: ContentLocale) {
  'use cache';
  cacheLife('hours');
  cacheTag(`competition:${idOrSlug}`, 'competition_profile', 'season');
  return orNotFound(api.competition(idOrSlug, localeQuery(locale)));
}

export const standingsRequest = (
  competitionId: string,
  season: number,
  locale: Locale,
  content?: SupportedLocale,
): ApiRequest => ({
  method: 'GET',
  route: '/v1/competitions/{id}/seasons/{season}/standings',
  params: { id: competitionId, season },
  query: localeQuery(content ?? locale),
  description: text(locale).standings,
});

export async function getStandings(competitionId: string, season: number, locale: ContentLocale) {
  'use cache';
  cacheLife('hours');
  cacheTag(`competition:${competitionId}`, 'standing');
  return orNull(api.standings(competitionId, season, localeQuery(locale)));
}

export const bracketRequest = (
  competitionId: string,
  season: number,
  locale: Locale,
  content?: SupportedLocale,
): ApiRequest => ({
  method: 'GET',
  route: '/v1/competitions/{id}/seasons/{season}/bracket',
  params: { id: competitionId, season },
  query: localeQuery(content ?? locale),
  description: text(locale).bracket,
});

export async function getBracket(competitionId: string, season: number, locale: ContentLocale) {
  'use cache';
  cacheLife('hours');
  cacheTag(`competition:${competitionId}`, 'event');
  return orNull(api.bracket(competitionId, season, localeQuery(locale)));
}

export const competitionContextRequest = (
  competitionId: string,
  season: number,
  locale: Locale,
  content?: SupportedLocale,
): ApiRequest => ({
  method: 'GET',
  route: '/v1/competitions/{id}/context',
  params: { id: competitionId },
  query: { season, ...localeQuery(content ?? locale) },
  description: text(locale).competitionContext,
});

export async function getCompetitionContext(competitionId: string, season: number, locale: ContentLocale) {
  'use cache';
  cacheLife('hours');
  cacheTag(`competition:${competitionId}`, 'standing', 'event');
  return orNull(api.competitionContext(competitionId, { season, ...localeQuery(locale) }));
}

export interface SeasonWindow {
  year: number;
  start: string;
  end: string;
}

/** Temporadas que têm classificação ou jogos (na ordem recebida). */
export async function getSeasonsWithData(
  competitionId: string,
  seasons: SeasonWindow[],
  locale: ContentLocale,
) {
  'use cache';
  cacheLife('hours');
  cacheTag(`competition:${competitionId}`, 'standing', 'event');
  const checks = await Promise.all(
    seasons.map(async (s) => {
      const [standings, events] = await Promise.all([
        orNull(api.standings(competitionId, s.year, localeQuery(locale))),
        api.events({
          competition: competitionId,
          from: s.start,
          to: s.end,
          limit: 1,
          ...localeQuery(locale),
        }),
      ]);
      const hasStandings = (standings?.groups ?? []).some((g) => g.rows.length > 0);
      return { year: s.year, hasStandings, hasEvents: events.data.length > 0 };
    }),
  );
  return checks.filter((c) => c.hasStandings || c.hasEvents);
}

export const competitionEventsRequest = (
  competitionId: string,
  from: string,
  to: string,
  locale: Locale,
  content?: SupportedLocale,
): ApiRequest => ({
  method: 'GET',
  route: '/v1/events',
  query: { competition: competitionId, from, to, limit: 200, ...localeQuery(content ?? locale) },
  description: text(locale).competitionEvents,
  note: text(locale).competitionEventsNote,
});

/** Teto de jogos de uma temporada na página da competição (10 páginas de 200). */
export const COMPETITION_EVENTS_MAX = 2000;

/**
 * Todos os jogos de uma janela (segue o cursor; a API devolve até 200 por página), até `COMPETITION_EVENTS_MAX`.
 * Bater no teto com página sobrando fica no log, e a página avisa (#2154).
 */
export async function getCompetitionEvents(
  competitionId: string,
  from: string,
  to: string,
  locale: ContentLocale,
) {
  'use cache';
  cacheLife('hours');
  cacheTag(`competition:${competitionId}`, 'event');
  const all = [];
  let cursor: string | undefined;
  do {
    const page = await api.events({
      competition: competitionId,
      from,
      to,
      limit: 200,
      cursor,
      ...localeQuery(locale),
    });
    all.push(...page.data);
    cursor = page.next_cursor ?? undefined;
  } while (cursor && all.length < COMPETITION_EVENTS_MAX);
  if (cursor)
    console.warn('[competição] jogos cortados no teto', {
      competitionId,
      from,
      to,
      max: COMPETITION_EVENTS_MAX,
    });
  return all;
}

// ─── time ────────────────────────────────────────────────────────────────────────────────────────

/**
 * País do time (ISO2), para a página pedir o conteúdo na voz de lá (`contentLocale`). Não depende do
 * idioma e quase nunca muda: fica em cache por dias.
 */
export async function getTeamCountry(id: string): Promise<string | null> {
  'use cache';
  cacheLife('days');
  cacheTag(`participant:${id}`, 'team_profile');
  try {
    return (await api.team(id, { locale: 'pt-BR' })).country_ref?.code ?? null;
  } catch (err) {
    if (err instanceof GalaxieApiError && err.status === 404) return null;
    throw err;
  }
}

/** Temporada pedida (`season.year`); sem ela, a atual (ou a mais recente) de cada competição. */
const seasonQuery = (season?: number) => (season === undefined ? {} : { season });

export const teamOverviewRequest = (
  id: string,
  locale: Locale,
  season?: number,
  content?: SupportedLocale,
): ApiRequest => ({
  method: 'GET',
  route: '/v1/teams/{id}/overview',
  params: { id },
  query: { ...seasonQuery(season), ...localeQuery(content ?? locale) },
  description:
    season === undefined
      ? text(locale).teamOverview
      : fill(text(locale).teamOverviewSeason, { season: String(season) }),
});

export async function getTeamOverview(id: string, locale: ContentLocale, season?: number) {
  'use cache';
  cacheLife('hours');
  cacheTag(`participant:${id}`, 'event', 'standing');
  return orNotFound(api.teamOverview(id, { ...seasonQuery(season), ...localeQuery(locale) }));
}

export const teamSemanticRequest = (id: string, locale: Locale, content?: SupportedLocale): ApiRequest => ({
  method: 'GET',
  route: '/v1/teams/{id}/semantic',
  params: { id },
  query: localeQuery(content ?? locale),
  description: text(locale).teamSemantic,
  note: fill(text(locale).requiresModule, { module: 'semantic' }),
});

export async function getTeamSemantic(id: string, locale: ContentLocale) {
  'use cache';
  cacheLife('hours');
  cacheTag(`participant:${id}`, 'team_profile');
  return orNull(api.teamSemantic(id, localeQuery(locale)));
}

export const squadRequest = (
  id: string,
  locale: Locale,
  season?: number,
  content?: SupportedLocale,
): ApiRequest => ({
  method: 'GET',
  route: '/v1/teams/{id}/squad',
  params: { id },
  query: { ...seasonQuery(season), ...localeQuery(content ?? locale) },
  description:
    season === undefined ? text(locale).squad : fill(text(locale).squadSeason, { season: String(season) }),
});

export const teamCareerRequest = (id: string, locale: Locale, content?: SupportedLocale): ApiRequest => ({
  method: 'GET',
  route: '/v1/teams/{id}/career',
  params: { id },
  query: localeQuery(content ?? locale),
  description: text(locale).teamCareer,
});

export async function getTeamCareer(id: string, locale: ContentLocale) {
  'use cache';
  cacheLife('hours');
  cacheTag(`team:${id}`);
  return orNull(api.teamCareer(id, localeQuery(locale)));
}

export const teamTraitsRequest = (id: string, locale: Locale, content?: SupportedLocale): ApiRequest => ({
  method: 'GET',
  route: '/v1/teams/{id}/traits',
  params: { id },
  query: localeQuery(content ?? locale),
  description: text(locale).teamTraits,
});

/** Traços do piloto de F1 (calculados do F1DB, para todo piloto). */
export async function getTeamTraits(id: string, locale: ContentLocale) {
  'use cache';
  cacheLife('hours');
  cacheTag(`team:${id}`);
  return orNull(api.teamTraits(id, localeQuery(locale)));
}

export const teamEditorialRequest = (id: string, locale: Locale, content?: SupportedLocale): ApiRequest => ({
  method: 'GET',
  route: '/v1/teams/{id}/editorial',
  params: { id },
  query: { ...localeQuery(content ?? locale), min_review_status: 'approved' },
  description: text(locale).teamEditorial,
  note: fill(text(locale).requiresModule, { module: 'semantic' }),
});

/** Perfil editorial do piloto, só o aprovado na revisão (a demo nunca mostra rascunho). */
export async function getTeamEditorial(id: string, locale: ContentLocale) {
  'use cache';
  cacheLife('hours');
  cacheTag(`team:${id}`, 'f1_editorial');
  return orNull(api.teamEditorial(id, { ...localeQuery(locale), min_review_status: 'approved' }));
}

export const raceLegendsRequest = (locale: Locale): ApiRequest => ({
  method: 'GET',
  route: '/v1/sports/formula-1/legends',
  query: localeQuery(locale),
  description: text(locale).raceLegends,
});

/** Lendas da F1 (carrossel "Legendary" da página do esporte): mudam no fim de cada temporada. */
export async function getRaceLegends(locale: Locale) {
  'use cache';
  cacheLife('hours');
  cacheTag('standing', 'asset');
  return (await api.raceLegends(localeQuery(locale))).data;
}

export const teamPhotosRequest = (id: string, locale: Locale): ApiRequest => ({
  method: 'GET',
  route: '/v1/teams/{id}/photos',
  params: { id },
  query: {},
  description: text(locale).teamPhotos,
});

export async function getTeamPhotos(id: string, role?: 'portrait' | 'action' | 'car', season?: number) {
  'use cache';
  cacheLife('hours');
  cacheTag(`team:${id}`);
  return orNull(
    api.teamPhotos(id, { ...(role ? { role } : {}), ...(season !== undefined ? { season } : {}) }),
  );
}

export async function getSquad(id: string, locale: ContentLocale, season?: number) {
  'use cache';
  cacheLife('hours');
  cacheTag(`participant:${id}`, 'roster');
  return orNull(api.squad(id, { ...seasonQuery(season), ...localeQuery(locale) }));
}

// ─── evento ──────────────────────────────────────────────────────────────────────────────────────

export const eventRequest = (
  id: string,
  locale: Locale,
  market?: string,
  content?: SupportedLocale,
): ApiRequest => ({
  method: 'GET',
  route: '/v1/events/{id}',
  params: { id },
  query: market ? { market, ...localeQuery(content ?? locale) } : localeQuery(content ?? locale),
  description: text(locale).event,
});

/** Evento; a relevância vem em todos os mercados ativos (`relevance_by_market`) e, com `market`, nele. */
export async function getEvent(id: string, locale: ContentLocale, market?: string) {
  'use cache';
  cacheLife('minutes');
  cacheTag(`event:${id}`);
  return orNotFound(api.event(id, { ...localeQuery(locale), ...(market ? { market } : {}) }));
}

export const liveEventsRequest = (
  locale: Locale,
  content?: SupportedLocale,
  country?: string,
): ApiRequest => ({
  method: 'GET',
  route: '/v1/events/live',
  query: {
    ...(country ? { country } : {}),
    market: defaultMarket(locale),
    ...localeQuery(content ?? locale),
  },
  description: text(locale).liveEvents,
  note: text(locale).liveEventsNote,
});

export const timelineRequest = (id: string, locale: Locale, content?: SupportedLocale): ApiRequest => ({
  method: 'GET',
  route: '/v1/events/{id}/timeline',
  params: { id },
  query: localeQuery(content ?? locale),
  description: text(locale).timeline,
});

export async function getTimeline(id: string, locale: ContentLocale) {
  'use cache';
  cacheLife('seconds');
  cacheTag(`event:${id}`);
  return orNull(api.eventTimeline(id, localeQuery(locale)));
}

export const h2hRequest = (id: string, locale: Locale, content?: SupportedLocale): ApiRequest => ({
  method: 'GET',
  route: '/v1/events/{id}/h2h',
  params: { id },
  query: { limit: 10, ...localeQuery(content ?? locale) },
  description: text(locale).h2h,
});

export async function getH2h(id: string, locale: ContentLocale) {
  'use cache';
  cacheLife('hours');
  cacheTag(`event:${id}`, 'head_to_head', 'derby');
  return orNull(api.eventH2h(id, { limit: 10, ...localeQuery(locale) }));
}

export const eventCardRequest = (id: string, locale: Locale, content?: SupportedLocale): ApiRequest => ({
  method: 'GET',
  route: '/v1/events/{id}/card',
  params: { id },
  query: localeQuery(content ?? locale),
  description: text(locale).eventCard,
});

/** Card de MMA da luta (null fora do MMA). */
export async function getEventCard(id: string, locale: ContentLocale) {
  'use cache';
  cacheLife('hours');
  cacheTag(`event:${id}`);
  return orNull(api.eventCard(id, localeQuery(locale)));
}

export const eventContextRequest = (id: string, locale: Locale, content?: SupportedLocale): ApiRequest => ({
  method: 'GET',
  route: '/v1/events/{id}/context',
  params: { id },
  query: localeQuery(content ?? locale),
  description: text(locale).eventContext,
  note: fill(text(locale).requiresModule, { module: 'live_intelligence' }),
});

export async function getEventContext(id: string, locale: ContentLocale) {
  'use cache';
  cacheLife('minutes');
  cacheTag(`event_context:${id}`, `event:${id}`);
  return orNull(api.eventContext(id, localeQuery(locale)));
}

export const whereToWatchRequest = (
  id: string,
  country: string,
  locale: Locale,
  content?: SupportedLocale,
): ApiRequest => ({
  method: 'GET',
  route: '/v1/events/{id}/where-to-watch',
  params: { id },
  query: { country, ...localeQuery(content ?? locale) },
  description: text(locale).whereToWatch,
  note: text(locale).whereToWatchNote,
});

export async function getWhereToWatch(id: string, country: string, locale: ContentLocale) {
  'use cache';
  cacheLife('minutes');
  cacheTag(`where_to_watch:${id}`, `event:${id}`);
  return orNull(api.whereToWatch(id, country, localeQuery(locale)));
}

export const relatedRequest = (
  id: string,
  locale: Locale,
  content?: SupportedLocale,
  country?: string,
): ApiRequest => ({
  method: 'GET',
  route: '/v1/events/{id}/related',
  params: { id },
  query: { limit: 50, ...(country ? { country } : {}), ...localeQuery(content ?? locale) },
  description: text(locale).related,
  note: fill(text(locale).requiresModule, { module: 'related_content' }),
});

/**
 * Vídeos relacionados (módulo add-on related_content), localizados pelo país escolhido no Onde Assistir:
 * sem o módulo (403) a seção só não aparece.
 */
export async function getRelated(id: string, locale: ContentLocale, country?: string) {
  'use cache';
  cacheLife('minutes');
  cacheTag(`related_content:${id}`, `event:${id}`, RELATED_CACHE_TAG);
  try {
    return await orNull(
      api.eventRelated(id, { limit: 50, ...(country ? { country } : {}), ...localeQuery(locale) }),
    );
  } catch (err) {
    if (err instanceof GalaxieApiError && err.status === 403) return null;
    throw err;
  }
}

export const lineupsRequest = (id: string, locale: Locale, content?: SupportedLocale): ApiRequest => ({
  method: 'GET',
  route: '/v1/events/{id}/lineups',
  params: { id },
  query: localeQuery(content ?? locale),
  description: text(locale).lineups,
});

export async function getLineups(id: string, locale: ContentLocale) {
  'use cache';
  cacheLife('minutes');
  cacheTag(`event:${id}`);
  return orNull(api.eventLineups(id, localeQuery(locale)));
}

export const statsRequest = (id: string, locale: Locale, content?: SupportedLocale): ApiRequest => ({
  method: 'GET',
  route: '/v1/events/{id}/stats',
  params: { id },
  query: localeQuery(content ?? locale),
  description: text(locale).stats,
});

/** Estatísticas do jogo (códigos estáveis e rótulo no idioma pedido à API). */
export async function getStats(id: string, locale: ContentLocale) {
  'use cache';
  cacheLife('minutes');
  cacheTag(`event:${id}`);
  return orNull(api.eventStats(id, localeQuery(locale)));
}

// ─── pessoas e locais ────────────────────────────────────────────────────────────────────────────

export const personRequest = (id: string, locale: Locale, content?: SupportedLocale): ApiRequest => ({
  method: 'GET',
  route: '/v1/people/{id}',
  params: { id },
  query: localeQuery(content ?? locale),
  description: text(locale).person,
});

export async function getPerson(id: string, locale: ContentLocale) {
  'use cache';
  cacheLife('hours');
  cacheTag(`person:${id}`, 'roster');
  return orNotFound(api.person(id, localeQuery(locale)));
}

export const personOverviewRequest = (
  id: string,
  locale: Locale,
  season?: number,
  content?: SupportedLocale,
): ApiRequest => ({
  method: 'GET',
  route: '/v1/people/{id}/overview',
  params: { id },
  query: { ...seasonQuery(season), ...localeQuery(content ?? locale) },
  description:
    season === undefined
      ? text(locale).personOverview
      : fill(text(locale).personOverviewSeason, { season: String(season) }),
});

/** Perfil do jogador; sem `season`, a temporada mais recente com jogos. */
export async function getPersonOverview(id: string, locale: ContentLocale, season?: number) {
  'use cache';
  cacheLife('hours');
  cacheTag(`person:${id}`, 'roster');
  return orNotFound(api.personOverview(id, { ...seasonQuery(season), ...localeQuery(locale) }));
}

export const venueRequest = (id: string, locale: Locale, content?: SupportedLocale): ApiRequest => ({
  method: 'GET',
  route: '/v1/venues/{id}',
  params: { id },
  query: localeQuery(content ?? locale),
  description: text(locale).venue,
});

export async function getVenue(id: string, locale: ContentLocale) {
  'use cache';
  cacheLife('hours');
  cacheTag(`venue:${id}`);
  return orNotFound(api.venue(id, localeQuery(locale)));
}

/** Dias para trás e para a frente na página do local. */
const VENUE_EVENTS_DAYS = 120;

export const venueEventsRequest = (
  id: string,
  window: { from: string; to: string },
  locale: Locale,
): ApiRequest => ({
  method: 'GET',
  route: '/v1/events',
  query: { venue: id, ...window, limit: 200, ...localeQuery(locale) },
  description: text(locale).venueEvents,
});

/** Páginas lidas no passado do local: a API só ordena do mais antigo para o mais novo. */
const VENUE_PAST_PAGES = 5;

/**
 * Jogos do local, 120 dias para cada lado de hoje em ordem de data. Futuro e passado em leituras separadas: numa só,
 * um passado cheio ocuparia o limite e esconderia os próximos.
 */
export async function getVenueEvents(id: string, locale: ContentLocale) {
  'use cache';
  cacheLife('hours');
  cacheTag(`venue:${id}`, 'event');
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const upcoming = { from: day(0), to: day(VENUE_EVENTS_DAYS) };
  const past = { from: day(-VENUE_EVENTS_DAYS), to: day(-1) };
  const read = (window: { from: string; to: string }, cursor?: string) =>
    api.events({ venue: id, ...window, limit: 200, ...(cursor ? { cursor } : {}), ...localeQuery(locale) });
  const readPast = async () => {
    const events: Event[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < VENUE_PAST_PAGES; i++) {
      const page = await read(past, cursor);
      events.push(...page.data);
      if (!page.next_cursor) break;
      cursor = page.next_cursor;
    }
    return events;
  };
  const [next, before] = await Promise.all([read(upcoming), readPast()]);
  return { upcoming, past, events: [...before, ...next.data] };
}

export const derbyRequest = (slug: string, locale: Locale, content?: SupportedLocale): ApiRequest => ({
  method: 'GET',
  route: '/v1/derbies/{slug}',
  params: { slug },
  query: localeQuery(content ?? locale),
  description: text(locale).derby,
  note: fill(text(locale).requiresModule, { module: 'semantic' }),
});

export async function getDerby(slug: string, locale: ContentLocale) {
  'use cache';
  cacheLife('hours');
  cacheTag('derby', 'team_profile');
  return orNotFound(api.derby(slug, localeQuery(locale)));
}

// ─── Shopping (#921): produtos oficiais das entidades da página ──────────────────────────────────

/**
 * Vitrine do Shopping de uma entidade (time, seleção, campeonato), pelo módulo `shopping`. Sem o módulo (403), sem
 * cadastro (404) ou fora dos tenants da Galaxie (lista vazia), o bloco só não aparece. Cache de minutos: o preço tem
 * a data e a hora da consulta da loja, e o botão passa pela rota de cliques da API.
 */
export async function getShop(
  kind: 'participant' | 'competition' | 'person',
  id: string,
  country: string,
  locale: Locale,
  eventId?: string,
): Promise<ShopEntity | null> {
  'use cache';
  cacheLife('minutes');
  cacheTag(`shop:${kind}:${id}`);
  try {
    return await galaxieGet<ShopEntity>(`/v1/shop/${kind}/${encodeURIComponent(id)}`, {
      country,
      origin: 'site',
      lang: apiLocale(locale),
      ...(eventId ? { event: eventId } : {}),
    });
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 404 || status === 403) return null;
    // falha passageira (5xx, rede) sobe sem ir para o cache: um null guardado sumiria com a vitrine por minutos.
    // Quem chama (ShopShelf) trata e só não mostra o bloco nesta resposta.
    throw err;
  }
}
