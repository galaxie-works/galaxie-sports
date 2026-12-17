/**
 * App de smart TV (#710): o que o proxy público `/api/tv/*` deixa passar. A TV não tem login: o proxy injeta a chave
 * da demo no servidor, como o `/api/galaxie/*`, mas só para leituras que os widgets da TV fazem e com teto por IP.
 * Ficam de fora busca, explorar, pessoas, chat, stream e tudo que não é leitura pública de jogo, campeonato e canal.
 *
 * Módulo puro: serve à rota e aos testes.
 */
import { clientAddress } from '@/lib/cache/request-guard';

export const TV_PROXY_RESOURCES: ReadonlySet<string> = new Set([
  'broadcasters',
  'competitions',
  'countries',
  'events',
  'platforms',
  'sports',
  'teams',
]);

/** Pedidos por minuto de um mesmo IP (uma TV com 5 widgets na tela fica bem abaixo). */
export const TV_PROXY_REQUESTS_PER_MINUTE = 120;

export function isTvProxyPathAllowed(path: readonly string[]): boolean {
  if (path[0] !== 'v1' || path.length < 2 || path.length > 6) return false;
  if (path.some((p) => p === '' || p === '.' || p === '..' || p.includes('/') || p.includes('\\')))
    return false;
  // vídeos relacionados não passam pela chave da demo (a vitrine lê no servidor)
  if (path[1] === 'events' && path[3] === 'related') return false;
  return TV_PROXY_RESOURCES.has(path[1]!);
}

/**
 * IP de quem pede, para o teto: o mesmo cálculo do resto da demo (`clientAddress`, que só confia no `x-forwarded-for`
 * acrescentado pelos proxies confiáveis); sem endereço, um balde só.
 */
export function clientIp(headers: Headers): string {
  return clientAddress(headers) ?? 'sem-ip';
}
