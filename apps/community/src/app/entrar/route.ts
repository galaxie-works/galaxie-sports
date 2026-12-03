/**
 * Entrada pelo código (`/entrar?code=gch_…&return_to=/…`): o servidor do cliente pediu o código e mandou o torcedor
 * para cá. O código vira a sessão (cookie httpOnly) e o código sai da URL no redirecionamento. Com um Perfil só, ele
 * já fica escolhido; com mais de um, o app pergunta.
 */
import { NextResponse } from 'next/server';

import { GalaxieAppError, galaxie } from '@/lib/galaxie';
import {
  PROFILE_COOKIE,
  SESSION_COOKIE,
  cookieOptions,
  hereUrl,
  requestHost,
  safeReturnTo,
} from '@/lib/session';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const host = requestHost(request.headers);
  const code = url.searchParams.get('code');
  const returnTo = safeReturnTo(url.searchParams.get('return_to'));
  const back = (path: string) => {
    const res = NextResponse.redirect(hereUrl(request, path), 303);
    res.headers.set('cache-control', 'no-store');
    res.headers.set('referrer-policy', 'no-referrer');
    return res;
  };
  if (!host || !code) return back('/?entrada=invalida');
  try {
    const client = galaxie();
    if (!(await client.site(host))) return back('/');
    const redeemed = await client.redeem(host, code);
    if (!redeemed) return back('/?entrada=invalida');
    if (!redeemed.profiles.length) {
      await client.revoke(host, redeemed.session);
      return back('/?entrada=sem-perfil');
    }
    const only = redeemed.profiles.length === 1 ? redeemed.profiles[0]! : null;
    const res = back(only ? returnTo : `/perfil?return_to=${encodeURIComponent(returnTo)}`);
    const expires = new Date(redeemed.expires_at);
    res.cookies.set(SESSION_COOKIE, redeemed.session, cookieOptions(expires));
    if (only) res.cookies.set(PROFILE_COOKIE, only.profile_id, cookieOptions(expires));
    else res.cookies.delete(PROFILE_COOKIE);
    return res;
  } catch (err) {
    if (err instanceof GalaxieAppError) return back('/?entrada=indisponivel');
    throw err;
  }
}
