/**
 * Idiomas da demo. A escolha fica no cookie `galaxie-idioma`; sem cookie, vale o `Accept-Language` do
 * navegador. O proxy reescreve cada página para `/[locale]/...` (a URL visível não muda), e o segmento
 * `[locale]` é o parâmetro raiz que as páginas leem com `next/root-params`.
 *
 * Módulo puro: serve ao proxy, ao servidor, ao navegador e aos testes.
 */
import type { SupportedLocale } from '@galaxie/contracts';
import { referenceTimeZone } from '@galaxie/geo/country';
import { SPANISH_VOICE_COUNTRIES } from '@galaxie/geo/language';
import { WTW_MARKET_CODES } from '@galaxie/runtime-config';

/**
 * Idiomas da interface. O espanhol é um só, neutro (`es`, com tú, sem voseo nem regionalismo): `es-AR`, `es-MX` e os
 * demais caem nele (decisão de 16/12/2026, #2207). A variante do país vale só para o conteúdo (`contentLocale`).
 */
export const LOCALES = ['pt-BR', 'en', 'es'] as const;
export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = 'pt-BR';
/**
 * Idioma de quem pediu idiomas que a plataforma não fala (`fr`, `de`, `it`…): inglês, não português (#2212).
 * O pt-BR fica só para quem não manda idioma nenhum (o padrão do domínio).
 */
export const FALLBACK_LOCALE: Locale = 'en';

/** Cookie com o idioma escolhido (vale um ano). */
export const LOCALE_COOKIE = 'galaxie-idioma';
/** Cookie com o fuso do navegador, para as datas saírem no horário de quem está vendo. */
export const TIME_ZONE_COOKIE = 'galaxie-fuso';
export const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** Opções do seletor de idioma (o rótulo fica sempre no próprio idioma). */
export const LANGUAGES: { value: Locale; label: string; short: string }[] = [
  { value: 'pt-BR', label: 'Português (Brasil)', short: 'BR' },
  { value: 'en', label: 'English', short: 'EN' },
  { value: 'es', label: 'Español', short: 'ES' },
];

export const isLocale = (value: unknown): value is Locale =>
  typeof value === 'string' && (LOCALES as readonly string[]).includes(value);

/**
 * Idiomas que a interface já teve e o que vale no lugar deles: `es-AR` virou `es` (#2207). Cookie, preferência gravada
 * no usuário e prefixo da URL antigos continuam valendo, sem migrar dado.
 */
export const LEGACY_LOCALES: Readonly<Record<string, Locale>> = { 'es-AR': 'es' };

/** Idioma de um valor gravado (cookie, usuário): o atual, o que substituiu um antigo (`es-AR` → `es`) ou null. */
export const toLocale = (value: unknown): Locale | null =>
  isLocale(value)
    ? value
    : // só chave própria: `__proto__`, `constructor` ou `toString` num cookie não viram idioma
      typeof value === 'string' && Object.hasOwn(LEGACY_LOCALES, value)
      ? LEGACY_LOCALES[value]!
      : null;

/** Idioma de uma tag qualquer: exata (`en`) ou só pelo idioma (`es-AR` e `es-MX` → `es`, `en-US` → `en`). */
function matchTag(tag: string): Locale | null {
  const lower = tag.trim().toLowerCase();
  const exact = LOCALES.find((l) => l.toLowerCase() === lower);
  if (exact) return exact;
  const language = lower.split('-')[0];
  if (language === 'pt') return 'pt-BR';
  if (language === 'es') return 'es';
  if (language === 'en') return 'en';
  return null;
}

/**
 * Melhor idioma para um header `Accept-Language` (respeita os pesos `q`). Idiomas pedidos sem correspondência
 * caem no inglês (#2212); header vazio fica no padrão do domínio (pt-BR).
 */
export function negotiateLocale(acceptLanguage: string | null | undefined): Locale {
  const ranked = (acceptLanguage ?? '')
    .split(',')
    .map((part, index) => {
      const [tag = '', ...params] = part.split(';');
      const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
      return { tag: tag.trim(), q: q ? Number(q.slice(2)) : 1, index };
    })
    .filter((r) => r.tag && r.tag !== '*' && Number.isFinite(r.q) && r.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index);
  for (const { tag } of ranked) {
    const locale = matchTag(tag);
    if (locale) return locale;
  }
  return ranked.length ? FALLBACK_LOCALE : DEFAULT_LOCALE;
}

/** Idioma do cookie (se válido; o antigo `es-AR` vale como `es`) ou o negociado pelo navegador. */
export function resolveLocale(
  cookie: string | null | undefined,
  acceptLanguage: string | null | undefined,
): Locale {
  return toLocale(cookie) ?? negotiateLocale(acceptLanguage);
}

/**
 * Locale do conteúdo pedido à API: o idioma da tela (`Locale`) ou já um locale da API (`es-CL`…), quando
 * a página escolhe a voz do país do time (`contentLocale`).
 */
export type ContentLocale = Locale | SupportedLocale;

/**
 * Espanhol pedido à API quando a tela está em `es` e o conteúdo não tem país: a API só fala espanhol com variante
 * (`es-AR`, `es-MX`…), e o conteúdo sem país sempre saiu na de Argentina. Só conteúdo: a interface segue neutra.
 */
export const DEFAULT_SPANISH_CONTENT_LOCALE: SupportedLocale = 'es-AR';

/**
 * Locale pedido à API. A API fala pt-BR, espanhol (`es-*`) e inglês (`en`): com a demo em inglês, nomes,
 * fases e rótulos fixos vêm em inglês e o texto livre (gritos, fatos) no idioma do próprio clube. O contexto
 * de IA (cenário e resumo) também é gerado em inglês e segue o `contentLocale`. O `es` da tela vira o espanhol padrão
 * do conteúdo (`es-AR`).
 */
export function apiLocale(locale: ContentLocale): SupportedLocale {
  return locale === 'es' ? DEFAULT_SPANISH_CONTENT_LOCALE : locale;
}

/**
 * Locale do conteúdo de um time, jogo, clássico ou competição: o contexto vem do país de origem, no
 * idioma da tela. Em espanhol, um time chileno sai na voz do Chile (`es-CL`) e o Boca na da Argentina;
 * sem país ou fora dos mercados, o espanhol padrão do conteúdo (`es-AR`). Em pt-BR, tudo sai em português (os perfis
 * hispânicos já trazem a tradução feita a partir do contexto local). Em inglês, tudo sai em `en` (a voz
 * do país só vale para o espanhol): a API devolve nomes e fases em inglês e os gritos no idioma do clube.
 */
/**
 * A voz do conteúdo depende do país (do mandante, do time)? Só no espanhol: em pt-BR e en o `contentLocale` ignora o
 * país, e a página não precisa buscar o país do time antes das outras chamadas (#2145).
 */
export const contentLocaleNeedsCountry = (locale: Locale): boolean => {
  const base = apiLocale(locale);
  return base !== 'pt-BR' && base !== 'en';
};

export function contentLocale(locale: Locale, country: string | null | undefined): SupportedLocale {
  const base = apiLocale(locale);
  if (base === 'pt-BR' || base === 'en') return base;
  // a voz do país (es-CL, es-MX…) vem do packages/geo; fora dos mercados com voz própria, o espanhol da tela
  const code = (country ?? '').toUpperCase();
  return SPANISH_VOICE_COUNTRIES.includes(code) ? (`es-${code}` as SupportedLocale) : base;
}

/**
 * País de referência do fuso de cada locale da API: o do próprio locale (`es-CL` → Chile, `pt-BR` → Brasil); o
 * inglês não tem mercado próprio e segue o fuso que a demo em inglês sempre usou (o da Argentina). O fuso sai do
 * packages/geo.
 */
const TIME_ZONE_COUNTRY: Partial<Record<SupportedLocale, string>> = { en: 'AR' };
const timeZoneOfLocale = (locale: SupportedLocale): string | null =>
  referenceTimeZone(TIME_ZONE_COUNTRY[locale] ?? locale.split('-')[1] ?? null);

/** Fuso do mercado do locale da API: vai no `?tz` das chamadas (o "hoje" e o "amanhã" da API). */
export function apiTimeZone(locale: ContentLocale): string {
  return timeZoneOfLocale(apiLocale(locale)) ?? 'America/Sao_Paulo';
}

/** Fuso das datas enquanto o navegador ainda não informou o dele (primeiro acesso). */
export const defaultTimeZone = (locale: Locale) => apiTimeZone(locale);

/** Fuso IANA válido? (o cookie vem do navegador e pode ter qualquer coisa) */
export function isTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** País padrão do "Onde assistir" e da agenda ao vivo: Argentina em espanhol, Brasil nos demais. */
export const defaultMarket = (locale: Locale) => (locale === 'es' ? 'AR' : 'BR');

/**
 * Mercado do onde assistir pedido na URL (`?country=`): só um dos mercados atendidos; o resto cai no do idioma.
 * Valor livre viraria chave de cache e chamada à API com país que o produto não tem (#2147).
 */
export function watchMarket(raw: unknown, locale: Locale): string {
  const code = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  return (WTW_MARKET_CODES as readonly string[]).includes(code) ? code : defaultMarket(locale);
}

/** País destacado na relevância por país: o do idioma (pt-BR → Brasil, es → Argentina); inglês, nenhum. */
export const relevanceMarket = (locale: Locale): string | null =>
  locale === 'pt-BR' ? 'BR' : locale === 'es' ? 'AR' : null;
