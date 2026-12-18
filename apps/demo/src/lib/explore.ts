/**
 * Composição da home "Explorar": que cards ganham destaque (grade bento), o matiz de cada esporte e as
 * unidades dos contadores. Módulo puro (servidor e testes); os dados vêm de `/v1/explore/summary`.
 */
import { FEATURED_COUNTRIES as GEO_FEATURED_COUNTRIES } from '@galaxie/geo/markets';

import type { SportNav } from './navigation';
import { numberFormat } from '@/lib/i18n/format';
import type { Locale } from '@/lib/i18n/config';

/** Esporte em destaque: card grande no início da grade. */
export const FEATURED_SPORT: SportNav['slug'] = 'football';

/** Países em destaque (card largo, com o jogo em destaque ampliado): config/geo, `featured_countries`. */
export const FEATURED_COUNTRIES: readonly string[] = GEO_FEATURED_COUNTRIES;

/**
 * Matiz (OKLCH) do fundo de cada esporte: variações em torno do índigo da marca (279), do azul ao
 * violeta, para cada card ter identidade sem virar arco-íris.
 */
export const SPORT_HUES: Record<SportNav['slug'] | 'multisport', number> = {
  football: 279,
  basketball: 300,
  nba: 262,
  volleyball: 248,
  'formula-1': 312,
  mma: 292,
  'american-football': 268,
  baseball: 255,
  hockey: 238,
  handball: 286,
  rugby: 272,
  afl: 296,
  multisport: 305,
};

/** Matiz neutro (o da marca) dos cards de país: a cor fica por conta da bandeira. */
export const BRAND_HUE = 279;

export type ParticipantUnit = 'teams' | 'participants' | 'fighters';
export type EventUnit = 'games' | 'events';

/** Como contar os participantes e os eventos de cada esporte ("9.094 times", "24 lutadores"). */
export function sportUnits(slug: string): { participants: ParticipantUnit; events: EventUnit } {
  if (slug === 'formula-1') return { participants: 'participants', events: 'events' };
  if (slug === 'mma') return { participants: 'fighters', events: 'events' };
  return { participants: 'teams', events: 'games' };
}

/**
 * Ordem e tamanho dos cards de um grupo de países: os em destaque primeiro (o do mercado do idioma à
 * frente) e largos; num grupo de até dois países, todos largos, para não sobrar um card solto na grade.
 */
export function countryLayout(
  codes: readonly string[],
  homeMarket: string,
  featured: readonly string[] = FEATURED_COUNTRIES,
): { code: string; wide: boolean }[] {
  const rank = (code: string) => (code === homeMarket ? 0 : featured.includes(code) ? 1 : 2);
  // só os em destaque mudam de lugar; o resto segue a ordem do menu
  return codes
    .map((code, i) => ({ code, i }))
    .sort((a, b) => rank(a.code) - rank(b.code) || a.i - b.i)
    .map(({ code }) => ({ code, wide: codes.length <= 2 || featured.includes(code) }));
}

/** Números grandes em forma curta ("9,1 mil", "9.1K"), pelo idioma. */
export function compactNumber(locale: Locale, n: number): string {
  return numberFormat(locale, { notation: n >= 10_000 ? 'compact' : 'standard' }).format(n);
}
