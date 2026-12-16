/**
 * As docs saíram do app para o site próprio (épico #1483, issue #1485): `/docs/*` (com ou sem o prefixo de idioma)
 * redireciona para a página equivalente em docs.galaxiesports.com, no idioma da pessoa. Os componentes e textos das docs
 * do app saem num PR de contrair separado. Puro, para os testes.
 */
import { toLocale, type Locale } from './i18n/config';

/** Prefixo de idioma do site de docs: inglês sem prefixo, `/pt` e `/es`. */
const DOCS_LOCALE_PREFIX: Record<Locale, string> = { 'pt-BR': '/pt', en: '', es: '/es' };

/** Páginas do app que têm a mesma página no site de docs; as outras caem na página inicial do idioma. */
const SAME_PAGE = new Set(['concepts', 'realtime', 'authentication', 'modules-and-plans', 'reference']);

/**
 * Endereço no site de docs para um caminho do app, ou null quando o caminho não é das docs.
 * `fallbackLocale` vale quando o caminho não traz o idioma (`/docs/realtime`, a forma visível dos links).
 */
export function docsRedirectTarget(
  pathname: string,
  fallbackLocale: Locale,
  docsBase: string,
): string | null {
  const parts = pathname.split('/').filter(Boolean);
  let locale = fallbackLocale;
  const pathLocale = toLocale(parts[0]);
  if (pathLocale) {
    locale = pathLocale;
    parts.shift();
  }
  if (parts[0] !== 'docs') return null;
  const page = parts[1];
  const prefix = DOCS_LOCALE_PREFIX[locale];
  const path = page && SAME_PAGE.has(page) ? `/${page}` : '';
  return `${docsBase}${prefix}${path || (prefix ? '' : '/')}`;
}
