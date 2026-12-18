/**
 * Datas e números no idioma escolhido e no fuso de quem está vendo. Os formatadores do Intl custam caro
 * para criar: ficam guardados por (idioma, fuso).
 */
import { iberianLanguage } from '@galaxie/geo/language';

import type { Locale } from './config';

/** Espanhol regional sem mercado conhecido: o latino-americano do CLDR. Nunca `es` puro (é o da Espanha). */
export const NEUTRAL_SPANISH_FORMAT = 'es-419';

/**
 * Locale do `Intl` (números, moeda, datas) para o idioma da tela (decisão de 16/12/2026, #2207): o texto em `es` é
 * neutro, mas o formato segue o mercado — o locale regional de conteúdo (`es-AR`, `es-MX`…) ou o país (`AR`, `mx`)
 * do tenant ou da página; sem um mercado hispânico conhecido, `es-419`. pt-BR e en ficam como estão.
 */
export function formatLocale(locale: Locale, region?: string | null): string {
  if (locale !== 'es') return locale;
  const raw = (region ?? '').trim();
  const country = (/^es-([a-z]{2})$/i.exec(raw)?.[1] ?? (/^[a-z]{2}$/i.test(raw) ? raw : '')).toUpperCase();
  // só país que fala espanhol (packages/geo): `es-BR` ou `es-ZZ` cairiam no formato de outro lugar
  return country && iberianLanguage(country) === 'es' ? `es-${country}` : NEUTRAL_SPANISH_FORMAT;
}

/** Para quem formata: o idioma da tela, ou o idioma e o mercado (`{ locale, region }`, de `useI18n()`). */
export type FormatTarget = Locale | { locale: Locale; region?: string | null };

const intlTag = (target: FormatTarget) =>
  typeof target === 'string' ? formatLocale(target) : formatLocale(target.locale, target.region);

const numberCache = new Map<string, Intl.NumberFormat>();
const dateCache = new Map<string, Intl.DateTimeFormat>();
const CACHE_MAX = 512;
function remember<T>(map: Map<string, T>, key: string, make: () => T): T {
  const hit = map.get(key);
  if (hit) return hit;
  const value = make();
  if (map.size >= CACHE_MAX) map.delete(map.keys().next().value!);
  map.set(key, value);
  return value;
}

/** `Intl.NumberFormat` no formato do mercado (`formatLocale`), guardado por (locale, opções). */
export function numberFormat(
  target: FormatTarget,
  options: Intl.NumberFormatOptions = {},
): Intl.NumberFormat {
  const tag = intlTag(target);
  return remember(
    numberCache,
    `${tag}|${JSON.stringify(options)}`,
    () => new Intl.NumberFormat(tag, options),
  );
}

/** `Intl.DateTimeFormat` no formato do mercado (`formatLocale`), guardado por (locale, opções). */
export function dateTimeFormat(
  target: FormatTarget,
  options: Intl.DateTimeFormatOptions = {},
): Intl.DateTimeFormat {
  const tag = intlTag(target);
  return remember(
    dateCache,
    `${tag}|${JSON.stringify(options)}`,
    () => new Intl.DateTimeFormat(tag, options),
  );
}

/** Valor em dinheiro no formato do mercado: `US$ 5,00` (es-AR), `USD 5.00` (es-MX, es-419), `$5.00` (en). */
export const formatMoney = (
  amount: number,
  currency: string,
  target: FormatTarget,
  options: Intl.NumberFormatOptions = {},
): string =>
  numberFormat(target, { ...options, style: 'currency', currency: currency.toUpperCase() }).format(amount);

export interface Formatters {
  locale: Locale;
  /** Locale do `Intl` que formata (o regional do mercado em espanhol, `formatLocale`). */
  intlLocale: string;
  timeZone: string;
  /** "sáb., 24 de out. de 2026, 16:00" */
  dateTime: (iso: string) => string;
  /** "sábado, 24 de outubro de 2026" */
  dateLong: (iso: string) => string;
  /** "16:00" */
  time: (iso: string) => string;
  /** "24/10/26" */
  shortDate: (iso: string) => string;
  /** "24 de out. de 2026" (instante, no fuso) */
  date: (iso: string) => string;
  /** "24 de out. de 2026, 16:00" */
  dayTime: (iso: string) => string;
  /** Data de calendário sem hora (`2026-10-24`, ex.: nascimento): "24/10/2026", sem efeito de fuso. */
  calendarDate: (ymd: string) => string;
  /** "45.000" / "45,000" */
  number: (n: number) => string;
  /** Número com casas decimais fixas e o separador do idioma (1,65 / 1.65), no lugar de `toFixed` (#2217). */
  decimal: (n: number, digits: number) => string;
  /** "há 3 horas", "em 5 dias", "agora" (relativo a `now`). */
  relative: (iso: string, now?: number) => string;
  /** Dinheiro no formato do mercado ("US$ 5,00"). */
  money: (amount: number, currency: string) => string;
}

const cache = new Map<string, Formatters>();
/**
 * Teto do cache: o fuso vem do cookie de quem visita, e cada variação aceita pelo Intl seria uma entrada a mais para
 * sempre (#2150). Passou do teto, sai a entrada mais antiga (o Map guarda a ordem de inserção).
 */
export const FORMATTERS_CACHE_MAX = 256;

/** Nome canônico do fuso (`america/sao_paulo` → `America/Sao_Paulo`): uma entrada por fuso, não por grafia. */
function canonicalTimeZone(timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en', { timeZone }).resolvedOptions().timeZone;
  } catch {
    return timeZone;
  }
}

/** Tamanho atual do cache (para teste). */
export const formattersCacheSize = () => cache.size;

const RELATIVE_UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 86_400],
  ['month', 30 * 86_400],
  ['week', 7 * 86_400],
  ['day', 86_400],
  ['hour', 3_600],
  ['minute', 60],
];

/**
 * Ciclo de hora de cada idioma, para quem monta um `Intl.DateTimeFormat` próprio (#2170): 24 h no Brasil e no
 * espanhol (o padrão do ICU para es-AR é 12 h, "04:00 p. m."); em inglês, 12 h sem zero à esquerda ("4:00 PM").
 */
export function hourOptions(locale: Locale): Intl.DateTimeFormatOptions {
  return locale === 'en' ? { hourCycle: 'h12', hour: 'numeric' } : { hourCycle: 'h23' };
}

/**
 * Padrão de data numérica (`dd/MM/yyyy`, `MM/dd/yyyy`) tirado do próprio Intl do idioma, para componentes que pedem
 * o padrão em texto (seletor de período).
 */
export function numericDatePattern(locale: Locale, region?: string | null): string {
  const parts = new Intl.DateTimeFormat(formatLocale(locale, region), {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(new Date(Date.UTC(2026, 10, 22)));
  const token = { day: 'dd', month: 'MM', year: 'yyyy' } as const;
  return parts
    .map((p) => (p.type === 'literal' ? p.value : p.type in token ? token[p.type as keyof typeof token] : ''))
    .join('');
}

/** Primeiro dia da semana do idioma (0 = domingo, 1 = segunda), pelo `weekInfo` do Intl; sem ele, segunda. */
export function weekStartsOn(locale: Locale, region?: string | null): 0 | 1 | 2 | 3 | 4 | 5 | 6 {
  const loc = new Intl.Locale(formatLocale(locale, region)) as Intl.Locale & {
    weekInfo?: { firstDay: number };
    getWeekInfo?: () => { firstDay: number };
  };
  const first = loc.getWeekInfo?.().firstDay ?? loc.weekInfo?.firstDay ?? 1;
  return (first % 7) as 0 | 1 | 2 | 3 | 4 | 5 | 6;
}

/**
 * Formatadores do idioma no fuso. `region` (locale de conteúdo `es-AR` ou país `AR`) escolhe o formato regional dos
 * números e datas quando a tela está em `es`; sem ele, `es-419`.
 */
export function createFormatters(locale: Locale, rawTimeZone: string, region?: string | null): Formatters {
  const timeZone = canonicalTimeZone(rawTimeZone);
  const intl = formatLocale(locale, region);
  const key = `${locale}|${intl}|${timeZone}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const dtf = (options: Intl.DateTimeFormatOptions) => {
    const hours: Intl.DateTimeFormatOptions = !options.hour ? {} : hourOptions(locale);
    const f = new Intl.DateTimeFormat(intl, { timeZone, ...options, ...hours });
    return (iso: string) => f.format(new Date(iso));
  };
  const calendar = new Intl.DateTimeFormat(intl, {
    timeZone: 'UTC',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const numberFmt = new Intl.NumberFormat(intl);
  const decimals = new Map<number, Intl.NumberFormat>();
  const rtf = new Intl.RelativeTimeFormat(intl, { numeric: 'auto' });

  const formatters: Formatters = {
    locale,
    intlLocale: intl,
    timeZone,
    // Com o ano: no confronto direto e na campanha os cards misturam temporadas.
    dateTime: dtf({
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }),
    dateLong: dtf({ weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }),
    time: dtf({ hour: '2-digit', minute: '2-digit' }),
    shortDate: dtf({ day: '2-digit', month: '2-digit', year: '2-digit' }),
    date: dtf({ day: '2-digit', month: 'short', year: 'numeric' }),
    dayTime: dtf({ day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
    calendarDate: (ymd) => calendar.format(new Date(`${ymd.slice(0, 10)}T12:00:00Z`)),
    number: (n) => numberFmt.format(n),
    decimal: (n, digits) => {
      let fmt = decimals.get(digits);
      if (!fmt) {
        fmt = new Intl.NumberFormat(intl, { minimumFractionDigits: digits, maximumFractionDigits: digits });
        decimals.set(digits, fmt);
      }
      return fmt.format(n);
    },
    relative: (iso, now = Date.now()) => {
      const seconds = (new Date(iso).getTime() - now) / 1000;
      for (const [unit, size] of RELATIVE_UNITS) {
        if (Math.abs(seconds) >= size) return rtf.format(Math.round(seconds / size), unit);
      }
      return rtf.format(0, 'second');
    },
    money: (amount, currency) => formatMoney(amount, currency, { locale, region }),
  };
  if (cache.size >= FORMATTERS_CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(key, formatters);
  return formatters;
}

/** Data de calendário (`2026-05-03`) no idioma, sem fuso: serve fora das partes dinâmicas. */
export const calendarDate = (locale: Locale, ymd: string, region?: string | null) =>
  createFormatters(locale, 'UTC', region).calendarDate(ymd);
