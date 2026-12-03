import type { Metadata } from 'next';

import { NotFoundView } from '@/components/app-shell/not-found-view';

export const metadata: Metadata = { robots: { index: false } };

/** Endereço fora das rotas do idioma (site público, login, docs): a página de não encontrado da demo. */
export default function LocaleNotFound() {
  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <NotFoundView />
    </main>
  );
}
