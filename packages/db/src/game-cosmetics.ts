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
import { sql } from 'drizzle-orm';
import type { Database } from './client.js';
import type { GameProgramKey } from './game.js';
import {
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

/** Destravado, para cada cosmético do Catálogo (a mesma regra da leitura e da escolha). */
const OWNED = (key: ProfileKey) => sql`
  case c.unlock_kind
    when 'level' then coalesce((select max(l.points_after) from fan.points_ledger l
                                 where l.tenant_id = ${key.tenantId} and l.program_country = ${key.programCountry}
                                   and l.profile_id = ${key.profileId}), 0)
                      >= coalesce((select d.min_points from game.level_def d where d.level = c.unlock_ref::smallint),
                                  case when c.unlock_ref = '1' then 0 end)
    when 'collection' then exists (
      select 1 from game.collection_completed cc
       where cc.tenant_id = ${key.tenantId} and cc.program_country = ${key.programCountry}
         and cc.profile_id = ${key.profileId} and cc.collection_id = c.unlock_ref)
    when 'achievement' then exists (
      select 1 from game.step_grant g
       where g.tenant_id = ${key.tenantId} and g.program_country = ${key.programCountry}
         and g.profile_id = ${key.profileId} and g.achievement_id = c.unlock_ref and g.step >= c.unlock_step)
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
