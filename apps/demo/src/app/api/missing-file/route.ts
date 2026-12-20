import { connection } from 'next/server';

/**
 * Arquivo estático que não existe (#2842): o `next.config.ts` manda para cá o que não achou em `/_next/static` e nas
 * pastas de imagem que o proxy pula. Sem isto, o pedido cai no `[locale]/[...rest]` (com `_next` no lugar do idioma), e
 * a 404 pré-renderizada sai com `s-maxage` de um ano: na troca de versão, a Cloudflare guardava o 404 de um script novo.
 */
export async function GET() {
  // sem pré-renderizar: a resposta gravada no build voltaria com o cache longo
  await connection();
  return new Response('Not Found', {
    status: 404,
    headers: { 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' },
  });
}
