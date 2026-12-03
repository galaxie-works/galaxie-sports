import type { Metadata } from 'next';

import { NotFoundView } from '@/components/app-shell/not-found-view';

export const metadata: Metadata = { robots: { index: false } };

/** Entidade inexistente dentro do app (time, jogo, campeonato, pessoa…): a página de não encontrado com o shell. */
export default function AppNotFound() {
  return <NotFoundView />;
}
