/**
 * Token `gft_` do Perfil escolhido, para os widgets na página (mesma origem). A sessão e o Perfil vêm dos cookies
 * httpOnly; sessão vencida ou Perfil que saiu: 401, e o app manda entrar de novo.
 */
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';

import { GalaxieAppError, galaxie } from '@/lib/galaxie';
import { PROFILE_COOKIE, SESSION_COOKIE, isProfileId, isSameOrigin, requestHost } from '@/lib/session';

const noStore = { 'cache-control': 'no-store' };

export async function GET(request: Request) {
  if (!isSameOrigin(request))
    return NextResponse.json({ error: 'forbidden' }, { status: 403, headers: noStore });
  const host = requestHost(request.headers);
  const jar = await cookies();
  const session = jar.get(SESSION_COOKIE)?.value;
  const profileId = jar.get(PROFILE_COOKIE)?.value;
  if (!host || !session || !isProfileId(profileId))
    return NextResponse.json({ error: 'signed_out' }, { status: 401, headers: noStore });
  try {
    const issued = await galaxie().token(host, session, profileId);
    if (!issued) return NextResponse.json({ error: 'signed_out' }, { status: 401, headers: noStore });
    return NextResponse.json({ token: issued.token, expires_at: issued.expires_at }, { headers: noStore });
  } catch (err) {
    if (err instanceof GalaxieAppError)
      return NextResponse.json({ error: 'unavailable' }, { status: 503, headers: noStore });
    throw err;
  }
}
