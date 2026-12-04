/** "Sou eu": a sessão pendente do `/entrar` vira a sessão do app (formulário da página `/entrar/confirmar`). */
import { NextResponse } from 'next/server';

import { GalaxieAppError, galaxie } from '@/lib/galaxie';
import { redirectTo, samePendingTag, signInResponse } from '@/lib/sign-in';
import {
  PENDING_COOKIE,
  isSameOrigin,
  readCookie,
  requestHost,
  safeReturnTo,
  unpackPending,
} from '@/lib/session';

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return new NextResponse(null, { status: 403 });
  const host = requestHost(request.headers);
  const form = await request.formData();
  const returnTo = safeReturnTo(form.get('return_to')?.toString());
  const pending = unpackPending(readCookie(request, PENDING_COOKIE));
  const fail = (path: string) => {
    const res = redirectTo(request, path);
    res.cookies.delete(PENDING_COOKIE);
    return res;
  };
  if (!host || !pending) return fail('/?entrada=invalida');
  // a página mostrou outra Conta (outra aba trocou a sessão pendente): pergunta de novo, com a Conta de agora
  if (!samePendingTag(pending.session, form.get('pending')))
    return redirectTo(request, `/entrar/confirmar?return_to=${encodeURIComponent(returnTo)}`);
  try {
    const profiles = await galaxie().profiles(host, pending.session);
    if (!profiles) return fail('/?entrada=invalida');
    if (!profiles.length) {
      await galaxie()
        .revoke(host, pending.session)
        .catch(() => {});
      return fail('/?entrada=sem-perfil');
    }
    return signInResponse(request, { ...pending, profiles }, returnTo);
  } catch (err) {
    if (err instanceof GalaxieAppError) return redirectTo(request, '/?entrada=indisponivel');
    throw err;
  }
}
