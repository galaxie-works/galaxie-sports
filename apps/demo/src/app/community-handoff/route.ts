/**
 * Ponte da demo para o App da Comunidade (#1026). O proxy só deixa chegar aqui com sessão (sem ela, manda ao
 * `/login?next=/community-handoff?...` e volta depois do código). Sem perfil de torcedor, volta à demo com o
 * diálogo dele aberto; com o perfil, pede o código ao App da Comunidade e redireciona para lá.
 */
import { headers } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';

import { auth, isAccessExpired } from '@/lib/auth/server';
import { FAN_PROFILE_PARAM, requestCommunityHandoff, safeAppReturn } from '@/lib/fan/community-app';
import { storedFanProfile } from '@/lib/fan/profile';
import { DemoFanTokenError, issueDemoFanToken } from '@/lib/fan/token';
import { isLocale, DEFAULT_LOCALE } from '@/lib/i18n/config';
import { getDictionary } from '@/lib/i18n/dictionary';

const noStore = (res: NextResponse) => {
  res.headers.set('cache-control', 'no-store');
  res.headers.set('referrer-policy', 'no-referrer');
  return res;
};

export async function GET(request: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() });
  // o proxy já barra; repetido aqui para nenhum código sair sem sessão válida
  if (!session || isAccessExpired(session.user)) {
    const login = new URL('/login', request.url);
    login.searchParams.set('next', `${request.nextUrl.pathname}${request.nextUrl.search}`);
    return noStore(NextResponse.redirect(login));
  }

  // a resposta é uma página de texto: sai no idioma da conta (#2172)
  const locale = isLocale(session.user.locale) ? session.user.locale : DEFAULT_LOCALE;
  const messages = getDictionary(locale).communities.handoff;

  const profile = storedFanProfile(session.user as Parameters<typeof storedFanProfile>[0]);
  if (!profile) {
    const back = new URL('/', request.url);
    back.searchParams.set(FAN_PROFILE_PARAM, '1');
    return noStore(NextResponse.redirect(back));
  }
  if (profile.ageBand === 'under13')
    return noStore(new NextResponse(messages.under_min_age, { status: 403 }));

  let token: string;
  try {
    token = (await issueDemoFanToken(session.user.id, profile, session.user.locale)).token;
  } catch (err) {
    // apelido recusado pela API: a pessoa troca no perfil de torcedor
    if (err instanceof DemoFanTokenError && err.status === 400) {
      const back = new URL('/', request.url);
      back.searchParams.set(FAN_PROFILE_PARAM, '1');
      return noStore(NextResponse.redirect(back));
    }
    console.error('[comunidade] token não emitido', err);
    return noStore(new NextResponse(messages.unavailable, { status: 503 }));
  }

  const handoff = await requestCommunityHandoff(
    token,
    safeAppReturn(request.nextUrl.searchParams.get('return_to')),
  );
  if (!handoff.ok) {
    const status = handoff.reason === 'unavailable' ? 503 : handoff.reason === 'under_min_age' ? 403 : 409;
    return noStore(new NextResponse(messages[handoff.reason], { status }));
  }
  return noStore(NextResponse.redirect(handoff.url));
}
