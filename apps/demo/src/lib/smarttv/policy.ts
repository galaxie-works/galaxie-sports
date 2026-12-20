/**
 * App de smart TV (#710): o que o proxy público `/api/tv/*` deixa passar. A TV não tem login: o proxy injeta a chave
 * da demo no servidor, como o `/api/galaxie/*`, mas só para as rotas exatas que os widgets das telas da TV leem, com
 * teto por IP, teto do proxy inteiro e um cache curto, para a TV não gastar o limite e a cota do tenant que o site usa.
 *
 * Módulo puro: serve à rota e aos testes.
 */
import { isIP } from 'node:net';

import { clientAddress } from '@/lib/cache/request-guard';

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const EVENT_PARTS = new Set([
  'timeline',
  'stats',
  'lineups',
  'where-to-watch',
  'h2h',
  'context',
  'predictions',
  'sidelined',
  'related',
]);

const SEASON_PARTS = new Set(['standings', 'leaders', 'bracket']);

/**
 * Rotas liberadas, pelo formato exato: as que as telas da TV e os widgets delas leem. Rota nova entra aqui.
 */
export function isTvProxyPathAllowed(path: readonly string[]): boolean {
  if (path[0] !== 'v1') return false;
  const [, resource, id, part, season, last] = path;
  if (resource === 'events') {
    if (path.length === 2) return true;
    if (path.length === 3) return id === 'live' || ID.test(id!);
    return path.length === 4 && ID.test(id!) && EVENT_PARTS.has(part!);
  }
  if (resource === 'navigation' || (resource === 'competitions' && !id)) return path.length === 2;
  if (resource === 'countries') return path.length === 4 && ID.test(id!) && part === 'competitions';
  if (resource === 'competitions' && id && ID.test(id)) {
    if (path.length === 4) return part === 'context' || part === 'champions';
    return path.length === 6 && part === 'seasons' && ID.test(season!) && SEASON_PARTS.has(last!);
  }
  return false;
}

/**
 * Vídeos relacionados: o módulo está fechado para clientes da API (termos do YouTube, docs/12 §2) e só alimenta as telas
 * do próprio site. O proxy da TV é público, então a rota só responde a pedidos feitos por páginas daqui.
 */
export function isTvOwnPagesOnly(path: readonly string[]): boolean {
  return path[1] === 'events' && path[3] === 'related';
}

/**
 * Sinal de visualização dos widgets (`/v1/widgets/views`, #1138): o proxy responde 204 sem repassar. Pela API ele
 * contaria as TVs na faixa de capacidade do tenant da demo, todas no mesmo balde de 6 por minuto (o IP que a API vê é o
 * do proxy), e sem resposta o navegador registra um 404 a cada carga.
 */
export function isTvViewSignal(path: readonly string[]): boolean {
  return path.length === 3 && path[0] === 'v1' && path[1] === 'widgets' && path[2] === 'views';
}

/** Pedidos por minuto de um mesmo IP (uma TV com 5 widgets na tela fica bem abaixo). */
export const TV_PROXY_REQUESTS_PER_MINUTE = 120;
/** Pedidos por minuto do proxy inteiro, somando todas as TVs, que chegam à API (o cache não conta). */
export const TV_PROXY_GLOBAL_PER_MINUTE = 600;
/** Quanto tempo a mesma leitura serve todas as TVs sem ir à API. */
export const TV_PROXY_CACHE_MS = 20_000;

/**
 * IP de quem pede, para o teto: o mesmo cálculo do resto da demo (`clientAddress`, que só confia no `x-forwarded-for`
 * acrescentado pelos proxies confiáveis). IPv6 conta pelo /64 (um aparelho recebe a faixa inteira); sem endereço, um
 * balde só.
 */
export function clientIp(headers: Headers): string {
  const ip = clientAddress(headers);
  if (!ip) return 'sem-ip';
  if (isIP(ip) !== 6) return ip;
  return ipv6Prefix64(ip);
}

export function ipv6Prefix64(ip: string): string {
  const [head = '', tail = ''] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const full = ip.includes('::')
    ? [...left, ...Array(8 - left.length - right.length).fill('0'), ...right]
    : left;
  return `${full
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}

/**
 * Teto por chave numa janela de um minuto, com no máximo `maxKeys` chaves na memória: passou disso, as janelas
 * vencidas saem e, se ainda faltar espaço, a chave nova é recusada (protege o processo de uma rajada de IPs).
 */
export function createBoundedLimiter(max: number, maxKeys = 10_000, windowMs = 60_000) {
  const windows = new Map<string, { start: number; count: number }>();
  let lastSweep = 0;
  return function take(key: string, now = Date.now()): number {
    const current = windows.get(key);
    if (current && now - current.start < windowMs) {
      current.count += 1;
      return current.count <= max ? 0 : Math.max(1, Math.ceil((current.start + windowMs - now) / 1000));
    }
    if (windows.size >= maxKeys && now - lastSweep >= 1_000) {
      lastSweep = now;
      for (const [k, w] of windows) if (now - w.start >= windowMs) windows.delete(k);
    }
    if (!current && windows.size >= maxKeys) return Math.max(1, Math.ceil(windowMs / 1000));
    windows.set(key, { start: now, count: 1 });
    return 0;
  };
}

/** Cache curto das respostas 200, por URL, com teto de itens (o mais antigo sai). */
export function createMicroCache<T>(ttlMs: number, maxItems = 500) {
  const items = new Map<string, { at: number; value: T }>();
  return {
    get(key: string, now = Date.now()): T | undefined {
      const hit = items.get(key);
      if (!hit) return undefined;
      if (now - hit.at >= ttlMs) {
        items.delete(key);
        return undefined;
      }
      return hit.value;
    },
    set(key: string, value: T, now = Date.now()) {
      items.delete(key);
      if (items.size >= maxItems) items.delete(items.keys().next().value!);
      items.set(key, { at: now, value });
    },
  };
}
