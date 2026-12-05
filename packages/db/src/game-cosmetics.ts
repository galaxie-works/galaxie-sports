/**
 * Cosméticos do Perfil público (#1282): molduras, fundos e títulos. Tudo se ganha, nada se compra.
 *
 * O destrave não tem tabela própria: sai do que o Perfil já tem no programa, sempre na hora da leitura.
 *  - `level`: o maior total de Pontos que o Perfil já teve (`fan.points_ledger`) alcança o mínimo do Nível
 *    (`game.level_def`). Nível não cai, então o cosmético também não sai.
 *  - `collection`: a Coleção está em `game.collection_completed` (#1281).
 *  - `achievement`: o Perfil tem o Degrau pedido, ou um maior, da Conquista (`game.step_grant`, qualquer temporada).
 * Assim não há o que reconciliar quando uma Conquista é religada ou a Coleção fecha pela varredura, e o apagamento
 * do torcedor leva o destrave junto. O que fica gravado é só a escolha (`game.cosmetic_equip`).
 */
import { sql, type SQL } from 'drizzle-orm';
import type { Database } from './client.js';
import type { GameProgramKey } from './game.js';
import {
  GAME_SHOWCASE_MAX,
  gameCosmeticEquip,
  type GameCosmeticKind,
  type GameCosmeticUnlock,
  type GameI18n,
} from './schema/game.js';

export interface GameCosmeticView {
  id: string;
  kind: GameCosmeticKind;
  name: GameI18n;
  animated: boolean;
  unlock: { kind: GameCosmeticUnlock; ref: string; step: number | null };
  owned: boolean;
  equipped: boolean;
}

export interface GameEquipped {
  frame: string | null;
  background: string | null;
  title: string | null;
}

type ProfileKey = GameProgramKey & { profileId: string };

type Ref = string | SQL;

/** O maior total de Pontos que o Perfil já teve no programa (Nível não cai). */
const BEST_POINTS = (tenantId: Ref, programCountry: Ref, profileId: Ref) => sql`
  coalesce((select max(l.points_after) from fan.points_ledger l
             where l.tenant_id = ${tenantId} and l.program_country = ${programCountry}
               and l.profile_id = ${profileId}), 0)`;

/** Destravado, para cada cosmético do Catálogo (a mesma regra da leitura e da escolha). */
const OWNED = (key: ProfileKey) => OWNED_BY(key.tenantId, key.programCountry, key.profileId);

const OWNED_BY = (tenantId: Ref, programCountry: Ref, profileId: Ref) => sql`
  case c.unlock_kind
    when 'level' then ${BEST_POINTS(tenantId, programCountry, profileId)}
                      >= coalesce((select d.min_points from game.level_def d where d.level = c.unlock_ref::smallint),
                                  case when c.unlock_ref = '1' then 0 end)
    when 'collection' then exists (
      select 1 from game.collection_completed cc
       where cc.tenant_id = ${tenantId} and cc.program_country = ${programCountry}
         and cc.profile_id = ${profileId} and cc.collection_id = c.unlock_ref)
    when 'achievement' then exists (
      select 1 from game.step_grant g
       where g.tenant_id = ${tenantId} and g.program_country = ${programCountry}
         and g.profile_id = ${profileId} and g.achievement_id = c.unlock_ref and g.step >= c.unlock_step)
    else false
  end`;

/** O que o Perfil equipou, só o que ele ainda tem destravado (sem linha, nada equipado). */
export async function readEquipped(db: Pick<Database, 'execute'>, key: ProfileKey): Promise<GameEquipped> {
  const rows = await db.execute<{ kind: GameCosmeticKind; id: string }>(sql`
    select c.kind, c.id
      from game.cosmetic_equip e
      join game.catalog_cosmetic c on c.id in (e.frame_id, e.background_id, e.title_id)
     where e.tenant_id = ${key.tenantId} and e.program_country = ${key.programCountry}
       and e.profile_id = ${key.profileId} and ${OWNED(key)}`);
  const out: GameEquipped = { frame: null, background: null, title: null };
  for (const r of rows) out[r.kind] = r.id;
  return out;
}

/**
 * O armário do torcedor: todos os cosméticos do Catálogo, com o que está destravado, o que destrava cada um e o que
 * está equipado. Ordem: tipo (moldura, fundo, título), destravados primeiro, depois o id.
 */
export async function readFanCosmetics(
  db: Pick<Database, 'execute'>,
  key: ProfileKey & { kind?: GameCosmeticKind },
): Promise<{ cosmetics: GameCosmeticView[]; equipped: GameEquipped }> {
  const equipped = await readEquipped(db, key);
  const rows = await db.execute<{
    id: string;
    kind: GameCosmeticKind;
    name: GameI18n;
    animated: boolean;
    unlock_kind: GameCosmeticUnlock;
    unlock_ref: string;
    unlock_step: number | null;
    owned: boolean;
  }>(sql`
    select c.id, c.kind, c.name, c.animated, c.unlock_kind, c.unlock_ref, c.unlock_step, ${OWNED(key)} as owned
      from game.catalog_cosmetic c
     where ${key.kind ? sql`c.kind = ${key.kind}` : sql`true`}
     order by array_position(array['frame', 'background', 'title'], c.kind), 8 desc, c.id`);
  const on = new Set(Object.values(equipped).filter((v): v is string => v !== null));
  return {
    equipped,
    cosmetics: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      name: r.name,
      animated: r.animated,
      unlock: {
        kind: r.unlock_kind,
        ref: r.unlock_ref,
        step: r.unlock_step === null ? null : Number(r.unlock_step),
      },
      owned: r.owned === true,
      equipped: on.has(r.id),
    })),
  };
}

export class CosmeticNotOwnedError extends Error {
  constructor(
    readonly cosmeticId: string,
    readonly reason: 'unknown' | 'wrong_kind' | 'locked',
  ) {
    super(`cosmético ${cosmeticId}: ${reason}`);
  }
}

/**
 * Equipa ou tira (null) a moldura, o fundo e o título. Campo ausente fica como está. Só equipa o que existe, é do
 * tipo certo e está destravado no programa; senão lança `CosmeticNotOwnedError` e não grava nada.
 */
export async function equipCosmetics(
  db: Database,
  key: ProfileKey,
  choice: { [K in GameCosmeticKind]?: string | null | undefined },
): Promise<GameEquipped> {
  const wanted = (Object.entries(choice) as [GameCosmeticKind, string | null | undefined][]).filter(
    (e): e is [GameCosmeticKind, string] => typeof e[1] === 'string',
  );
  if (wanted.length) {
    const rows = await db.execute<{ id: string; kind: GameCosmeticKind; owned: boolean }>(sql`
      select c.id, c.kind, ${OWNED(key)} as owned from game.catalog_cosmetic c
       where c.id in (${sql.join(
         wanted.map(([, id]) => sql`${id}`),
         sql`, `,
       )})`);
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const [kind, id] of wanted) {
      const row = byId.get(id);
      if (!row) throw new CosmeticNotOwnedError(id, 'unknown');
      if (row.kind !== kind) throw new CosmeticNotOwnedError(id, 'wrong_kind');
      if (row.owned !== true) throw new CosmeticNotOwnedError(id, 'locked');
    }
  }
  const set: Partial<Record<'frameId' | 'backgroundId' | 'titleId', string | null>> = {};
  if (choice.frame !== undefined) set.frameId = choice.frame;
  if (choice.background !== undefined) set.backgroundId = choice.background;
  if (choice.title !== undefined) set.titleId = choice.title;
  if (Object.keys(set).length)
    await db
      .insert(gameCosmeticEquip)
      .values({
        tenantId: key.tenantId,
        programCountry: key.programCountry,
        profileId: key.profileId,
        ...set,
      })
      .onConflictDoUpdate({
        target: [gameCosmeticEquip.tenantId, gameCosmeticEquip.programCountry, gameCosmeticEquip.profileId],
        set: { ...set, updatedAt: sql`now()` },
      });
  return readEquipped(db, key);
}

// ─── Vitrine e Perfil público (#1747) ───

/** Vagas da Vitrine pelo Nível: 3 no Nível 1, uma a mais a cada Nível e meio, 9 no Nível 10. */
export function showcaseSlots(level: number): number {
  const l = Math.min(Math.max(Math.trunc(level) || 1, 1), 10);
  return Math.min(3 + Math.floor(((l - 1) * 2) / 3), GAME_SHOWCASE_MAX);
}

export type GameShowcaseKind = 'achievement' | 'collection';

export interface GameShowcaseItem {
  kind: GameShowcaseKind;
  id: string;
  name: GameI18n;
  /** Maior Degrau da Conquista (null na Coleção). */
  step: number | null;
  /** Quando o Degrau saiu ou a Coleção fechou. */
  at: Date;
}

export interface GameShowcase {
  level: number;
  slots: number;
  /** O torcedor já arrumou a Vitrine? Sem isso, ela se enche com o mais recente. */
  custom: boolean;
  items: GameShowcaseItem[];
}

/** `achievement:<id>` ou `collection:<id>`, o formato gravado em `cosmetic_equip.showcase`. */
export const showcaseRef = (kind: GameShowcaseKind, id: string): string => `${kind}:${id}`;

function parseShowcaseRef(ref: string): { kind: GameShowcaseKind; id: string } | null {
  const i = ref.indexOf(':');
  const kind = ref.slice(0, i);
  if (i < 1 || (kind !== 'achievement' && kind !== 'collection')) return null;
  return { kind, id: ref.slice(i + 1) };
}

/**
 * O que o Perfil pode pôr na Vitrine, do mais recente ao mais antigo: as Conquistas com Degrau (o maior, qualquer
 * temporada) e as Coleções completas. Uma Coleção completa vira peça única: as Conquistas dela saem da lista.
 */
async function showcaseCandidates(
  db: Pick<Database, 'execute'>,
  key: ProfileKey,
): Promise<{ level: number; saved: string[] | null; pieces: Map<string, GameShowcaseItem> }> {
  const [head] = await db.execute<{ level: number | null; showcase: string[] | null }>(sql`
    select (select max(d.level) from game.level_def d
             where d.min_points <= ${BEST_POINTS(key.tenantId, key.programCountry, key.profileId)})::int as level,
           (select e.showcase from game.cosmetic_equip e
             where e.tenant_id = ${key.tenantId} and e.program_country = ${key.programCountry}
               and e.profile_id = ${key.profileId}) as showcase`);
  const rows = await db.execute<{
    kind: GameShowcaseKind;
    id: string;
    name: GameI18n;
    step: number | null;
    at: Date | string;
  }>(sql`
    with done as (
      select cc.collection_id, cc.completed_at from game.collection_completed cc
       where cc.tenant_id = ${key.tenantId} and cc.program_country = ${key.programCountry}
         and cc.profile_id = ${key.profileId}
    )
    select 'collection' as kind, c.id, c.name, null::int as step, d.completed_at as at
      from done d join game.catalog_collection c on c.id = d.collection_id
    union all
    -- o Degrau mais alto e a hora em que ele saiu pela primeira vez: numa Conquista por temporada, o 1º Degrau
    -- desta temporada não traz para a frente o 5º do ano passado
    select 'achievement', a.id, a.name, max(g.step)::int,
           (array_agg(g.granted_at order by g.step desc, g.granted_at))[1]
      from game.step_grant g join game.catalog_achievement a on a.id = g.achievement_id
     where g.tenant_id = ${key.tenantId} and g.program_country = ${key.programCountry}
       and g.profile_id = ${key.profileId}
       and (a.collection is null or a.collection not in (select collection_id from done))
     group by a.id, a.name
     order by 5 desc, 2`);
  const pieces = new Map<string, GameShowcaseItem>();
  for (const r of rows)
    pieces.set(showcaseRef(r.kind, r.id), {
      kind: r.kind,
      id: r.id,
      name: r.name,
      step: r.step === null ? null : Number(r.step),
      at: r.at instanceof Date ? r.at : new Date(r.at),
    });
  return { level: Number(head?.level ?? 1), saved: head?.showcase ?? null, pieces };
}

/**
 * A Vitrine do Perfil. Sem arrumação, as vagas pegam o mais recente. Arrumada, vale a ordem do torcedor, só com o
 * que ele ainda tem; a Conquista que entrou numa Coleção completa aparece como a Coleção, uma vez só.
 */
export async function readShowcase(db: Pick<Database, 'execute'>, key: ProfileKey): Promise<GameShowcase> {
  const { level, saved, pieces } = await showcaseCandidates(db, key);
  const slots = showcaseSlots(level);
  if (saved === null) return { level, slots, custom: false, items: [...pieces.values()].slice(0, slots) };
  const collectionOf = saved.some((r) => r.startsWith('achievement:'))
    ? await achievementCollections(db, saved)
    : new Map<string, string>();
  const items: GameShowcaseItem[] = [];
  const seen = new Set<string>();
  for (const ref of saved) {
    let piece = pieces.get(ref);
    if (!piece) {
      // a Conquista arrumada antes da Coleção fechar: a Coleção ocupa o lugar dela
      const col = collectionOf.get(ref);
      piece = col ? pieces.get(showcaseRef('collection', col)) : undefined;
    }
    if (!piece) continue;
    const k = showcaseRef(piece.kind, piece.id);
    if (seen.has(k)) continue;
    seen.add(k);
    items.push(piece);
    if (items.length === slots) break;
  }
  return { level, slots, custom: true, items };
}

async function achievementCollections(
  db: Pick<Database, 'execute'>,
  refs: string[],
): Promise<Map<string, string>> {
  const ids = refs
    .map(parseShowcaseRef)
    .filter((r) => r?.kind === 'achievement')
    .map((r) => r!.id);
  if (!ids.length) return new Map();
  const rows = await db.execute<{ id: string; collection: string }>(sql`
    select id, collection from game.catalog_achievement
     where collection is not null and id in (${sql.join(
       ids.map((id) => sql`${id}`),
       sql`, `,
     )})`);
  return new Map(rows.map((r) => [showcaseRef('achievement', r.id), r.collection]));
}

export class ShowcaseError extends Error {
  constructor(
    readonly reason: 'not_owned' | 'duplicate' | 'too_many',
    readonly ref?: string,
  ) {
    super(`vitrine: ${reason}${ref ? ` (${ref})` : ''}`);
  }
}

/**
 * Arruma a Vitrine: a lista na ordem do torcedor, ou null para voltar a encher sozinha. Só entra o que o Perfil tem,
 * sem repetir, até as vagas do Nível; senão lança `ShowcaseError` e não grava nada.
 */
export async function setShowcase(
  db: Database,
  key: ProfileKey,
  refs: string[] | null,
): Promise<GameShowcase> {
  if (refs !== null) {
    const { level, pieces } = await showcaseCandidates(db, key);
    if (refs.length > showcaseSlots(level)) throw new ShowcaseError('too_many');
    const seen = new Set<string>();
    for (const ref of refs) {
      if (seen.has(ref)) throw new ShowcaseError('duplicate', ref);
      seen.add(ref);
      if (!pieces.has(ref)) throw new ShowcaseError('not_owned', ref);
    }
  }
  await db
    .insert(gameCosmeticEquip)
    .values({
      tenantId: key.tenantId,
      programCountry: key.programCountry,
      profileId: key.profileId,
      showcase: refs,
    })
    .onConflictDoUpdate({
      target: [gameCosmeticEquip.tenantId, gameCosmeticEquip.programCountry, gameCosmeticEquip.profileId],
      set: { showcase: refs, updatedAt: sql`now()` },
    });
  return readShowcase(db, key);
}

/** O campo do Perfil aparece para os outros: adulto, faixa não congelada e o campo não `private` (#1107). */
const SHOWN = (field: 'frame' | 'background' | 'title' | 'showcase' | 'level') => sql`
  (p.age_band = '18plus' and p.age_frozen_at is null
   and coalesce(p.visibility->>${field}, 'public') <> 'private')`;

export interface GamePublicBadge {
  /** Moldura equipada; no chat e no Ranking o cliente desenha a versão estática. */
  frame: string | null;
  title: { id: string; name: GameI18n } | null;
}

/**
 * Moldura e título que os outros veem ao lado do Apelido, no chat e no Ranking (#1747). Nunca o fundo nem a Vitrine.
 * Vale a escolha do programa que o torcedor mexeu por último, e só o que ele ainda tem destravado.
 */
export async function readPublicBadges(
  db: Pick<Database, 'execute'>,
  tenantId: string,
  profileIds: readonly string[],
): Promise<Map<string, GamePublicBadge>> {
  const ids = [...new Set(profileIds)];
  const out = new Map<string, GamePublicBadge>();
  if (!ids.length) return out;
  const rows = await db.execute<{
    profile_id: string;
    kind: GameCosmeticKind;
    id: string;
    name: GameI18n;
  }>(sql`
    with e as (
      select distinct on (e.profile_id) e.*
        from game.cosmetic_equip e
        join fan.profile p on p.tenant_id = e.tenant_id and p.id = e.profile_id and p.deleted_at is null
       where e.tenant_id = ${tenantId}
         and e.profile_id in (${sql.join(
           ids.map((id) => sql`${id}::uuid`),
           sql`, `,
         )})
         and (e.frame_id is not null or e.title_id is not null)
       order by e.profile_id, e.updated_at desc
    )
    select e.profile_id, c.kind, c.id, c.name
      from e
      join fan.profile p on p.tenant_id = e.tenant_id and p.id = e.profile_id
      join game.catalog_cosmetic c on (c.id = e.frame_id and ${SHOWN('frame')})
                                   or (c.id = e.title_id and ${SHOWN('title')})
     where ${OWNED_BY(sql`e.tenant_id`, sql`e.program_country`, sql`e.profile_id`)}`);
  for (const r of rows) {
    const badge = out.get(r.profile_id) ?? { frame: null, title: null };
    if (r.kind === 'frame') badge.frame = r.id;
    if (r.kind === 'title') badge.title = { id: r.id, name: r.name };
    out.set(r.profile_id, badge);
  }
  return out;
}

export interface GamePublicProfile {
  profileId: string;
  nickname: string | null;
  /** Só adulto com o campo não `private`; menor sai tudo null para os outros (#1107). */
  frame: string | null;
  background: string | null;
  title: { id: string; name: GameI18n } | null;
  /** Com o Nível `private`, `level` e `slots` saem null para os outros (as vagas entregam o Nível). */
  showcase: GamePublicShowcase | null;
}

export type GamePublicShowcase = Omit<GameShowcase, 'level' | 'slots'> & {
  level: number | null;
  slots: number | null;
};

/**
 * O Perfil público com os cosméticos equipados, para os widgets (#919, #926). O próprio torcedor (`self`) vê tudo o
 * que equipou; os outros, só o que está aberto.
 */
export async function readPublicProfile(
  db: Pick<Database, 'execute'>,
  key: ProfileKey & { self: boolean },
): Promise<GamePublicProfile | null> {
  const [p] = await db.execute<{
    nickname: string | null;
    frame: boolean;
    background: boolean;
    title: boolean;
    showcase: boolean;
    level: boolean;
  }>(sql`
    select p.nickname,
           ${key.self ? sql`true` : SHOWN('frame')} as frame,
           ${key.self ? sql`true` : SHOWN('background')} as background,
           ${key.self ? sql`true` : SHOWN('title')} as title,
           ${key.self ? sql`true` : SHOWN('showcase')} as showcase,
           ${key.self ? sql`true` : SHOWN('level')} as level
      from fan.profile p
     where p.tenant_id = ${key.tenantId} and p.id = ${key.profileId} and p.deleted_at is null`);
  if (!p) return null;
  const out: GamePublicProfile = {
    profileId: key.profileId,
    nickname: p.nickname,
    frame: null,
    background: null,
    title: null,
    showcase: null,
  };
  if (p.frame || p.background || p.title) {
    const equipped = await readEquipped(db, key);
    if (p.frame) out.frame = equipped.frame;
    if (p.background) out.background = equipped.background;
    if (p.title && equipped.title) {
      const [t] = await db.execute<{ name: GameI18n }>(
        sql`select name from game.catalog_cosmetic where id = ${equipped.title}`,
      );
      out.title = { id: equipped.title, name: t?.name ?? {} };
    }
  }
  if (p.showcase) {
    const showcase = await readShowcase(db, key);
    out.showcase = p.level ? showcase : { ...showcase, level: null, slots: null };
  }
  return out;
}
