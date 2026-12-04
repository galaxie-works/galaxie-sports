/**
 * Preparo da arte de uma Carta da gamificação (#1838), pelo guia de arte (seção 6.4): o PNG mestre como veio
 * (re-encodado sem perda, sem metadados) e o WebP 3:4 em 600, 300 e 120 px de largura, qualidade 85. A arte
 * precisa ser vertical 3:4 (com 2% de folga) e ter pelo menos 600 px de largura.
 *
 * Não grava nada: quem chama sobe `objects` no storage e registra o asset (`setCatalogCardArt`).
 */
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { CrestError, type CrestObject } from './prepare.js';

export const CARD_ART_WIDTHS = [600, 300, 120] as const;
export type CardArtWidth = (typeof CARD_ART_WIDTHS)[number];
export const CARD_ART_MAX_BYTES = 20 * 1024 * 1024;
export const CARD_ART_WEBP_QUALITY = 85;
const RATIO = 3 / 4;
const RATIO_TOLERANCE = 0.02;

export interface CardArtVariant {
  storage_key: string;
  sha256: string;
  bytes: number;
  width: number;
  height: number;
}

export interface PreparedCardArt {
  png: CardArtVariant;
  webp: Record<`${CardArtWidth}`, CardArtVariant>;
  objects: CrestObject[];
}

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

/** Chave no storage: a chave da Carta e o começo do sha256 (a URL troca quando a arte muda; o CDN guarda). */
export function cardArtStorageKey(cardKey: string, sha256: string, suffix: string): string {
  return `game/cards/${cardKey}.${sha256.slice(0, 12)}${suffix}`;
}

export async function prepareCardArt(cardKey: string, input: Uint8Array): Promise<PreparedCardArt> {
  if (!/^[a-z0-9_]+(\.[a-z0-9_]+)+$/.test(cardKey))
    throw new CrestError('unreadable', `Chave de Carta inválida: ${cardKey}.`);
  if (!input.byteLength) throw new CrestError('empty', `${cardKey}: arquivo vazio.`);
  if (input.byteLength > CARD_ART_MAX_BYTES)
    throw new CrestError('too_large', `${cardKey}: arquivo acima de 20 MB.`);
  let meta: Awaited<ReturnType<ReturnType<typeof sharp>['metadata']>>;
  try {
    meta = await sharp(input).metadata();
  } catch {
    throw new CrestError('unreadable', `${cardKey}: não é uma imagem.`);
  }
  if (!meta.format || !['png', 'webp', 'jpeg'].includes(meta.format))
    throw new CrestError(
      'unsupported_type',
      `${cardKey}: formato ${meta.format ?? 'desconhecido'} (aceita PNG, WebP ou JPEG).`,
    );
  // a orientação do EXIF (JPEG de câmera, 6 e 8 giram 90°) vale antes de medir: o mestre sai já girado
  const master = new Uint8Array(await sharp(input).rotate().png({ compressionLevel: 9 }).toBuffer());
  const oriented = await sharp(master).metadata();
  const width = oriented.width ?? 0;
  const height = oriented.height ?? 0;
  if (width < CARD_ART_WIDTHS[0])
    throw new CrestError('too_small', `${cardKey}: ${width} px de largura (mínimo 600).`);
  if (Math.abs(width / height - RATIO) > RATIO * RATIO_TOLERANCE)
    throw new CrestError('unreadable', `${cardKey}: ${width}×${height} não é 3:4.`);

  const masterSha = sha(master);
  const objects: CrestObject[] = [];
  const png: CardArtVariant = {
    storage_key: cardArtStorageKey(cardKey, masterSha, '.png'),
    sha256: masterSha,
    bytes: master.byteLength,
    width,
    height,
  };
  objects.push({ key: png.storage_key, body: master, contentType: 'image/png', sha256: masterSha });
  const webp = {} as Record<`${CardArtWidth}`, CardArtVariant>;
  for (const w of CARD_ART_WIDTHS) {
    const h = Math.round(w / RATIO);
    const body = new Uint8Array(
      await sharp(master).resize(w, h, { fit: 'cover' }).webp({ quality: CARD_ART_WEBP_QUALITY }).toBuffer(),
    );
    const s = sha(body);
    const v: CardArtVariant = {
      storage_key: cardArtStorageKey(cardKey, masterSha, `.${w}.webp`),
      sha256: s,
      bytes: body.byteLength,
      width: w,
      height: h,
    };
    webp[`${w}`] = v;
    objects.push({ key: v.storage_key, body, contentType: 'image/webp', sha256: s });
  }
  return { png, webp, objects };
}
