import type { Metadata } from 'next';

import type { Locale } from './i18n/config';
import { languageAlternates, localizedPath } from './i18n/lang-param';
import { SHARE_IMAGE, SITE_NAME } from './site';

/** Locale do Open Graph (`pt_BR`), a partir do idioma da tela. */
const OG_LOCALE: Record<Locale, string> = { 'pt-BR': 'pt_BR', en: 'en_US', es: 'es_LA' };

/**
 * Metadados de uma página pública: título, descrição, endereço canônico e Open Graph. As URLs saem
 * relativas e o `metadataBase` do layout as completa com o domínio público. Cada idioma tem o próprio endereço
 * (`?lang=`, #2153): o canônico é o do idioma da tela, e o `hreflang` liga os três.
 */
export function publicPageMetadata({
  locale,
  path,
  title,
  description,
}: {
  locale: Locale;
  path: string;
  title: string | { absolute: string };
  description: string;
}): Metadata {
  const plainTitle = typeof title === 'string' ? `${title} · ${SITE_NAME}` : title.absolute;
  const url = localizedPath(path, locale);
  return {
    title,
    description,
    alternates: { canonical: url, languages: languageAlternates(path) },
    robots: { index: true, follow: true },
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      url,
      title: plainTitle,
      description,
      locale: OG_LOCALE[locale],
      images: [{ ...SHARE_IMAGE, alt: SITE_NAME }],
    },
    twitter: { card: 'summary_large_image', title: plainTitle, description, images: [SHARE_IMAGE.url] },
  };
}
