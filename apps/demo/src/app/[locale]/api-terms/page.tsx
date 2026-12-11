import type { Metadata } from 'next';

import { LegalPage } from '@/components/site/legal-page';
import { getI18n, getT } from '@/lib/i18n/server';
import { publicPageMetadata } from '@/lib/site-metadata';

export async function generateMetadata(): Promise<Metadata> {
  const { locale, t } = await getI18n();
  const doc = t.site.legal.apiTerms;
  return publicPageMetadata({ locale, path: '/api-terms', title: doc.title, description: doc.description });
}

/** Termos padrão de licença da API (público). As condições finais valem pelo contrato de cada cliente. */
export default async function ApiTermsPage() {
  return <LegalPage doc={(await getT()).site.legal.apiTerms} />;
}
