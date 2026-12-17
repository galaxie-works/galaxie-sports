import { iberianLanguage } from '@galaxie/geo/language';

/**
 * Espanhol do país do pedido na página do responsável (#2096). O site fala espanhol neutro ("hinchas"); o e-mail já troca os
 * termos pelo país (`apps/api/src/guardian/texts.ts`), e a página acompanha onde o termo muda: no México e na
 * Espanha, "aficionados". As declarações legais ficam como estão (mudam com a versão do texto, com o advogado).
 */
const FANS_BY_COUNTRY: Record<string, string> = { MX: 'aficionados', ES: 'aficionados' };

function swap<T>(value: T, from: RegExp, to: string): T {
  if (typeof value === 'string') return value.replace(from, to) as T;
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, swap(v, from, to)])) as T;
  return value;
}

/** Os textos da página com o termo do país do pedido; fora do espanhol ou sem troca, os mesmos textos. */
export function guardianSpanishFor<T>(t: T, locale: string, country: string | undefined): T {
  if (!locale.startsWith('es') || !country) return t;
  const fans = FANS_BY_COUNTRY[country.toUpperCase()];
  return fans ? swap(t, /\bhinchas\b/g, fans) : t;
}

/**
 * `lang` do conteúdo da página (#2439): `fr-CA` no pedido em francês; com o site em espanhol, o espanhol do país do
 * pedido hispânico (`es-MX`); senão nada (fica o do site).
 */
export function guardianContentLang(
  french: boolean,
  locale: string,
  country: string | undefined,
): string | null {
  if (french) return 'fr-CA';
  // só país hispânico: pedido do Brasil ou dos EUA com o site em espanhol fica no lang do site
  if (!country || !locale.startsWith('es') || iberianLanguage(country) !== 'es') return null;
  const tag = `es-${country.toUpperCase()}`;
  return tag === locale ? null : tag;
}
