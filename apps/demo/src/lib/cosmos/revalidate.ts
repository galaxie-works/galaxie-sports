/**
 * Revalida as telas que mostram o estado da Cosmos depois de uma escrita (#2139): a Visão geral do cliente e a tela
 * da equipe em Ajustes. O `router.refresh()` do componente só atualiza a aba que gravou; sem isto, outra aba ou a
 * outra tela ficavam com a carteira, a recarga, as cotas ou os pedidos antigos até expirar o cache. Fica fora dos
 * arquivos `'use server'` para não virar ação chamável pelo navegador.
 *
 * As páginas moram em `app/[locale]/…` e o proxy reescreve `/client/cosmos` para `/pt-BR/client/cosmos` (e os outros
 * idiomas). O cache do servidor fica no destino da reescrita, então a revalidação vai para cada caminho com o idioma.
 */
import { revalidatePath } from 'next/cache';

import { LOCALES } from '@/lib/i18n/config';

export const COSMOS_PATHS = ['/client/cosmos', '/settings/cosmos'] as const;

/** Os caminhos que o servidor guarda em cache: cada tela em cada idioma. */
export const cosmosCachePaths = () => LOCALES.flatMap((locale) => COSMOS_PATHS.map((p) => `/${locale}${p}`));

export function revalidateCosmos() {
  for (const path of cosmosCachePaths()) revalidatePath(path);
}
