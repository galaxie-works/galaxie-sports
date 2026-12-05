/**
 * Arte das Cartas da gamificação (#1838): importa um lote aprovado (portão de arte) para o storage e liga cada
 * arte à sua Carta do Catálogo. Zero chamadas ao fornecedor.
 *
 *   pnpm --filter @galaxie/ingestor game:cartas-arte --pasta <dir> --mapa <portao3-cartas.json> --plan
 *   pnpm --filter @galaxie/ingestor game:cartas-arte --pasta <dir> --mapa <portao3-cartas.json>
 *
 * A pasta tem os arquivos do lote: `<card_key>.png` ou o nome do Magnific com o id da criação. O mapa é a lista
 * `[{ key, rarity, creation }]` do lote. Gera o PNG mestre e o WebP 600/300/120 (`prepareCardArt`). Reimportar é
 * seguro: Carta com a mesma arte é pulada. Ver docs/gamificacao/catalogo/arte/guia.md (seção 6.4).
 *
 * Variáveis: DATABASE_URL, S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY, S3_SECRET_KEY.
 */
import { parseArgs } from 'node:util';
import { eq } from 'drizzle-orm';
import { catalogCardsForArt, closeDb, createDb, jobRun, setCatalogCardArt } from '@galaxie/db';
import { InMemoryObjectStore, objectStoreFromEnv } from '../assets/object-store.js';
import { importCardArt, readCardArtMap, type CardArtOutcome } from '../game/card-art-import.js';

const { values } = parseArgs({
  options: {
    pasta: { type: 'string' },
    mapa: { type: 'string' },
    plan: { type: 'boolean', default: false },
  },
});
if (!values.pasta || !values.mapa) throw new Error('Use --pasta <dir> --mapa <arquivo.json> [--plan].');

const { DATABASE_URL } = process.env;
if (!DATABASE_URL) throw new Error('Defina DATABASE_URL (.env).');

const db = createDb(DATABASE_URL);
const entries = readCardArtMap(values.mapa);
const log = (o: CardArtOutcome) => {
  if ('reason' in o) console.warn(`  ${o.status} ${o.key}: ${o.reason}`);
};
const summary = (out: CardArtOutcome[]) => {
  const by = new Map<string, number>();
  for (const o of out) by.set(o.status, (by.get(o.status) ?? 0) + 1);
  return Object.fromEntries(by);
};

try {
  if (values.plan) {
    const out = await importCardArt(
      values.pasta,
      entries,
      { objects: new InMemoryObjectStore(), catalog: (k) => catalogCardsForArt(db, k), save: async () => {} },
      { plan: true, onOutcome: log },
    );
    console.log(`Cartas no mapa: ${entries.length} ·`, summary(out));
  } else {
    const objects = objectStoreFromEnv();
    const [run] = await db.insert(jobRun).values({ job: 'game:cartas-arte', status: 'running' }).returning();
    try {
      const out = await importCardArt(
        values.pasta,
        entries,
        {
          objects,
          catalog: (k) => catalogCardsForArt(db, k),
          save: (key, art) => setCatalogCardArt(db, key, art),
        },
        { onOutcome: log },
      );
      objects.close();
      const stats = summary(out);
      await db
        .update(jobRun)
        .set({ status: 'ok', finishedAt: new Date(), stats })
        .where(eq(jobRun.id, run!.id));
      console.log(`Cartas no mapa: ${entries.length} ·`, stats);
    } catch (err) {
      await db
        .update(jobRun)
        .set({ status: 'error', finishedAt: new Date(), error: String(err) })
        .where(eq(jobRun.id, run!.id));
      throw err;
    }
  }
} finally {
  await closeDb(db);
}
