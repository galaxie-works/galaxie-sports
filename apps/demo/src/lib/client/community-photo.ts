/**
 * Foto do post da equipe no Feed da Comunidade (#946), só no servidor: recodifica em WebP sem nenhum metadado (EXIF,
 * GPS, ICC; o sharp não copia metadados a menos que peçam), com a orientação aplicada e o lado maior limitado. O nome
 * do arquivo é o hash do conteúdo, dentro da pasta do cliente.
 */
import { createHash } from 'node:crypto';

import sharp from 'sharp';

/** Tamanho máximo do arquivo enviado. */
export const COMMUNITY_PHOTO_MAX_MB = 8;
const MAX_PX = 2048;
/** Teto de pixels da entrada, conferido antes de decodificar (24 MP cobre foto de celular). */
const MAX_INPUT_PIXELS = 24_000_000;
const FORMATS = new Set(['jpeg', 'png', 'webp']);

export class CommunityPhotoError extends Error {
  constructor(readonly code: 'photo_type' | 'photo_large') {
    super(code);
    this.name = 'CommunityPhotoError';
  }
}

export interface PreparedPhoto {
  key: string;
  body: Uint8Array;
  sha256: string;
  contentType: 'image/webp';
}

export async function preparePostPhoto(tenantId: string, input: Uint8Array): Promise<PreparedPhoto> {
  if (input.byteLength > COMMUNITY_PHOTO_MAX_MB * 1024 * 1024) throw new CommunityPhotoError('photo_large');
  const format = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS })
    .metadata()
    .then((m) => m.format)
    .catch(() => null);
  if (!format || !FORMATS.has(format)) throw new CommunityPhotoError('photo_type');
  let out: Buffer;
  try {
    out = await sharp(input, { failOn: 'error', limitInputPixels: MAX_INPUT_PIXELS, animated: false })
      .rotate()
      .resize({ width: MAX_PX, height: MAX_PX, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
  } catch {
    throw new CommunityPhotoError('photo_type');
  }
  const body = new Uint8Array(out);
  const sha256 = createHash('sha256').update(body).digest('hex');
  return { key: `community/${tenantId}/${sha256}.webp`, body, sha256, contentType: 'image/webp' };
}

/** URL pública da foto (a base do bucket/CDN); null sem ASSETS_PUBLIC_BASE_URL. */
export function publicPhotoUrl(
  key: string,
  env: Record<string, string | undefined> = process.env,
): string | null {
  const base = env.ASSETS_PUBLIC_BASE_URL;
  return base ? `${base.replace(/\/$/, '')}/${key}` : null;
}
