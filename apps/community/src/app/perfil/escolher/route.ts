/** Escolha do Perfil (formulário da página `/perfil`): só um Perfil da sessão serve. */
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';

import { galaxie } from '@/lib/galaxie';
import {
  PROFILE_COOKIE,
  PROFILE_LOCALE_COOKIE,
  SESSION_COOKIE,
  cookieOptions,
  hereUrl,
  isProfileId,
  isSameOrigin,
  requestHost,
  safeReturnTo,
} from '@/lib/session';

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return new NextResponse(null, { status: 403 });
  const host = requestHost(request.headers);
  const form = await request.formData();
  const profileId = form.get('profile_id');
  const returnTo = safeReturnTo(form.get('return_to')?.toString());
  const session = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!host || !session) return NextResponse.redirect(hereUrl(request, '/'), 303);
  const profiles = await galaxie().profiles(host, session);
  if (!profiles) return NextResponse.redirect(hereUrl(request, '/'), 303);
  const chosen = isProfileId(profileId) ? profiles.find((p) => p.profile_id === profileId) : undefined;
  if (!chosen)
    return NextResponse.redirect(hereUrl(request, `/perfil?return_to=${encodeURIComponent(returnTo)}`), 303);
  const res = NextResponse.redirect(hereUrl(request, returnTo), 303);
  const expires = new Date(Date.now() + 30 * 24 * 3_600_000);
  res.cookies.set(PROFILE_COOKIE, chosen.profile_id, cookieOptions(expires));
  if (chosen.locale) res.cookies.set(PROFILE_LOCALE_COOKIE, chosen.locale, cookieOptions(expires));
  else res.cookies.delete(PROFILE_LOCALE_COOKIE);
  return res;
}
