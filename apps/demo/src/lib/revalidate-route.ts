import { revalidatePath } from 'next/cache';

import { LOCALES } from './i18n/config';

/**
 * Invalida uma rota do painel em todos os idiomas (#2166).
 *
 * As páginas vivem em `app/[locale]/...` e o proxy reescreve `/client` para `/<idioma>/client` sem mudar a URL
 * do navegador. O cache do Next guarda a rota já reescrita, então `revalidatePath('/client')` não casa com nada:
 * só funcionava porque a ação re-renderiza a página atual. Aqui o caminho sem idioma vira um por idioma.
 */
export function revalidateRoute(path: string, type?: 'layout' | 'page'): void {
  const suffix = path === '/' ? '' : path;
  for (const locale of LOCALES) revalidatePath(`/${locale}${suffix}`, type);
}
