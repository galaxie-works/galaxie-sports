/**
 * Cache de borda da API (#1257): o Worker da Cloudflare (`infra/cloudflare/api-edge-cache`) só guarda a resposta
 * que a origem marcou com `x-galaxie-edge-ttl`, e por no máximo esse tempo. A regra de quem recebe a marca mora
 * aqui, numa função pura; o `sendCached` a aplica e um hook do servidor a confere de novo em toda resposta (nenhuma
 * resposta fora da regra sai com a marca, mesmo que uma rota a ponha por engano).
 *
 * Por que um header próprio: a Cloudflare não repassa o `Cloudflare-CDN-Cache-Control` adiante (nem ao Worker,
 * pela documentação) e a Cache API dos Workers só lê `Cache-Control`. O Worker lê esta marca, grava a cópia com o
 * `Cache-Control` da borda e tira a marca antes de responder ao cliente.
 */
export const EDGE_TTL_HEADER = 'x-galaxie-edge-ttl';

/** TTL mínimo do recurso para ir à borda: catálogo, jogos encerrados, tabelas, histórico (≥ 1 h). */
export const EDGE_MIN_RESOURCE_TTL_SEC = 3600;

/**
 * Teto da cópia na borda. Toda cópia guardada é de uma chave (sem chave o Worker não guarda): uma chave revogada,
 * ou um plano que perdeu um módulo, para de receber cópias em no máximo 15 min, mesmo com `s-maxage` de 24 h.
 */
export const EDGE_MAX_TTL_SEC = 15 * 60;

/**
 * Caminhos que nunca vão à borda, mesmo com TTL longo: ao vivo e SSE, o dia de hoje, onde assistir e a grade de
 * canais que o alimenta, e o que é da conta, do torcedor ou de escrita (a agenda e o jogo vão só pelo micro-cache).
 */
const EDGE_EXCLUDED_PATHS: readonly RegExp[] = [
  /(^|\/)stream(\/|$)/,
  /^\/v1\/events\/live(\/|$)/,
  /\/today(\/|$)/,
  /\/presence(\/|$)/,
  /\/where-to-watch(\/|$)/,
  /\/channel-(guide|list)(\/|$)/,
  /^\/v1\/broadcasts(\/|$)/,
  /^\/v1\/platforms(\/|$)/,
  /^\/v1\/(account|fans|chat|moderation|shop)(\/|$)/,
];

/**
 * Exceção aos caminhos excluídos: o feed da sala do chat (#978) é igual para todo leitor do site e foi feito para a
 * borda, com cópia de 2 s (a rota põe a marca; aqui só se libera o caminho). A lista ao vivo (#1832) vai à borda só
 * pelo micro-cache (`EDGE_LIVE_MICRO_SEC`): a regra de TTL ≥ 1 h continua sem valer para ela.
 */
const EDGE_ALLOWED_LIVE_PATHS: readonly RegExp[] = [
  /^\/v1\/chat\/rooms\/[^/]+\/feed$/,
  /^\/v1\/events\/live$/,
];

/**
 * Micro-cache na borda da lista ao vivo (#1832, decisão do Wagner: cache curto na Cloudflare e código otimizado):
 * a Cloudflare segura a mesma resposta por 1 s por chave e variante, e a origem recebe no máximo uma requisição
 * por segundo de cada cópia da borda. Um gol pode aparecer até 1 s depois para quem lê pela borda.
 */
export const EDGE_LIVE_MICRO_SEC = 1;

/**
 * Micro-cache na borda da agenda e do jogo (#2176): `/v1/events`, `/v1/events/:id` e o lance a lance, as
 * escalações e as estatísticas. O recurso tem TTL curto (10 s ao vivo, 5 min na agenda) e por isso não vai à
 * borda pela regra de 1 h; num jogo grande são essas rotas que todo widget consulta. A cópia dura no máximo 5 s e
 * nunca mais que o que resta do TTL da origem, então nada fica mais velho do que a origem já serviria; a cada 5 s
 * a origem recebe no máximo uma requisição de cada cópia da borda. O purge por tag da borda tem fila (5 chamadas
 * por minuto no plano Free), por isso a cópia é curta: um gol aparece em até 5 s a mais para quem lê pela borda.
 */
export const EDGE_EVENT_MICRO_SEC = 5;

/** Caminhos que podem pedir o micro-cache além dos liberados acima (as rotas da agenda e do jogo, #2176). */
const EDGE_MICRO_PATHS: readonly RegExp[] = [
  /^\/v1\/events$/,
  /^\/v1\/events\/[^/]+$/,
  /^\/v1\/events\/[^/]+\/(?:timeline|lineups|stats)$/,
];

export interface EdgeResponse {
  method: string;
  /** Caminho e query da requisição (`request.url`). */
  url: string;
  status: number;
  /** `Cache-Control` que a resposta leva. */
  cacheControl?: string | number | string[] | undefined;
  /** A requisição veio com `Authorization` (token do torcedor): resposta por pessoa, nunca na borda. */
  hasAuthorization?: boolean;
  /** Configuração da rota: torcedor (`fan`), administrativa (`admin`) ou SSE com chave na query (`allowQueryKey`). */
  route?: { fan?: boolean | undefined; admin?: boolean | undefined; allowQueryKey?: boolean | undefined };
}

/**
 * A resposta pode ser guardada na borda? Só GET 200 de `/v1/*`, com `Cache-Control: public` sem `no-store`,
 * `no-cache` nem `private`, sem `Authorization` e fora dos caminhos excluídos. Erros (401, 403, 429, 5xx), 304,
 * `/internal`, admin, espelho e SSE nunca passam.
 */
export function isEdgeEligible(res: EdgeResponse): boolean {
  if (res.method.toUpperCase() !== 'GET' || res.status !== 200 || res.hasAuthorization) return false;
  if (res.route?.fan || res.route?.admin || res.route?.allowQueryKey) return false;
  const path = res.url.split('?')[0] ?? '';
  if (!path.startsWith('/v1/')) return false;
  if (!EDGE_ALLOWED_LIVE_PATHS.some((re) => re.test(path)) && EDGE_EXCLUDED_PATHS.some((re) => re.test(path)))
    return false;
  const cc = [res.cacheControl ?? ''].flat().join(',').toLowerCase();
  const directives = cc.split(',').map((d) => d.trim().split('=')[0]);
  return (
    directives.includes('public') &&
    !directives.includes('no-store') &&
    !directives.includes('no-cache') &&
    !directives.includes('private')
  );
}

/**
 * TTL da cópia na borda (s), ou `undefined` quando a resposta não vai à borda. `resourceTtl` é o TTL com que a
 * entrada foi gravada (o do load: um jogo ao vivo grava 10 s numa rota de 1 h); `remainingTtl`, o que resta dele
 * (o do `Cache-Control`). O que sai nunca passa do que resta nem de `EDGE_MAX_TTL_SEC`. `microSec`: a rota quente
 * pede uma cópia curta mesmo com TTL abaixo de 1 h (micro-cache, #1832), ainda presa às regras de `isEdgeEligible`.
 */
export function edgeTtl(
  res: EdgeResponse & {
    resourceTtl: number | undefined;
    remainingTtl: number;
    microSec?: number | undefined;
  },
): number | undefined {
  if (res.microSec && (res.resourceTtl == null || res.resourceTtl < EDGE_MIN_RESOURCE_TTL_SEC)) {
    // micro-cache (rota quente que pediu): só em caminho liberado; o menor entre o pedido e o que resta do TTL,
    // nunca abaixo de 1 s
    const path = res.url.split('?')[0] ?? '';
    const micro = [...EDGE_ALLOWED_LIVE_PATHS, ...EDGE_MICRO_PATHS].some((re) => re.test(path));
    if (!micro || !isEdgeEligible(res)) return undefined;
    const sec = Math.floor(Math.min(res.microSec, res.remainingTtl, maxEdgeTtl(res.url)));
    return sec >= 1 ? sec : undefined;
  }
  if (res.resourceTtl == null || res.resourceTtl < EDGE_MIN_RESOURCE_TTL_SEC) return undefined;
  if (!isEdgeEligible(res)) return undefined;
  const ttl = Math.floor(Math.min(res.remainingTtl, maxEdgeTtl(res.url)));
  return ttl >= 1 ? ttl : undefined;
}

/**
 * Guarda de toda resposta (hook `onSend` do servidor): o valor da marca que pode sair, ou `undefined` para tirá-la.
 * Fora da regra, sem número válido ou acima do teto, a marca sai da resposta (o teto é aplicado, não confiado).
 */
export function guardEdgeTtl(
  res: EdgeResponse & { value: string | number | string[] | undefined },
): number | undefined {
  if (res.value === undefined || !isEdgeEligible(res)) return undefined;
  const raw = Array.isArray(res.value) ? res.value[0] : res.value;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) return undefined;
  return Math.min(n, maxEdgeTtl(res.url));
}

/** Teto da cópia para o caminho: a lista ao vivo nunca passa do micro-cache, ponha a rota o que pôr. */
function maxEdgeTtl(url: string): number {
  return /^\/v1\/events\/live$/.test(url.split('?')[0] ?? '') ? EDGE_LIVE_MICRO_SEC : EDGE_MAX_TTL_SEC;
}
