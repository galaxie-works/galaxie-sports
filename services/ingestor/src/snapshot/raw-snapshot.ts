import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { not, sql } from 'drizzle-orm';
import { apiResponse, asset, type Database, type RawRetentionClass } from '@galaxie/db';
import { MISSING_ASSET, type Tx } from '@galaxie/core-writer';

/**
 * Snapshot do raw (#20): NDJSON comprimido com gzip, uma linha por registro.
 *   {"t":"header", ...}  {"t":"raw", ...}×N  {"t":"asset", ...}×M  {"t":"end","raw":N,"assets":M}
 * Restaurar não chama o fornecedor: o ambiente local roda sem APISPORTS_KEY (cliente em modo offline).
 */
export const SNAPSHOT_FORMAT = 'galaxie-raw-snapshot';
/** v2 (#2038): o raw leva `retention`, `lastSeenAt` e `seenCount`; o import lê v1 com os padrões do banco. */
export const SNAPSHOT_VERSION = 2;

export interface SnapshotHeader {
  t: 'header';
  format: typeof SNAPSHOT_FORMAT;
  version: number;
  createdAt: string;
  filters: { sport?: string | undefined; since?: string | undefined };
}

export interface SnapshotRaw {
  t: 'raw';
  provider: string;
  sport: string;
  apiVersion: string;
  endpoint: string;
  params: Record<string, string>;
  requestHash: string;
  page: number;
  statusCode: number;
  results: number | null;
  errors: unknown;
  body: unknown;
  bodyHash: string;
  quotaRemaining: number | null;
  fetchedAt: string;
  jobId: string | null;
  /** v2: classe de retenção (`live` é podado pelo data-retention); v1 não tem e vira `keep`. */
  retention?: RawRetentionClass;
  /** v2: última vez que o mesmo corpo chegou. */
  lastSeenAt?: string | null;
  /** v2: quantas vezes o mesmo corpo chegou. */
  seenCount?: number;
}

/** Manifesto de assets (URL de origem → objeto no storage); os arquivos em si ficam no object storage. */
export interface SnapshotAsset {
  t: 'asset';
  kind: string;
  sourceUrl: string;
  storageKey: string | null;
  sha256: string | null;
  width: number | null;
  height: number | null;
  bytes: number | null;
  fetchedAt: string | null;
}

export interface SnapshotEnd {
  t: 'end';
  raw: number;
  assets: number;
}

export type SnapshotLine = SnapshotHeader | SnapshotRaw | SnapshotAsset | SnapshotEnd;

export interface ExportOptions {
  sport?: string | undefined;
  since?: Date | undefined;
  includeAssets?: boolean | undefined;
}

export interface ExportResult {
  file: string;
  raw: number;
  assets: number;
}

export function defaultSnapshotName(now = new Date()): string {
  return `raw-${now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z')}.ndjson.gz`;
}

interface RawRow {
  provider: string;
  sport: string;
  api_version: string;
  endpoint: string;
  params: Record<string, string>;
  request_hash: string;
  page: number;
  status_code: number;
  results: number | null;
  errors: unknown;
  body: unknown;
  body_hash: string;
  quota_remaining: number | null;
  /** ISO em UTC (formatado no SQL: o driver do Drizzle não converte timestamptz). */
  fetched_at: string;
  job_id: string | null;
  retention: RawRetentionClass;
  last_seen_at: string | null;
  seen_count: number;
}

interface AssetRow {
  kind: string;
  source_url: string;
  storage_key: string | null;
  sha256: string | null;
  width: number | null;
  height: number | null;
  bytes: number | null;
  fetched_at: string | null;
}

/**
 * Exporta raw.api_response (+ manifesto de core.asset) em streaming — não carrega o raw inteiro na memória.
 * Grava em `<arquivo>.part` e renomeia no fim: export interrompido não vira o snapshot mais recente da pasta.
 */
export async function exportRawSnapshot(
  db: Database,
  file: string,
  opts: ExportOptions = {},
): Promise<ExportResult> {
  await mkdir(dirname(file), { recursive: true });
  const counts = { raw: 0, assets: 0 };
  const sqlc = db.$client;

  const conditions: string[] = ['true'];
  const values: unknown[] = [];
  if (opts.sport) {
    values.push(opts.sport);
    conditions.push(`sport = $${values.length}`);
  }
  if (opts.since) {
    values.push(opts.since.toISOString());
    conditions.push(`fetched_at >= $${values.length}::timestamptz`);
  }

  async function* lines(): AsyncGenerator<string> {
    const header: SnapshotHeader = {
      t: 'header',
      format: SNAPSHOT_FORMAT,
      version: SNAPSHOT_VERSION,
      createdAt: new Date().toISOString(),
      filters: { sport: opts.sport, since: opts.since?.toISOString() },
    };
    yield `${JSON.stringify(header)}\n`;

    const rawCursor = sqlc
      .unsafe(
        `select provider, sport, api_version, endpoint, params, request_hash, page, status_code, results,
                errors, body, body_hash, quota_remaining, job_id, retention, seen_count,
                to_char(fetched_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as fetched_at,
                to_char(last_seen_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as last_seen_at
           from raw.api_response where ${conditions.join(' and ')} order by id`,
        values as never[],
      )
      .cursor(200);
    for await (const rows of rawCursor) {
      for (const r of rows as unknown as RawRow[]) {
        const line: SnapshotRaw = {
          t: 'raw',
          provider: r.provider,
          sport: r.sport,
          apiVersion: r.api_version,
          endpoint: r.endpoint,
          params: r.params,
          requestHash: r.request_hash,
          page: r.page,
          statusCode: r.status_code,
          results: r.results,
          errors: r.errors,
          body: r.body,
          bodyHash: r.body_hash,
          quotaRemaining: r.quota_remaining,
          fetchedAt: r.fetched_at,
          jobId: r.job_id,
          retention: r.retention,
          lastSeenAt: r.last_seen_at,
          seenCount: r.seen_count,
        };
        counts.raw += 1;
        yield `${JSON.stringify(line)}\n`;
      }
    }

    if (opts.includeAssets ?? true) {
      const assetCursor = sqlc
        .unsafe(
          `select kind, source_url, storage_key, sha256, width, height, bytes,
                  to_char(fetched_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as fetched_at
             from core.asset
            -- o acervo customizado tem manifesto próprio (config/assets/acervo) e volta com assets:acervo
            where origin = 'provider'
            order by source_url`,
        )
        .cursor(1000);
      for await (const rows of assetCursor) {
        for (const a of rows as unknown as AssetRow[]) {
          const line: SnapshotAsset = {
            t: 'asset',
            kind: a.kind,
            sourceUrl: a.source_url,
            storageKey: a.storage_key,
            sha256: a.sha256,
            width: a.width,
            height: a.height,
            bytes: a.bytes,
            fetchedAt: a.fetched_at,
          };
          counts.assets += 1;
          yield `${JSON.stringify(line)}\n`;
        }
      }
    }
    const end: SnapshotEnd = { t: 'end', raw: counts.raw, assets: counts.assets };
    yield `${JSON.stringify(end)}\n`;
  }

  const part = `${file}.part`;
  try {
    await pipeline(Readable.from(lines()), createGzip(), createWriteStream(part));
    await rename(part, file);
  } catch (err) {
    await rm(part, { force: true });
    throw err;
  }
  return { file, ...counts };
}

export interface ImportSnapshotResult {
  raw: number;
  imported: number;
  duplicates: number;
  assets: number;
}

/** Lê as linhas de um snapshot (gzip) em streaming. */
export async function* readSnapshot(file: string): AsyncGenerator<SnapshotLine> {
  const rl = createInterface({ input: createReadStream(file).pipe(createGunzip()), crlfDelay: Infinity });
  for await (const line of rl) {
    if (line.trim()) yield JSON.parse(line) as SnapshotLine;
  }
}

/**
 * Restaura um snapshot num banco (local): idempotente — um mesmo corpo para a mesma requisição
 * (request_hash + body_hash) não é inserido duas vezes. Assets: completa storage_key/sha256 sem apagar o que já
 * existe, e o asset que o Asset Mirror deste banco já marcou como ausente (404, genérico) continua ausente.
 * Primeiro lê o arquivo inteiro e confere a integridade: snapshot truncado ou corrompido (sem a linha `end` ou com
 * contagem diferente) não grava nada. Depois importa com um commit por lote (#2038), sem segurar uma transação
 * longa no banco; se parar no meio, rodar de novo completa (as linhas já gravadas viram duplicadas).
 */
export async function importRawSnapshot(db: Database, file: string): Promise<ImportSnapshotResult> {
  await verifySnapshot(file);
  return importSnapshotLines(db, file);
}

/** Lê o snapshot sem gravar: cabeçalho, versão e a linha `end` com as contagens certas. */
async function verifySnapshot(file: string): Promise<void> {
  let header: SnapshotHeader | undefined;
  let end: SnapshotEnd | undefined;
  const counts = { raw: 0, assets: 0 };
  for await (const line of readSnapshot(file)) {
    if (!header) {
      if (line.t !== 'header' || line.format !== SNAPSHOT_FORMAT) {
        throw new Error(`${file} não é um snapshot do raw (${SNAPSHOT_FORMAT}).`);
      }
      if (line.version > SNAPSHOT_VERSION) {
        throw new Error(`Snapshot versão ${line.version} é mais nova que a suportada (${SNAPSHOT_VERSION}).`);
      }
      header = line;
    } else if (line.t === 'raw') counts.raw += 1;
    else if (line.t === 'asset') counts.assets += 1;
    else if (line.t === 'end') end = line;
  }
  if (!header) throw new Error(`${file} está vazio.`);
  if (!end || end.raw !== counts.raw || end.assets !== counts.assets) {
    throw new Error(
      `Snapshot incompleto: esperado ${end?.raw ?? '?'} raw e ${end?.assets ?? '?'} assets, lidos ${counts.raw} e ${counts.assets}.`,
    );
  }
}

async function importSnapshotLines(root: Database, file: string): Promise<ImportSnapshotResult> {
  const result: ImportSnapshotResult = { raw: 0, imported: 0, duplicates: 0, assets: 0 };
  let header: SnapshotHeader | undefined;
  let rawBatch: SnapshotRaw[] = [];
  let assetBatch: SnapshotAsset[] = [];

  const flushRaw = () => root.transaction((tx) => writeRaw(tx));
  const writeRaw = async (db: Tx) => {
    if (!rawBatch.length) return;
    const batch = rawBatch;
    rawBatch = [];
    // a chave inteira do índice de busca (provider, sport, endpoint, request_hash): só o hash não usa o índice
    const keys = [
      ...new Map(
        batch.map((r) => [`${r.provider}|${r.sport}|${r.endpoint}|${r.requestHash}`, r] as const),
      ).values(),
    ];
    const existing = await db
      .select({ requestHash: apiResponse.requestHash, bodyHash: apiResponse.bodyHash })
      .from(apiResponse)
      .where(
        sql`(${apiResponse.provider}, ${apiResponse.sport}, ${apiResponse.endpoint}, ${apiResponse.requestHash}) in (${sql.join(
          keys.map((k) => sql`(${k.provider}, ${k.sport}, ${k.endpoint}, ${k.requestHash})`),
          sql`, `,
        )})`,
      );
    const seen = new Set(existing.map((e) => `${e.requestHash}|${e.bodyHash}`));
    const fresh: (typeof apiResponse.$inferInsert)[] = [];
    for (const r of batch) {
      const key = `${r.requestHash}|${r.bodyHash}`;
      if (seen.has(key)) {
        result.duplicates += 1;
        continue;
      }
      seen.add(key);
      fresh.push({
        provider: r.provider,
        sport: r.sport,
        apiVersion: r.apiVersion,
        endpoint: r.endpoint,
        params: r.params,
        requestHash: r.requestHash,
        page: r.page,
        statusCode: r.statusCode,
        results: r.results,
        errors: r.errors ?? null,
        body: r.body,
        bodyHash: r.bodyHash,
        quotaRemaining: r.quotaRemaining,
        fetchedAt: new Date(r.fetchedAt),
        jobId: r.jobId,
        // v1 não traz: os padrões do banco (keep, sem "visto em", 1)
        ...(r.retention ? { retention: r.retention } : {}),
        ...(r.lastSeenAt ? { lastSeenAt: new Date(r.lastSeenAt) } : {}),
        ...(r.seenCount ? { seenCount: r.seenCount } : {}),
      });
    }
    if (fresh.length) await db.insert(apiResponse).values(fresh);
    result.imported += fresh.length;
  };

  const flushAssets = () => root.transaction((tx) => writeAssets(tx));
  const writeAssets = async (db: Tx) => {
    if (!assetBatch.length) return;
    const batch = assetBatch;
    assetBatch = [];
    await db
      .insert(asset)
      .values(
        batch.map((a) => ({
          kind: a.kind as typeof asset.$inferInsert.kind,
          sourceUrl: a.sourceUrl,
          storageKey: a.storageKey,
          sha256: a.sha256,
          width: a.width,
          height: a.height,
          bytes: a.bytes,
          fetchedAt: a.fetchedAt ? new Date(a.fetchedAt) : null,
        })),
      )
      .onConflictDoUpdate({
        target: asset.sourceUrl,
        set: {
          storageKey: sql`coalesce(${asset.storageKey}, excluded.storage_key)`,
          sha256: sql`coalesce(${asset.sha256}, excluded.sha256)`,
          width: sql`coalesce(${asset.width}, excluded.width)`,
          height: sql`coalesce(${asset.height}, excluded.height)`,
          bytes: sql`coalesce(${asset.bytes}, excluded.bytes)`,
          fetchedAt: sql`coalesce(${asset.fetchedAt}, excluded.fetched_at)`,
        },
        // ausente aqui (tentado e sem arquivo): o storage_key do snapshot religaria um logo que foi desligado
        setWhere: not(MISSING_ASSET),
      });
    result.assets += batch.length;
  };

  // o arquivo já foi conferido (verifySnapshot): aqui só grava
  for await (const line of readSnapshot(file)) {
    if (!header) {
      header = line as SnapshotHeader;
      continue;
    }
    if (line.t === 'raw') {
      result.raw += 1;
      rawBatch.push(line);
      if (rawBatch.length >= 200) await flushRaw();
    } else if (line.t === 'asset') {
      assetBatch.push(line);
      if (assetBatch.length >= 1000) await flushAssets();
    }
  }
  await flushRaw();
  await flushAssets();
  return result;
}
