/**
 * URL neutra das imagens do fornecedor (#1844). A API pública não pode revelar o fornecedor de dados nem o ID
 * dele: nem pela chave do nosso bucket (`api-sports/football/players/<id>.png`), nem pela URL da CDN dele quando
 * o arquivo ainda não foi espelhado. Essas imagens saem como `<API>/media/<token>.<ext>`, e a rota `/media`
 * da API abre o token e serve o arquivo (do bucket ou, sem espelho, da CDN do fornecedor).
 *
 * O token é o caminho cifrado (AES-256-GCM), determinístico para a mesma URL valer no cache da borda: o IV sai
 * de um HMAC do próprio caminho. Ninguém de fora lê o caminho nem forja um token (a tag do GCM confere).
 * Funções puras: sem rede e sem banco.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac } from 'node:crypto';

import { MEDIA_STORAGE_PREFIX, normalizeMediaUrl } from './media.js';

/** O que o token aponta: um objeto do nosso bucket ou um caminho da CDN do fornecedor. */
export type MediaRef = { kind: 'stored'; key: string } | { kind: 'provider'; path: string };

const KEY_INFO = 'galaxie-media-v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Duas subchaves do segredo: uma para o IV (HMAC do caminho), outra para cifrar. */
const keysOf = (secret: string) => ({
  iv: createHash('sha256').update(`${KEY_INFO}|iv|${secret}`).digest(),
  enc: createHash('sha256').update(`${KEY_INFO}|enc|${secret}`).digest(),
});
const ivOf = (key: Buffer, plain: Buffer) =>
  createHmac('sha256', key).update(plain).digest().subarray(0, IV_BYTES);

const encode = (ref: MediaRef) => (ref.kind === 'stored' ? `s:${ref.key}` : `p:${ref.path}`);

/**
 * A imagem que precisa de URL neutra: objeto nosso com o prefixo do fornecedor, ou, sem objeto, a URL da CDN
 * dele. Qualquer outra (acervo, Commons, logos nossos) segue pela URL de sempre: null.
 */
export function providerMediaRef(
  storageKey: string | null | undefined,
  sourceUrl: string | null | undefined,
): MediaRef | null {
  if (storageKey) {
    const key = storageKey.replace(/^\/+/, '');
    return key.startsWith(`${MEDIA_STORAGE_PREFIX}/`) ? { kind: 'stored', key } : null;
  }
  const normalized = sourceUrl ? normalizeMediaUrl(sourceUrl) : undefined;
  return normalized ? { kind: 'provider', path: new URL(normalized).pathname.replace(/^\/+/, '') } : null;
}

/** Token determinístico (base64url) do caminho. */
export function sealMediaRef(secret: string, ref: MediaRef): string {
  const keys = keysOf(secret);
  const plain = Buffer.from(encode(ref), 'utf8');
  const iv = ivOf(keys.iv, plain);
  const cipher = createCipheriv('aes-256-gcm', keys.enc, iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, body, cipher.getAuthTag()]).toString('base64url');
}

/** O caminho de um token, ou null se o token não for nosso (forjado, truncado, de outro segredo). */
export function openMediaRef(secret: string, token: string): MediaRef | null {
  if (!/^[A-Za-z0-9_-]{40,1400}$/.test(token)) return null;
  const raw = Buffer.from(token, 'base64url');
  if (raw.length <= IV_BYTES + TAG_BYTES) return null;
  try {
    const keys = keysOf(secret);
    const iv = raw.subarray(0, IV_BYTES);
    const decipher = createDecipheriv('aes-256-gcm', keys.enc, iv);
    decipher.setAuthTag(raw.subarray(raw.length - TAG_BYTES));
    const bytes = Buffer.concat([
      decipher.update(raw.subarray(IV_BYTES, raw.length - TAG_BYTES)),
      decipher.final(),
    ]);
    // SIV estrito: o IV tem de ser o do próprio caminho (um token só por imagem)
    if (!ivOf(keys.iv, bytes).equals(iv)) return null;
    const plain = bytes.toString('utf8');
    const value = plain.slice(2);
    if (!value || value.includes('..') || value.startsWith('/')) return null;
    if (plain.startsWith('s:')) return { kind: 'stored', key: value };
    if (plain.startsWith('p:')) return { kind: 'provider', path: value };
    return null;
  } catch {
    return null;
  }
}

/** Extensão de imagem do caminho (para o tipo e o cache da borda); `.img` se não houver uma conhecida. */
export function mediaExtension(ref: MediaRef): string {
  const path = ref.kind === 'stored' ? ref.key : ref.path;
  const m = /\.(png|jpe?g|svg|webp|gif)$/i.exec(path);
  return m ? `.${m[1]!.toLowerCase()}` : '.img';
}

/** URL pública neutra: `<base>/media/<token><ext>`. */
export function neutralMediaUrl(publicBase: string, secret: string, ref: MediaRef): string {
  return `${publicBase.replace(/\/+$/, '')}/media/${sealMediaRef(secret, ref)}${mediaExtension(ref)}`;
}
