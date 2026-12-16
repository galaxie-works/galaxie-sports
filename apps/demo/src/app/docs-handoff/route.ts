/**
 * Ponte do login para o site de docs (#1484). O proxy só deixa chegar aqui com sessão válida (sem sessão, manda ao
 * `/login?next=/docs-handoff?...` e volta depois do código). A rota assina um passe de 60 s e devolve o usuário ao
 * `/auth/callback` das docs, que abre a sessão delas e segue para o caminho pedido.
 */
import { headers } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { auth, isAccessExpired } from '@/lib/auth/server';
import { docsBaseUrl, docsSsoSecret, safeDocsReturn, signDocsPass } from '@/lib/docs-sso';

export async function GET(request: NextRequest) {
  const secret = docsSsoSecret();
  // i18n-ignore-next-line: aviso de configuração para a operação, não é tela
  if (!secret) return new NextResponse('Docs login is not configured', { status: 503 });

  const session = await auth.api.getSession({ headers: await headers() });
  // o proxy já barra; repetido aqui para nenhum passe sair sem sessão válida
  if (!session || isAccessExpired(session.user)) {
    const login = new URL('/login', request.url);
    login.searchParams.set('next', `${request.nextUrl.pathname}${request.nextUrl.search}`);
    return NextResponse.redirect(login);
  }

  const target = new URL('/auth/callback', docsBaseUrl());
  target.searchParams.set('pass', signDocsPass(session.user, secret));
  target.searchParams.set('return', safeDocsReturn(request.nextUrl.searchParams.get('return')));
  const res = NextResponse.redirect(target);
  res.headers.set('cache-control', 'no-store');
  res.headers.set('referrer-policy', 'no-referrer');
  return res;
}
