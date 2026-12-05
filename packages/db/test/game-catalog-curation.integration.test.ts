import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, createDb, ensureGameProgram, runMigrations, type Database } from '../src/index.js';
import {
  CatalogCurationFailure,
  listCatalogForCuration,
  listCatalogRevisions,
  setCatalogActive,
  setCatalogStepThreshold,
  updateCatalogText,
} from '../src/game-panel.js';
import { cleanCatalogText } from '../src/game-catalog-curation.js';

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
const ACTOR = 'galaxie:00000000-0000-7000-8000-000000000001';

beforeAll(async () => {
  admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  await runMigrations(testUrl);
  db = createDb(testUrl, { max: 5 });
  pg = postgres(testUrl, { max: 2, onnotice: () => {} });
  tenantId = (
    await pg`insert into api.tenant (slug, name, plan, modules)
      values ('cur-a', 'cur-a', 'enterprise', ${['gamification']}) returning id`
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

const item = async (id: string) => (await listCatalogForCuration(db)).find((a) => a.id === id)!;
const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: unknown) => (e instanceof CatalogCurationFailure ? e.code : String(e)),
  );

describe('curadoria do Catálogo (#910)', () => {
  it('a migration marca a origem das inativas pelo motivo', async () => {
    const recap = await item('consumption.recap');
    expect(recap.active).toBe(false);
    expect(recap.inactiveSource).toBe('data');
    const [row] = await pg`select count(*)::int as n from game.catalog_achievement
      where not active and inactive_source is null`;
    expect(row!.n).toBe(0);
    // ativa não tem origem de desligamento (#1840): a 0275 limpou as religadas pela 0246 e pela 0249
    const [on] = await pg`select count(*)::int as n from game.catalog_achievement
      where active and inactive_source is not null`;
    expect(on!.n).toBe(0);
    // a inativa fora da curadoria tem a origem pelo motivo (0220): a 0246 não deixa "engine" com motivo de dado
    const [bad] = await pg`select count(*)::int as n from game.catalog_achievement
      where not active and inactive_source in ('engine', 'data')
        and inactive_source <> case when inactive_reason like '%o motor ainda não lê%' then 'engine' else 'data' end`;
    expect(bad!.n).toBe(0);
  });

  it('muda o texto, marca curada e guarda o antes e o depois', async () => {
    const a = await item('predictions.correct');
    const name = { pt: 'Palpiteiro de fé', es: 'Pronosticador fiel', en: 'True predictor' };
    const r = await updateCatalogText(db, {
      achievementId: a.id,
      expectedUpdatedAt: a.updatedAt,
      name,
      description: { pt: '  Acerte   o resultado. ', es: 'Acierta.', en: '' },
      reason: 'Texto revisado pelo time',
      actor: ACTOR,
    });
    const after = await item(a.id);
    expect(after.name).toEqual(name);
    expect(after.description).toEqual({ pt: 'Acerte o resultado.', es: 'Acierta.' });
    expect(after.curatedAt).not.toBeNull();
    expect(after.updatedAt.getTime()).toBe(r.updatedAt.getTime());
    const [rev] = await listCatalogRevisions(db, { achievementId: a.id });
    expect(rev).toMatchObject({ step: null, actor: ACTOR, reason: 'Texto revisado pelo time' });
    expect(rev!.after).toMatchObject({ name });
    expect(rev!.before).toMatchObject({ name: a.name });

    // a mesma versão de novo: outra pessoa já mudou
    expect(
      await code(
        updateCatalogText(db, {
          achievementId: a.id,
          expectedUpdatedAt: a.updatedAt,
          name: { pt: 'X', es: 'X', en: 'X' },
          description: {},
          reason: 'Conflito',
          actor: ACTOR,
        }),
      ),
    ).toBe('stale');
    // sem nome num idioma não grava
    expect(
      await code(
        updateCatalogText(db, {
          achievementId: a.id,
          expectedUpdatedAt: after.updatedAt,
          name: { pt: 'X', es: '', en: 'X' },
          description: {},
          reason: 'Faltando',
          actor: ACTOR,
        }),
      ),
    ).toBe('invalid_text');
    // caractere invisível (largura zero) também não passa
    expect(() =>
      cleanCatalogText({ name: { pt: 'Pal\u200bpiteiro', es: 'X', en: 'X' }, description: {} }),
    ).toThrow(CatalogCurationFailure);
  });

  it('desliga pela curadoria e liga de volta; a desligada por falta de dado não liga pela tela', async () => {
    const a = await item('community.poll');
    await setCatalogActive(db, {
      achievementId: a.id,
      expectedUpdatedAt: a.updatedAt,
      active: false,
      reason: 'Enquetes fora do ar nesta temporada',
      actor: ACTOR,
    });
    const off = await item(a.id);
    expect(off).toMatchObject({
      active: false,
      inactiveSource: 'curation',
      inactiveReason: 'Enquetes fora do ar nesta temporada',
    });
    await setCatalogActive(db, {
      achievementId: a.id,
      expectedUpdatedAt: off.updatedAt,
      active: true,
      reason: 'Enquetes voltaram',
      actor: ACTOR,
    });
    expect(await item(a.id)).toMatchObject({ active: true, inactiveSource: null, inactiveReason: null });

    const recap = await item('consumption.recap');
    expect(
      await code(
        setCatalogActive(db, {
          achievementId: recap.id,
          expectedUpdatedAt: recap.updatedAt,
          active: true,
          reason: 'Tentando ligar',
          actor: ACTOR,
        }),
      ),
    ).toBe('locked_source');
  });

  it('o limite muda só sem Perfil no Degrau e fica crescente', async () => {
    let a = await item('predictions.exact_score');
    const t = a.steps.map((s) => s.threshold);
    // fora da ordem: igual ao Degrau de baixo
    expect(
      await code(
        setCatalogStepThreshold(db, {
          achievementId: a.id,
          expectedUpdatedAt: a.updatedAt,
          step: 2,
          threshold: t[0]!,
          reason: 'Ajuste',
          actor: ACTOR,
        }),
      ),
    ).toBe('invalid_threshold');
    await setCatalogStepThreshold(db, {
      achievementId: a.id,
      expectedUpdatedAt: a.updatedAt,
      step: 2,
      threshold: t[0]! + 1,
      reason: 'Degrau 2 mais perto',
      actor: ACTOR,
    });
    a = await item(a.id);
    expect(a.steps[1]).toMatchObject({ threshold: t[0]! + 1 });
    expect(a.steps[1]!.curatedAt).not.toBeNull();
    const [rev] = await listCatalogRevisions(db, { achievementId: a.id });
    expect(rev).toMatchObject({ step: 2, before: { threshold: t[1] }, after: { threshold: t[0]! + 1 } });

    // alguém já tem o Degrau 1 do Palpiteiro (3, 10, 30...): o limite não muda mais
    const [acc] = await pg`insert into fan.account (tenant_id, external_account_id)
      values (${tenantId}, 'acc-cur') returning id`;
    const [p] =
      await pg`insert into fan.profile (tenant_id, account_id, external_profile_id, age_band, country, locale)
      values (${tenantId}, ${acc!.id}, 'p-cur', '18plus', 'BR', 'pt-BR') returning id`;
    await pg`insert into game.step_grant (tenant_id, program_country, profile_id, achievement_id, step, threshold, bonus_points, rule_version, source_event)
      values (${tenantId}, 'BR', ${p!.id}, 'predictions.correct', 1, 3, 0, 1, 'event:x')`;
    const pc = await item('predictions.correct');
    expect(pc.steps[0]).toMatchObject({ threshold: 3, granted: 1 });
    expect(pc.steps[1]!.granted).toBe(0);
    expect(
      await code(
        setCatalogStepThreshold(db, {
          achievementId: pc.id,
          expectedUpdatedAt: pc.updatedAt,
          step: 1,
          threshold: 4,
          reason: 'Subir o primeiro',
          actor: ACTOR,
        }),
      ),
    ).toBe('step_granted');
    expect(
      await code(
        setCatalogStepThreshold(db, {
          achievementId: pc.id,
          expectedUpdatedAt: pc.updatedAt,
          step: 2,
          threshold: 10,
          reason: 'Mesmo valor',
          actor: ACTOR,
        }),
      ),
    ).toBe('no_change');
  });
});
