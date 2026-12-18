/**
 * O que abre sem sessão. Puro: serve ao proxy, ao robots.txt, ao sitemap e aos testes.
 *
 * Fora daqui, tudo exige login. A raiz (`/`) é um caso à parte: sem sessão, o proxy mostra a
 * apresentação no lugar de redirecionar, para que robôs e filtros web encontrem conteúdo no domínio.
 */

import { EXAMPLE_PAGES } from './example/pages';

/** Páginas públicas com conteúdo (entram no sitemap). A primeira é a apresentação. */
export const PUBLIC_PAGES = ['/about', '/terms', '/api-terms', '/privacy'] as const;

/** Página que a raiz mostra para quem não tem sessão. */
export const LANDING_PAGE = PUBLIC_PAGES[0];

/**
 * Arquivos abertos: os dos robôs (buscadores e filtros web) e os ícones da aba e da tela inicial
 * (`app/icon.png`, `app/apple-icon.png`; o `favicon.ico` já fica fora do proxy pelo matcher).
 */
export const PUBLIC_FILES = ['/robots.txt', '/sitemap.xml', '/icon.png', '/apple-icon.png'] as const;

/** A versão no ar, que o deploy e o smoke conferem (só o hash da imagem e a versão do Node). */
const VERSION_ROUTE = '/api/version';

/**
 * Página do responsável legal (#1108): o link de uso único do e-mail abre sem sessão; o segredo vai no fragmento e a
 * página fala com a API pelas rotas de `/api/guardian`. Fora do sitemap (não está em `PUBLIC_PAGES`).
 */
export const GUARDIAN_PAGE = '/guardian';
const GUARDIAN_API = '/api/guardian';

/** Saída das docs depois do logout do console (#1699): roda já sem sessão; só o caminho exato. */
export const DOCS_LOGOUT_ROUTE = '/docs-logout';

/**
 * Login, o cadastro em autoatendimento (`/signup`, com o assistente em `/signup/organization`, que exige sessão por
 * conta própria) e a API do próprio auth: públicos com tudo o que vem abaixo deles.
 */
const PUBLIC_PREFIXES = ['/login', '/signup', '/api/auth', GUARDIAN_PAGE, GUARDIAN_API];

/**
 * App de smart TV (#710): a página `/tv` (fora do sitemap: é `noindex`) e o proxy de leitura dela, sem sessão e com
 * teto por IP. A página só no endereço exato; o proxy com tudo abaixo dele.
 */
export const SMARTTV_PAGE = '/tv';
export const SMARTTV_API = '/api/tv';

/**
 * Exemplo público (cópia gravada das páginas do app, sem a API): só as quatro páginas e as imagens
 * dele. Outro endereço em /example cai na regra geral (login).
 */
const EXAMPLE_PATHS = EXAMPLE_PAGES.map((p) => `/example/${p}`);
const EXAMPLE_IMAGES = '/example/img/';

/**
 * Registry dos widgets do Builder (`/r/<id>.json`): o CLI do shadcn baixa sem sessão. Só o formato exato
 * (um segmento terminado em `.json`); o conteúdo não tem segredo (ver `app/r/[id]/route.ts`).
 */
const REGISTRY_ITEM = /^\/r\/[^/]+\.json$/;

/**
 * Embed HTML dos widgets: o script (`/embed.js`) e a configuração pública de cada widget (`/e/<id>.json`),
 * lidos pela página do portal, sem sessão (ver `app/embed.js/route.ts` e `app/e/[id]/route.ts`).
 */
const EMBED_SCRIPT = '/embed.js';
/** Versão fixa do script e a lista com o hash SRI de cada versão (#2185, `app/embed/`). */
const EMBED_PINNED = /^\/embed\/v\/[0-9a-f]{12}\/embed\.js$/;
const EMBED_VERSIONS = '/embed/versions.json';
const EMBED_CONFIG = /^\/e\/[^/]+\.json$/;
/** Página hospedada de um widget (`/w/<id>`, #696): abre em WebView e iframe de parceiros, sem sessão. */
const HOSTED_WIDGET = /^\/w\/[^/]+$/;
/** Versão publicada de uma Screen (`/s/<id>.json`), lida pelo `<galaxie-screen>` do portal (ver `app/s/[id]/route.ts`). */
const SCREEN_CONFIG = /^\/s\/[^/]+\.json$/;

/**
 * Imagem anexada a uma sugestão do app (`app/api/feedback/attachment/[...key]/route.ts`): o GitHub a busca sem sessão para
 * mostrar na issue; a rota só entrega com o link assinado (lib/feedback/signing.ts).
 */
const FEEDBACK_ATTACHMENT = /^\/api\/feedback\/attachment\/\d{4}-\d{2}\/[0-9a-f-]{36}\.(png|jpg)$/;

const includes = (list: readonly string[], pathname: string) => list.includes(pathname);

/** O caminho abre sem sessão? (as páginas públicas só no endereço exato: `/about/x` exige login) */
export function isPublicPath(pathname: string): boolean {
  return (
    pathname === VERSION_ROUTE ||
    pathname === DOCS_LOGOUT_ROUTE ||
    PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`)) ||
    pathname === SMARTTV_PAGE ||
    pathname.startsWith(`${SMARTTV_API}/`) ||
    includes(PUBLIC_PAGES, pathname) ||
    includes(PUBLIC_FILES, pathname) ||
    includes(EXAMPLE_PATHS, pathname) ||
    pathname.startsWith(EXAMPLE_IMAGES) ||
    REGISTRY_ITEM.test(pathname) ||
    pathname === EMBED_SCRIPT ||
    pathname === EMBED_VERSIONS ||
    EMBED_PINNED.test(pathname) ||
    EMBED_CONFIG.test(pathname) ||
    HOSTED_WIDGET.test(pathname) ||
    SCREEN_CONFIG.test(pathname) ||
    FEEDBACK_ATTACHMENT.test(pathname)
  );
}
