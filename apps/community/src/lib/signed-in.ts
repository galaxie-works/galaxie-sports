import { notFound, redirect } from 'next/navigation';

import type { WidgetsConfig } from '@/components/app-widgets';

import { appContext, sessionProfiles, type AppContext } from './context';
import type { AppProfile } from './galaxie';
import { appLoginPath, safeReturnTo } from './session';

export interface SignedIn extends AppContext {
  profile: AppProfile;
  profiles: AppProfile[];
  widgets: WidgetsConfig | null;
}

/** Base da API para o navegador (o servidor pode falar com ela por outra rede). */
export const publicApiUrl = () =>
  (process.env.GALAXIE_PUBLIC_API_URL ?? process.env.GALAXIE_API_URL ?? 'http://localhost:8080').replace(
    /\/$/,
    '',
  );

/**
 * O contexto com o Perfil escolhido. Sem sessão, manda para o login (pelo `/login` do app) voltando a `path`; com sessão e sem
 * Perfil, para a escolha. `widgets` é null enquanto o cliente não gravou a chave publicável.
 */
export async function signedIn(path: string): Promise<SignedIn> {
  const ctx = await appContext();
  if (!ctx) notFound();
  if (!ctx.session) redirect(appLoginPath(path));
  const profiles = await sessionProfiles(ctx.host, ctx.session);
  if (!profiles) redirect(appLoginPath(path));
  const profile = profiles.find((p) => p.profile_id === ctx.profileId);
  if (!profile) redirect(`/perfil?return_to=${encodeURIComponent(safeReturnTo(path))}`);
  const widgets: WidgetsConfig | null = ctx.site.publishable_key
    ? {
        apiUrl: publicApiUrl(),
        publishableKey: ctx.site.publishable_key,
        locale: ctx.locale,
        primaryColor: ctx.site.primary_color,
        loginHref: appLoginPath(path),
      }
    : null;
  return { ...ctx, profile, profiles, widgets };
}
