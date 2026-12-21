/**
 * Papel do processo (`APP_ROLE`): a mesma imagem da demo roda como dois serviços no compose da VPS, para um vazamento
 * no painel não derrubar o site e o portal de quem paga (issue #546).
 *
 * - `site`: o que é público e a demo (explorador de esportes), `/docs`, o exemplo, o embed e o registry dos widgets.
 * - `console`: o portal do cliente (`/client`, com o Builder em `/client/builder`) e o painel de operação (`/settings`),
 *   com as APIs deles.
 * - `all` (padrão, sem a variável): tudo num processo só, como no `next dev` e numa imagem antiga.
 *
 * O proxy responde 404 ao que é do outro papel; o Traefik manda cada caminho para o serviço certo pelo mesmo prefixo
 * (`CONSOLE_PATH_REGEXP`, conferido contra o `compose.yml` no teste). Rotas `comum` abrem nos dois: o login e a API do
 * auth (o Traefik as manda para o site, para o login da demo não depender do console), a versão, o proxy da API (o
 * Builder do console pré-visualiza por ele), a atividade do menu e os arquivos que o healthcheck e o navegador pedem.
 *
 * Puro: serve ao proxy, à partida do servidor, à rota de versão e aos testes.
 */
import { accessPathname } from '@/lib/auth/roles';
import { LEGACY_LOCALES, LOCALES } from '@/lib/i18n/config';

export const APP_ROLES = ['site', 'console', 'all'] as const;
export type AppRole = (typeof APP_ROLES)[number];

/** Dono de um caminho: um dos dois papéis, ou os dois. */
export type RouteOwner = 'site' | 'console' | 'comum';

export interface RoleRoute {
  /** O próprio caminho e tudo abaixo dele (`/client` cobre `/client/builder/new`, não `/clientes`). */
  path: string;
  owner: RouteOwner;
}

/**
 * Cada rota do app e o papel que a serve. Caminho sem entrada é do site (o explorador cresce sem mexer aqui); o teste
 * exige uma entrada para cada pasta de `app/`, então rota nova obriga a decidir. Vale a entrada mais longa.
 */
export const ROLE_ROUTES: readonly RoleRoute[] = [
  // ── console: portal do cliente (plano, chaves, canais, grade e o Builder) e painel de operação (só admin)
  { path: '/client', owner: 'console' },
  { path: '/api/client', owner: 'console' },
  { path: '/settings', owner: 'console' },
  { path: '/api/settings', owner: 'console' },
  // caminhos em português de antes do #630: o Traefik ainda os manda ao console, que responde o 301 para o caminho
  // novo (`lib/legacy-routes.ts`). Sair junto com a tabela de lá, a partir de 15/11/2027.
  { path: '/cliente', owner: 'console' },
  { path: '/api/cliente', owner: 'console' },
  { path: '/ajustes', owner: 'console' },
  { path: '/api/ajustes', owner: 'console' },

  // ── nos dois
  // login por código e a API do Better Auth: mesmo host, o cookie de sessão vale nos dois serviços
  { path: '/login', owner: 'comum' },
  // cadastro em autoatendimento (F2): mesmo host do login; o assistente só fala com o banco por ações do servidor
  { path: '/signup', owner: 'comum' },
  { path: '/api/auth', owner: 'comum' },
  // login das docs (galaxie-sports-docs, #1484): exige a sessão e devolve um passe curto ao site de docs
  { path: '/docs-handoff', owner: 'comum' },
  // logout das docs (#1699): depois do logout do console, fecha a sessão das docs também
  { path: '/docs-logout', owner: 'comum' },
  // App da Comunidade (#1026): exige a sessão e manda o torcedor ao app com um código de uso único
  { path: '/community-handoff', owner: 'comum' },
  // telas do login antigo: redirecionam para o login
  { path: '/definir-senha', owner: 'comum' },
  { path: '/esqueci-senha', owner: 'comum' },
  // versão que o deploy e o smoke conferem em cada contêiner
  { path: '/api/version', owner: 'comum' },
  // 404 sem cache dos arquivos estáticos que não existem (next.config.ts, #2842)
  { path: '/api/missing-file', owner: 'comum' },
  // proxy autenticado da API: explorador, docs, busca e a pré-visualização do Builder
  { path: '/api/galaxie', owner: 'comum' },
  // proxy de leitura do app de smart TV (#710), da página /tv do site
  { path: '/api/tv', owner: 'site' },
  // trilha de navegação do menu (as telas dos dois papéis)
  { path: '/api/activity', owner: 'comum' },
  // token do torcedor da pessoa logada (#1020): o perfil de torcedor fica no menu dos dois papéis
  { path: '/api/fan', owner: 'comum' },
  // healthcheck da imagem (/robots.txt) e ícones da aba
  { path: '/robots.txt', owner: 'comum' },
  { path: '/icon.png', owner: 'comum' },
  { path: '/apple-icon.png', owner: 'comum' },
  { path: '/favicon.ico', owner: 'comum' },
  // arquivos do build: a mesma imagem tem os dos dois papéis
  { path: '/_next', owner: 'comum' },
  { path: '/__nextjs_original-stack-frames', owner: 'comum' },

  // ── site: público, demo, docs, exemplo, embed e registry
  { path: '/', owner: 'site' },
  { path: '/about', owner: 'site' },
  // app de smart TV (#710): público, abre também por smarttv.galaxiesports.com
  { path: '/tv', owner: 'site' },
  { path: '/terms', owner: 'site' },
  { path: '/api-terms', owner: 'site' },
  { path: '/privacy', owner: 'site' },
  // página do responsável legal (#1108) e o proxy dela para a API, sem sessão
  { path: '/guardian', owner: 'site' },
  { path: '/api/guardian', owner: 'site' },
  { path: '/sitemap.xml', owner: 'site' },
  { path: '/example', owner: 'site' },
  { path: '/docs', owner: 'site' },
  { path: '/embed.js', owner: 'site' },
  // versões fixas do embed com SRI (#2185): /embed/v/<versão>/embed.js e /embed/versions.json
  { path: '/embed', owner: 'site' },
  { path: '/e', owner: 'site' },
  { path: '/r', owner: 'site' },
  // página hospedada de um widget, para TV, apps e iframes de parceiros (#696)
  { path: '/w', owner: 'site' },
  { path: '/s', owner: 'site' },
  { path: '/schedule', owner: 'site' },
  { path: '/live', owner: 'site' },
  { path: '/derbies', owner: 'site' },
  { path: '/competitions', owner: 'site' },
  { path: '/sports', owner: 'site' },
  { path: '/events', owner: 'site' },
  { path: '/equestrian', owner: 'site' },
  { path: '/venues', owner: 'site' },
  { path: '/fighters', owner: 'site' },
  { path: '/multisport', owner: 'site' },
  { path: '/countries', owner: 'site' },
  { path: '/people', owner: 'site' },
  { path: '/drivers', owner: 'site' },
  { path: '/teams', owner: 'site' },
  // vídeo recusado no player do jogo
  { path: '/api/related', owner: 'site' },
  // imagem anexada a uma sugestão do app (link assinado que vai na issue)
  { path: '/api/feedback', owner: 'site' },
  // revalidação do cache pelo seguidor do change feed, que só roda no site (o console não tem o cache do explorador)
  { path: '/api/internal', owner: 'site' },
];

const covers = (route: string, path: string) =>
  route === '/' ? path === '/' : path === route || path.startsWith(`${route}/`);

/**
 * O dono de um caminho, decidido pelo caminho normalizado (`accessPathname`: decodificado, sem `..` nem o prefixo de
 * idioma), como o resto do proxy. `null` quando não decodifica.
 */
export function routeOwner(pathname: string): RouteOwner | null {
  const path = accessPathname(pathname);
  if (path === null) return null;
  let best: RoleRoute | undefined;
  for (const route of ROLE_ROUTES) {
    if (covers(route.path, path) && (!best || route.path.length > best.path.length)) best = route;
  }
  return best?.owner ?? 'site';
}

/** Este papel atende o caminho? (`all` atende tudo; num papel só, caminho que não decodifica é 404) */
export function servesPath(role: AppRole, pathname: string): boolean {
  if (role === 'all') return true;
  const owner = routeOwner(pathname);
  return owner === 'comum' || owner === role;
}

/** `APP_ROLE` do ambiente; vazio ou desconhecido é `all` (um processo com tudo, como antes da divisão). */
export function appRole(env: Record<string, string | undefined> = process.env): AppRole {
  const value = env.APP_ROLE?.trim();
  return (APP_ROLES as readonly string[]).includes(value ?? '') ? (value as AppRole) : 'all';
}

/** Nome do serviço no `/api/version` e no `build_info`: o do compose (`site`, `console`) ou `demo` com tudo junto. */
export const serviceName = (role: AppRole) => (role === 'all' ? 'demo' : role);

/** Caminhos do console, como o Traefik os casa (`PathRegexp` do router `gsports-console` no compose.yml). */
export const CONSOLE_PATHS = ROLE_ROUTES.filter((r) => r.owner === 'console')
  .map((r) => r.path)
  .sort();

/**
 * Expressão do Traefik: os caminhos do console, com ou sem o prefixo de idioma (/pt-BR/settings/users), que o proxy
 * aceita e tira ao decidir o dono (ccessPathname).
 * O prefixo antigo (/es-AR, #2207) segue no console para o 301 a /es sair de lá, como o das rotas em português.
 */
const PREFIXES = [...LOCALES, ...Object.keys(LEGACY_LOCALES)];
export const CONSOLE_PATH_REGEXP = `^/((${PREFIXES.join('|')})/)?(${CONSOLE_PATHS.map((p) => p.slice(1)).join('|')})(/|$)`;
