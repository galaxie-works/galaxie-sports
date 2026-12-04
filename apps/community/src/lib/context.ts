import { cookies, headers } from 'next/headers';

import { galaxie, type SiteInfo } from './galaxie';
import { LOCALE_COOKIE, dictionary, resolveLocale, type Dictionary, type Locale } from './i18n';
import { PROFILE_COOKIE, SESSION_COOKIE, isProfileId, requestHost } from './session';

export interface AppContext {
  host: string;
  site: SiteInfo;
  locale: Locale;
  t: Dictionary;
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
  const locale = resolveLocale(jar.get(LOCALE_COOKIE)?.value, h.get('accept-language'), site.default_locale);
  const profile = jar.get(PROFILE_COOKIE)?.value;
  return {
    host,
    site,
    locale,
    t: dictionary(locale),
    session: jar.get(SESSION_COOKIE)?.value ?? null,
    profileId: isProfileId(profile) ? profile : null,
  };
}
