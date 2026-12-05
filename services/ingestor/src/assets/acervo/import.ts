/**
 * Importação de um acervo customizado de logos: espelha no storage os logos com vínculo no manifesto
 * (com a nossa nomenclatura, `acervoStorageKey`), grava core.asset com `origin = acervo` (paleta incluída) e liga o asset em
 * `custom_logo_asset_id` do time ou da competição — o logo do fornecedor (`logo_asset_id`) nunca é
 * tocado. Os outros formatos do mesmo escudo (SVG, PNG e WebP do pacote) vão para o storage com a mesma
 * nomenclatura e ficam em `core.asset.variants`, publicados pela API em `logo_formats`; do PNG saem
 * PNG e WebP em 64, 128, 256 e 512 px (`variants.sizes`, `logo_sizes` na API; o 512 só quando o PNG do pacote
 * não é já um quadrado de 512). Idempotente: o mesmo manifesto roda de novo sem regravar nada; logo que perdeu o vínculo no
 * manifesto sai do time (o asset fica, sem apagar nada). A API só mostra esses logos com a flag
 * ASSETS_CUSTOM_LOGOS ligada.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { normalizeName } from '@galaxie/knowledge';
import {
  ASSET_SIZES,
  asset,
  competition,
  country,
  event,
  eventParticipant,
  participant,
  providerMap,
  teamProfile,
  type AssetRasterFormat,
  type AssetVariants,
  type Database,
} from '@galaxie/db';
import { PANEL_ACERVO, panelCrestTargets } from '@galaxie/db/crests';
import { publishTeamLogoChanges, teamsUsing } from '../asset-store.js';
import {
  CREST_RASTER_PX,
  crestPng512,
  crestStorageKey,
  imageInfo,
  paletteFromPng,
  paletteFromSvg,
  sizedLogos,
  squareLogo512,
  unsafeSvgReason,
  type AssetPalette,
} from '@galaxie/crests';
import type { ObjectStore } from '../object-store.js';
import { LOGO_FORMATS, type AcervoLogo, type AcervoManifest, type LogoFormat } from './manifest.js';
import type { MatchTarget } from './match.js';
import type { CountryRow } from './plan.js';

/** Rastro interno no asset (nunca publicado): o acervo e o arquivo do pacote, único por arquivo. */
export const acervoSourceUrl = (id: string, file: string) => `acervo://${id}/${file}`;

const FORMAT_TYPES: Record<LogoFormat, string> = {
  svg: 'image/svg+xml',
  png: 'image/png',
  webp: 'image/webp',
};

/** Formatos do logo: os do manifesto, ou (manifesto antigo, sem `formats`) o servido e o PNG da paleta. */
export function logoFormats(logo: AcervoLogo): Partial<Record<LogoFormat, string>> {
  if (logo.formats && Object.keys(logo.formats).length) return logo.formats;
  const out: Partial<Record<LogoFormat, string>> = {};
  for (const file of [logo.file, logo.palette_file]) {
    const ext = file?.split('.').pop()?.toLowerCase() as LogoFormat | undefined;
    if (file && ext && LOGO_FORMATS.includes(ext)) out[ext] ??= file;
  }
  return out;
}

/**
 * Chave publicada no storage (e na URL que a API devolve): só a nossa nomenclatura — tipo, id do nosso
 * time ou competição e o começo do sha256 (`crestStorageKey`, a mesma do escudo enviado no painel).
 * null para tipo não aceito.
 */
export const acervoStorageKey = (
  kind: AcervoLogo['kind'],
  targetId: string,
  sha256: string,
  contentType: string,
): string | null => crestStorageKey(kind, targetId, sha256, contentType);

/**
 * Times (clubes e seleções) e competições do futebol, com nomes e apelidos da base semântica, as
 * competições em que cada time tem jogos e, nas seleções, os nomes do país em todos os idiomas
 * ("País de Gales" acha a seleção "Wales").
 */
export async function loadTargets(db: Database): Promise<MatchTarget[]> {
  const teams = await db
    .select({
      id: participant.id,
      kind: participant.kind,
      name: participant.name,
      shortName: participant.shortName,
      country: participant.countryCode,
      profileNames: teamProfile.names,
      labels: teamProfile.labels,
      nicknames: teamProfile.nicknames,
    })
    .from(participant)
    .leftJoin(teamProfile, eq(teamProfile.participantId, participant.id))
    .where(and(eq(participant.sport, 'football'), inArray(participant.kind, ['club', 'national_team'])));
  const comps = await db
    .select({
      id: competition.id,
      name: competition.name,
      country: competition.countryCode,
      labels: competition.labels,
    })
    .from(competition)
    .where(eq(competition.sport, 'football'));
  const played = await db
    .selectDistinct({ participantId: eventParticipant.participantId, competitionId: event.competitionId })
    .from(eventParticipant)
    .innerJoin(event, eq(event.id, eventParticipant.eventId))
    .where(and(eq(event.sport, 'football'), isNotNull(event.competitionId)));
  const competitionsOf = new Map<string, Set<string>>();
  for (const r of played) {
    const set = competitionsOf.get(r.participantId) ?? new Set<string>();
    set.add(r.competitionId!);
    competitionsOf.set(r.participantId, set);
  }
  const countryNames = new Map((await loadCountries(db)).map((c) => [c.code, c.names]));

  const out: MatchTarget[] = [];
  const byId = new Map<string, MatchTarget>();
  for (const t of teams) {
    let target = byId.get(t.id);
    if (!target) {
      target = {
        id: t.id,
        kind: 'team',
        country: t.country,
        name: t.name,
        names: [{ value: t.name, weight: 1 }],
        competitions: competitionsOf.get(t.id) ?? new Set(),
      };
      if (t.kind === 'national_team') {
        target.national = true;
        const names = countryNames.get(t.country ?? '') ?? [];
        target.mainNational = names.some((v) => normalizeName(v) === normalizeName(t.name));
        for (const v of names) target.names.push({ value: v, weight: 0.98 });
      }
      if (t.shortName) target.names.push({ value: t.shortName, weight: 1 });
      byId.set(t.id, target);
      out.push(target);
    }
    const names = t.profileNames as { official?: string; short?: string } | null;
    if (names?.official) target.names.push({ value: names.official, weight: 0.98 });
    if (names?.short) target.names.push({ value: names.short, weight: 0.98 });
    for (const v of Object.values(t.labels ?? {})) if (v) target.names.push({ value: v, weight: 0.95 });
    for (const v of t.nicknames ?? []) target.names.push({ value: v, weight: 0.8 });
  }
  for (const c of comps) {
    const target: MatchTarget = {
      id: c.id,
      kind: 'competition',
      country: c.country,
      name: c.name,
      names: [{ value: c.name, weight: 1 }],
    };
    for (const v of Object.values(c.labels ?? {})) if (v) target.names.push({ value: v, weight: 0.97 });
    out.push(target);
  }
  return out;
}

/** Liga da api-sports → id da competição no nosso cadastro (futebol). */
export async function loadLeagueCompetitions(db: Database): Promise<Map<number, string>> {
  const rows = await db
    .select({ providerId: providerMap.providerId, entityId: providerMap.entityId })
    .from(providerMap)
    .where(
      and(
        eq(providerMap.provider, 'api-sports'),
        eq(providerMap.sport, 'football'),
        eq(providerMap.entityType, 'competition'),
      ),
    );
  return new Map(rows.map((r) => [Number(r.providerId), r.entityId]));
}

export async function loadCountries(db: Database): Promise<CountryRow[]> {
  const rows = await db.select({ code: country.code, name: country.name }).from(country);
  return rows.map((r) => ({
    code: r.code,
    names: Object.values(r.name ?? {}).filter((v): v is string => !!v),
  }));
}

export interface ImportOptions {
  db: Database;
  objects: ObjectStore;
  manifest: AcervoManifest;
  /** Pasta do pacote (onde estão os arquivos do manifesto). Sem ela, só desliga o que saiu do manifesto. */
  dir: string;
  now?: Date;
  /** Só conta, sem gravar nada. */
  dryRun?: boolean;
  /** Logos por lote (cada lote lê os arquivos, grava o storage e o banco). Padrão 50. */
  batchSize?: number;
  onProgress?: (event: ImportEvent) => void;
}

export type ImportEvent =
  | { type: 'linked'; key: string; targetId: string; uploaded: boolean }
  | { type: 'skipped'; key: string; reason: string };

export interface ImportReport {
  /** Logos com vínculo no manifesto (auto + manual). */
  linked: number;
  /** Objetos gravados no storage nesta execução (os demais já estavam lá com o mesmo hash). */
  uploaded: number;
  /** Vínculos de times/competições que mudaram nesta execução. */
  changed: number;
  /** Times/competições que perderam o logo do acervo (saíram do manifesto ou mudaram de logo). */
  detached: number;
  /** Logos com vínculo cujo alvo não existe mais no banco, ou com arquivo divergente do manifesto. */
  skipped: number;
  /**
   * Times e competições com escudo enviado no painel (Ajustes → Escudos): ficam com o do painel, que é a
   * decisão mais recente. Para voltar ao do pacote, Voltar no painel.
   */
  panel: number;
}

const sha256 = (buf: Uint8Array) => createHash('sha256').update(buf).digest('hex');

function paletteOf(
  file: Uint8Array,
  contentType: string,
  paletteFile: Uint8Array | undefined,
): AssetPalette | null {
  if (paletteFile) return paletteFromPng(paletteFile);
  return contentType === 'image/svg+xml' ? paletteFromSvg(file) : paletteFromPng(file);
}

/** Logo do manifesto com vínculo (auto ou manual): o que a importação liga. */
export type WantedLogo = AcervoLogo & { target_id: string };

export function wantedLogos(manifest: AcervoManifest): WantedLogo[] {
  return manifest.logos.filter(
    (l): l is WantedLogo => !!l.target_id && (l.match === 'auto' || l.match === 'manual'),
  );
}

/** Alvos (`team:<id>`, `competition:<id>`) que existem neste banco: o manifesto pode ter sido gerado em outro. */
export async function existingTargets(db: Database, wanted: readonly WantedLogo[]): Promise<Set<string>> {
  const existing = new Set<string>();
  for (const kind of ['team', 'competition'] as const) {
    const table = kind === 'team' ? participant : competition;
    const ids = wanted.filter((l) => l.kind === kind).map((l) => l.target_id);
    for (let i = 0; i < ids.length; i += 1000) {
      const rows = await db
        .select({ id: table.id })
        .from(table)
        .where(inArray(table.id, ids.slice(i, i + 1000)));
      for (const r of rows) existing.add(`${kind}:${r.id}`);
    }
  }
  return existing;
}

export const emptyImportReport = (): ImportReport => ({
  linked: 0,
  uploaded: 0,
  changed: 0,
  detached: 0,
  skipped: 0,
  panel: 0,
});

/** Os tamanhos fixos (tamanho → formatos) que a importação gera para esta origem: os mesmos ramos do `importLot`. */
function expectedSizes(variants: AssetVariants, fromSvg: boolean): Map<number, AssetRasterFormat[]> {
  const both: AssetRasterFormat[] = ['png', 'webp'];
  const out = new Map<number, AssetRasterFormat[]>();
  // SVG renderizado em 512: todos os tamanhos, o 512 inclusive
  if (fromSvg) {
    for (const size of ASSET_SIZES) out.set(size, both);
    return out;
  }
  const w = variants.png?.width ?? 0;
  const h = variants.png?.height ?? 0;
  const side = Math.max(w, h);
  for (const size of ASSET_SIZES) if (size < side || (size === side && w !== h)) out.set(size, both);
  // PNG do pacote já é o 512, mas o WebP não: o WebP de 512 sai do PNG
  if (
    w === CREST_RASTER_PX &&
    h === CREST_RASTER_PX &&
    (variants.webp?.width !== CREST_RASTER_PX || variants.webp?.height !== CREST_RASTER_PX)
  )
    out.set(CREST_RASTER_PX, ['webp']);
  return out;
}

/**
 * Os tamanhos fixos que o asset já tem, quando servem de novo: mesmo arquivo principal e mesmos SVG/PNG/WebP de
 * origem (os tamanhos saem deles), o conjunto completo que esta origem gera (uma importação que falhou no meio, ou de
 * antes de um tamanho novo, refaz) e cada tamanho ainda no storage com o mesmo sha256. Senão, `null`.
 */
async function reusableSizes(
  db: Database,
  objects: ImportOptions['objects'],
  sourceUrl: string,
  hash: string,
  variants: AssetVariants,
  fromSvg: boolean,
): Promise<AssetVariants['sizes'] | null> {
  const [prev] = await db
    .select({ sha256: asset.sha256, variants: asset.variants })
    .from(asset)
    .where(eq(asset.sourceUrl, sourceUrl));
  const sizes = prev?.variants?.sizes;
  if (!prev || prev.sha256 !== hash || !sizes) return null;
  for (const format of ['svg', 'png', 'webp'] as const)
    if ((prev.variants?.[format]?.sha256 ?? null) !== (variants[format]?.sha256 ?? null)) return null;
  const expected = expectedSizes(variants, fromSvg);
  if (!expected.size) return null;
  for (const [size, formats] of expected)
    for (const format of formats) {
      const v = sizes[`${size}` as keyof typeof sizes]?.[format];
      if (!v || (await objects.head(v.storage_key))?.sha256 !== v.sha256) return null;
    }
  return sizes;
}

/**
 * Um lote: grava no storage, regrava o asset e liga cada logo ao time ou à competição. Idempotente (rodar o mesmo
 * lote de novo não regrava nada). Logo com arquivo divergente entra em `keep`: não grava e não desliga o vínculo que
 * já existe. Soma em `report`.
 */
export async function importLot(
  options: Omit<ImportOptions, 'batchSize'>,
  logos: readonly WantedLogo[],
  existing: ReadonlySet<string>,
  report: ImportReport,
  keep: Set<string>,
): Promise<void> {
  const { db, objects, manifest } = options;
  const id = manifest.acervo.id;
  const now = options.now ?? new Date();
  const emit = options.onProgress ?? (() => {});
  // escudo enviado no painel vale sobre o do pacote: a importação não troca nem desliga
  const panel = await panelCrestTargets(db, {
    team: logos.filter((l) => l.kind === 'team').map((l) => l.target_id),
    competition: logos.filter((l) => l.kind === 'competition').map((l) => l.target_id),
  });
  const assetIdFor = new Map<string, string>(); // `${kind}:${target}` → asset.id
  for (const logo of logos) {
    if (!existing.has(`${logo.kind}:${logo.target_id}`)) {
      report.skipped += 1;
      emit({ type: 'skipped', key: logo.key, reason: `alvo ${logo.target_id} não existe neste banco` });
      continue;
    }
    if (panel.has(`${logo.kind}:${logo.target_id}`)) {
      report.panel += 1;
      emit({ type: 'skipped', key: logo.key, reason: 'escudo enviado no painel (fica o do painel)' });
      continue;
    }
    report.linked += 1;
    const sourceUrl = acervoSourceUrl(id, logo.file);
    if (options.dryRun) {
      emit({ type: 'linked', key: logo.key, targetId: logo.target_id, uploaded: false });
      continue;
    }
    const body = new Uint8Array(readFileSync(join(options.dir, logo.file)));
    const hash = sha256(body);
    if (hash !== logo.sha256) {
      report.linked -= 1;
      report.skipped += 1;
      keep.add(`${logo.kind}:${logo.target_id}`);
      emit({ type: 'skipped', key: logo.key, reason: 'arquivo diferente do manifesto (rode --mapear)' });
      continue;
    }
    const info = imageInfo(body);
    const unsafe = info.contentType === 'image/svg+xml' ? unsafeSvgReason(body) : null;
    if (unsafe) {
      report.linked -= 1;
      report.skipped += 1;
      keep.add(`${logo.kind}:${logo.target_id}`);
      emit({ type: 'skipped', key: logo.key, reason: `SVG recusado: ${unsafe}` });
      continue;
    }
    const storageKey = acervoStorageKey(logo.kind, logo.target_id, hash, info.contentType);
    if (!storageKey) {
      report.linked -= 1;
      report.skipped += 1;
      keep.add(`${logo.kind}:${logo.target_id}`);
      emit({
        type: 'skipped',
        key: logo.key,
        reason: `tipo não aceito (${info.contentType}): só SVG, PNG e WebP`,
      });
      continue;
    }
    const head = await objects.head(storageKey);
    const uploaded = head?.sha256 !== hash;
    if (uploaded) {
      await objects.put(storageKey, body, info.contentType, hash);
      report.uploaded += 1;
    }
    // os demais formatos do mesmo escudo: arquivo inválido fica de fora sem derrubar o logo
    const variants: AssetVariants = {};
    let pngBody: Uint8Array | null = info.contentType === 'image/png' ? body : null;
    for (const [format, file] of Object.entries(logoFormats(logo)) as [LogoFormat, string][]) {
      if (file === logo.file) {
        variants[format] = {
          storage_key: storageKey,
          sha256: hash,
          bytes: body.length,
          width: info.width,
          height: info.height,
        };
        continue;
      }
      const vBody = new Uint8Array(readFileSync(join(options.dir, file)));
      const vInfo = imageInfo(vBody);
      const vUnsafe = vInfo.contentType === 'image/svg+xml' ? unsafeSvgReason(vBody) : null;
      if (vInfo.contentType !== FORMAT_TYPES[format] || vUnsafe) {
        emit({
          type: 'skipped',
          key: `${logo.key}.${format}`,
          reason: vUnsafe ? `SVG recusado: ${vUnsafe}` : `não é ${format}`,
        });
        continue;
      }
      const vHash = sha256(vBody);
      const vKey = acervoStorageKey(logo.kind, logo.target_id, vHash, vInfo.contentType)!;
      if ((await objects.head(vKey))?.sha256 !== vHash) {
        await objects.put(vKey, vBody, vInfo.contentType, vHash);
        report.uploaded += 1;
      }
      variants[format] = {
        storage_key: vKey,
        sha256: vHash,
        bytes: vBody.length,
        width: vInfo.width,
        height: vInfo.height,
      };
      if (format === 'png') pngBody = vBody;
    }
    // tamanhos fixos (64/128/256/512) do PNG em PNG e WebP: falha aqui não derruba o logo. Quando o pacote tem
    // SVG e um PNG que não é um quadrado de 512, a fonte é o SVG renderizado em 512: o 512 sai do tamanho certo
    // em vez de ficar sem, e os menores saem nítidos. Logo só em SVG segue sem tamanhos, como antes.
    const svgBody =
      variants.svg &&
      variants.png &&
      (variants.png.width !== CREST_RASTER_PX || variants.png.height !== CREST_RASTER_PX)
        ? new Uint8Array(readFileSync(join(options.dir, logoFormats(logo).svg!)))
        : null;
    let sizeSource = pngBody;
    // rodar de novo sem mudança: os tamanhos já gravados valem (renderizar e comprimir 8 arquivos por escudo é o
    // passo caro da importação: ~2 s por logo). Só reaproveita quando os formatos de origem são os mesmos e cada
    // arquivo segue no storage; uma troca no renderizador só chega ao escudo quando o arquivo do pacote muda.
    const previousSizes =
      sizeSource || svgBody
        ? await reusableSizes(db, objects, sourceUrl, hash, variants, svgBody !== null)
        : null;
    if (previousSizes) {
      variants.sizes = previousSizes;
      sizeSource = null;
    } else if (svgBody) {
      try {
        sizeSource = await crestPng512(svgBody, 'image/svg+xml');
      } catch (err) {
        emit({ type: 'skipped', key: `${logo.key}.svg512`, reason: `SVG não renderizado: ${String(err)}` });
      }
    }
    if (sizeSource) {
      try {
        const sizedList = await sizedLogos(sizeSource);
        // o PNG do SVG já é o quadrado de 512: entra como o 512, em PNG e WebP
        if (sizeSource !== pngBody) sizedList.push(...(await squareLogo512(sizeSource)));
        // PNG do pacote já é o 512, mas o WebP não: o WebP de 512 sai do PNG, para o 512 ter os dois formatos
        else if (
          variants.png?.width === CREST_RASTER_PX &&
          variants.png?.height === CREST_RASTER_PX &&
          (variants.webp?.width !== CREST_RASTER_PX || variants.webp?.height !== CREST_RASTER_PX)
        )
          sizedList.push(...(await squareLogo512(sizeSource)).filter((l) => l.format === 'webp'));
        for (const sized of sizedList) {
          const sHash = sha256(sized.body);
          const sKey = acervoStorageKey(logo.kind, logo.target_id, sHash, sized.contentType)!;
          if ((await objects.head(sKey))?.sha256 !== sHash) {
            await objects.put(sKey, sized.body, sized.contentType, sHash);
            report.uploaded += 1;
          }
          const bySize = ((variants.sizes ??= {})[`${sized.size}`] ??= {});
          bySize[sized.format] = {
            storage_key: sKey,
            sha256: sHash,
            bytes: sized.body.length,
            width: sized.size,
            height: sized.size,
          };
        }
      } catch (err) {
        emit({ type: 'skipped', key: `${logo.key}.sizes`, reason: `tamanhos não gerados: ${String(err)}` });
      }
    }
    const paletteBody = logo.palette_file
      ? new Uint8Array(readFileSync(join(options.dir, logo.palette_file)))
      : undefined;
    const values = {
      kind: logo.kind === 'team' ? ('team_logo' as const) : ('league_logo' as const),
      sourceUrl,
      storageKey,
      sha256: hash,
      width: info.width,
      height: info.height,
      bytes: body.length,
      fetchedAt: now,
      palette: paletteOf(body, info.contentType, paletteBody),
      origin: 'acervo' as const,
      acervo: id,
      variants,
    };
    const { sourceUrl: _url, ...updatable } = values;
    // a regravação de um asset já ligado e o aviso aos times que o usam saem juntos: se um item seguinte
    // falhar, o que já foi gravado já foi publicado
    const row = await db.transaction(async (tx) => {
      const [upserted] = await tx
        .insert(asset)
        .values(values)
        .onConflictDoUpdate({
          target: asset.sourceUrl,
          set: updatable,
          // só regrava quando algo mudou: rodar de novo não toca o banco
          setWhere: sql`${asset.sha256} is distinct from ${hash} or ${asset.storageKey} is distinct from ${storageKey} or ${asset.palette} is null or ${asset.variants} is distinct from ${JSON.stringify(variants)}::jsonb`,
        })
        .returning({ id: asset.id });
      if (upserted) await publishTeamLogoChanges(tx, await teamsUsing(tx, [upserted.id]));
      return upserted;
    });
    const assetId =
      row?.id ?? (await db.select({ id: asset.id }).from(asset).where(eq(asset.sourceUrl, sourceUrl)))[0]!.id;
    assetIdFor.set(`${logo.kind}:${logo.target_id}`, assetId);
    emit({ type: 'linked', key: logo.key, targetId: logo.target_id, uploaded });
  }
  if (options.dryRun || !assetIdFor.size) return;
  await db.transaction(async (tx) => {
    // times ligados: purgados do cache da API pelo change feed (os regravados já foram)
    const teams: string[] = [];
    for (const [ref, assetId] of assetIdFor) {
      const [kind, targetId] = ref.split(':') as ['team' | 'competition', string];
      const table = kind === 'team' ? participant : competition;
      const updated = await tx
        .update(table)
        .set({ customLogoAssetId: assetId, updatedAt: sql`now()` })
        .where(
          and(
            eq(table.id, targetId),
            sql`${table.customLogoAssetId} is distinct from ${assetId}`,
            // enviado no painel durante a importação: fica o do painel
            sql`not exists (select 1 from ${asset} where ${asset.id} = ${table.customLogoAssetId} and ${asset.acervo} = ${PANEL_ACERVO})`,
          ),
        )
        .returning({ id: table.id });
      report.changed += updated.length;
      if (kind === 'team') teams.push(...updated.map((u) => u.id));
    }
    await publishTeamLogoChanges(tx, teams);
  });
}

/**
 * Depois de todos os lotes: quem aponta para um asset deste acervo que não é o do manifesto perde o vínculo (saiu do
 * manifesto ou mudou de logo), salvo os de `keep` (arquivo divergente). Na prévia só conta. Devolve quantos.
 */
export async function detachRemoved(
  db: Database,
  id: string,
  wanted: readonly WantedLogo[],
  keep: ReadonlySet<string> = new Set(),
  dryRun = false,
): Promise<number> {
  const stale = (await linkedToAcervo(db, id)).filter(
    (r) => !wanted.some((l) => matches(l, r)) && !keep.has(`${r.kind}:${r.targetId}`),
  );
  if (dryRun || !stale.length) return stale.length;
  await db.transaction(async (tx) => {
    for (const r of stale) {
      const table = r.kind === 'team' ? participant : competition;
      await tx
        .update(table)
        .set({ customLogoAssetId: null, updatedAt: sql`now()` })
        .where(and(eq(table.id, r.targetId), eq(table.customLogoAssetId, r.assetId)));
    }
    await publishTeamLogoChanges(
      tx,
      stale.filter((r) => r.kind === 'team').map((r) => r.targetId),
    );
  });
  return stale.length;
}

export interface AcervoLot {
  /** Estável entre tentativas: país, número e um resumo das chaves (manifesto que mudou refaz o lote). */
  id: string;
  /** Para o progresso: "BR (1/2)". */
  label: string;
  logos: WantedLogo[];
}

/** Lotes por país, cada um com até `size` escudos, na ordem do país e da chave. */
export function acervoLots(wanted: readonly WantedLogo[], size = 100): AcervoLot[] {
  const byCountry = new Map<string, WantedLogo[]>();
  for (const l of [...wanted].sort(
    (a, b) => a.country.localeCompare(b.country) || a.key.localeCompare(b.key),
  )) {
    const list = byCountry.get(l.country) ?? [];
    list.push(l);
    byCountry.set(l.country, list);
  }
  const lots: AcervoLot[] = [];
  for (const [country, logos] of byCountry) {
    const parts = Math.ceil(logos.length / size);
    for (let i = 0; i < parts; i++) {
      const chunk = logos.slice(i * size, (i + 1) * size);
      const digest = createHash('sha256')
        .update(chunk.map((l) => `${l.key}:${l.sha256}:${l.target_id}`).join('\n'))
        .digest('hex')
        .slice(0, 8);
      lots.push({
        id: `${country}#${i + 1}:${digest}`,
        label: parts > 1 ? `${country} (${i + 1}/${parts})` : country,
        logos: chunk,
      });
    }
  }
  return lots;
}

export async function importAcervo(options: ImportOptions): Promise<ImportReport> {
  const { db, manifest } = options;
  const batchSize = options.batchSize ?? 50;
  const report = emptyImportReport();
  const wanted = wantedLogos(manifest);
  const existing = await existingTargets(db, wanted);
  // logo com arquivo divergente: não grava, mas também não desliga o vínculo que já existe
  const keep = new Set<string>();
  for (let i = 0; i < wanted.length; i += batchSize)
    await importLot(options, wanted.slice(i, i + batchSize), existing, report, keep);
  report.detached = await detachRemoved(db, manifest.acervo.id, wanted, keep, options.dryRun);
  return report;
}

interface LinkedRow {
  kind: 'team' | 'competition';
  targetId: string;
  assetId: string;
  sourceUrl: string;
}

const matches = (l: AcervoLogo, r: LinkedRow) =>
  l.kind === r.kind && l.target_id === r.targetId && r.sourceUrl.endsWith(`/${l.file}`);

/** Times e competições ligados hoje a algum asset do acervo. */
async function linkedToAcervo(db: Pick<Database, 'select'>, id: string): Promise<LinkedRow[]> {
  const teams = await db
    .select({ targetId: participant.id, assetId: asset.id, sourceUrl: asset.sourceUrl })
    .from(participant)
    .innerJoin(asset, eq(asset.id, participant.customLogoAssetId))
    .where(and(isNotNull(participant.customLogoAssetId), eq(asset.acervo, id)));
  const comps = await db
    .select({ targetId: competition.id, assetId: asset.id, sourceUrl: asset.sourceUrl })
    .from(competition)
    .innerJoin(asset, eq(asset.id, competition.customLogoAssetId))
    .where(and(isNotNull(competition.customLogoAssetId), eq(asset.acervo, id)));
  return [
    ...teams.map((r) => ({ ...r, kind: 'team' as const })),
    ...comps.map((r) => ({ ...r, kind: 'competition' as const })),
  ];
}

/**
 * Desliga todos os vínculos de um acervo (times e competições voltam ao logo do fornecedor mesmo com a
 * flag ligada). Os assets e os objetos no storage ficam: reimportar religa sem baixar nada.
 */
export async function detachAcervo(db: Database, id: string, dryRun = false): Promise<number> {
  const rows = await linkedToAcervo(db, id);
  if (dryRun || !rows.length) return rows.length;
  await db.transaction(async (tx) => {
    for (const r of rows) {
      const table = r.kind === 'team' ? participant : competition;
      await tx
        .update(table)
        .set({ customLogoAssetId: null, updatedAt: sql`now()` })
        .where(eq(table.id, r.targetId));
    }
    await publishTeamLogoChanges(
      tx,
      rows.filter((r) => r.kind === 'team').map((r) => r.targetId),
    );
  });
  return rows.length;
}
