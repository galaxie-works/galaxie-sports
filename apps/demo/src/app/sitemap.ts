import type { MetadataRoute } from 'next';

import { LOCALES } from '@/lib/i18n/config';
import { languageAlternates, localizedPath } from '@/lib/i18n/lang-param';
import { PUBLIC_PAGES } from '@/lib/public-routes';
import { SITE_URL } from '@/lib/site';

/**
 * Só as páginas públicas (a área logada fica fora do índice). Cada página entra uma vez por idioma, no endereço canônico
 * daquele idioma (`?lang=`), com os outros idiomas ligados pelo `hreflang` (#2153).
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return PUBLIC_PAGES.flatMap((path, i) => {
    const languages = Object.fromEntries(
      Object.entries(languageAlternates(path)).map(([lang, href]) => [lang, `${SITE_URL}${href}`]),
    );
    return LOCALES.map((locale) => ({
      url: `${SITE_URL}${localizedPath(path, locale)}`,
      changeFrequency: 'monthly' as const,
      priority: i === 0 ? 1 : 0.5,
      alternates: { languages },
    }));
  });
}
