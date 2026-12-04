/**
 * Entrar pelo app: grava a marca curta (`gca_login`) e manda para o login do cliente, que volta pelo `/entrar`. A
 * marca só é gravada quando o pedido nasce no próprio app (ou a pessoa digitou o endereço): um site de fora que abra
 * este endereço não consegue pular a confirmação do `/entrar` (#1807).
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
} from '@/lib/session';

export async function GET(request: Request) {
  const host = requestHost(request.headers);
  const returnTo = safeReturnTo(new URL(request.url).searchParams.get('return_to'));
  if (!host) return redirectTo(request, '/');
  try {
    const site = await galaxie().site(host);
    if (!site) return redirectTo(request, '/');
    const res = NextResponse.redirect(loginUrl(site.login_url, returnTo), 303);
    res.headers.set('cache-control', 'no-store');
    const from = request.headers.get('sec-fetch-site');
    if (from === 'same-origin' || from === 'none')
      res.cookies.set(
        LOGIN_COOKIE,
        randomBytes(16).toString('hex'),
        cookieOptions(new Date(Date.now() + LOGIN_TTL_MS)),
      );
    return res;
  } catch (err) {
    if (err instanceof GalaxieAppError) return redirectTo(request, '/?entrada=indisponivel');
    throw err;
  }
}
