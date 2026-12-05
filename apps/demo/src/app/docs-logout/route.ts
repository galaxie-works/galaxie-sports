/**
 * Logout das docs (#1699). O menu do console fecha a sessão do Better Auth e manda para cá; a rota segue para o
 * `/auth/logout` do site de docs, que apaga o cookie das docs e volta ao console. Sem o login das docs configurado
 * (`DOCS_SSO_SECRET`), vai direto ao login. Pública: roda já sem sessão e não lê nem grava nada.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { docsBaseUrl, docsSsoSecret } from '@/lib/docs-sso';

export function GET(request: NextRequest) {
  const target = docsSsoSecret() ? new URL('/auth/logout', docsBaseUrl()) : new URL('/login', request.url);
  const res = NextResponse.redirect(target);
  res.headers.set('cache-control', 'no-store');
  return res;
}
