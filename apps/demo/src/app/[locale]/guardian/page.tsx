import type { Metadata } from 'next';

import { GuardianConsent } from '@/components/site/guardian-consent';
import { PublicShell } from '@/components/site/public-shell';
import { getI18n } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  // o link é pessoal: fora dos buscadores e sem mandar o endereço a terceiros
  return { title: t.guardian.meta.title, robots: { index: false, follow: false }, referrer: 'no-referrer' };
}

/** Página do responsável legal (#1108): o link de uso único do e-mail. O segredo fica no fragmento (`#…`). */
export default async function GuardianPage() {
  const { locale, t } = await getI18n();
  return (
    <PublicShell>
      <GuardianConsent t={t.guardian} locale={locale} />
    </PublicShell>
  );
}
