import type { Metadata } from 'next';
import { connection } from 'next/server';
import { Suspense } from 'react';

import { SmartTvApp } from '@/components/smarttv/smart-tv-app';
import { WTW_MARKET_CODES } from '@galaxie/runtime-config';

import { getDictionary } from '@/lib/i18n/dictionary';
import { getLocale } from '@/lib/i18n/server';
import { marketAudiences } from '@/lib/smarttv/audience';

export const metadata: Metadata = { title: 'Smart TV', robots: { index: false, follow: false } };

/**
 * App de smart TV (#710): a mesma página que o pacote da Samsung e da LG abre (smarttv.galaxiesports.com), pública e
 * sem login. `?preview=1` usa os dados de prévia dos widgets, sem API.
 */
export default function SmartTvPage({ searchParams }: PageProps<'/[locale]/tv'>) {
  return (
    <Suspense fallback={null}>
      <Content searchParams={searchParams} />
    </Suspense>
  );
}

async function Content({ searchParams }: { searchParams: PageProps<'/[locale]/tv'>['searchParams'] }) {
  // os widgets leem a hora atual: a página é feita a cada visita, não no build
  await connection();
  const locale = await getLocale();
  const { preview } = await searchParams;
  return (
    <SmartTvApp
      locale={locale}
      texts={getDictionary(locale).smarttv}
      markets={WTW_MARKET_CODES}
      audiences={marketAudiences(WTW_MARKET_CODES)}
      featuredCompetition={process.env.SMARTTV_COMPETITION_ID || null}
      preview={preview === '1'}
    />
  );
}
