import { neutralMediaUrl, providerMediaRef } from '@galaxie/apisports-client';
import { sql, type SQL } from 'drizzle-orm';
import type * as z from 'zod';
import { fromZodError, problems } from './errors.js';

/** URL neutra das imagens do fornecedor (#1844): base pública da API e o segredo do token. */
export interface MediaProxyConfig {
  publicUrl: string;
  secret: string;
}

let mediaProxy: MediaProxyConfig | null = null;

/**
 * Liga (ou desliga, com null) a URL neutra das imagens do fornecedor. O `buildServer` chama uma vez por
 * processo; sem ela, as imagens saem pela URL de sempre (dev e testes sem a rota `/media`). É estado do módulo:
 * vale o último `buildServer` do processo (em produção, um servidor por processo; o candidato é outro contêiner).
 */
export function configureMediaProxy(config: MediaProxyConfig | null): void {
  mediaProxy = config;
}

/**
 * URL pública de um asset: nosso storage (`ASSETS_PUBLIC_BASE_URL` + storage_key) quando já foi
 * espelhado; senão, a URL de origem. A imagem do fornecedor (objeto com o prefixo dele ou, sem espelho, a CDN
 * dele) sai pela URL neutra da rota `/media` quando ela está ligada (#1844).
 */
export function assetUrl(
  baseUrl: string | undefined,
  storageKey: string | null | undefined,
  sourceUrl: string | null | undefined,
): string | null {
  if (mediaProxy) {
    const ref = providerMediaRef(storageKey, sourceUrl);
    if (ref) return neutralMediaUrl(mediaProxy.publicUrl, mediaProxy.secret, ref);
  }
  if (storageKey && baseUrl) return `${baseUrl.replace(/\/$/, '')}/${storageKey.replace(/^\//, '')}`;
  return sourceUrl ?? null;
}

/**
 * Origem do logo publicada (`logo_source`): o acervo de logos, a Wikimedia Commons (logo de licença livre
 * de uma competição sem logo do fornecedor, publicado com `logo_credit`) ou o fornecedor.
 */
export function logoSource(origin: string | null | undefined): 'provider' | 'acervo' | 'commons' | null {
  if (origin == null) return null;
  return origin === 'acervo' || origin === 'commons' ? origin : 'provider';
}

/**
 * `logo_formats`: as URLs do mesmo escudo em SVG, PNG e WebP (`core.asset.variants`, gravado por
 * `assets:acervo`). null quando o asset não tem formatos (fornecedor, Commons) ou sem storage publicado.
 */
export function logoFormats(
  baseUrl: string | undefined,
  variants: Partial<Record<'svg' | 'png' | 'webp', { storage_key: string }>> | null | undefined,
): { svg: string | null; png: string | null; webp: string | null } | null {
  if (!variants || !baseUrl || !Object.keys(variants).length) return null;
  const url = (f: 'svg' | 'png' | 'webp') => assetUrl(baseUrl, variants[f]?.storage_key, null);
  return { svg: url('svg'), png: url('png'), webp: url('webp') };
}

type StoredVariant = { storage_key: string; width?: number | null; height?: number | null };
type SizedVariant = Partial<Record<'png' | 'webp', StoredVariant>>;

const LOGO_512 = 512;
/** O `png`/`webp` do escudo só vale como 512 quando é de fato um quadrado de 512 px. */
const isSquare512 = (v: StoredVariant | undefined) => v?.width === LOGO_512 && v?.height === LOGO_512;

/**
 * `logo_sizes`: o escudo do acervo em PNG e WebP nos tamanhos fixos 64/128/256/512 de `variants.sizes`. O 512
 * cai no `png`/`webp` de `variants` só quando ele já é 512×512 (o pacote e o painel gravam assim, e aí o
 * tamanho não é refeito); um escudo menor que 512 fica sem 512, porque não ampliamos. null fora do acervo ou
 * sem nenhum tamanho publicado.
 */
export function logoSizes(
  baseUrl: string | undefined,
  variants:
    | (Partial<Record<'png' | 'webp', StoredVariant>> & {
        sizes?: Partial<Record<'64' | '128' | '256' | '512', SizedVariant>>;
      })
    | null
    | undefined,
): Record<'64' | '128' | '256' | '512', { png: string | null; webp: string | null } | null> | null {
  if (!variants || !baseUrl) return null;
  const pair = (v: SizedVariant | undefined) => {
    const png = assetUrl(baseUrl, v?.png?.storage_key, null);
    const webp = assetUrl(baseUrl, v?.webp?.storage_key, null);
    return png || webp ? { png, webp } : null;
  };
  const out = {
    '64': pair(variants.sizes?.['64']),
    '128': pair(variants.sizes?.['128']),
    '256': pair(variants.sizes?.['256']),
    // por formato: o gerado em `sizes` (ou só o WebP, quando o PNG do pacote já era o 512) e, na falta, o do escudo
    '512': pair({
      ...(variants.sizes?.['512']?.png
        ? { png: variants.sizes['512'].png }
        : isSquare512(variants.png)
          ? { png: variants.png }
          : {}),
      ...(variants.sizes?.['512']?.webp
        ? { webp: variants.sizes['512'].webp }
        : isSquare512(variants.webp)
          ? { webp: variants.webp }
          : {}),
    }),
  };
  return Object.values(out).some(Boolean) ? out : null;
}

/**
 * Arte de uma Carta (#1838) a partir de `core.asset.variants` (`game:cartas-arte`): o PNG mestre e o WebP por
 * largura em `sizes`. null sem arte ou sem storage publicado.
 */
export function cardArt(
  baseUrl: string | undefined,
  variants: unknown,
): { png: string; webp_600: string | null; webp_300: string | null; webp_120: string | null } | null {
  if (!variants || typeof variants !== 'object' || !baseUrl) return null;
  const v = variants as {
    png?: { storage_key?: string };
    sizes?: Record<string, { webp?: { storage_key?: string } } | undefined>;
  };
  const png = assetUrl(baseUrl, v.png?.storage_key, null);
  if (!png) return null;
  const webp = (w: string) => assetUrl(baseUrl, v.sizes?.[w]?.webp?.storage_key, null);
  return { png, webp_600: webp('600'), webp_300: webp('300'), webp_120: webp('120') };
}

/** Licença para comparar: minúsculas, hífen e espaço iguais ("CC-BY-4.0" = "cc by 4.0"). */
const licenseKey = (s: string) =>
  s
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ')
    .trim();

/**
 * "Logo: Fulano / Wikimedia Commons · CC BY-SA 4.0" (sem autor: só a fonte e a licença). Com a atribuição pedida
 * pelo autor (`Attribution` da Commons), ela no lugar do autor e da fonte: "Logo: <atribuição> · CC BY 4.0".
 */
export function logoCreditText(author: string | null, license: string, attribution?: string | null): string {
  // a atribuição pedida pelo autor é o texto que a licença manda exibir; a licença vai junto, se ela não citar
  if (attribution)
    return licenseKey(attribution).includes(licenseKey(license))
      ? `Logo: ${attribution}`
      : `Logo: ${attribution} · ${license}`;
  return `Logo: ${author ? `${author} / ` : ''}Wikimedia Commons · ${license}`;
}

/** Saída validada de cada objeto de entrada (ex.: `request.query`), para a chave do cache. */
const validated = new WeakMap<object, unknown>();

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Valida query/params com um schema Zod; erro → 400 INVALID_PARAMS. */
export function parseInput<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const r = schema.safeParse(input);
  if (!r.success) throw fromZodError(r.error);
  if (typeof input === 'object' && input !== null) {
    // mais de um schema sobre a mesma entrada: a chave do cache vê a união dos campos validados
    const prev = validated.get(input);
    validated.set(input, isPlainObject(prev) && isPlainObject(r.data) ? { ...prev, ...r.data } : r.data);
  }
  return r.data;
}

/**
 * O que `parseInput` aceitou desta entrada (só os campos do schema, já normalizados), ou `undefined` se ela
 * nunca foi validada. A chave do cache usa isto no lugar da query bruta: parâmetro desconhecido não fura o cache.
 */
export function validatedInput(input: unknown): unknown {
  return typeof input === 'object' && input !== null ? validated.get(input) : undefined;
}

/** Cursor opaco (base64url de JSON). */
export function encodeCursor(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

export function decodeCursor<T extends z.ZodType>(schema: T, cursor: string): z.output<T> {
  try {
    const r = schema.safeParse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
    if (r.success) return r.data;
  } catch {
    // cai no erro abaixo
  }
  throw problems.invalidParams([{ path: 'cursor', message: 'invalid cursor' }]);
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Escapa curingas do LIKE (% e _) em texto do usuário. */
export function likeEscape(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Lista de UUIDs como um parâmetro só do tipo `uuid[]` (literal de array do Postgres). O Drizzle abre um array JS
 * em `($1, $2)`, que não vira `uuid[]`; lista vazia vira `{}` e não casa com nada. Só para ids vindos do banco ou já
 * validados como UUID.
 */
export function uuidArray(ids: readonly string[]): SQL {
  return sql`${`{${ids.join(',')}}`}::uuid[]`;
}

/**
 * Fontes abertas cujo ID pode sair em `external_ids` (#1736, decisão do Wagner em 04/12/2026): o fornecedor comercial
 * de dados não aparece na API pública, nem pelo nome nem pelo ID. Fonte nova só entra aqui se for aberta.
 */
export const PUBLIC_ID_SOURCES: readonly string[] = ['f1db', 'wikidata', 'fei'];

/** `external_ids` público: só as fontes abertas de {@link PUBLIC_ID_SOURCES}. */
export function publicExternalIds(
  ids: readonly { provider: string; providerId: string }[],
): Record<string, string> {
  return Object.fromEntries(
    ids.filter((i) => PUBLIC_ID_SOURCES.includes(i.provider)).map((i) => [i.provider, i.providerId]),
  );
}
