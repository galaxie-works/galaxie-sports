import { randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  activeAchievements,
  appendGameAudit,
  applyAchievementProgress,
  applyRoles,
  breakAchievementStreak,
  changeGameRules,
  closeDb,
  createDb,
  ensureGameProgram,
  eraseGame,
  catalogCardsForArt,
  readFanCards,
  readFanCollections,
  readProgramCatalog,
  reconcileCollections,
  setCatalogCardArt,
  runMigrations,
  type Database,
} from '../src/index.js';
import {
  GAME_ACHIEVEMENT_NOTICE_DAYS,
  gameProgramReport,
  listGameCatalog,
  listGamePrograms,
  setGameAchievementEnabled,
} from '../src/game-panel.js';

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
let tenantA: string;
let tenantB: string;

const RULES_V1 = { winner: 40, exactScore: 120 };
const RULES_V2 = { winner: 50, exactScore: 150 };

beforeAll(async () => {
  admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  await runMigrations(testUrl);
  db = createDb(testUrl, { max: 5 });
  pg = postgres(testUrl, { max: 2, onnotice: () => {} });
  const tenant = async (slug: string) =>
    (
      await pg`insert into api.tenant (slug, name, plan, modules)
        values (${slug}, ${slug}, 'enterprise', ${['gamification']}) returning id`
    )[0]!.id as string;
  tenantA = await tenant('game-a');
  tenantB = await tenant('game-b');
}, 60_000);

afterAll(async () => {
  await pg?.end();
  if (db) await closeDb(db);
  await admin.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await admin.end();
});

let seq = 0;
async function profile(tenantId: string, country = 'BR'): Promise<string> {
  seq += 1;
  const [acc] = await pg`insert into fan.account (tenant_id, external_account_id)
    values (${tenantId}, ${`acc-${seq}`}) returning id`;
  const [p] =
    await pg`insert into fan.profile (tenant_id, account_id, external_profile_id, age_band, country, locale)
    values (${tenantId}, ${acc!.id}, ${`p-${seq}`}, '18plus', ${country}, 'pt-BR') returning id`;
  return p!.id as string;
}

async function predict(
  tenantId: string,
  country: string,
  profileId: string,
  eventId: string,
  ruleVersion: number,
) {
  await pg`insert into game.prediction (tenant_id, program_country, profile_id, event_id, kind, value, lock_at, rule_version)
    values (${tenantId}, ${country}, ${profileId}, ${eventId}, 'winner', ${pg.json({ kind: 'winner', pick: 'home' })},
      now() + interval '1 hour', ${ruleVersion})`;
}

describe('schema game', () => {
  it('programa nasce com a versão 1 e é idempotente', async () => {
    const v = await ensureGameProgram(db, {
      tenantId: tenantA,
      programCountry: 'BR',
      timeZone: 'America/Sao_Paulo',
      rules: RULES_V1,
      changedBy: 'system',
    });
    expect(v).toBe(1);
    expect(
      await ensureGameProgram(db, {
        tenantId: tenantA,
        programCountry: 'BR',
        timeZone: 'America/Sao_Paulo',
        rules: RULES_V2,
        changedBy: 'system',
      }),
    ).toBe(1);
    const rows = await pg`select version, rules from game.rule_version where tenant_id = ${tenantA}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.rules).toEqual(RULES_V1);
  });

  it('isolamento: cliente e país diferentes nunca se misturam', async () => {
    await ensureGameProgram(db, {
      tenantId: tenantA,
      programCountry: 'AR',
      timeZone: 'America/Argentina/Buenos_Aires',
      rules: RULES_V1,
      changedBy: 'system',
    });
    await ensureGameProgram(db, {
      tenantId: tenantB,
      programCountry: 'BR',
      timeZone: 'America/Sao_Paulo',
      rules: RULES_V1,
      changedBy: 'system',
    });
    const event = randomUUID();
    const pa = await profile(tenantA);
    const pb = await profile(tenantB);
    await predict(tenantA, 'BR', pa, event, 1);
    await predict(tenantA, 'AR', pa, event, 1);
    await predict(tenantB, 'BR', pb, event, 1);

    const onlyA_BR = await pg`select profile_id from game.prediction
      where tenant_id = ${tenantA} and program_country = 'BR' and event_id = ${event}`;
    expect(onlyA_BR.map((r) => r.profile_id)).toEqual([pa]);

    // o Perfil de um cliente não entra no programa de outro: a chave composta recusa
    await expect(predict(tenantB, 'BR', pa, randomUUID(), 1)).rejects.toThrow(/prediction_profile_fk/);
    // programa que não existe no cliente também é recusado
    await expect(predict(tenantB, 'AR', pb, randomUUID(), 1)).rejects.toThrow(
      /prediction_(program|rule_version)_fk/,
    );
  });

  it('um Palpite por Perfil, jogo, tipo e assunto', async () => {
    const p = await profile(tenantA);
    const event = randomUUID();
    await predict(tenantA, 'BR', p, event, 1);
    await expect(predict(tenantA, 'BR', p, event, 1)).rejects.toThrow(/prediction_profile_event_uq/);
  });

  it('mudança de regra não altera o que já foi ganho', async () => {
    const p = await profile(tenantA);
    await predict(tenantA, 'BR', p, randomUUID(), 1);
    await pg`insert into game.step_grant (tenant_id, program_country, profile_id, achievement_id, step, threshold, bonus_points, rule_version, source_event)
      values (${tenantA}, 'BR', ${p}, 'loyalty.watched', 1, 1, 0, 1, 'event:x')`;

    const v2 = await changeGameRules(db, {
      tenantId: tenantA,
      programCountry: 'BR',
      rules: RULES_V2,
      changedBy: 'galaxie:1',
      note: 'escala nova',
    });
    expect(v2).toBe(2);

    const [prog] =
      await pg`select rule_version from game.program where tenant_id = ${tenantA} and program_country = 'BR'`;
    expect(prog!.rule_version).toBe(2);
    const versions = await pg`select version, rules from game.rule_version
      where tenant_id = ${tenantA} and program_country = 'BR' order by version`;
    expect(versions.map((r) => [r.version, r.rules])).toEqual([
      [1, RULES_V1],
      [2, RULES_V2],
    ]);
    const [grant] =
      await pg`select rule_version from game.step_grant where tenant_id = ${tenantA} and profile_id = ${p}`;
    expect(grant!.rule_version).toBe(1);
    const [pred] =
      await pg`select rule_version from game.prediction where tenant_id = ${tenantA} and profile_id = ${p}`;
    expect(pred!.rule_version).toBe(1);
    // o outro país do mesmo cliente segue na versão dele
    const [ar] =
      await pg`select rule_version from game.program where tenant_id = ${tenantA} and program_country = 'AR'`;
    expect(ar!.rule_version).toBe(1);
  });

  it('Catálogo importado (#1275): as 9 antigas mantêm Degraus e bônus; o motor só vê o que sabe contar', async () => {
    const legacy = await pg<{ id: string; steps: string }[]>`
      select a.id, string_agg(s.step || ':' || s.threshold || ':' || s.bonus_points || ':' || s.card_key, ',' order by s.step) as steps
        from game.catalog_achievement a join game.catalog_step s on s.achievement_id = a.id
       where a.id in ('predictions.correct', 'predictions.exact_score', 'predictions.placed', 'loyalty.watched')
       group by a.id order by a.id`;
    expect(legacy).toEqual([
      {
        id: 'loyalty.watched',
        steps:
          '1:1:0:loyalty.watched.1,2:5:0:loyalty.watched.2,3:15:0:loyalty.watched.3,4:38:0:loyalty.watched.4,5:100:0:loyalty.watched.5',
      },
      {
        id: 'predictions.correct',
        steps:
          '1:3:20:predictions.correct.1,2:10:40:predictions.correct.2,3:30:80:predictions.correct.3,4:75:150:predictions.correct.4,5:200:300:predictions.correct.5',
      },
      {
        id: 'predictions.exact_score',
        steps:
          '1:1:20:predictions.exact_score.1,2:3:40:predictions.exact_score.2,3:10:80:predictions.exact_score.3,4:25:150:predictions.exact_score.4,5:60:300:predictions.exact_score.5',
      },
      {
        id: 'predictions.placed',
        steps:
          '1:5:0:predictions.placed.1,2:15:0:predictions.placed.2,3:40:0:predictions.placed.3,4:100:0:predictions.placed.4,5:250:0:predictions.placed.5',
      },
    ]);
    const [counts] = await pg<{ total: number; active: number }[]>`
      select count(*)::int as total, count(*) filter (where active)::int as active from game.catalog_achievement`;
    expect(counts?.total).toBe(360);
    // where desde a #1279 (0210), count desde a #1280 (0211), moment desde a conferência na produção (#1276, 0246): liga
    // só o fato conferido; o resto fica inativo com o motivo de cada um e nenhum sobra com o motivo genérico da importação
    const [moment] = await pg<{ n: number }[]>`select count(*)::int as n from game.catalog_achievement
      where active and rule->>'input' = 'moment'`;
    expect(moment?.n).toBe(119);
    const pending = await pg<{ reason: string; n: number }[]>`
      select inactive_reason as reason, count(*)::int as n from game.catalog_achievement
       where inactive_reason like '%(#1276)%' group by 1 order by 1`;
    expect(
      pending.map((p) => `${p.reason.replace(/^Importada inativa: | \(#1276\)\.$/g, '')}:${p.n}`),
    ).toEqual([
      'a base ainda não tem jogo de AFL que confirme o fato:15',
      'a base ainda não tem jogo de rugby que confirme o fato:12',
      'a base não tem o grid de largada da F1:8',
      'falta jogo de vôlei na base que confirme a virada:2',
      'falta o par de corridas que confirme o fato na base:2',
      'o basquete fora da NBA soma as prorrogações numa parcial só (ot), sem a segunda prorrogação:1',
    ]);
    const [where] = await pg<{ n: number }[]>`select count(*)::int as n from game.catalog_achievement
      where active and rule ? 'where'`;
    expect(where?.n).toBeGreaterThanOrEqual(46);
    const [counted] = await pg<{ n: number }[]>`select count(*)::int as n from game.catalog_achievement
      where active and rule ? 'count'`;
    expect(counted?.n).toBe(45);
    expect(counts?.active).toBeGreaterThanOrEqual(99 + 119);
    // as que o where ou a contagem sozinhos contariam errado ficaram inativas com o motivo de cada uma
    const held = await pg<{ reason: string; n: number }[]>`
      select substring(inactive_reason from '#[0-9]+') as reason, count(*)::int as n from game.catalog_achievement
       where inactive_reason ~ '#(904|1679|1680|1681)[)]' group by 1 order by 1`;
    // a 0259 ligou as da sessão da F1 (#1679), das Finais da NBA (#1680) e dos torneios de seleções do handebol (#1681)
    expect(held.map((h) => `${h.reason}:${h.n}`)).toEqual(['#904:33']);
    const sessions = await pg<{ id: string; session: string[] }[]>`
      select id, array(select jsonb_array_elements_text(rule->'where'->'session')) as session
        from game.catalog_achievement
       where active and id in ('formula_1.loyalty.races_watched', 'formula_1.rhythm.early_bird',
                               'formula_1.rhythm.night_owl', 'nba.predictions.final_winner')
       order by id`;
    expect(sessions.map((r) => `${r.id}:${r.session.join('+')}`)).toEqual([
      'formula_1.loyalty.races_watched:race',
      'formula_1.rhythm.early_bird:race+sprint',
      'formula_1.rhythm.night_owl:race+sprint',
      'nba.predictions.final_winner:',
    ]);
    // Palpite ativo só em esporte que tem Palpite no app
    const noPrediction = await pg`select id from game.catalog_achievement
      where active and rule->>'input' = 'prediction'
        and sport is not null and sport not in ('football', 'basketball', 'nba', 'american-football')`;
    expect(noPrediction).toEqual([]);
    const mixed = await pg`select id from game.catalog_achievement
      where inactive_reason like 'Importada inativa:%filtro where%' or inactive_reason like 'Importada inativa:%contagem%'`;
    expect(mixed).toEqual([]);
    const [lvl] = await pg<
      { name: string }[]
    >`select name->>'pt' as name from game.level_def where level = 10`;
    expect(lvl?.name).toBe('Lenda da arquibancada');
  });

  it('nenhuma tabela tem coluna de compra ou pagamento', async () => {
    const cols = await pg`select table_name, column_name from information_schema.columns
      where table_schema = 'game' and column_name ~ '(purchase|order|payment|price|shop|checkout)'`;
    expect(cols).toEqual([]);
  });

  it('exclusão do torcedor apaga o que é dele e mantém a auditoria', async () => {
    const p = await profile(tenantA);
    await predict(tenantA, 'BR', p, randomUUID(), 1);
    await pg`insert into game.period_points (tenant_id, program_country, period, profile_id, points) values (${tenantA}, 'BR', '2026-11', ${p}, 40)`;
    // os dois países do programa saem (#2087: o DELETE filtra pelos países para o índice servir); outro Perfil fica
    const other = await profile(tenantA);
    await pg`insert into game.period_points (tenant_id, program_country, period, profile_id, points) values
      (${tenantA}, 'AR', '2026', ${p}, 7), (${tenantA}, 'AR', '2026', ${other}, 9)`;
    await appendGameAudit(db, {
      tenantId: tenantA,
      programCountry: 'BR',
      profileId: p,
      kind: 'prediction.scored',
      subject: 'x',
      ruleVersion: 1,
    });
    // Coleção completa (#1281) também sai
    const [anyCol] = await pg<{ id: string }[]>`select id from game.catalog_collection order by id limit 1`;
    await pg`insert into game.collection_completed (tenant_id, program_country, profile_id, collection_id, unlock_kind,
      unlock_id, rule_version) values (${tenantA}, 'BR', ${p}, ${anyCol!.id}, 'title', 'title.x', 1)`;
    await db.transaction((tx) => eraseGame(tx, tenantA, p));
    const [left] = await pg`select
      (select count(*) from game.prediction where profile_id = ${p})::int as preds,
      (select count(*) from game.period_points where profile_id = ${p})::int as pts,
      (select count(*) from game.collection_completed where profile_id = ${p})::int as cols,
      (select count(*) from game.audit_log where profile_id = ${p})::int as audit,
      (select count(*) from game.period_points where profile_id = ${other})::int as others`;
    expect(left).toEqual({ preds: 0, pts: 0, cols: 0, audit: 1, others: 1 });
  });
});

describe('painel do cliente (#917)', () => {
  it('lista os programas, liga e desliga Conquista e o motor respeita', async () => {
    const programs = await listGamePrograms(db, tenantA);
    expect(programs.map((p) => p.country).sort()).toEqual(['AR', 'BR']);
    const key = { tenantId: tenantA, programCountry: 'BR' };
    const has = async (id: string) => (await activeAchievements(db, key)).some((a) => a.id === id);
    expect(await has('predictions.correct')).toBe(true);
    // o cliente desliga: fica agendado para 30 dias, segue valendo e o torcedor vê a data (#1726)
    const t0 = Date.now();
    const scheduled = await setGameAchievementEnabled(db, {
      ...key,
      achievementId: 'predictions.correct',
      enabled: false,
      changedBy: 'panel:1',
    });
    expect(scheduled?.enabled).toBe(true);
    const due = scheduled!.disableAt!.getTime();
    expect(due - t0).toBeGreaterThanOrEqual(GAME_ACHIEVEMENT_NOTICE_DAYS * 86_400_000 - 5_000);
    expect(due - t0).toBeLessThanOrEqual(GAME_ACHIEVEMENT_NOTICE_DAYS * 86_400_000 + 5_000);
    const live = (await activeAchievements(db, key)).find((a) => a.id === 'predictions.correct');
    expect(live?.endsAt?.getTime()).toBe(due);
    expect(
      (await readProgramCatalog(db, key)).find((a) => a.id === 'predictions.correct')?.endsAt?.getTime(),
    ).toBe(due);
    expect((await listGameCatalog(db, key)).find((c) => c.id === 'predictions.correct')).toMatchObject({
      enabled: true,
    });
    // pedir de novo não empurra a data
    const again = await setGameAchievementEnabled(db, {
      ...key,
      achievementId: 'predictions.correct',
      enabled: false,
      changedBy: 'panel:1',
    });
    expect(again?.disableAt?.getTime()).toBe(due);
    // ligar de novo cancela
    expect(
      await setGameAchievementEnabled(db, {
        ...key,
        achievementId: 'predictions.correct',
        enabled: true,
        changedBy: 'panel:1',
      }),
    ).toEqual({ enabled: true, disableAt: null });
    expect(
      (await activeAchievements(db, key)).find((a) => a.id === 'predictions.correct')?.endsAt,
    ).toBeNull();
    // passado o prazo, sai do ar sozinha
    await setGameAchievementEnabled(db, {
      ...key,
      achievementId: 'predictions.correct',
      enabled: false,
      changedBy: 'panel:1',
    });
    await pg`update game.program_achievement set disable_at = now() - interval '1 minute'
              where tenant_id = ${tenantA} and program_country = 'BR' and achievement_id = 'predictions.correct'`;
    expect(await has('predictions.correct')).toBe(false);
    expect((await readProgramCatalog(db, key)).some((a) => a.id === 'predictions.correct')).toBe(false);
    expect((await listGameCatalog(db, key)).find((c) => c.id === 'predictions.correct')).toMatchObject({
      enabled: false,
      disableAt: null,
    });
    // a equipe Galaxie desliga na hora, com o motivo na auditoria
    expect(
      await setGameAchievementEnabled(db, {
        ...key,
        achievementId: 'predictions.exact_score',
        enabled: false,
        changedBy: 'galaxie:1',
        immediate: true,
        reason: 'pedido jurídico',
      }),
    ).toEqual({ enabled: false, disableAt: null });
    expect(await has('predictions.exact_score')).toBe(false);
    const [audit] = await pg<{ detail: Record<string, unknown> }[]>`
      select detail from game.audit_log
       where tenant_id = ${tenantA} and subject = 'achievement:predictions.exact_score'
       order by created_at desc limit 1`;
    expect(audit!.detail).toMatchObject({ enabled: false, immediate: true, reason: 'pedido jurídico' });
    // o outro país do mesmo cliente não muda
    expect(
      (await activeAchievements(db, { tenantId: tenantA, programCountry: 'AR' })).some(
        (a) => a.id === 'predictions.correct',
      ),
    ).toBe(true);
    const catalog = await listGameCatalog(db, key);
    expect(catalog.find((c) => c.id === 'predictions.correct')).toMatchObject({
      enabled: false,
      available: true,
    });
    // a trivia emite o acerto desde a 0249 (#960); o resumo do consumo segue sem sinal
    expect(catalog.find((c) => c.id === 'knowledge.trivia')).toMatchObject({ available: true });
    expect(catalog.find((c) => c.id === 'consumption.recap')).toMatchObject({ available: false });
    // Conquista que não existe e programa de outro cliente: nada muda
    expect(
      await setGameAchievementEnabled(db, {
        ...key,
        achievementId: 'nope.nope',
        enabled: false,
        changedBy: 'panel:1',
      }),
    ).toBeNull();
    expect(
      await setGameAchievementEnabled(db, {
        tenantId: tenantB,
        programCountry: 'AR',
        achievementId: 'predictions.correct',
        enabled: false,
        changedBy: 'panel:1',
      }),
    ).toBeNull();
    const report = await gameProgramReport(db, key);
    expect(report.predictions).toBeGreaterThan(0);
  });
});

describe('papéis', () => {
  it('a API só acrescenta na auditoria; o resto do schema ela escreve', async () => {
    const prefix = `t${randomBytes(3).toString('hex')}_`;
    await applyRoles(testUrl, { prefix });
    try {
      const priv = async (table: string, p: string) =>
        (await pg`select has_table_privilege(${`${prefix}api`}, ${`game.${table}`}, ${p}) as ok`)[0]!
          .ok as boolean;
      expect(await priv('audit_log', 'INSERT')).toBe(true);
      expect(await priv('audit_log', 'UPDATE')).toBe(false);
      expect(await priv('audit_log', 'DELETE')).toBe(false);
      expect(await priv('prediction', 'UPDATE')).toBe(true);
      expect(await priv('prediction', 'DELETE')).toBe(true);
      // dado do torcedor: agentes e ingestor não leem
      expect(
        (await pg`select has_schema_privilege(${`${prefix}agents`}, 'game', 'USAGE') as ok`)[0]!.ok,
      ).toBe(false);
    } finally {
      const roles = await pg`select rolname from pg_roles where rolname like ${`${prefix}%`}`;
      for (const r of roles) {
        await pg.unsafe(`DROP OWNED BY "${r.rolname}"; DROP ROLE "${r.rolname}"`);
      }
    }
  });
});

describe('sequência de acertos (#1280)', () => {
  it('5 acertos com um erro no meio: volta a 1 e o Bronze fica', async () => {
    const key = { tenantId: tenantA, programCountry: 'BR' };
    const p = await profile(tenantA);
    const [streak] = (await activeAchievements(db, key)).filter(
      (a) => a.id === 'football.predictions.hit_streak',
    );
    expect(streak?.thresholds[0]).toBe(2);
    let at = Date.parse('2026-11-01T00:00:00Z');
    const outcome = async (hit: boolean) => {
      at += 3_600_000;
      const mark = new Date(at).toISOString();
      await db.transaction(async (tx) => {
        if (!hit) {
          await breakAchievementStreak(tx, {
            ...key,
            profileId: p,
            achievementIds: [streak!.id],
            mark,
            season: '2026',
          });
          return;
        }
        await applyAchievementProgress(tx, {
          ...key,
          profileId: p,
          ruleVersion: 1,
          season: '2026',
          periods: ['2026-11', '2026'],
          sourceEvent: `prediction:${mark}`,
          matched: [
            {
              ...streak!,
              progress: {
                mode: 'streak',
                advance: (prev) =>
                  prev.len > 0 && prev.last !== null && mark <= prev.last
                    ? null
                    : { len: prev.len + 1, last: mark },
              },
            },
          ],
        });
      });
      const [row] = await pg<{ count: number }[]>`select count from game.achievement_progress
        where tenant_id = ${tenantA} and profile_id = ${p} and achievement_id = ${streak!.id} and season = 'all'`;
      return row?.count;
    };
    const counts = [];
    for (const hit of [true, true, false, true, true]) counts.push(await outcome(hit));
    expect(counts).toEqual([1, 2, 0, 1, 2]);
    const steps = await pg<{ season: string; step: number }[]>`select season, step from game.step_grant
      where tenant_id = ${tenantA} and profile_id = ${p} and achievement_id = ${streak!.id} order by 1, 2`;
    // Bronze aos 2, vitalício e da temporada; voltar a 2 depois do erro não concede de novo
    expect(steps.map((s) => `${s.season}:${s.step}`)).toEqual(['2026:1', 'all:1']);
    // erro na temporada seguinte zera a vitalícia e a 2027, mas a 2026 fica como terminou
    await db.transaction((tx) =>
      breakAchievementStreak(tx, {
        ...key,
        profileId: p,
        achievementIds: [streak!.id],
        mark: '2027-01-02T00:00:00.000Z',
        season: '2027',
      }),
    );
    const seasons = await pg<
      { season: string; count: number }[]
    >`select season, count from game.achievement_progress
      where tenant_id = ${tenantA} and profile_id = ${p} and achievement_id = ${streak!.id} order by 1`;
    expect(seasons.map((r) => `${r.season}:${r.count}`)).toEqual(['2026:2', 'all:0']);
  });
});

describe('Coleções (#1281)', () => {
  it('o Catálogo traz as 109 Coleções e cada Carta delas é a de um Degrau', async () => {
    const [n] = await pg<{ cols: number; cards: number; orphan: number; kinds: string[] }[]>`
      select (select count(*)::int from game.catalog_collection) as cols,
             (select count(*)::int from game.catalog_collection_card) as cards,
             (select count(*)::int from game.catalog_collection_card k
               where not exists (select 1 from game.catalog_step s where s.card_key = k.card_key)) as orphan,
             (select array_agg(distinct unlock_kind order by unlock_kind) from game.catalog_collection) as kinds`;
    expect(n).toEqual({ cols: 109, cards: 1172, orphan: 0, kinds: ['background', 'frame', 'title'] });
  });

  it('completar destrava uma vez só; Carta de Conquista desligada não deixa fechar', async () => {
    const key = { tenantId: tenantA, programCountry: 'BR' };
    const ids = ['test.colecao.a', 'test.colecao.b', 'test.colecao.c', 'test.colecao.d'];
    for (const id of ids) {
      await pg`insert into game.catalog_achievement (id, sport, category, family, rule, stepped, active, name)
        values (${id}, null, 'participation', 'test', ${pg.json({ input: 'participation', action: 'poll' })}, false,
                true, ${pg.json({ pt: id })})`;
      await pg`insert into game.catalog_step (achievement_id, step, threshold, card_key) values (${id}, 1, 1, ${`${id}.1`})`;
    }
    await pg`insert into game.catalog_collection (id, name, unlock_kind, unlock_id) values
      ('test.dupla', ${pg.json({ pt: 'Dupla' })}, 'title', 'title.test_dupla'),
      ('test.travada', ${pg.json({ pt: 'Travada' })}, 'frame', 'frame.test_travada')`;
    await pg`insert into game.catalog_collection_card (card_key, collection_id, rarity, name) values
      ('test.colecao.a.1', 'test.dupla', 'common', ${pg.json({ pt: 'A' })}),
      ('test.colecao.b.1', 'test.dupla', 'rare', ${pg.json({ pt: 'B' })}),
      ('test.colecao.c.1', 'test.travada', 'common', ${pg.json({ pt: 'C' })}),
      ('test.colecao.d.1', 'test.travada', 'legendary', ${pg.json({ pt: 'D' })})`;
    try {
      const p = await profile(tenantA);
      const active = new Map((await activeAchievements(db, key)).map((a) => [a.id, a]));
      const earn = (id: string) =>
        db.transaction((tx) =>
          applyAchievementProgress(tx, {
            ...key,
            profileId: p,
            ruleVersion: 1,
            season: '2026',
            periods: ['2026-12', '2026'],
            sourceEvent: `poll:${id}`,
            matched: [active.get(id)!],
          }),
        );
      const completed = async () =>
        (
          await pg<{ collection_id: string; unlock_id: string }[]>`
            select collection_id, unlock_id from game.collection_completed
             where tenant_id = ${tenantA} and profile_id = ${p} order by 1`
        ).map((r) => `${r.collection_id}:${r.unlock_id}`);
      await earn('test.colecao.a');
      expect(await completed()).toEqual([]);
      await earn('test.colecao.b');
      expect(await completed()).toEqual(['test.dupla:title.test_dupla']);
      const [row] = await pg<{ source_event: string; rule_version: number }[]>`
        select source_event, rule_version from game.collection_completed
         where tenant_id = ${tenantA} and profile_id = ${p} and collection_id = 'test.dupla'`;
      expect(row).toEqual({ source_event: 'poll:test.colecao.b', rule_version: 1 });
      // contar de novo a mesma Conquista não fecha de novo
      await earn('test.colecao.b');
      expect(await completed()).toEqual(['test.dupla:title.test_dupla']);

      // a D saiu do ar: mesmo com a Carta dela na mão, a Coleção não fecha
      await earn('test.colecao.d');
      await setGameAchievementEnabled(db, {
        ...key,
        achievementId: 'test.colecao.d',
        enabled: false,
        changedBy: 'test',
        immediate: true,
      });
      await earn('test.colecao.c');
      expect(await completed()).toEqual(['test.dupla:title.test_dupla']);
      const shelf = (await readFanCollections(db, { ...key, profileId: p })).filter((c) =>
        c.collectionId.startsWith('test.'),
      );
      expect(
        shelf.map((c) => ({
          id: c.collectionId,
          total: c.cardsTotal,
          owned: c.cardsOwned,
          completable: c.completable,
          done: c.completedAt !== null,
          silhouette: c.cards.filter((k) => !k.available).map((k) => k.cardKey),
        })),
      ).toEqual([
        { id: 'test.dupla', total: 2, owned: 2, completable: true, done: true, silhouette: [] },
        {
          id: 'test.travada',
          total: 2,
          owned: 2,
          completable: false,
          done: false,
          silhouette: ['test.colecao.d.1'],
        },
      ]);
      // o cliente religou a D: a varredura fecha a Coleção que já estava completa, uma vez só
      await setGameAchievementEnabled(db, {
        ...key,
        achievementId: 'test.colecao.d',
        enabled: true,
        changedBy: 'test',
      });
      expect(await reconcileCollections(db)).toBeGreaterThanOrEqual(1);
      expect(await completed()).toEqual(['test.dupla:title.test_dupla', 'test.travada:frame.test_travada']);
      await reconcileCollections(db);
      expect(await completed()).toHaveLength(2);
      // auditoria (#1746): uma linha por Coleção fechada, inclusive a fechada pela varredura
      const audit = await pg<
        { subject: string; source_event: string; rule_version: number; detail: unknown }[]
      >`
        select subject, source_event, rule_version, detail from game.audit_log
         where tenant_id = ${tenantA} and profile_id = ${p} and kind = 'collection.completed' order by subject`;
      expect(audit.map((a) => a.subject)).toEqual(['collection:test.dupla', 'collection:test.travada']);
      expect(audit[0]).toMatchObject({
        source_event: 'poll:test.colecao.b',
        rule_version: 1,
        detail: { collection_id: 'test.dupla', cards: 2, unlock: { kind: 'title', id: 'title.test_dupla' } },
      });
      const cards = await readFanCards(db, { ...key, profileId: p });
      expect(cards.find((c) => c.cardKey === 'test.colecao.d.1')).toMatchObject({
        rarity: 'legendary',
        collectionId: 'test.travada',
        art: null,
      });
      // arte da Carta (#1838): o asset liga à Carta e sai nas Cartas e na estante; reimportar atualiza o mesmo asset
      const variant = (k: string, w: number) => ({
        storage_key: k,
        sha256: k.padEnd(64, '0'),
        bytes: 10,
        width: w,
        height: (w / 3) * 4,
      });
      const art = (sha: string) => ({
        png: { ...variant(`game/cards/test.colecao.d.1.${sha}.png`, 768), sha256: sha.padEnd(64, '0') },
        webp: {
          '600': variant('w600', 600),
          '300': variant('w300', 300),
          '120': variant('w120', 120),
        },
      });
      const first = await setCatalogCardArt(db, 'test.colecao.d.1', art('aaa'));
      expect(await setCatalogCardArt(db, 'test.colecao.d.1', art('bbb'))).toBe(first);
      expect(
        (await catalogCardsForArt(db, ['test.colecao.d.1', 'nao.existe'])).get('test.colecao.d.1'),
      ).toEqual({
        rarity: 'legendary',
        artSha256: 'bbb'.padEnd(64, '0'),
      });
      const withArt = (await readFanCards(db, { ...key, profileId: p })).find(
        (c) => c.cardKey === 'test.colecao.d.1',
      );
      expect(withArt?.art).toMatchObject({
        png: { storage_key: 'game/cards/test.colecao.d.1.bbb.png' },
        sizes: { '120': { webp: { storage_key: 'w120' } } },
      });
      const shelfArt = (await readFanCollections(db, { ...key, profileId: p }))
        .flatMap((c) => c.cards)
        .filter((k) => k.cardKey.startsWith('test.colecao.'));
      expect(shelfArt.filter((k) => k.art).map((k) => k.cardKey)).toEqual(['test.colecao.d.1']);
      await expect(setCatalogCardArt(db, 'nao.existe.1', art('ccc'))).rejects.toThrow(/não está no Catálogo/);
    } finally {
      await pg`delete from core.asset where source_url like 'galaxie:game-card/%'`;
      await pg`delete from game.catalog_collection where id like 'test.%'`;
      await pg`delete from game.card_grant where card_key like 'test.colecao.%'`;
      await pg`delete from game.step_grant where achievement_id like 'test.colecao.%'`;
      await pg`delete from game.achievement_progress where achievement_id like 'test.colecao.%'`;
      await pg`delete from game.program_achievement where achievement_id like 'test.colecao.%'`;
      await pg`delete from game.catalog_achievement where id like 'test.colecao.%'`;
    }
  });
});

describe('trava com a curadoria (#1719)', () => {
  it('o motor espera a curadoria e concede pelo limite novo, não pelo lido antes', async () => {
    const key = { tenantId: tenantA, programCountry: 'BR' };
    const p = await profile(tenantA);
    const target = (await activeAchievements(db, key)).find(
      (a) => a.thresholds[0] === 1 && (a.rule as { count?: unknown }).count === undefined,
    );
    expect(target).toBeDefined();
    const apply = () =>
      db.transaction((tx) =>
        applyAchievementProgress(tx, {
          ...key,
          profileId: p,
          ruleVersion: 1,
          season: '2026',
          periods: ['2026-11', '2026'],
          sourceEvent: `trava:${p}`,
          matched: [target!],
        }),
      );
    let engine: Promise<unknown> | undefined;
    try {
      await pg.begin(async (cur) => {
        await cur`select pg_advisory_xact_lock(hashtext('game.achievement'), hashtext(${target!.id}))`;
        engine = apply();
        // o motor fica esperando a trava enquanto a curadoria sobe o limite do 1º Degrau
        await new Promise((r) => setTimeout(r, 300));
        await cur`update game.catalog_step set threshold = 3 where achievement_id = ${target!.id} and step = 1`;
      });
      expect(await engine).toEqual([]);
      const [row] = await pg<{ n: number }[]>`select count(*)::int as n from game.step_grant
        where tenant_id = ${tenantA} and profile_id = ${p} and achievement_id = ${target!.id}`;
      expect(row?.n).toBe(0);
    } finally {
      await engine?.catch(() => undefined);
      await pg`update game.catalog_step set threshold = 1 where achievement_id = ${target!.id} and step = 1`;
    }
  });
});
