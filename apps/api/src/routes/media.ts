/**
 * Imagens do fornecedor por URL neutra (#1844): `GET /media/<token>.<ext>`. O token (`sealMediaRef`) traz,
 * cifrado, o caminho do objeto no nosso bucket ou, sem espelho, o caminho na CDN do fornecedor; a rota busca o
 * arquivo e devolve só os bytes e o tipo, sem cabeçalho de lá. Pública como o bucket, com cache longo na borda
 * (o mesmo token é sempre o mesmo arquivo). Token inválido ou arquivo que não é imagem: 404; origem fora do ar: 502.
 * Os headers de segurança da rota (CORP cross-origin, CSP de imagem) ficam em `security/headers.ts`.
 */
import { mediaExtension, mediaUrl, openMediaRef } from '@galaxie/apisports-client';
import type { FastifyInstance } from 'fastify';

export interface MediaRoutesOptions {
  /** Segredo do token (o mesmo de `configureMediaProxy`). */
  secret: string;
  /** Base de leitura do bucket (`<S3_ENDPOINT>/<bucket>` na rede interna, ou a base pública). */
  storageBase: string;
  fetch?: typeof fetch;
}

/** Teto de uma imagem: escudos, fotos e bandeiras ficam muito abaixo disso. */
const MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 10_000;
/** Buscas simultâneas na origem (cache frio): protege a VPS e o limite da CDN do fornecedor. */
const MAX_IN_FLIGHT = 16;
const CACHE = 'public, max-age=2592000, immutable';
const IMAGE_TYPE = /^image\/(png|jpeg|gif|webp|svg\+xml)$/i;
/** Maior nome de arquivo da rota: o token mais longo que `openMediaRef` aceita (1400) mais a extensão. */
export const MEDIA_MAX_PARAM_LENGTH = 1500;

/** Lê o corpo até `limit` bytes; passou disso, cancela a leitura na origem e devolve null. */
async function readLimited(res: Response, limit: number): Promise<Buffer | null> {
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total);
}

export async function mediaRoutes(app: FastifyInstance, opts: MediaRoutesOptions): Promise<void> {
  const doFetch = opts.fetch ?? fetch;
  const storageBase = opts.storageBase.replace(/\/+$/, '');

  // buscas na origem em andamento: acima do teto, 503 sem cache (a borda guarda o resto)
  let inFlight = 0;
  const NO_STORE = 'no-store';
  const SHORT = 'public, max-age=300';

  app.get<{ Params: { file: string } }>('/media/:file', async (request, reply) => {
    // query string só furaria o cache da borda: a URL neutra nunca leva uma
    if (request.url.includes('?')) return reply.code(404).header('cache-control', NO_STORE).send();
    const m = /^([A-Za-z0-9_-]+)(\.[a-z]+)$/.exec(request.params.file);
    const ref = m ? openMediaRef(opts.secret, m[1]!) : null;
    // uma URL só por imagem: a extensão tem de ser a do caminho
    if (!ref || mediaExtension(ref) !== m![2])
      return reply.code(404).header('cache-control', NO_STORE).send();
    if (inFlight >= MAX_IN_FLIGHT)
      return reply.code(503).header('cache-control', NO_STORE).header('retry-after', '1').send();
    const url =
      ref.kind === 'stored'
        ? `${storageBase}/${ref.key.split('/').map(encodeURIComponent).join('/')}`
        : mediaUrl(ref.path);
    inFlight++;
    try {
      let res: Response;
      try {
        res = await doFetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' });
      } catch (err) {
        request.log.warn({ err, kind: ref.kind }, 'media: origem não respondeu');
        return reply.code(502).header('cache-control', NO_STORE).send();
      }
      if (res.status >= 500 || res.status === 429) {
        await res.body?.cancel().catch(() => {});
        return reply.code(502).header('cache-control', NO_STORE).send();
      }
      const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim();
      const length = Number(res.headers.get('content-length') ?? 0);
      if (!res.ok || !IMAGE_TYPE.test(type) || length > MAX_BYTES) {
        await res.body?.cancel().catch(() => {});
        return reply.code(404).header('cache-control', SHORT).send();
      }
      // sem content-length (chunked) o teto vale na leitura: nunca guarda mais que MAX_BYTES na memória
      const body = await readLimited(res, MAX_BYTES);
      if (!body) return reply.code(404).header('cache-control', SHORT).send();
      return reply.header('content-type', type).header('cache-control', CACHE).send(body);
    } finally {
      inFlight--;
    }
  });
}

/**
 * A URL neutra pelo ambiente: liga com a URL pública da API (`API_PUBLIC_URL`) e um segredo
 * (`MEDIA_TOKEN_SECRET`, ou o `S3_SECRET_KEY`, que todo contêiner da API já tem). Lê o bucket pela rede interna
 * (`S3_ENDPOINT` + `S3_BUCKET`) ou, sem ela, pela base pública dos assets. Faltando algo, fica desligada.
 */
export function mediaProxyFromEnv(
  env: Record<string, string | undefined>,
): { publicUrl: string; secret: string; storageBase: string } | undefined {
  const publicUrl = env.API_PUBLIC_URL?.trim();
  const secret = (env.MEDIA_TOKEN_SECRET || env.S3_SECRET_KEY)?.trim();
  const storageBase =
    env.S3_ENDPOINT && env.S3_BUCKET
      ? `${env.S3_ENDPOINT.replace(/\/+$/, '')}/${env.S3_BUCKET}`
      : env.ASSETS_PUBLIC_BASE_URL?.trim();
  if (!publicUrl || !secret || secret.length < 16 || !storageBase) return undefined;
  return { publicUrl, secret, storageBase };
}
