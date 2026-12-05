/**
 * Arte das Cartas da gamificação (#1838). Cada Carta do Catálogo ganha um `core.asset` de tipo `game_card` e
 * origem `galaxie`, com o PNG mestre (o `storage_key` servido) e o WebP em 600, 300 e 120 px de largura em
 * `variants`. A URL de origem é sintética (`galaxie:game-card/<card_key>`): reimportar a mesma Carta atualiza o
 * asset em vez de criar outro.
 */
import { eq, inArray, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { asset, type AssetVariant } from './schema/core.js';
import { gameCatalogCollectionCard } from './schema/game.js';

/** Larguras do WebP da Carta (3:4): 600×800, 300×400 e 120×160 (guia de arte, seção 6.4). */
export const CARD_ART_WIDTHS = [600, 300, 120] as const;
export type CardArtWidth = (typeof CARD_ART_WIDTHS)[number];

/** `variants` de uma arte de Carta: o PNG mestre e o WebP por largura. */
export interface CardArtVariants {
  png: AssetVariant;
  webp: Partial<Record<`${CardArtWidth}`, AssetVariant>>;
}

export const cardArtSourceUrl = (cardKey: string) => `galaxie:game-card/${cardKey}`;

/** Cartas do Catálogo que existem entre as chaves pedidas, com a arte que já têm (sha256 do PNG mestre). */
export async function catalogCardsForArt(
  db: Pick<Database, 'select'>,
  cardKeys: readonly string[],
): Promise<Map<string, { rarity: string; artSha256: string | null }>> {
  if (!cardKeys.length) return new Map();
  const rows = await db
    .select({
      cardKey: gameCatalogCollectionCard.cardKey,
      rarity: gameCatalogCollectionCard.rarity,
      artSha256: asset.sha256,
    })
    .from(gameCatalogCollectionCard)
    .leftJoin(asset, eq(asset.id, gameCatalogCollectionCard.artAssetId))
    .where(inArray(gameCatalogCollectionCard.cardKey, [...cardKeys]));
  return new Map(rows.map((r) => [r.cardKey, { rarity: r.rarity, artSha256: r.artSha256 }]));
}

/** Grava (ou atualiza) o asset da arte e liga à Carta. Devolve o id do asset. */
export async function setCatalogCardArt(
  db: Pick<Database, 'transaction'>,
  cardKey: string,
  art: CardArtVariants,
): Promise<string> {
  return db.transaction(async (tx) => {
    const values = {
      kind: 'game_card' as const,
      origin: 'galaxie' as const,
      sourceUrl: cardArtSourceUrl(cardKey),
      storageKey: art.png.storage_key,
      sha256: art.png.sha256,
      width: art.png.width,
      height: art.png.height,
      bytes: art.png.bytes,
      fetchedAt: new Date(),
      variants: cardArtVariantsJson(art) as never,
    };
    const [row] = await tx
      .insert(asset)
      .values(values)
      .onConflictDoUpdate({ target: asset.sourceUrl, set: values })
      .returning({ id: asset.id });
    const updated = await tx
      .update(gameCatalogCollectionCard)
      .set({ artAssetId: row!.id, updatedAt: sql`now()` })
      .where(eq(gameCatalogCollectionCard.cardKey, cardKey))
      .returning({ cardKey: gameCatalogCollectionCard.cardKey });
    if (!updated.length) throw new Error(`Carta ${cardKey} não está no Catálogo.`);
    return row!.id;
  });
}

/**
 * Como a arte fica em `core.asset.variants`: `png` (mestre), `webp` (o de 600) e `sizes` com o WebP por largura,
 * no mesmo formato dos tamanhos dos escudos do acervo.
 */
export function cardArtVariantsJson(art: CardArtVariants): Record<string, unknown> {
  return {
    png: art.png,
    ...(art.webp['600'] ? { webp: art.webp['600'] } : {}),
    sizes: Object.fromEntries(
      CARD_ART_WIDTHS.filter((w) => art.webp[`${w}`]).map((w) => [`${w}`, { webp: art.webp[`${w}`] }]),
    ),
  };
}
