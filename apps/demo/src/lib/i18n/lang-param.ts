/**
 * Idioma na URL pública (#2153, decisão do Wagner de 16/12): a mesma página atende os três idiomas pelo cookie ou pelo
 * `Accept-Language`, e o parâmetro `?lang=` dá a cada idioma um endereço próprio, que o buscador indexa: `?lang=pt`,
 * `?lang=en` e `?lang=es`, ligados pelo `hreflang`. A página sem parâmetro escolhe o idioma pelo cookie ou pelo navegador,
 * por isso ela é só o `x-default` e nunca o endereço de um idioma (achado da revisão: sem `?lang=pt`, quem tem cookie em
 * inglês seguia o alternativo em português e recebia inglês). Também vale para o link do e-mail do responsável (#1983), que já usava `?lang=pt|en|es`.
 *
 * Módulo puro: serve ao proxy, aos metadados, ao sitemap e aos testes.
 */
import { LOCALES, type Locale } from './config';

/** Nome do parâmetro da URL. */
export const LANG_PARAM = 'lang';

/** Valor de `?lang=` de cada idioma da interface. */
const LANG_CODES: Record<Locale, string> = { 'pt-BR': 'pt', en: 'en', es: 'es' };

/** O idioma pedido em `?lang=`, ou null quando o valor falta ou não é de um idioma da interface. */
export function localeFromLangParam(value: string | null | undefined): Locale | null {
  if (!value) return null;
  return LOCALES.find((l) => LANG_CODES[l] === value.toLowerCase()) ?? null;
}

/** O endereço da página naquele idioma, sempre com `?lang=`, que vence o cookie e o navegador. */
export function localizedPath(path: string, locale: Locale): string {
  return `${path}?${LANG_PARAM}=${LANG_CODES[locale]}`;
}

/** Os endereços da página em cada idioma, mais o `x-default` (a página sem parâmetro), para o `hreflang`. */
export function languageAlternates(path: string): Record<string, string> {
  return {
    ...Object.fromEntries(LOCALES.map((l) => [l, localizedPath(path, l)])),
    'x-default': path,
  };
}
