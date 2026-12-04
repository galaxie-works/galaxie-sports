/**
 * Importação da arte das Cartas (#1838): lê o mapa do lote (`portao3-cartas.json`: `key`, `rarity`, `creation`),
 * acha na pasta o arquivo de cada Carta (`<card_key>.png|webp|jpg` ou um arquivo cujo nome tem o id da criação
 * do Magnific), prepara o PNG mestre e os WebP, sobe no storage e liga a arte à Carta do Catálogo.
 *
 * Idempotente: Carta cuja arte já tem o mesmo sha256 do PNG mestre é pulada.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { prepareCardArt } from '@galaxie/crests';
import type { CardArtVariants } from '@galaxie/db';
import type { ObjectStore } from '../assets/object-store.js';

export interface CardArtMapEntry {
  key: string;
  rarity?: string;
  creation?: string;
}

export interface CardArtImportDeps {
  objects: ObjectStore;
  /** Cartas do Catálogo entre as chaves, com a raridade e o sha256 da arte que já têm. */
  catalog: (keys: readonly string[]) => Promise<Map<string, { rarity: string; artSha256: string | null }>>;
  save: (cardKey: string, art: CardArtVariants) => Promise<unknown>;
}

export type CardArtOutcome =
  | { key: string; status: 'saved' | 'unchanged' | 'planned'; file: string }
  | {
      key: string;
      status: 'missing_file' | 'not_in_catalog' | 'rarity_mismatch' | 'invalid';
      reason: string;
    };

const IMAGE_EXT = new Set(['.png', '.webp', '.jpg', '.jpeg']);

export function readCardArtMap(path: string): CardArtMapEntry[] {
  const raw = JSON.parse(readFileSync(path, 'utf8')) as unknown;
  const list = Array.isArray(raw) ? raw : (raw as { cards?: unknown }).cards;
  if (!Array.isArray(list)) throw new Error(`${path}: esperava uma lista de Cartas.`);
  return list.map((e, i) => {
    const o = e as Record<string, unknown>;
    if (typeof o.key !== 'string' || !o.key) throw new Error(`${path}: item ${i} sem "key".`);
    return {
      key: o.key,
      ...(typeof o.rarity === 'string' ? { rarity: o.rarity } : {}),
      ...(typeof o.creation === 'string' ? { creation: o.creation } : {}),
    };
  });
}

/** Arquivo de cada Carta na pasta: primeiro `<card_key>.<ext>`, depois o que tiver o id da criação no nome. */
export function matchCardFiles(
  entries: readonly CardArtMapEntry[],
  files: readonly string[],
): Map<string, string> {
  const images = files.filter((f) => IMAGE_EXT.has(extname(f).toLowerCase()));
  const out = new Map<string, string>();
  for (const e of entries) {
    const exact = images.filter((f) => f.slice(0, -extname(f).length) === e.key);
    const byCreation = e.creation ? images.filter((f) => f.includes(e.creation!)) : [];
    // mais de um candidato (key.png e key.jpg, ou o id em dois nomes) é ambíguo: fica sem arquivo
    const file = exact.length
      ? exact.length === 1
        ? exact[0]
        : undefined
      : byCreation.length === 1
        ? byCreation[0]
        : undefined;
    if (file) out.set(e.key, file);
  }
  // um arquivo para duas Cartas (id da criação repetido no mapa) também é ambíguo
  const uses = new Map<string, number>();
  for (const f of out.values()) uses.set(f, (uses.get(f) ?? 0) + 1);
  for (const [k, f] of out) if (uses.get(f)! > 1) out.delete(k);
  return out;
}

export async function importCardArt(
  dir: string,
  entries: readonly CardArtMapEntry[],
  deps: CardArtImportDeps,
  opts: { plan?: boolean; onOutcome?: (o: CardArtOutcome) => void } = {},
): Promise<CardArtOutcome[]> {
  const files = matchCardFiles(entries, readdirSync(dir));
  const catalog = await deps.catalog(entries.map((e) => e.key));
  const out: CardArtOutcome[] = [];
  const push = (o: CardArtOutcome) => {
    out.push(o);
    opts.onOutcome?.(o);
  };
  for (const e of entries) {
    const card = catalog.get(e.key);
    if (!card) {
      push({
        key: e.key,
        status: 'not_in_catalog',
        reason: 'Carta não está no Catálogo (importe o Catálogo antes).',
      });
      continue;
    }
    if (e.rarity && e.rarity !== card.rarity) {
      push({
        key: e.key,
        status: 'rarity_mismatch',
        reason: `mapa diz ${e.rarity}, Catálogo diz ${card.rarity}.`,
      });
      continue;
    }
    const file = files.get(e.key);
    if (!file) {
      push({
        key: e.key,
        status: 'missing_file',
        reason: `nenhum arquivo ${e.key}.png nem com o id ${e.creation ?? '?'} no nome (ou mais de um, ou o mesmo arquivo para duas Cartas).`,
      });
      continue;
    }
    let art;
    try {
      art = await prepareCardArt(e.key, readFileSync(join(dir, file)));
    } catch (err) {
      push({ key: e.key, status: 'invalid', reason: (err as Error).message });
      continue;
    }
    if (card.artSha256 === art.png.sha256) {
      push({ key: e.key, status: 'unchanged', file });
      continue;
    }
    if (opts.plan) {
      push({ key: e.key, status: 'planned', file });
      continue;
    }
    for (const o of art.objects) {
      const head = await deps.objects.head(o.key);
      if (head?.sha256 !== o.sha256) await deps.objects.put(o.key, o.body, o.contentType, o.sha256);
    }
    await deps.save(e.key, { png: art.png, webp: art.webp });
    push({ key: e.key, status: 'saved', file });
  }
  return out;
}
