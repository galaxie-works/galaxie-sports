/**
 * Contagens do menu de Ajustes (só no servidor, #1068): o que espera ação na Revisão (o catálogo e os textos de
 * contexto reprovados, #2641) e nos pedidos das operadoras (Grades e ofertas), e a soma no Início. Os mesmos dados das
 * páginas, lidos por requisição; o que não der para ler fica sem selo (null), sem derrubar o menu.
 */
import { connection } from 'next/server';

import type { SettingsNavCounts } from '@/components/admin/settings-nav';
import { countContextReviews } from '@/lib/context-review/server';
import { countOpenLineupRequests } from '@/lib/lineup/server';
import { countReviewQueue } from '@/lib/review/store';

const orNull = (p: Promise<number>) => p.catch(() => null);

export async function settingsNavCounts(): Promise<SettingsNavCounts> {
  await connection();
  const [catalog, contexts, lineup] = await Promise.all([
    orNull(countReviewQueue()),
    orNull(countContextReviews()),
    orNull(countOpenLineupRequests()),
  ]);
  // sem uma das duas, o número sairia menor do que é: melhor sem selo
  const review = catalog === null || contexts === null ? null : catalog + contexts;
  const home = review === null && lineup === null ? null : (review ?? 0) + (lineup ?? 0);
  return { home, review, lineup };
}
