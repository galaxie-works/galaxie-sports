/**
 * Entrar pelo app: grava a marca curta (`gca_login`) e manda para o login do cliente com a mesma marca no `return_to`,
 * que volta pelo `/entrar` (#1807). Um código de outra Conta não traz a marca deste navegador, então não pula a
 * confirmação, mesmo que alguém de fora tenha feito o navegador abrir este endereço.
 */
import { randomBytes } from 'node:crypto';

import { NextResponse } from 'next/server';

import { GalaxieAppError, galaxie } from '@/lib/galaxie';
import { redirectTo } from '@/lib/sign-in';
import {
  LOGIN_COOKIE,
  LOGIN_TTL_MS,
  cookieOptions,
  loginUrl,
  requestHost,
  safeReturnTo,
  withLoginNonce,
} from '@/lib/session';

export async function GET(request: Request) {
  const host = requestHost(request.headers);
  const returnTo = safeReturnTo(new URL(request.url).searchParams.get('return_to'));
  if (!host) return redirectTo(request, '/');
  try {
    const site = await galaxie().site(host);
    if (!site) return redirectTo(request, '/');
    const nonce = randomBytes(16).toString('hex');
    const res = NextResponse.redirect(loginUrl(site.login_url, withLoginNonce(returnTo, nonce)), 303);
    res.headers.set('cache-control', 'no-store');
    res.cookies.set(LOGIN_COOKIE, nonce, cookieOptions(new Date(Date.now() + LOGIN_TTL_MS)));
    return res;
  } catch (err) {
    if (err instanceof GalaxieAppError) return redirectTo(request, '/?entrada=indisponivel');
    throw err;
  }
}
