/**
 * Entrada pelo código (`/entrar?code=gch_…&return_to=/…`): o servidor do cliente pediu o código e mandou o torcedor
 * para cá, e o código sai da URL no redirecionamento.
 *
 * Só entra direto quem saiu do próprio app pelo `/login`: o cookie `gca_login` e a marca no `return_to` têm de ser
 * iguais (#1807). Sem isso (entrada iniciada no site do cliente, ou um link de outra pessoa), a sessão fica pendente
 * e o app pergunta "entrar como X?" antes de trocar a Conta deste navegador. A marca vale uma tentativa só.
 */
import { timingSafeEqual } from 'node:crypto';

import type { NextResponse } from 'next/server';

import { GalaxieAppError, galaxie } from '@/lib/galaxie';
import { redirectTo, signInResponse } from '@/lib/sign-in';
import {
  LOGIN_COOKIE,
  PENDING_COOKIE,
  PENDING_TTL_MS,
  cookieOptions,
  packPending,
  readCookie,
  requestHost,
  safeReturnTo,
  takeLoginNonce,
  unpackPending,
} from '@/lib/session';

const sameNonce = (a: string | null, b: string | null) =>
  !!a && !!b && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function GET(request: Request) {
  const res = await enter(request);
  res.cookies.delete(LOGIN_COOKIE);
  return res;
}

async function enter(request: Request): Promise<NextResponse> {
  const url = new URL(request.url);
  const host = requestHost(request.headers);
  const code = url.searchParams.get('code');
  const { path: returnTo, nonce } = takeLoginNonce(safeReturnTo(url.searchParams.get('return_to')));
  if (!host || !code) return redirectTo(request, '/?entrada=invalida');
  try {
    const client = galaxie();
    if (!(await client.site(host))) return redirectTo(request, '/');
    const redeemed = await client.redeem(host, code);
    if (!redeemed) return redirectTo(request, '/?entrada=invalida');
    if (!redeemed.profiles.length) {
      await client.revoke(host, redeemed.session);
      return redirectTo(request, '/?entrada=sem-perfil');
    }
    // uma confirmação anterior que ficou pela metade perde a vez
    const previous = unpackPending(readCookie(request, PENDING_COOKIE));
    if (previous && previous.session !== redeemed.session)
      await client.revoke(host, previous.session).catch(() => {});
    if (sameNonce(readCookie(request, LOGIN_COOKIE), nonce))
      return signInResponse(
        request,
        { session: redeemed.session, expires: new Date(redeemed.expires_at), profiles: redeemed.profiles },
        returnTo,
      );
    const res = redirectTo(request, `/entrar/confirmar?return_to=${encodeURIComponent(returnTo)}`);
    res.cookies.set(
      PENDING_COOKIE,
      packPending(redeemed.session, redeemed.expires_at),
      cookieOptions(new Date(Date.now() + PENDING_TTL_MS)),
    );
    return res;
  } catch (err) {
    if (err instanceof GalaxieAppError) return redirectTo(request, '/?entrada=indisponivel');
    throw err;
  }
}
