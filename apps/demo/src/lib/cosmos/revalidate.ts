/**
 * Revalida as telas que mostram o estado da Cosmos depois de uma escrita (#2139): a Visão geral do cliente e a tela
 * da equipe em Ajustes. O `router.refresh()` do componente só atualiza a aba que gravou; sem isto, outra aba ou a
 * outra tela ficavam com a carteira, a recarga, as cotas ou os pedidos antigos até expirar o cache. Fica fora dos
 * arquivos `'use server'` para não virar ação chamável pelo navegador.
 */
import { revalidatePath } from 'next/cache';

export const COSMOS_PATHS = ['/client/cosmos', '/settings/cosmos'] as const;

export function revalidateCosmos() {
  for (const path of COSMOS_PATHS) revalidatePath(path);
}
