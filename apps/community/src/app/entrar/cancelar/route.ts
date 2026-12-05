/** "Não sou eu": encerra a sessão pendente na API e volta à capa sem trocar a Conta deste navegador. */
import { NextResponse } from 'next/server';

import { galaxie } from '@/lib/galaxie';
import { redirectTo } from '@/lib/sign-in';
import { PENDING_COOKIE, isSameOrigin, readCookie, requestHost, unpackPending } from '@/lib/session';

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return new NextResponse(null, { status: 403 });
  const host = requestHost(request.headers);
  const pending = unpackPending(readCookie(request, PENDING_COOKIE));
  if (host && pending)
    await galaxie()
      .revoke(host, pending.session)
      .catch(() => {});
  const res = redirectTo(request, '/');
  res.cookies.delete(PENDING_COOKIE);
  return res;
}
