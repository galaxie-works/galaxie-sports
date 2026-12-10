import { cookies, headers } from 'next/headers';
import { cache } from 'react';

import { galaxie, type SiteInfo } from './galaxie';
import { LOCALE_COOKIE, dictionary, isLocale, resolveLocale, type Dictionary, type Locale } from './i18n';
import { PROFILE_COOKIE, SESSION_COOKIE, isProfileId, requestHost } from './session';

export interface AppContext {
  host: string;
  site: SiteInfo;
  locale: Locale;
  t: Dictionary;
  session: string | null;
  profileId: string | null;
}

/** Os Perfis da sessão, uma vez por pedido (o layout e a página leem os mesmos). */
export const sessionProfiles = cache((host: string, session: string) => galaxie().profiles(host, session));

/** O site, o idioma e a sessão do pedido. Host sem app ativo: null (a página mostra "não encontrado"). */
export async function appContext(): Promise<AppContext | null> {
  const h = await headers();
  const host = requestHost(h);
  if (!host) return null;
  const site = await galaxie().site(host);
  if (!site) return null;
  const jar = await cookies();
  const chosen = jar.get(LOCALE_COOKIE)?.value;
  const session = jar.get(SESSION_COOKIE)?.value ?? null;
  const profile = jar.get(PROFILE_COOKIE)?.value;
  // com sessão e sem escolha no rodapé, vale o idioma do Perfil (#2092); se a API falhar, segue o navegador
  const profileLocale =
    session && isProfileId(profile) && !isLocale(chosen)
      ? ((await sessionProfiles(host, session).catch(() => null))?.find((p) => p.profile_id === profile)
          ?.locale ?? null)
      : null;
  const locale = resolveLocale(chosen, h.get('accept-language'), site.default_locale, profileLocale);
  return {
    host,
    site,
    locale,
    t: dictionary(locale),
    session,
    profileId: isProfileId(profile) ? profile : null,
  };
}
