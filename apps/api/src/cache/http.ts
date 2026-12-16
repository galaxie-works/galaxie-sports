import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { brotliCompress, constants as zlibConstants, gzip } from 'node:zlib';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { EDGE_TTL_HEADER, edgeTtl } from './edge.js';
import { cacheControl } from './policy.js';
import type { CachedResponse, ResponseCache } from './store.js';
import { ProblemError } from '../errors.js';
import { validatedInput } from '../util.js';
import { coverageVary } from '../data-coverage/scope.js';

export interface Loaded {
  body: unknown;
  /** Tags para purge (ex.: `competition:<id>`, `competition`). */
  tags: string[];
  headers?: Record<string, string>;
  /** Sobrescreve o TTL da rota (s). */
  ttl?: number;
  /** false = não guardar no cache do Valkey (ainda recebe ETag). */
  store?: boolean;
  /** Corpo já serializado (string) com este Content-Type, em vez de JSON. */
  contentType?: string;
  /** Metadados internos guardados com a resposta (não enviados). */
  meta?: Record<string, string>;
}

export interface CachedRouteOptions {
  ttl: number;
  /** Partes que variam a resposta além de rota e query (locale resolvido, fuso...). */
  vary?: string[];
  load: () => Promise<Loaded>;
  /** Validação por requisição sobre os metadados (roda também no HIT; ex.: esporte fora do plano). */
  check?: (meta: Record<string, string>) => void;
  /**
   * Rotas quentes (placar ao vivo, agenda do dia, tabela): segundos que a entrada fica no Valkey depois do TTL.
   * Vencido o TTL, só uma requisição deste processo recalcula; as que chegam enquanto isso recebem o valor
   * anterior (`x-galaxie-cache: STALE`, `no-cache`). Sem entrada nenhuma, as requisições simultâneas esperam o
   * mesmo load (singleflight). Purge (mudança) também vence a entrada: a primeira requisição depois dele recalcula
   * e espera; as que chegam durante esse recálculo levam a anterior como STALE (#1831). Se o recálculo falhar, a
   * anterior também sai como STALE. Rota sem `staleSec`: entrada purgada é tratada como ausente.
   * Só para rotas cujo load não varia além da chave do cache (o resultado é dividido entre as requisições).
   */
  staleSec?: number;
  /**
   * Micro-cache na borda (#1832): segundos que a Cloudflare pode segurar a resposta mesmo com TTL abaixo de 1 h.
   * O caminho precisa estar liberado em `EDGE_ALLOWED_LIVE_PATHS` ou `EDGE_MICRO_PATHS` (edge.ts); resposta STALE
   * (`no-cache`) nunca vai.
   */
  edgeMicroSec?: number;
}

/** Resultado de um load: a entrada e o TTL anunciado (0 quando a gravação foi recusada por um purge). */
interface Computed {
  entry: CachedResponse;
  ttl: number;
  /** A gravação foi recusada: uma tag da resposta foi purgada durante o load (a resposta pode ser anterior). */
  refused?: boolean;
}

/**
 * Loads em andamento neste processo, por chave do cache (singleflight das rotas com `staleSec`). A API roda
 * numa instância só; com várias, cada uma recalcularia uma vez por vencimento, o que ainda é limitado.
 */
const inflight = new Map<string, Promise<Computed>>();

type CacheResult = 'hit' | 'miss' | 'stale' | 'coalesced';

function countResult(request: FastifyRequest, result: CacheResult): void {
  request.server.metrics?.cacheResults.inc({ result });
}

/**
 * `Vary` das respostas cacheadas. A resposta depende do tenant (plano, operadora, lista de canais), e o tenant
 * vem da chave secreta ou, nos widgets, da chave publicável: as duas entram, para um cache compartilhado
 * (CDN) nunca servir a resposta de um tenant a outro. A publicável é a mesma para todos os torcedores do
 * widget de uma operadora, então a CDN ainda guarda uma cópia por operadora (por isso não `private`).
 */
export const CACHE_VARY = 'Accept-Language, x-galaxie-key, x-galaxie-publishable-key, Accept-Encoding';

/** Corpo abaixo disto vai sem compressão (o ganho não paga o header e o trabalho). */
export const COMPRESS_MIN_BYTES = 1024;

const brotliAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

/**
 * Comprime o corpo em `br` e `gzip`, fora da thread principal (pool do libuv). Roda uma vez por load, não por
 * requisição. Brotli na qualidade 5: perto da 11 no tamanho para JSON, a uma fração do tempo.
 */
export async function compressBody(body: string): Promise<Pick<CachedResponse, 'br' | 'gzip'>> {
  if (Buffer.byteLength(body) < COMPRESS_MIN_BYTES) return {};
  const raw = Buffer.from(body);
  const [br, gz] = await Promise.all([
    brotliAsync(raw, {
      params: {
        [zlibConstants.BROTLI_PARAM_QUALITY]: 5,
        [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_TEXT,
        [zlibConstants.BROTLI_PARAM_SIZE_HINT]: raw.length,
      },
    }),
    gzipAsync(raw, { level: 6 }),
  ]);
  return { br: br.toString('base64'), gzip: gz.toString('base64') };
}

/**
 * Codificação da resposta pelo `Accept-Encoding` do cliente, entre as que a entrada tem: `br` antes de `gzip`
 * (empate de q), `q=0` recusa, `*` vale para as duas. Sem header ou sem nenhuma aceita: sem compressão.
 */
export function pickEncoding(
  header: string | string[] | undefined,
  available: { br?: unknown; gzip?: unknown },
): 'br' | 'gzip' | undefined {
  const value = Array.isArray(header) ? header.join(',') : header;
  if (!value) return undefined;
  const q = new Map<string, number>();
  for (const part of value.split(',')) {
    const [raw, ...params] = part.toLowerCase().split(';');
    const name = raw?.trim();
    if (!name) continue;
    const qp = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
    const n = qp ? Number(qp.slice(2)) : 1;
    q.set(name, Number.isFinite(n) ? n : 0);
  }
  const weight = (enc: string) => q.get(enc) ?? q.get('*') ?? 0;
  const candidates = (['br', 'gzip'] as const).filter((e) => available[e] && weight(e) > 0);
  if (!candidates.length) return undefined;
  return candidates.reduce((best, e) => (weight(e) > weight(best) ? e : best));
}

/** Teto do header `surrogate-key`: clientes HTTP (undici/Node) recusam cabeçalhos acima de 16 KB no total. */
export const SURROGATE_KEY_MAX = 8 * 1024;

/**
 * Valor do header `surrogate-key`: todas as tags quando cabem; acima do teto (ex.: /v1/events/live com
 * centenas de jogos), só as tags de coleção (sem `:`), que já cobrem o purge por tipo. As tags completas
 * continuam no índice de tags do cache; só o header da resposta fica limitado.
 */
export function surrogateKeyHeader(tags: readonly string[], max = SURROGATE_KEY_MAX): string {
  const all = tags.join(' ');
  if (all.length <= max) return all;
  return [...new Set(tags.filter((t) => !t.includes(':')))].join(' ');
}

/**
 * Teto do header `Cache-Tag` (Cloudflare). A Cloudflare aceita até 16 KB, mas ele sai ao lado do `surrogate-key`
 * (até 8 KB) e os clientes HTTP do Node recusam cabeçalhos acima de 16 KB no total: 4 KB deixa folga.
 */
export const CACHE_TAG_MAX = 4 * 1024;

/** Tamanho máximo de uma tag numa chamada de purge da Cloudflare. */
export const CDN_TAG_MAX_LENGTH = 1024;

/**
 * Tag aceita pela Cloudflare: ASCII imprimível, sem espaço e sem vírgula (o separador do `Cache-Tag`), com até
 * 1.024 caracteres (o limite do purge). Tag fora disso não vai no header nem no purge: não daria para purgá-la.
 */
export function isCdnTag(tag: string): boolean {
  return tag.length > 0 && tag.length <= CDN_TAG_MAX_LENGTH && /^[\x21-\x2b\x2d-\x7e]+$/.test(tag);
}

/**
 * Valor do header `Cache-Tag` (Cloudflare, tags separadas por vírgula): as mesmas tags do `surrogate-key`, só as
 * aceitas pela Cloudflare. Acima do teto, só as tags de coleção (sem `:`), como no `surrogate-key`: toda mudança
 * purga também a coleção (`tagsForChange`), então a cópia da borda ainda cai no purge.
 */
export function cacheTagHeader(tags: readonly string[], max = CACHE_TAG_MAX): string {
  const valid = [...new Set(tags.filter(isCdnTag))];
  const all = valid.join(',');
  if (all.length <= max) return all;
  return valid.filter((t) => !t.includes(':')).join(',');
}

export function etagOf(body: string): string {
  return `"${createHash('sha1').update(body).digest('base64url')}"`;
}

/** If-None-Match casa com o ETag atual? (aceita lista, `*` e validadores fracos) */
export function matchesEtag(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  return header
    .split(',')
    .map((t) => t.trim().replace(/^W\//, ''))
    .some((t) => t === '*' || t === etag);
}

/**
 * Chave do cache: método, caminho, query (sem o `tz`, #2177) e as partes de `vary`. A query é a já validada pelo schema da rota
 * (`parseInput`): parâmetro desconhecido (`?x=<aleatório>`) não cria entrada nova nem vai ao banco. Rota
 * que não valida a query cai na query bruta (nunca junta respostas diferentes numa chave só).
 */
export function cacheKeyFor(request: FastifyRequest, vary: string[] = []): string {
  // cobertura por pacotes (#1763): quem tem recorte ganha a combinação de pacotes e países na chave (nunca a lista de
  // ligas). Quem vê tudo fica com a chave de sempre
  const cov = coverageVary(request);
  if (cov) vary = [...vary, cov];
  // esportes do plano (#2000): as listas filtram por eles; quem vê todos fica com a chave de sempre
  const sports = request.tenant?.sports;
  if (sports?.length) vary = [...vary, `sports:${[...sports].sort().join(',')}`];
  const [path] = request.url.split('?');
  const parsed = validatedInput(request.query);
  // o `tz` fica fora da query da chave (#2177): toda rota que lê o fuso o põe no `vary` (o teste
  // tz-vary.test.ts reprova a que esquecer), e a que não lê não ganha uma cópia por fuso
  const query = Object.entries((parsed ?? request.query ?? {}) as Record<string, unknown>)
    .filter(([k, v]) => v !== undefined && k !== 'tz')
    .map(([k, v]) => [k, parsed === undefined ? String(v) : v] as const)
    .sort(([a], [b]) => a.localeCompare(b));
  return createHash('sha256')
    .update(JSON.stringify([request.method, path, query, vary]))
    .digest('base64url');
}

/**
 * Teto do Cache-Control no HIT de uma entrada sem `ttl` (gravada antes do campo existir): não se sabe se ela
 * nasceu com o TTL da rota ou com um menor (ao vivo, quadro de medalhas), então a CDN e o navegador só a
 * guardam por pouco tempo. Some sozinho quando essas entradas expiram no Valkey.
 */
export const LEGACY_ENTRY_TTL_SEC = 10;

/**
 * TTL a anunciar no HIT: o que resta do TTL com que a entrada foi gravada (nunca o da rota, que pode ser
 * maior: o detalhe de um jogo ao vivo é gravado por 10 s numa rota de 1 h). Nunca passa do TTL da entrada,
 * mesmo com o relógio desta instância atrás do da que gravou (`storedAt` no futuro).
 */
export function remainingTtl(
  entry: Pick<CachedResponse, 'storedAt' | 'ttl'>,
  routeTtl: number,
  now = Date.now(),
): number {
  if (entry.ttl == null) return Math.min(routeTtl, LEGACY_ENTRY_TTL_SEC);
  return Math.min(entry.ttl, Math.max(0, Math.ceil(entry.ttl - (now - entry.storedAt) / 1000)));
}

/**
 * Serve uma resposta JSON com cache no Valkey, ETag/304, Cache-Control e `surrogate-key`.
 * Falhas do cache nunca derrubam a requisição: a resposta é montada direto do banco.
 */
export async function sendCached(
  request: FastifyRequest,
  reply: FastifyReply,
  cache: ResponseCache,
  options: CachedRouteOptions,
): Promise<FastifyReply> {
  const key = cacheKeyFor(request, options.vary);
  let entry: CachedResponse | undefined;
  let readable = true;
  try {
    entry = await cache.get(key);
  } catch (err) {
    readable = false;
    request.log.warn({ err }, 'cache indisponível (leitura)');
  }
  // purgada numa rota sem janela de stale: como antes, nunca se serve o valor anterior à mudança
  if (entry?.purged && !options.staleSec) entry = undefined;

  let ttl: number;
  if (entry && !isStale(entry, options)) {
    reply.header('x-galaxie-cache', 'HIT');
    countResult(request, 'hit');
    ttl = remainingTtl(entry, options.ttl);
  } else if (entry) {
    // vencida, ainda na janela do stale-while-revalidate: uma requisição recalcula, as outras levam a anterior
    const running = inflight.get(key);
    let fresh: Computed | undefined;
    if (!running) {
      try {
        fresh = await singleflight(key, () => compute(request, cache, key, options, readable));
      } catch (err) {
        // erro do cliente (404, plano) vale; falha do banco ou timeout cai no valor anterior
        if (err instanceof ProblemError && err.status < 500) throw err;
        request.log.warn({ err }, 'cache: recálculo falhou; servindo o valor anterior');
      }
    }
    if (fresh) {
      reply.header('x-galaxie-cache', 'MISS');
      countResult(request, 'miss');
      ({ entry, ttl } = fresh);
    } else {
      reply.header('x-galaxie-cache', 'STALE');
      countResult(request, 'stale');
      ttl = 0;
    }
  } else if (options.staleSec) {
    const joined = inflight.has(key);
    const run = () => singleflight(key, () => compute(request, cache, key, options, readable));
    let result = await run();
    // entrou num load já em andamento e um purge caiu durante ele: o purge pode ser anterior a esta requisição e
    // a resposta, anterior à mudança. Refaz (o load novo começa depois do purge)
    if (joined && result.refused) result = await run();
    ({ entry, ttl } = result);
    reply.header('x-galaxie-cache', 'MISS');
    countResult(request, joined ? 'coalesced' : 'miss');
  } else {
    ({ entry, ttl } = await compute(request, cache, key, options, readable));
    reply.header('x-galaxie-cache', 'MISS');
    countResult(request, 'miss');
  }

  options.check?.(entry.meta ?? {});
  for (const [k, v] of Object.entries(entry.headers ?? {})) reply.header(k, v);
  const cc = cacheControl(ttl);
  reply.header('etag', entry.etag).header('cache-control', cc).header('vary', CACHE_VARY);
  if (entry.tags.length) {
    reply.header('surrogate-key', surrogateKeyHeader(entry.tags));
    const cacheTag = cacheTagHeader(entry.tags);
    if (cacheTag) reply.header('cache-tag', cacheTag);
  }
  // teto da cópia na borda (Worker da Cloudflare): só respostas de leitura com TTL do recurso ≥ 1 h, ou o
  // micro-cache que a rota quente pediu
  const edge = edgeTtl({
    method: request.method,
    url: request.url,
    status: entry.status,
    cacheControl: cc,
    hasAuthorization: Boolean(request.headers.authorization),
    route: request.routeOptions.config,
    resourceTtl: entry.ttl,
    remainingTtl: ttl,
    microSec: options.edgeMicroSec,
  });
  if (edge !== undefined) reply.header(EDGE_TTL_HEADER, String(edge));

  const encoding = pickEncoding(request.headers['accept-encoding'], entry);
  // ETag fraco na versão comprimida: os bytes mudam com a codificação, o conteúdo não (304 vale para as duas)
  if (encoding) reply.header('etag', `W/${entry.etag}`);
  if (matchesEtag(request.headers['if-none-match'], entry.etag)) return reply.code(304).send();
  reply.code(entry.status).header('content-type', entry.contentType ?? 'application/json; charset=utf-8');
  if (!encoding) return reply.send(entry.body);
  return reply.header('content-encoding', encoding).send(Buffer.from(entry[encoding]!, 'base64'));
}

/** A entrada passou do TTL e só está no Valkey pela janela do stale-while-revalidate? */
function isStale(entry: CachedResponse, options: CachedRouteOptions, now = Date.now()): boolean {
  if (!options.staleSec) return false;
  if (entry.purged) return true;
  if (entry.ttl == null) return false;
  return now - entry.storedAt >= entry.ttl * 1000;
}

/** Um load por chave neste processo: quem chega durante o load espera o mesmo resultado. */
function singleflight(key: string, run: () => Promise<Computed>): Promise<Computed> {
  const running = inflight.get(key);
  if (running) return running;
  const p = run().finally(() => {
    if (inflight.get(key) === p) inflight.delete(key);
  });
  inflight.set(key, p);
  return p;
}

/** Monta a resposta do banco e grava no cache (com a janela de stale, se a rota tiver). */
async function compute(
  request: FastifyRequest,
  cache: ResponseCache,
  key: string,
  options: CachedRouteOptions,
  readable: boolean,
): Promise<Computed> {
  // marca d'água dos purges antes de ler o banco: purge que cair durante o load recusa a gravação
  // (com o cache fora do ar na leitura, não insiste: a gravação abaixo cai no mesmo erro, ou grava sem a checagem)
  let since: number | undefined;
  if (readable) {
    try {
      since = await cache.purgeMark();
    } catch (err) {
      request.log.warn({ err }, 'cache indisponível (leitura)');
    }
  }
  const loaded = await options.load();
  const body =
    loaded.contentType && typeof loaded.body === 'string' ? loaded.body : JSON.stringify(loaded.body);
  let ttl = loaded.ttl ?? options.ttl;
  let refused = false;
  const entry: CachedResponse = {
    status: 200,
    body,
    etag: etagOf(body),
    tags: loaded.tags,
    ...(loaded.headers ? { headers: loaded.headers } : {}),
    ...(loaded.contentType ? { contentType: loaded.contentType } : {}),
    ...(loaded.meta ? { meta: loaded.meta } : {}),
    storedAt: Date.now(),
    ttl,
    ...(options.staleSec ? { swr: true } : {}),
  };
  const willStore = loaded.store !== false && ttl > 0;
  // comprime só o que vai ao cache: com store:false ou com o Valkey fora (leitura falhou), cada requisição pagaria
  // as duas compressões para mandar no máximo uma (fica para o Traefik, como antes)
  if (willStore && readable) Object.assign(entry, await compressBody(body));
  if (willStore) {
    try {
      // recusada: uma tag da resposta foi purgada durante o load, então ela pode ser anterior à mudança;
      // sai sem cache compartilhado (a próxima requisição monta de novo)
      if (!(await cache.set(key, entry, ttl + (options.staleSec ?? 0), since))) {
        ttl = 0;
        refused = true;
      }
    } catch (err) {
      request.log.warn({ err }, 'cache indisponível (escrita)');
    }
  }
  return { entry, ttl, refused };
}
