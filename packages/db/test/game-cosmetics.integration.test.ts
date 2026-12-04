import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CosmeticNotOwnedError,
  closeDb,
  createDb,
  creditPoints,
  ensureGameProgram,
  equipCosmetics,
  eraseGame,
  readEquipped,
  readFanCosmetics,
  readPublicBadges,
  readPublicProfile,
  readShowcase,
  runMigrations,
  setShowcase,
  ShowcaseError,
  showcaseSlots,
  type Database,
} from '../src/index.js';

const adminUrl = process.env.DATABASE_URL;
if (!adminUrl) throw new Error('DATABASE_URL é obrigatória para os testes de integração (pnpm infra:up).');

const dbName = `galaxie_test_${randomBytes(4).toString('hex')}`;
const testUrl = (() => {
  const u = new URL(adminUrl);
  u.pathname = `/${dbName}`;
  return u.toString();
})();

let admin: postgres.Sql;
let pg: postgres.Sql;
let db: Database;
let tenantId: string;

beforeAll(async () => {
  admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  await runMigrations(testUrl);
  db = createDb(testUrl, { max: 5 });
  pg = postgres(testUrl, { max: 2, onnotice: () => {} });
  tenantId = (
    await pg`insert into api.tenant (slug, name, plan, modules)
      values ('cosmeticos', 'cosmeticos', 'enterprise', ${['gamification']}) returning id`
  )[0]!.id as string;
  await ensureGameProgram(db, {
    tenantId,
    programCountry: 'BR',
    timeZone: 'America/Sao_Paulo',
    rules: { winner: 40, exactScore: 120 },
    changedBy: 'system',
  });
}, 60_000);

afterAll(async () => {
  await pg?.end();
  if (db) await closeDb(db);
  await admin.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await admin.end();
});

let seq = 0;
async function profile(ageBand = '18plus'): Promise<string> {
  seq += 1;
  const [acc] = await pg`insert into fan.account (tenant_id, external_account_id)
    values (${tenantId}, ${`acc-${seq}`}) returning id`;
  const [p] =
    await pg`insert into fan.profile (tenant_id, account_id, external_profile_id, age_band, country, locale)
    values (${tenantId}, ${acc!.id}, ${`p-${seq}`}, ${ageBand}, 'BR', 'pt-BR') returning id`;
  return p!.id as string;
}

describe('Cosméticos do Perfil (#1282)', () => {
  it('o Catálogo traz os 143 cosméticos, cada destrave aponta para Nível, Coleção ou Degrau que existe', async () => {
    const [n] = await pg<
      {
        total: number;
        frames: number;
        backgrounds: number;
        titles: number;
        animated: number;
        dangling: number;
      }[]
    >`
      select count(*)::int as total,
             count(*) filter (where kind = 'frame')::int as frames,
             count(*) filter (where kind = 'background')::int as backgrounds,
             count(*) filter (where kind = 'title')::int as titles,
             count(*) filter (where animated)::int as animated,
             count(*) filter (where not case unlock_kind
               when 'level' then exists (select 1 from game.level_def d where d.level = unlock_ref::smallint)
               when 'collection' then exists (select 1 from game.catalog_collection c where c.id = unlock_ref)
               when 'achievement' then exists (select 1 from game.catalog_step s
                                                where s.achievement_id = unlock_ref and s.step = unlock_step)
               else false end)::int as dangling
        from game.catalog_cosmetic`;
    expect(n).toEqual({ total: 143, frames: 32, backgrounds: 59, titles: 52, animated: 7, dangling: 0 });
    // toda Coleção destrava um cosmético que existe, do tipo que ela diz
    const [orphan] = await pg<{ n: number }[]>`
      select count(*)::int as n from game.catalog_collection c
       where not exists (select 1 from game.catalog_cosmetic k where k.id = c.unlock_id and k.kind = c.unlock_kind)`;
    expect(orphan!.n).toBe(0);
    // nenhum destrave fora de Nível, Coleção ou Conquista + Degrau: o check do banco recusa
    await expect(
      pg`insert into game.catalog_cosmetic (id, kind, name, unlock_kind, unlock_ref)
         values ('title.comprado', 'title', '{}', 'purchase', 'sku')`,
    ).rejects.toThrow(/catalog_cosmetic_unlock_kind/);
    await expect(
      pg`insert into game.catalog_cosmetic (id, kind, name, unlock_kind, unlock_ref)
         values ('title.sem_degrau', 'title', '{}', 'achievement', 'predictions.winner')`,
    ).rejects.toThrow(/catalog_cosmetic_unlock_step/);
  });

  it('destrava por Nível, Coleção e Degrau; só equipa o que destravou; 13 a 17 também usa', async () => {
    const p = await profile('13_17');
    const key = { tenantId, programCountry: 'BR', profileId: p };
    const owned = async () =>
      (await readFanCosmetics(db, key)).cosmetics.filter((c) => c.owned).map((c) => c.id);

    // Nível 1 vem de graça: a moldura da arquibancada
    expect(await owned()).toEqual(['frame.level_1_2']);

    // fundo de Nível 3 (300 Pontos) ainda travado
    await expect(equipCosmetics(db, key, { background: 'background.common.level_3' })).rejects.toBeInstanceOf(
      CosmeticNotOwnedError,
    );
    const [lv3] = await pg<{ id: string }[]>`select id from game.catalog_cosmetic
      where unlock_kind = 'level' and unlock_ref = '3' and kind = 'background'`;
    await creditPoints(db, {
      ...key,
      amount: 320,
      reason: 'prediction',
      source: 'gamification',
      sourceEvent: 'x:1',
    });
    expect(await owned()).toContain(lv3!.id);

    // Coleção completa destrava o cosmético dela
    const [col] = await pg<{ id: string; unlock_id: string }[]>`
      select id, unlock_id from game.catalog_collection where unlock_kind = 'title' order by id limit 1`;
    await pg`insert into game.collection_completed (tenant_id, program_country, profile_id, collection_id,
               unlock_kind, unlock_id, rule_version) values (${tenantId}, 'BR', ${p}, ${col!.id}, 'title', ${col!.unlock_id}, 1)`;
    // Degrau Lendário: um Degrau abaixo não destrava, o 5 sim
    const grant = (step: number) => pg`insert into game.step_grant (tenant_id, program_country, profile_id,
        achievement_id, step, threshold, rule_version, source_event)
      select ${tenantId}, 'BR', ${p}, 'predictions.winner', s.step, s.threshold, 1, ${`teste:${step}`}
        from game.catalog_step s where s.achievement_id = 'predictions.winner' and s.step = ${step}`;
    await grant(4);
    expect(await owned()).not.toContain('title.winner_instinct');
    await grant(5);
    expect(await owned()).toContain('title.winner_instinct');
    expect(await owned()).toContain(col!.unlock_id);

    // título no lugar da moldura: recusa, sem gravar nada
    await expect(equipCosmetics(db, key, { frame: 'title.winner_instinct' })).rejects.toMatchObject({
      reason: 'wrong_kind',
    });
    await expect(equipCosmetics(db, key, { title: 'title.nao_existe' })).rejects.toMatchObject({
      reason: 'unknown',
    });
    expect(await readEquipped(db, key)).toEqual({ frame: null, background: null, title: null });

    expect(
      await equipCosmetics(db, key, {
        frame: 'frame.level_1_2',
        background: lv3!.id,
        title: 'title.winner_instinct',
      }),
    ).toEqual({ frame: 'frame.level_1_2', background: lv3!.id, title: 'title.winner_instinct' });
    // campo ausente fica; null tira
    expect(await equipCosmetics(db, key, { background: null })).toEqual({
      frame: 'frame.level_1_2',
      background: null,
      title: 'title.winner_instinct',
    });
    const locker = await readFanCosmetics(db, { ...key, kind: 'title' });
    expect(locker.cosmetics.every((c) => c.kind === 'title')).toBe(true);
    expect(locker.cosmetics[0]).toMatchObject({ owned: true });
    expect(locker.cosmetics.filter((c) => c.equipped).map((c) => c.id)).toEqual(['title.winner_instinct']);

    // perdeu o destrave (o Degrau sumiu pelo apagamento da Conquista): some do equipado na leitura
    await pg`delete from game.step_grant where profile_id = ${p} and achievement_id = 'predictions.winner'`;
    expect((await readEquipped(db, key)).title).toBeNull();

    // o apagamento do torcedor leva a escolha junto
    await eraseGame(db, tenantId, p);
    const [left] = await pg<
      { n: number }[]
    >`select count(*)::int as n from game.cosmetic_equip where profile_id = ${p}`;
    expect(left!.n).toBe(0);
  });
});

describe('Vitrine e Perfil público (#1747)', () => {
  it('vagas pelo Nível: 3 no 1, 9 no 10', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(showcaseSlots)).toEqual([3, 3, 4, 5, 5, 6, 7, 7, 8, 9]);
    expect(showcaseSlots(0)).toBe(3);
    expect(showcaseSlots(42)).toBe(9);
  });

  it('enche sozinha com o mais recente, Coleção completa é peça única, arrumação vale até as vagas', async () => {
    const p = await profile();
    const key = { tenantId, programCountry: 'BR', profileId: p };
    // uma Conquista de uma Coleção e quatro de outras Coleções, cada uma num dia
    const [inCol] = await pg<{ id: string; collection: string }[]>`
      select a.id, a.collection from game.catalog_achievement a
       where exists (select 1 from game.catalog_step s where s.achievement_id = a.id)
       order by a.id limit 1`;
    const loose = await pg<{ id: string }[]>`
      select a.id from game.catalog_achievement a
       where a.collection <> ${inCol!.collection}
         and exists (select 1 from game.catalog_step s where s.achievement_id = a.id)
       order by a.id limit 4`;
    const grant = (id: string, day: number) => pg`insert into game.step_grant (tenant_id, program_country,
        profile_id, achievement_id, step, threshold, rule_version, source_event, granted_at)
      select ${tenantId}, 'BR', ${p}, ${id}, 1, s.threshold, 1, ${`vitrine:${id}`},
             timestamptz '2026-11-01' + make_interval(days => ${day})
        from game.catalog_step s where s.achievement_id = ${id} and s.step = 1`;
    for (const [i, a] of loose.entries()) await grant(a.id, i + 1);
    await grant(inCol!.id, 10);

    let v = await readShowcase(db, key);
    expect(v).toMatchObject({ level: 1, slots: 3, custom: false });
    expect(v.items.map((i) => i.id)).toEqual([inCol!.id, loose[3]!.id, loose[2]!.id]);
    expect(v.items[0]).toMatchObject({ kind: 'achievement', step: 1 });

    // a Coleção fecha: entra como peça única, e a Conquista dela sai da lista
    await pg`insert into game.collection_completed (tenant_id, program_country, profile_id, collection_id,
               unlock_kind, unlock_id, rule_version, completed_at)
             select ${tenantId}, 'BR', ${p}, c.id, c.unlock_kind, c.unlock_id, 1, timestamptz '2026-11-05'
               from game.catalog_collection c where c.id = ${inCol!.collection}`;
    v = await readShowcase(db, key);
    expect(v.items.map((i) => `${i.kind}:${i.id}`)).toEqual([
      `collection:${inCol!.collection}`,
      `achievement:${loose[3]!.id}`,
      `achievement:${loose[2]!.id}`,
    ]);

    // arrumação: além das vagas, repetida ou peça que não tem é recusada sem gravar
    const refs = loose.map((a) => `achievement:${a.id}`);
    await expect(setShowcase(db, key, refs)).rejects.toMatchObject({ reason: 'too_many' });
    await expect(setShowcase(db, key, [refs[0]!, refs[0]!])).rejects.toMatchObject({ reason: 'duplicate' });
    await expect(setShowcase(db, key, ['achievement:nao.existe'])).rejects.toBeInstanceOf(ShowcaseError);
    await expect(setShowcase(db, key, [`achievement:${inCol!.id}`])).rejects.toMatchObject({
      reason: 'not_owned',
    });
    expect((await readShowcase(db, key)).custom).toBe(false);

    v = await setShowcase(db, key, [refs[0]!, `collection:${inCol!.collection}`]);
    expect(v.custom).toBe(true);
    expect(v.items.map((i) => i.id)).toEqual([loose[0]!.id, inCol!.collection]);
    // arrumada, vaga vazia não se enche sozinha
    expect(v.items).toHaveLength(2);

    // perdeu a peça: some da Vitrine na leitura
    await pg`delete from game.step_grant where profile_id = ${p} and achievement_id = ${loose[0]!.id}`;
    expect((await readShowcase(db, key)).items.map((i) => i.id)).toEqual([inCol!.collection]);

    // Nível sobe, vagas sobem
    const [lv4] = await pg<
      { min_points: number }[]
    >`select min_points::int from game.level_def where level = 4`;
    await creditPoints(db, {
      ...key,
      amount: lv4!.min_points,
      reason: 'prediction',
      source: 'gamification',
      sourceEvent: 'vitrine:nivel',
    });
    expect(await readShowcase(db, key)).toMatchObject({ level: 4, slots: 5 });

    // null volta a encher sozinha
    v = await setShowcase(db, key, null);
    expect(v).toMatchObject({ custom: false, slots: 5 });
    expect(v.items).toHaveLength(4);
  });

  it('Conquista por temporada: a peça mostra o Degrau mais alto com a hora dele, não a do Degrau desta temporada', async () => {
    const p = await profile();
    const key = { tenantId, programCountry: 'BR', profileId: p };
    const [a] = await pg<{ id: string }[]>`
      select a.id from game.catalog_achievement a
       where (select count(*) from game.catalog_step s where s.achievement_id = a.id) >= 2
       order by a.id limit 1`;
    const grant = (season: string, step: number, at: string) => pg`insert into game.step_grant (tenant_id,
        program_country, profile_id, achievement_id, season, step, threshold, rule_version, source_event, granted_at)
      select ${tenantId}, 'BR', ${p}, ${a!.id}, ${season}, ${step}, s.threshold, 1, ${`temporada:${season}:${step}`},
             ${at}::timestamptz
        from game.catalog_step s where s.achievement_id = ${a!.id} and s.step = ${step}`;
    await grant('2025', 2, '2025-10-01');
    await grant('2026', 1, '2026-11-20');
    const [item] = (await readShowcase(db, key)).items;
    expect(item).toMatchObject({ id: a!.id, step: 2 });
    expect(item!.at.toISOString()).toBe('2025-10-01T00:00:00.000Z');
  });

  it('chat e Ranking: moldura e título só de adulto, campo a campo; Perfil público esconde o que é privado', async () => {
    const adult = await profile();
    const minor = await profile('13_17');
    const level1 = { frame: 'frame.level_1_2' };
    for (const p of [adult, minor]) {
      await pg`insert into game.step_grant (tenant_id, program_country, profile_id, achievement_id, step, threshold,
                 rule_version, source_event)
               select ${tenantId}, 'BR', ${p}, 'predictions.winner', s.step, s.threshold, 1, 'pub:' || s.step
                 from game.catalog_step s where s.achievement_id = 'predictions.winner'`;
      await equipCosmetics(
        db,
        { tenantId, programCountry: 'BR', profileId: p },
        {
          ...level1,
          title: 'title.winner_instinct',
        },
      );
    }
    let badges = await readPublicBadges(db, tenantId, [adult, minor, adult]);
    expect(badges.get(adult)).toEqual({
      frame: 'frame.level_1_2',
      title: { id: 'title.winner_instinct', name: expect.objectContaining({ pt: expect.any(String) }) },
    });
    expect(badges.has(minor)).toBe(false);

    await pg`update fan.profile set visibility = visibility || '{"title": "private"}' where id = ${adult}`;
    badges = await readPublicBadges(db, tenantId, [adult]);
    expect(badges.get(adult)).toEqual({ frame: 'frame.level_1_2', title: null });

    const key = { tenantId, programCountry: 'BR', profileId: adult };
    const other = await readPublicProfile(db, { ...key, self: false });
    expect(other).toMatchObject({ frame: 'frame.level_1_2', background: null, title: null });
    expect(other!.showcase).toMatchObject({ slots: 3, custom: false });
    expect(other!.showcase!.items.map((i) => i.id)).toEqual(['predictions.winner']);
    // o próprio vê o título escondido
    expect((await readPublicProfile(db, { ...key, self: true }))!.title?.id).toBe('title.winner_instinct');

    await pg`update fan.profile set visibility = visibility || '{"showcase": "private"}' where id = ${adult}`;
    expect((await readPublicProfile(db, { ...key, self: false }))!.showcase).toBeNull();

    // menor: os outros só veem o Apelido
    const m = await readPublicProfile(db, { tenantId, programCountry: 'BR', profileId: minor, self: false });
    expect(m).toMatchObject({ frame: null, background: null, title: null, showcase: null });
    expect(
      await readPublicProfile(db, { ...key, profileId: '00000000-0000-7000-8000-000000000000', self: false }),
    ).toBeNull();
  });
});
