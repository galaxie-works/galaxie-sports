/**
 * Papéis da demo e o que cada um abre. Módulo puro: serve ao proxy, às páginas, às ações e aos testes.
 *
 * - `admin`: a equipe Galaxie (o `staff` do desenho da plataforma, PL17): gerencia usuários e a operação (Ajustes) e
 *   vê o painel do cliente de qualquer tenant.
 * - `support`: a equipe de suporte. Vê tudo o que o admin vê, no painel e em Ajustes; sobre um tenant de cliente só
 *   escreve com motivo (`billing.staff_action`), como o admin. Não gerencia os usuários do console (o plugin admin do
 *   Better Auth só aceita `admin`).
 * - `user`: convidado, só navega na demo.
 * - `client`: operadora cliente, com cargo em um ou mais tenants da API (`api.tenant_member`). Navega na demo e tem o
 *   painel do cliente (`/client`): plano, chaves publicáveis e o Builder de widgets, sempre do tenant em foco.
 */

import { LEGACY_LOCALES, LOCALES } from '@/lib/i18n/config';

export const ROLES = ['admin', 'support', 'user', 'client'] as const;
export type Role = (typeof ROLES)[number];

/** A equipe Galaxie: `admin` e `support`. Passa por cima do `can()` dos tenants e escreve com motivo. */
export const STAFF_ROLES = ['admin', 'support'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const isStaffRole = (value: unknown): value is StaffRole =>
  typeof value === 'string' && (STAFF_ROLES as readonly string[]).includes(value);

export const isRole = (value: unknown): value is Role =>
  typeof value === 'string' && (ROLES as readonly string[]).includes(value);

/** Papel gravado no banco → papel da demo (valor desconhecido ou vazio = convidado). */
export const roleOf = (value: unknown): Role => (isRole(value) ? value : 'user');

/** Área de admin: páginas de ajustes e as rotas de API delas. */
export const ADMIN_PREFIXES = ['/settings', '/api/settings'] as const;

/** Painel do cliente: páginas e rotas de API. */
export const CLIENT_PREFIXES = ['/client', '/api/client'] as const;

export const matchesPrefix = (pathname: string, prefixes: readonly string[]) =>
  prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));

/** Abre a área de admin? (a equipe inteira: admin e support) */
export const canAccessAdmin = (role: unknown) => isStaffRole(role);

/**
 * Vê a Operação (flags, credenciais configuradas, jobs, cota, gasto de IA)? Só o `admin`: a página (`requireAdmin`) e a
 * rota JSON usam esta mesma regra, para a tela e a API não divergirem (#2117).
 */
export const canSeeOperations = (role: unknown) => roleOf(role) === 'admin';

/** Abre o painel do cliente? (a equipe entra para acompanhar um tenant) */
export const canAccessClientPanel = (role: unknown) => isStaffRole(role) || role === 'client';

/** Cliente precisa de tenant; os outros papéis não ficam ligados a nenhum. */
export const needsTenant = (role: Role) => role === 'client';

// o prefixo antigo (`/es-AR`) também sai: o proxy já o redireciona antes, mas o acesso não depende disso
const LOCALE_SEGMENTS = new Set([...LOCALES, ...Object.keys(LEGACY_LOCALES)].map((l) => l.toLowerCase()));

/** Decodifica até estabilizar (codificado duas vezes também conta); `null` se a codificação é inválida. */
function decodeFully(value: string): string | null {
  let current = value;
  for (let i = 0; i < 3; i++) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return null;
    }
    if (decoded === current) break;
    current = decoded;
  }
  return current;
}

/**
 * Caminho como as rotas o enxergam, para decidir o acesso: decodificado segmento a segmento
 * (`/%73ettings` → `/settings`), com `\`, `.`, `..` e barras repetidas resolvidos e sem o prefixo de idioma
 * (`/pt-BR/settings` → `/settings`, o segmento que o proxy acrescenta ao reescrever). Na dúvida, fica mais
 * restrito: decodifica até estabilizar e devolve `null` (nega) quando algum segmento não decodifica, para
 * um `%E0` no fim não esconder o `/%73ettings` do começo.
 */
export function accessPathname(pathname: string): string | null {
  const segments: string[] = [];
  for (const raw of pathname.split(/[/\\]/)) {
    const decoded = decodeFully(raw);
    if (decoded === null) return null;
    for (const segment of decoded.split(/[/\\]/)) {
      if (segment === '' || segment === '.') continue;
      if (segment === '..') segments.pop();
      else segments.push(segment);
    }
  }
  while (segments.length && LOCALE_SEGMENTS.has(segments[0]!.toLowerCase())) segments.shift();
  return `/${segments.join('/')}`;
}

/**
 * O que o proxy faz com um caminho que exige sessão: segue, ou nega (403 na API, volta para a home nas
 * páginas). Prazo de acesso e sessão ficam com o proxy; aqui só o papel. Decide pelo caminho normalizado
 * (`accessPathname`), não pelo texto cru da URL; caminho que não decodifica é negado.
 */
export function routeAccess(pathname: string, role: unknown): 'allow' | 'deny' {
  const path = accessPathname(pathname);
  if (path === null) return 'deny';
  if (matchesPrefix(path, ADMIN_PREFIXES)) return canAccessAdmin(role) ? 'allow' : 'deny';
  if (matchesPrefix(path, CLIENT_PREFIXES)) return canAccessClientPanel(role) ? 'allow' : 'deny';
  return 'allow';
}
