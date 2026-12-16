/**
 * Versões fixas do `embed.js` (#2185). A URL padrão (`/embed.js`) segue mutável, com cache curto, para uma correção
 * chegar aos portais no mesmo dia. Quem exige SRI usa `/embed/v/<versão>/embed.js` com `integrity`: os bytes daquela
 * URL nunca mudam. O app grava a versão que serve em `ops.embed_script_version` ao subir (`instrumentation.ts`) e,
 * se o banco estava fora nessa hora, de novo na primeira requisição às rotas do embed; mantém só
 * as últimas `EMBED_KEEP_VERSIONS` (padrão 10), para quem fixou uma versão anterior continuar carregando enquanto
 * atualiza o snippet.
 */
import { embedScriptVersion } from '@galaxie/db/schema';
import { desc, eq, notInArray } from 'drizzle-orm';

import type { Database } from '@galaxie/db/client';

/** Há banco configurado? Sem ele (dev sem Postgres, testes unitários), as rotas servem só a versão atual. */
export const hasEmbedDb = (): boolean => Boolean(process.env.DEMO_DATABASE_URL || process.env.DATABASE_URL);

/** Versão como sai do build: 12 hex (o hash curto do script). */
export const EMBED_VERSION_RE = /^[0-9a-f]{12}$/;

const DEFAULT_KEEP = 10;

/** Quantas versões ficam guardadas: `EMBED_KEEP_VERSIONS` entre 1 e 100; inválido = 10. */
export function keepVersions(raw: string | undefined = process.env.EMBED_KEEP_VERSIONS): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 100 ? n : DEFAULT_KEEP;
}

export interface EmbedRelease {
  version: string;
  script: string;
  integrity: string;
}

/**
 * Grava a versão atual (sem trocar a que já existe: a mesma versão tem os mesmos bytes) e apaga as mais velhas que
 * passaram do limite. Idempotente: vários processos subindo juntos não duplicam nada.
 */
export async function publishRelease(
  db: Database,
  release: EmbedRelease,
  keep = keepVersions(),
): Promise<void> {
  await db
    .insert(embedScriptVersion)
    .values(release)
    .onConflictDoNothing({ target: embedScriptVersion.version });
  const kept = await db
    .select({ version: embedScriptVersion.version })
    .from(embedScriptVersion)
    .orderBy(desc(embedScriptVersion.publishedAt), desc(embedScriptVersion.version))
    .limit(keep);
  const versions = kept.map((r) => r.version);
  // a atual nunca sai, mesmo com relógio torto entre processos
  if (!versions.includes(release.version)) versions.push(release.version);
  await db.delete(embedScriptVersion).where(notInArray(embedScriptVersion.version, versions));
}

/** Script de uma versão guardada; null se não existe (versão inválida, nunca publicada ou já descartada). */
export async function findRelease(db: Database, version: string): Promise<EmbedRelease | null> {
  if (!EMBED_VERSION_RE.test(version)) return null;
  const [row] = await db
    .select({
      version: embedScriptVersion.version,
      script: embedScriptVersion.script,
      integrity: embedScriptVersion.integrity,
    })
    .from(embedScriptVersion)
    .where(eq(embedScriptVersion.version, version))
    .limit(1);
  return row ?? null;
}

/** Versões guardadas, da mais nova para a mais velha, sem o script (para a lista pública). */
export async function listReleases(
  db: Database,
): Promise<{ version: string; integrity: string; publishedAt: Date }[]> {
  return db
    .select({
      version: embedScriptVersion.version,
      integrity: embedScriptVersion.integrity,
      publishedAt: embedScriptVersion.publishedAt,
    })
    .from(embedScriptVersion)
    .orderBy(desc(embedScriptVersion.publishedAt), desc(embedScriptVersion.version));
}

let published: Promise<void> | null = null;

/**
 * Publica a versão atual uma vez por processo. Falha (banco fora) é registrada e tentada de novo na próxima
 * chamada; a rota `/embed.js` não espera nem quebra por isso.
 */
export function ensurePublished(db: () => Database, release: EmbedRelease): Promise<void> {
  published ??= Promise.resolve()
    .then(() => publishRelease(db(), release))
    .catch((err: unknown) => {
      published = null;
      console.warn('embed: não gravei a versão', release.version, err instanceof Error ? err.message : err);
    });
  return published;
}

/** Para os testes: esquece a publicação deste processo. */
export function resetPublishedForTests(): void {
  published = null;
}
