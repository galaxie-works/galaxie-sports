import { cookies, headers } from 'next/headers';

import { galaxie, type SiteInfo } from './galaxie';
import { LOCALE_COOKIE, dictionary, isLocale, resolveLocale, type Dictionary, type Locale } from './i18n';
import { PROFILE_COOKIE, PROFILE_LOCALE_COOKIE, SESSION_COOKIE, isProfileId, requestHost } from './session';

export interface AppContext {
  host: string;
  site: SiteInfo;
  locale: Locale;
  t: Dictionary;
  /** A pessoa escolheu o idioma no rodapé (vence o do Perfil). */
  localeChosen: boolean;
  session: string | null;
  profileId: string | null;
}

/** O site, o idioma e a sessão do pedido. Host sem app ativo: null (a página mostra "não encontrado"). */
export async function appContext(): Promise<AppContext | null> {
  const h = await headers();
  const host = requestHost(h);
  if (!host) return null;
  const site = await galaxie().site(host);
  if (!site) return null;
  const jar = await cookies();
  const session = jar.get(SESSION_COOKIE)?.value ?? null;
  const profile = jar.get(PROFILE_COOKIE)?.value;
  const locale = resolveLocale(
    jar.get(LOCALE_COOKIE)?.value,
    h.get('accept-language'),
    site.default_locale,
    session && isProfileId(profile) ? jar.get(PROFILE_LOCALE_COOKIE)?.value : null,
  );
  return {
    host,
    site,
    locale,
    t: dictionary(locale),
    localeChosen: isLocale(jar.get(LOCALE_COOKIE)?.value),
    session,
    profileId: isProfileId(profile) ? profile : null,
  };
}
