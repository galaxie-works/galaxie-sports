/**
 * Sessão do torcedor no app: o segredo da sessão (`gcs_…`) e o Perfil escolhido ficam em cookies httpOnly do próprio
 * host. Cada cliente tem o seu host, então a sessão de um nunca chega ao outro.
 */
export const SESSION_COOKIE = 'gca_session';
export const PROFILE_COOKIE = 'gca_profile';
/** Idioma do Perfil escolhido (#2092): o app abre nele quando a pessoa não escolheu outro no rodapé. */
export const PROFILE_LOCALE_COOKIE = 'gca_profile_locale';
/**
 * Marca curta de "esta pessoa pediu para entrar por aqui" (`/login`, #1807). O mesmo valor vai no `return_to` que o
 * cliente devolve ao `/entrar`; só entra direto quem tem o cookie e o código com o mesmo valor.
 */
export const LOGIN_COOKIE = 'gca_login';
/** Sessão de um código que chegou sem a marca: fica aqui até a pessoa confirmar que a conta é a dela. */
export const PENDING_COOKIE = 'gca_pending';
export const LOGIN_TTL_MS = 10 * 60_000;
export const PENDING_TTL_MS = 5 * 60_000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isProfileId = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);

export function cookieOptions(expires?: Date) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    ...(expires ? { expires } : {}),
  };
}

/** Caminho do próprio app para voltar depois da entrada; qualquer outra coisa (outro site, `//x`, `\x`) vira `/`. */
export function safeReturnTo(value: string | null | undefined): string {
  if (!value || value.length > 500) return '/';
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/';
  try {
    const u = new URL(value, 'https://app.invalid');
    if (u.host !== 'app.invalid') return '/';
    const path = `${u.pathname}${u.search}${u.hash}`;
    // `/.//x` e `/a/..//x` viram `//x` depois de normalizados: confere de novo o resultado
    return path.startsWith('//') || path.includes('\\') ? '/' : path;
  } catch {
    return '/';
  }
}

/** Entrada pelo próprio app: o `/login` grava a marca e manda para o login do cliente. */
export function appLoginPath(returnTo: string): string {
  return `/login?return_to=${encodeURIComponent(safeReturnTo(returnTo))}`;
}

const NONCE_PARAM = 'gca_login';

/** `return_to` com a marca do `/login` (o cliente devolve o `return_to` sem mexer). */
export function withLoginNonce(returnTo: string, nonce: string): string {
  const u = new URL(safeReturnTo(returnTo), 'https://app.invalid');
  u.searchParams.set(NONCE_PARAM, nonce);
  const path = `${u.pathname}${u.search}${u.hash}`;
  return path.length <= 500 ? path : `/?${NONCE_PARAM}=${encodeURIComponent(nonce)}`;
}

/** Tira a marca do `return_to` que voltou do cliente: o caminho limpo e a marca (ou null). */
export function takeLoginNonce(returnTo: string): { path: string; nonce: string | null } {
  const u = new URL(safeReturnTo(returnTo), 'https://app.invalid');
  const nonce = u.searchParams.get(NONCE_PARAM);
  u.searchParams.delete(NONCE_PARAM);
  return { path: safeReturnTo(`${u.pathname}${u.search}${u.hash}`), nonce };
}

/** Um cookie do pedido (rotas recebem o `Request` cru). */
export function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** A sessão pendente guarda o vencimento junto: `<epoch ms>.<segredo>`. */
export function packPending(session: string, expiresAt: string): string {
  return `${Date.parse(expiresAt)}.${session}`;
}

export function unpackPending(value: string | null): { session: string; expires: Date } | null {
  const m = value?.match(/^(\d{10,16})\.(.+)$/);
  if (!m) return null;
  return { session: m[2]!, expires: new Date(Number(m[1])) };
}

/** A página de login do cliente, com o caminho para voltar. */
export function loginUrl(clientLogin: string, returnTo: string): string {
  const u = new URL(clientLogin);
  u.searchParams.set('return_to', safeReturnTo(returnTo));
  return u.toString();
}

/** Host do pedido, minúsculo e sem porta (atrás do Traefik, o `Host` chega como o navegador mandou). */
export function requestHost(headers: { get(name: string): string | null }): string | null {
  const raw = headers.get('x-forwarded-host') ?? headers.get('host');
  if (!raw) return null;
  const host = raw.split(',')[0]!.trim().toLowerCase().replace(/:\d+$/, '');
  return /^[a-z0-9.-]{1,253}$/.test(host) ? host : null;
}

/** Pedido de outra página (CSRF): o navegador marca `Sec-Fetch-Site`; sem ele, confere o `Origin`. */
export function isSameOrigin(request: Request): boolean {
  const site = request.headers.get('sec-fetch-site');
  if (site) return site === 'same-origin';
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    return new URL(origin).hostname === requestHost(request.headers);
  } catch {
    return false;
  }
}

/**
 * URL absoluta no host do pedido (atrás do proxy, `request.url` traz o host interno). Fora do `localhost`, sempre
 * https, a não ser que o proxy diga o contrário.
 */
export function hereUrl(request: Request, path: string): URL {
  // o host sem porta resolve o cliente; o redirecionamento mantém a porta (`<slug>.localhost:3100` no dev)
  const raw = (request.headers.get('x-forwarded-host') ?? request.headers.get('host'))?.split(',')[0]?.trim();
  const port = raw?.match(/:(\d{1,5})$/)?.[1];
  const name = requestHost(request.headers);
  const host = name ? (port ? `${name}:${port}` : name) : new URL(request.url).host;
  const forwarded = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const local = /^(localhost|127\.0\.0\.1)$|\.localhost$/.test(host.replace(/:\d+$/, ''));
  const proto = forwarded === 'http' || (!forwarded && local) ? 'http' : 'https';
  return new URL(path, `${proto}://${host}`);
}
