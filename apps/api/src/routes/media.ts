/**
 * Imagens do fornecedor por URL neutra (#1844): `GET /media/<token>.<ext>`. O token (`sealMediaRef`) traz,
 * cifrado, o caminho do objeto no nosso bucket ou, sem espelho, o caminho na CDN do fornecedor; a rota busca o
 * arquivo e devolve só os bytes e o tipo, sem cabeçalho de lá. Pública como o bucket, com cache longo na borda
 * (o mesmo token é sempre o mesmo arquivo). Token inválido ou arquivo que não é imagem: 404; origem fora do ar: 502.
 * Os headers de segurança da rota (CORP cross-origin, CSP de imagem) ficam em `security/headers.ts`.
 */
import { mediaUrl, openMediaRef } from '@galaxie/apisports-client';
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
const CACHE = 'public, max-age=2592000, immutable';
const IMAGE_TYPE = /^image\/(png|jpeg|gif|webp|svg\+xml)$/i;

export async function mediaRoutes(app: FastifyInstance, opts: MediaRoutesOptions): Promise<void> {
  const doFetch = opts.fetch ?? fetch;
  const storageBase = opts.storageBase.replace(/\/+$/, '');

  app.get<{ Params: { file: string } }>('/media/:file', async (request, reply) => {
    const token = request.params.file.replace(/\.(png|jpe?g|svg|webp|gif|img)$/i, '');
    const ref = openMediaRef(opts.secret, token);
    if (!ref) return reply.code(404).header('cache-control', 'no-store').send();
    const url =
      ref.kind === 'stored'
        ? `${storageBase}/${ref.key.split('/').map(encodeURIComponent).join('/')}`
        : mediaUrl(ref.path);
    let res: Response;
    try {
      res = await doFetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' });
    } catch (err) {
      request.log.warn({ err, kind: ref.kind }, 'media: origem não respondeu');
      return reply.code(502).header('cache-control', 'no-store').send();
    }
    const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim();
    const length = Number(res.headers.get('content-length') ?? 0);
    if (!res.ok || !IMAGE_TYPE.test(type) || length > MAX_BYTES) {
      await res.body?.cancel().catch(() => {});
      return reply.code(404).header('cache-control', 'public, max-age=300').send();
    }
    const body = Buffer.from(await res.arrayBuffer());
    if (body.length > MAX_BYTES) return reply.code(404).header('cache-control', 'public, max-age=300').send();
    return (
      reply
        .header('content-type', type)
        .header('cache-control', CACHE)
        .header('x-content-type-options', 'nosniff')
        // SVG aberto direto no navegador não roda script
        .header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
        .send(body)
    );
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
