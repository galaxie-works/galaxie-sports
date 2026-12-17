import type { MetadataRoute } from 'next';

import { languageAlternates } from '@/lib/i18n/lang-param';
import { PUBLIC_PAGES } from '@/lib/public-routes';
import { SITE_URL } from '@/lib/site';

/** Só as páginas públicas (a área logada fica fora do índice), cada uma com o endereço de cada idioma (#2153). */
export default function sitemap(): MetadataRoute.Sitemap {
  return PUBLIC_PAGES.map((path, i) => ({
    url: `${SITE_URL}${path}`,
    changeFrequency: 'monthly',
    priority: i === 0 ? 1 : 0.5,
    alternates: {
      languages: Object.fromEntries(
        Object.entries(languageAlternates(path)).map(([lang, href]) => [lang, `${SITE_URL}${href}`]),
      ),
    },
  }));
}
