/**
 * Fim da entrada: a sessão vira o cookie do app. Com um Perfil só, ele já fica escolhido; com mais de um, o app
 * pergunta. Serve ao `/entrar` (com a marca do `/login`) e à confirmação (`/entrar/continuar`).
 */
import { NextResponse } from 'next/server';

import type { AppProfile } from './galaxie';
import {
  LOGIN_COOKIE,
  PENDING_COOKIE,
  PROFILE_COOKIE,
  SESSION_COOKIE,
  cookieOptions,
  hereUrl,
} from './session';

/** Redirecionamento 303 sem cache e sem `Referer` (a URL de entrada trazia o código). */
export function redirectTo(request: Request, path: string): NextResponse {
  const res = NextResponse.redirect(hereUrl(request, path), 303);
  res.headers.set('cache-control', 'no-store');
  res.headers.set('referrer-policy', 'no-referrer');
  return res;
}

export function signInResponse(
  request: Request,
  entry: { session: string; expires: Date; profiles: AppProfile[] },
  returnTo: string,
): NextResponse {
  const only = entry.profiles.length === 1 ? entry.profiles[0]! : null;
  const res = redirectTo(request, only ? returnTo : `/perfil?return_to=${encodeURIComponent(returnTo)}`);
  res.cookies.set(SESSION_COOKIE, entry.session, cookieOptions(entry.expires));
  if (only) res.cookies.set(PROFILE_COOKIE, only.profile_id, cookieOptions(entry.expires));
  else res.cookies.delete(PROFILE_COOKIE);
  res.cookies.delete(LOGIN_COOKIE);
  res.cookies.delete(PENDING_COOKIE);
  return res;
}
