/** Sair: encerra a sessão na API e apaga os cookies deste host. */
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';

import { galaxie } from '@/lib/galaxie';
import {
  PROFILE_COOKIE,
  PROFILE_LOCALE_COOKIE,
  SESSION_COOKIE,
  hereUrl,
  isSameOrigin,
  requestHost,
} from '@/lib/session';

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return new NextResponse(null, { status: 403 });
  const host = requestHost(request.headers);
  const session = (await cookies()).get(SESSION_COOKIE)?.value;
  if (host && session)
    await galaxie()
      .revoke(host, session)
      .catch(() => {});
  const res = NextResponse.redirect(hereUrl(request, '/'), 303);
  res.cookies.delete(SESSION_COOKIE);
  res.cookies.delete(PROFILE_COOKIE);
  res.cookies.delete(PROFILE_LOCALE_COOKIE);
  return res;
}
