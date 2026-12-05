/** Troca de idioma (formulário do rodapé): grava o cookie e volta para a página. */
import { NextResponse } from 'next/server';

import { LOCALE_COOKIE, isLocale } from '@/lib/i18n';
import { hereUrl, isSameOrigin, safeReturnTo } from '@/lib/session';

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return new NextResponse(null, { status: 403 });
  const form = await request.formData();
  const locale = form.get('locale');
  const res = NextResponse.redirect(hereUrl(request, safeReturnTo(form.get('return_to')?.toString())), 303);
  if (isLocale(locale))
    res.cookies.set(LOCALE_COOKIE, locale, { path: '/', sameSite: 'lax', maxAge: 365 * 24 * 3600 });
  return res;
}
