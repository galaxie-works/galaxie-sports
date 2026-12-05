/**
 * Asset Mirror (issue #18): baixa logos, bandeiras, fotos etc. da CDN de mídia da api-sports para o bucket S3.
 * Não consome cota da API de dados; a CDN tem limite por segundo/minuto, então o paralelismo é baixo.
 *
 *   pnpm --filter @galaxie/ingestor assets:mirror --plan              # quantos faltam, sem baixar
 *   pnpm --filter @galaxie/ingestor assets:mirror                     # baixa o que falta em core.asset
 *   pnpm --filter @galaxie/ingestor assets:mirror --descobrir-raw     # antes, registra as URLs de mídia do raw
 *                                                                     # novo desde a última descoberta (--raw-completo: todo)
 *   pnpm --filter @galaxie/ingestor assets:mirror --fotos             # só fotos de pessoas, escalados recentes primeiro
 *   pnpm --filter @galaxie/ingestor assets:mirror --so-limpeza        # só a limpeza das imagens genéricas e ausentes (com --plan: prévia)
 *   opções: --limite N · --concorrencia N (padrão 3) · --pausa-ms N (padrão 250) · --retentar-ausentes
 *           --desde-dias N (com --fotos: janela dos "escalados recentes", padrão 365)
 *           --caminho volley    só a mídia de um esporte (pasta na CDN: football, basketball, volley...)
 *   pnpm --filter @galaxie/ingestor assets:mirror --origem-local /assets
 *           lê os bytes do pacote baixado na máquina local (`assets:pendentes` → `assets:baixar-local` → rsync/scp) em
 *           vez da CDN: só os assets do manifest entram na fila, sem cursor e sem logos de emissoras; o resto da regra
 *           (genéricos, 404, bloqueio, dimensões, paleta, core.asset) é a mesma. Padrão aqui: concorrência 8, pausa 0.
 * Com `--retentar-ausentes`, os logos de time e competição que voltam (antes 404 ou bloqueados) religam na hora
 * as entidades que os perderam, pelo par id ↔ logo que o fornecedor já devolveu (raw; sem chamada à API).
 * `--fotos` antes liga cada jogador sem foto à URL `football/players/{id}.png` (sai do id, sem cota) e, no fim,
 * aponta hashes repetidos que podem ser imagens genéricas ainda fora de PLACEHOLDER_PHOTO_SHA256.
 * Logos de time e competição que vêm como imagem genérica ("image not available", PLACEHOLDER_LOGO_SHA256) não vão
 * para o bucket: o asset fica ausente e o time ou a competição perde o logo (a demo mostra as iniciais). Toda
 * execução começa por uma limpeza idempotente: genéricos gravados antes disso viram ausentes, e times e
 * competições ligados a logos ausentes (genéricos, 404, bloqueados) perdem o vínculo; `--plan` mostra a prévia.
 * Também espelha os logos da biblioteca de emissoras (core.asset kind `broadcaster_logo`, registrados
 * pela sincronização `wtw:rights` a partir de config/broadcasters/_logos.yaml).
 *
 * Retoma de onde parou: um cursor por tipo de asset em ops.sync_cursor (`assets|mirror|kind=…`) guarda o último feito
 * nesta volta pela fila e é gravado a cada 100 assets e no fim; o SIGTERM do deploy para de pegar asset novo e grava o
 * cursor. A execução seguinte continua dali, e quando a fila acaba o cursor zera (a próxima recomeça do início e tenta
 * de novo as falhas transitórias). `--do-inicio` ignora o cursor. Roda só como job do scheduler (`assets-mirror`,
 * SCHEDULE_ASSETS_MIRROR) ou, à mão, como contêiner avulso; o deploy não religa mais nada.
 *
 * Variáveis: DATABASE_URL, S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY, S3_SECRET_KEY, ASSETS_PUBLIC_BASE_URL.
 */
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { eq, sql } from 'drizzle-orm';
import { coachPhotoUrl, playerPhotoUrl, publicAssetUrl } from '@galaxie/apisports-client';
import { closeDb, createDb, jobRun } from '@galaxie/db';
import { loadMediaDenylist, runAssetMirror } from '../assets/asset-mirror.js';
import {
  mediaPathPrefix,
  PgAssetStore,
  runRawDiscovery,
  type ImageCleanup,
  type LogoCleanup,
} from '../assets/asset-store.js';
import { runBroadcasterLogoMirror } from '../assets/broadcaster-logos.js';
import { relinkRecoveredLogos } from '../assets/relink-logos.js';
import { mirrorCursorStore } from '../assets/mirror-cursor.js';
import { objectStoreFromEnv } from '../assets/object-store.js';
import { LocalMediaSource } from '../assets/local-media.js';
import { PgCursorStore } from '../jobs/runtime/cursor-store.js';
import {
  PLACEHOLDER_PHOTO_SHA256,
  previewPlayerPhotos,
  registerPlayerPhotos,
  type PhotoRegistrationPreview,
} from '../assets/person-photos.js';

const { values } = parseArgs({
  options: {
    plan: { type: 'boolean', default: false },
    'descobrir-raw': { type: 'boolean', default: false },
    'raw-completo': { type: 'boolean', default: false },
    'retentar-ausentes': { type: 'boolean', default: false },
    fotos: { type: 'boolean', default: false },
    'so-limpeza': { type: 'boolean', default: false },
    'desde-dias': { type: 'string', default: '365' },
    limite: { type: 'string' },
    concorrencia: { type: 'string' },
    'pausa-ms': { type: 'string' },
    'origem-local': { type: 'string' },
    caminho: { type: 'string' },
    'do-inicio': { type: 'boolean', default: false },
    denylist: { type: 'string', default: resolve('../../config/assets/denylist.yaml') },
  },
});

const { DATABASE_URL, ASSETS_PUBLIC_BASE_URL } = process.env;
if (!DATABASE_URL) throw new Error('Defina DATABASE_URL (.env).');

const db = createDb(DATABASE_URL);
const assets = new PgAssetStore(db);
const denylist = await loadMediaDenylist(values.denylist);
const localDir = values['origem-local'];
if (localDir && values.fotos)
  throw new Error('--origem-local e --fotos não combinam: o pacote local já é a fila.');
const personPhotos = values.fotos
  ? { since: new Date(Date.now() - Number(values['desde-dias']) * 86_400_000) }
  : undefined;

try {
  if (values['descobrir-raw']) {
    const r = await runRawDiscovery(db, assets, { denylist, full: values['raw-completo'] });
    console.log(
      `URLs de mídia no raw${r.after ? ` novo (id > ${r.after.maxRawId} e transações em andamento na anterior)` : ''}: ${r.urls} · novas em core.asset: ${r.added} · faixas: ${r.chunks}${r.resumed ? ' (retomou a execução interrompida)' : ''}`,
    );
  }

  // no --plan, só leitura: a prévia conta as fotos que a execução real vai registrar
  const photoPreview = personPhotos && values.plan ? await previewPlayerPhotos(db, personPhotos) : undefined;
  const photoRegistration =
    personPhotos && !values.plan ? await registerPlayerPhotos(db, personPhotos) : photoPreview;
  if (photoRegistration) {
    const r = photoRegistration;
    console.log(
      `Fotos ${values.plan ? 'a ligar' : 'ligadas'} pelo id (jogadores e técnicos): escalados recentes ${r.linked[0]} · elenco atual ${r.linked[1]} · resto ${r.linked[2]}` +
        ` · assets novos ${r.registered} · já sabidamente sem foto ${r.skippedMissing}`,
    );
  }

  const before = await assets.counts();
  console.log(
    `core.asset: ${before.total} · espelhados: ${before.stored} · ausentes (404/bloqueados): ${before.missing} · pendentes: ${before.pending}`,
  );

  if (values['so-limpeza']) {
    const cleanup = await assets.cleanupLogos(new Date(), { dryRun: values.plan });
    console.log(logoCleanupLine(cleanup, values.plan ? 'a limpar' : 'limpos'));
    const images = await assets.cleanupImages(new Date(), { dryRun: values.plan });
    console.log(imageCleanupLine(images, values.plan ? 'a limpar' : 'limpas'));
  } else if (values.plan) {
    const report = await runAssetMirror({
      assets,
      objects: {
        put: async () => {},
        head: async () => undefined,
        get: async () => undefined,
        delete: async () => {},
      },
      denylist,
      dryRun: true,
      includeMissing: values['retentar-ausentes'],
      personPhotos,
      limit: values.limite ? Number(values.limite) : undefined,
      pathPrefix: values.caminho,
      ids: localDir ? (await LocalMediaSource.open(localDir)).ids() : undefined,
    });
    // os assets que o registro pelo id criaria ainda não existem: entram os que caem no --caminho
    const limit = values.limite ? Number(values.limite) : Infinity;
    const registered = newPhotosUnder(photoPreview, values.caminho);
    const pending = Math.min(limit, report.pending + registered);
    console.log(`A baixar nesta execução: ${pending} (nenhuma chamada à API de dados).`);
    console.log(logoCleanupLine(report.logoCleanup, 'a limpar'));
    if (report.photoCleanup) console.log(`Fotos genéricas já gravadas a desligar: ${report.photoCleanup}`);
    console.log(imageCleanupLine(report.imageCleanup, 'a limpar'));
    // como na execução: --fotos e --origem-local não espelham os logos de emissoras
    if (!personPhotos && !localDir) {
      const logos = await runBroadcasterLogoMirror({
        db,
        objects: {
          put: async () => {},
          head: async () => undefined,
          get: async () => undefined,
          delete: async () => {},
        },
        dryRun: true,
        includeMissing: values['retentar-ausentes'],
      });
      console.log(`Logos de emissoras a baixar: ${logos.pending}.`);
    }
  } else {
    const objects = objectStoreFromEnv();
    const local = localDir ? await LocalMediaSource.open(localDir) : undefined;
    if (local) console.log(`Pacote local ${localDir}: ${local.size} URLs resolvidas (baixadas ou 404).`);
    const [run] = await db.insert(jobRun).values({ job: 'assets:mirror', status: 'running' }).returning();
    // SIGTERM (deploy, fim do scheduler): termina os downloads em andamento, grava o cursor e sai
    const stop = new AbortController();
    process.once('SIGTERM', () => stop.abort());
    process.once('SIGINT', () => stop.abort());
    // o pacote local é um conjunto fechado: sem cursor (o do job agendado fica intacto)
    const cursor = local
      ? undefined
      : mirrorCursorStore(new PgCursorStore(db), {
          pathPrefix: values.caminho,
          includeMissing: values['retentar-ausentes'],
        });
    if (values['do-inicio']) await cursor?.save({});
    try {
      let done = 0;
      const report = await runAssetMirror({
        assets,
        objects,
        denylist,
        fetcher: local,
        ids: local?.ids(),
        concurrency: Number(values.concorrencia ?? (local ? 8 : 3)),
        delayMs: Number(values['pausa-ms'] ?? (local ? 0 : 250)),
        includeMissing: values['retentar-ausentes'],
        personPhotos,
        limit: values.limite ? Number(values.limite) : undefined,
        pathPrefix: values.caminho,
        cursor,
        signal: stop.signal,
        onProgress: (e) => {
          if (e.type === 'aborted') console.warn(e.reason);
          else if (++done % 100 === 0) console.log(`  ${done} processados...`);
          if (e.type === 'failed') console.warn(`  falha ${e.asset.sourceUrl}: ${e.reason}`);
        },
      });
      // logos que voltaram (--retentar-ausentes): religa times e competições pelo par id ↔ logo do raw
      const relinked = report.recoveredLogos.length
        ? await relinkRecoveredLogos(db, report.recoveredLogos)
        : undefined;
      // --fotos é só fotos: os logos de emissoras ficam para a execução normal (e para a próxima, se veio o SIGTERM)
      const logos =
        personPhotos || local || stop.signal.aborted
          ? undefined
          : await runBroadcasterLogoMirror({
              db,
              objects,
              includeMissing: values['retentar-ausentes'],
            });
      for (const f of logos?.failures ?? []) console.warn(`  logo de emissora ${f.url}: ${f.reason}`);
      objects.close();
      const stats = {
        ...report,
        ...(logos && { broadcasterLogos: { ...logos, failures: logos.failures.slice(0, 20) } }),
        ...(relinked && { relinked: { ...relinked, unresolved: relinked.unresolved.slice(0, 50) } }),
        failures: report.failures.slice(0, 50),
        notFoundUrls: report.notFoundUrls.slice(0, 50),
      };
      // erro inesperado (storage, banco) não é falha transitória da CDN: o job fica com erro mesmo sem abortar
      const error =
        report.aborted ??
        (report.errors ? `${report.errors} assets falharam com erro inesperado (ver stats.failures)` : null);
      await db
        .update(jobRun)
        .set({ status: error ? 'error' : 'ok', finishedAt: new Date(), stats, error })
        .where(eq(jobRun.id, run!.id));
      console.log(
        `Espelhados: ${report.stored} (${(report.bytes / 1024).toFixed(0)} KiB) · 404: ${report.notFound} · bloqueados: ${report.denied} · fotos genéricas: ${report.placeholders} · logos genéricos: ${report.placeholderLogos} · outras imagens genéricas: ${report.placeholderImages} · desvinculados: ${report.unlinked} · falhas: ${report.failed}`,
      );
      console.log(logoCleanupLine(report.logoCleanup, 'limpos'));
      if (report.cursor)
        console.log(
          `Cursor: ${report.cursor.retomou ? 'retomou de onde a anterior parou' : 'começou do início da fila'}` +
            (report.cursor.interrompida
              ? ' · interrompida (SIGTERM): a próxima continua daqui'
              : report.cursor.fimDaVolta
                ? ' · fila percorrida: a próxima recomeça do início'
                : ' · a próxima continua daqui'),
        );
      if (report.photoCleanup) console.log(`Fotos genéricas já gravadas desligadas: ${report.photoCleanup}`);
      console.log(imageCleanupLine(report.imageCleanup, 'limpas'));
      if (relinked) {
        console.log(
          `Logos que voltaram: ${report.recoveredLogos.length} · times religados: ${relinked.participants} · competições religadas: ${relinked.competitions}`,
        );
        for (const url of relinked.unresolved.slice(0, 20))
          console.warn(
            `  sem resposta no raw que diga de quem é ${url}: religa na próxima normalização do catálogo`,
          );
      }
      if (personPhotos) await warnRepeatedPhotos();
      if (logos) {
        console.log(
          `Logos de emissoras: ${logos.stored} espelhados · 404: ${logos.notFound} · recusados: ${logos.rejected} · falhas: ${logos.failed}`,
        );
      }
      if (ASSETS_PUBLIC_BASE_URL) {
        console.log(`URLs públicas: ${publicAssetUrl('<storage_key>', ASSETS_PUBLIC_BASE_URL)}`);
      }
      if (error) {
        if (!report.aborted) console.warn(error);
        process.exitCode = 1;
      }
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

/** Assets de foto que a prévia do registro pelo id criaria sob `--caminho` (todos, sem ele). */
function newPhotosUnder(preview: PhotoRegistrationPreview | undefined, path: string | undefined): number {
  if (!preview) return 0;
  const under = (url: string) => !path || new URL(url).pathname.startsWith(mediaPathPrefix(path));
  return (
    (under(playerPhotoUrl('0')) ? preview.registeredByKind.player : 0) +
    (under(coachPhotoUrl('0')) ? preview.registeredByKind.coach : 0)
  );
}

function imageCleanupLine(c: ImageCleanup, verb: string): string {
  return (
    `Imagens genéricas de estádio, circuito, bandeira, lutador e piloto já gravadas ${verb}: ${c.placeholders}` +
    ` · desligados de imagem ausente: estádios ${c.venues} · países ${c.countries} · pessoas ${c.people}` +
    ` · times ${c.participants} · competições ${c.competitions}`
  );
}

function logoCleanupLine(c: LogoCleanup, verb: string): string {
  return `Logos genéricos já gravados ${verb}: ${c.placeholders} · times sem logo: ${c.participants} · competições sem logo: ${c.competitions}`;
}

/** Hash de foto de pessoa repetido em muitas pessoas costuma ser imagem genérica ainda não catalogada. */
async function warnRepeatedPhotos(): Promise<void> {
  const rows = await db.execute<{ sha256: string; n: number; url: string }>(sql`
    select sha256, count(*)::int as n, min(source_url) as url
    from core.asset
    where kind in ('player', 'coach') and sha256 is not null
    group by 1
    having count(*) >= 20
    order by 2 desc
  `);
  for (const r of rows.filter((r) => !PLACEHOLDER_PHOTO_SHA256.has(r.sha256))) {
    console.warn(`  hash repetido em ${r.n} fotos (ex.: ${r.url}): ${r.sha256} — imagem genérica?`);
  }
}
