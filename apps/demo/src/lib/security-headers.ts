/**
 * Cabeçalhos de segurança de todas as respostas da demo (`headers()` do next.config.ts).
 *
 * Valem já: só a própria demo põe a demo num iframe (`frame-ancestors 'self'` e `X-Frame-Options`,
 * contra clickjacking no painel de Ajustes; a apresentação abre o exemplo num iframe da mesma origem),
 * `nosniff`, `Referrer-Policy` e, em produção, HSTS.
 *
 * Em produção a CSP completa vai como `Content-Security-Policy` (bloqueia de verdade, não só avisa): as
 * origens abaixo saíram do código (player do YouTube sem cookies, imagens de escudos, bandeiras e fotos por
 * https, fontes do next/font servidas pela própria demo, Lottie "light" sem eval, shiki no motor de regex em
 * JS, sem WebAssembly). Origem nova (imagem de outro host, script de terceiro) precisa entrar aqui antes do
 * deploy, senão some da página. Em dev vai só o `frame-ancestors`.
 * Os scripts inline do Next e do next-themes exigem `'unsafe-inline'` sem nonce, e nonce obrigaria toda
 * página a renderizar por requisição (perde o cache das páginas).
 *
 * Módulo puro (sem imports): o next.config.ts importa pelo caminho relativo.
 */

export interface SecurityHeadersOptions {
  /** Produção: HSTS e a CSP completa (em dev o Next precisa de eval e do websocket do HMR). */
  production: boolean;
}

/** CSP completa da demo (produção; ver o comentário do módulo). */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  // IFrame Player API do YouTube (carregada ao abrir o player) e o script que ela puxa; o beacon do Cloudflare Web
  // Analytics, que a borda injeta no HTML (#2366, liberado pelo Wagner em 10/12)
  "script-src 'self' 'unsafe-inline' https://www.youtube.com https://s.ytimg.com https://static.cloudflareinsights.com",
  "style-src 'self' 'unsafe-inline'",
  // escudos, bandeiras, fotos e miniaturas vêm de URLs da API (CDN de assets, YouTube, Commons)
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  // o navegador só fala com a própria demo (a API passa pelo proxy /api/galaxie, inclusive o SSE) e com o coletor do
  // Cloudflare Web Analytics (#2366)
  "connect-src 'self' https://cloudflareinsights.com",
  "frame-src 'self' https://www.youtube-nocookie.com https://www.youtube.com",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join('; ');

/**
 * Página hospedada dos widgets (`/w/<id>`, #696): abre em WebView e em iframe de parceiros de qualquer origem, então
 * sem `X-Frame-Options` e sem `frame-ancestors` (o `*` só casa http/https e bloquearia `file://`, `capacitor://` e as
 * origens `null` de WebViews que carregam HTML local). O widget chama a API direto do navegador (a chave publicável confere
 * a origem), por isso o `connect-src` aceita https. Só o embed e o script inline das ações rodam nela.
 */
export const HOSTED_PAGE_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https:",
  'frame-src https://www.youtube-nocookie.com https://www.youtube.com',
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

export function hostedPageHeaders({ production }: SecurityHeadersOptions): { key: string; value: string }[] {
  return [
    // em dev, sem CSP (o Next precisa de eval e do websocket do HMR)
    ...(production ? [{ key: 'Content-Security-Policy', value: HOSTED_PAGE_CSP }] : []),
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'no-referrer' },
    ...(production ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000' }] : []),
  ];
}

/** Caminhos com os cabeçalhos da página hospedada; o resto do app leva `securityHeaders`. */
export const HOSTED_PAGE_SOURCE = '/w/:path*';
export const APP_PAGES_SOURCE = '/:path((?!w/).*)';

/**
 * Páginas HTML: tudo menos `/api`, `/_next`, arquivo com extensão e as rotas que têm cache próprio (`/e`, `/r`, `/s`, `/w`).
 *
 * A página pré-renderizada sai do Next com `s-maxage` de um ano (#2293). Hoje a Cloudflare não guarda HTML, mas bastaria uma
 * regra de cache para ela ficar parada na versão velha e abrir sem passar pela conferência do login, que é do `proxy.ts`.
 * O valor é o mesmo que o Next manda nas páginas geradas por pedido: o cabeçalho do `headers()` vale sobre o dele, e um mais
 * fraco tiraria o `no-store` das páginas de quem está logado. O servidor segue usando a página pronta.
 */
export const HTML_PAGES_SOURCE = '/:path((?!(?:api|_next|[ersw])/|.*\\..*).*)';
export const HTML_PAGES_CACHE = {
  key: 'Cache-Control',
  value: 'private, no-cache, no-store, max-age=0, must-revalidate',
};

export function securityHeaders({ production }: SecurityHeadersOptions): { key: string; value: string }[] {
  return [
    // produção: a CSP completa (inclui o frame-ancestors); dev: só o frame-ancestors
    {
      key: 'Content-Security-Policy',
      value: production ? CONTENT_SECURITY_POLICY : "frame-ancestors 'self'",
    },
    { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    ...(production
      ? [
          // sem includeSubDomains nem preload: vale só para o domínio da demo
          { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
        ]
      : []),
  ];
}
