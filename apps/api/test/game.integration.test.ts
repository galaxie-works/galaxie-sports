import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  answerTrivia,
  closeDb,
  competition,
  createTrivia,
  createDb,
  creditPoints,
  detectFraudSignals,
  event,
  fanNicknames,
  fanProfile,
  footballFixture,
  isProfileFrozen,
  listFraudSignals,
  participant,
  releaseProfileFreeze,
  reviewFraudSignal,
  runMigrations,
  sport,
  tenant,
  type Database,
} from '@galaxie/db';
import { GOAL_CANCELLING_VAR_DETAIL as CONTRACT_VAR_DETAIL } from '@galaxie/contracts';
import {
  GOAL_CANCELLING_VAR_DETAIL,
  INITIAL_CATALOG,
  LEVELS,
  pickemWeekByKey,
  pickemWeekOf,
  shiftPickemWeek,
} from '@galaxie/game-rules';
import { eq, sql } from 'drizzle-orm';
import { generateAdminKey, hashAdminKey } from '../src/admin/guard.js';
import { loadPlans } from '../src/admin/plans.js';
import { FanTokenSigner } from '../src/engage/fan-token.js';
import { eraseFan } from '../src/engage/fans.js';
import { Redis } from 'ioredis';
import { LiveRanking } from '../src/game/live-ranking.js';
import { GameScorer } from '../src/game/scorer.js';
import { buildServer } from '../src/server.js';

const adminUrl = process.env.DATABASE_URL;
if (!adminUrl) throw new Error('DATABASE_URL é obrigatória para os testes de integração (pnpm infra:up).');

const dbName = `galaxie_test_${randomBytes(4).toString('hex')}`;
const testUrl = (() => {
  const u = new URL(adminUrl);
  u.pathname = `/${dbName}`;
  return u.toString();
})();
const ADMIN_KEY = generateAdminKey();

let pg: postgres.Sql;
let db: Database;
let app: FastifyInstance;
let scorer: GameScorer;
let clock = Date.now();

beforeAll(async () => {
  pg = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await pg.unsafe(`CREATE DATABASE ${dbName}`);
  await runMigrations(testUrl);
  db = createDb(testUrl, { max: 5 });
  app = buildServer({
    db,
    keyPrefix: `gs-test-${randomBytes(4).toString('hex')}:`,
    usagePersist: false,
    moduleUsage: false,
    authenticator: { cacheTtlMs: 0 },
    fanTokens: new FanTokenSigner({ secret: 's'.repeat(48) }),
    admin: { keyHashes: [hashAdminKey(ADMIN_KEY)], ipAllowlist: ['10.0.0.0/8'], plans: loadPlans() },
  });
  await app.ready();
  // o relógio do pontuador anda à mão: a janela de correção conta da última mudança do jogo
  scorer = new GameScorer(db, { now: () => clock, correctionWindowMs: 60_000, throttleMs: 0 });
  await db
    .insert(sport)
    .values([
      { slug: 'football', name: { 'pt-BR': 'Futebol' } },
      { slug: 'mma', name: { 'pt-BR': 'MMA' } },
    ])
    .onConflictDoNothing();
}, 60_000);

afterAll(async () => {
  await app?.close();
  if (db) await closeDb(db);
  await pg.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await pg.end();
});

async function tenantKey(slug: string, modules: string[]): Promise<{ id: string; key: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/internal/admin/tenants',
    remoteAddress: '10.1.2.3',
    headers: { 'x-galaxie-admin-key': ADMIN_KEY },
    payload: { slug, name: slug, plan: 'enterprise', modules },
  });
  expect(res.statusCode).toBe(201);
  return { id: res.json().tenant.id, key: res.json().key.key };
}

let n = 0;
const fan = async (key: string, ageBand = '18plus') => {
  n += 1;
  const res = await app.inject({
    method: 'POST',
    url: '/v1/fans/tokens',
    headers: { 'x-galaxie-key': key },
    payload: {
      externalAccountId: `acc_${n}`,
      externalProfileId: `prof_${n}`,
      nickname: `Torcedor${n}`,
      ageBand,
      country: 'br',
      locale: 'pt-BR',
      ageAssurance: { method: 'estimated', at: '2026-11-01' },
      // menor no Brasil participa com a autorização e a conta vinculada do responsável (ficha do país)
      ...(ageBand === '13_17' ? { guardian: { status: 'granted', linkedAccount: true } } : {}),
    },
  });
  expect(res.statusCode).toBe(201);
  return { token: res.json().data.token as string, account: `acc_${n}`, profile: `prof_${n}` };
};

const game = async (opts: { sport?: string; startsInMin?: number } = {}) => {
  const [row] = await db
    .insert(event)
    .values({
      sport: opts.sport ?? 'football',
      startsAt: new Date(Date.now() + (opts.startsInMin ?? 60) * 60_000),
      endsAtExpected: new Date(Date.now() + 180 * 60_000),
      status: 'scheduled',
    })
    .returning({ id: event.id });
  return row!.id;
};

const setEvent = (id: string, set: Partial<typeof event.$inferInsert>) =>
  db
    .update(event)
    .set({ ...set, updatedAt: sql`now()` as never })
    .where(eq(event.id, id));

const auth = (token: string) => ({ authorization: `Bearer ${token}` });
const put = (token: string, eventId: string, predictions: unknown[]) =>
  app.inject({
    method: 'PUT',
    url: `/v1/predictions/${eventId}`,
    headers: auth(token),
    payload: { predictions },
  });
const open = (token: string, eventId: string) =>
  app.inject({ method: 'GET', url: `/v1/predictions/open?event_id=${eventId}`, headers: auth(token) });

describe('Palpite e Ranking (#942)', () => {
  it('módulo desligado recusa', async () => {
    const t = await tenantKey('game-off', ['core_data', 'live_chat']);
    const f = await fan(t.key);
    expect((await open(f.token, await game())).statusCode).toBe(403);
  });

  it('basquete não empata: sem a opção de empate e empate recusado (#2079)', async () => {
    await db.execute(
      sql`insert into core.sport (slug, name) values ('nba', '{"pt-BR":"NBA"}') on conflict do nothing`,
    );
    const t = await tenantKey('game-nodraw', ['core_data', 'gamification']);
    const f = await fan(t.key);
    const nba = await game({ sport: 'nba' });
    expect((await open(f.token, nba)).json().data.winner_picks).toEqual(['home', 'away']);
    const draw = await put(f.token, nba, [{ kind: 'winner', pick: 'draw' }]);
    expect(draw.statusCode).toBe(400);
    expect(JSON.stringify(draw.json())).toContain('never end in a draw');
    expect((await put(f.token, nba, [{ kind: 'exact_score', home: 100, away: 100 }])).statusCode).toBe(400);
    expect((await put(f.token, nba, [{ kind: 'winner', pick: 'home' }])).statusCode).toBe(200);
    // o futebol segue com empate
    const ft = await game();
    expect((await open(f.token, ft)).json().data.winner_picks).toEqual(['home', 'draw', 'away']);
    expect((await put(f.token, ft, [{ kind: 'winner', pick: 'draw' }])).statusCode).toBe(200);
  });

  it('palpita, recusa abaixo do Piso, pontua no ao vivo e fecha no Ranking', async () => {
    const t = await tenantKey('game-a', ['core_data', 'gamification']);
    const [a, b, c] = [await fan(t.key), await fan(t.key, '13_17'), await fan(t.key)];
    const ev = await game();

    const first = await open(a.token, ev);
    expect(first.statusCode).toBe(200);
    expect(first.json().data).toMatchObject({ open: true, floors: { total_score: 1 }, predictions: [] });

    expect(
      (await put(a.token, ev, [{ kind: 'quantity', subject: 'total_score', atLeast: 0 }])).statusCode,
    ).toBe(400);
    expect((await put(a.token, ev, [{ kind: 'quantity', subject: 'corners', atLeast: 3 }])).statusCode).toBe(
      400,
    );

    const saved = await put(a.token, ev, [
      { kind: 'exact_score', home: 2, away: 1 },
      { kind: 'winner', pick: 'home' },
      { kind: 'quantity', subject: 'total_score', atLeast: 3 },
    ]);
    expect(saved.statusCode).toBe(200);
    expect(saved.json().data.predictions).toHaveLength(3);
    // trocar antes do prazo vale
    expect((await put(a.token, ev, [{ kind: 'winner', pick: 'home' }])).statusCode).toBe(200);
    // 13 a 17 palpita
    expect((await put(b.token, ev, [{ kind: 'winner', pick: 'home' }])).statusCode).toBe(200);
    expect((await put(c.token, ev, [{ kind: 'winner', pick: 'away' }])).statusCode).toBe(200);

    // o jogo começa: o prazo passou, troca recusada
    await setEvent(ev, {
      startsAt: new Date(Date.now() - 60_000),
      status: 'live',
      score: { home: 0, away: 0 },
    });
    expect((await put(a.token, ev, [{ kind: 'winner', pick: 'draw' }])).statusCode).toBe(409);

    // 2 x 1: provisório
    await setEvent(ev, { score: { home: 2, away: 1 } });
    await scorer.reconcile(ev);
    const live = (await open(a.token, ev)).json().data.predictions as {
      kind: string;
      points: number;
      state: string;
    }[];
    expect(live.find((p) => p.kind === 'exact_score')).toMatchObject({ points: 120, state: 'locked' });

    // VAR anula o gol: o provisório cai e o evento de reversão sai
    await setEvent(ev, { score: { home: 1, away: 1 } });
    await scorer.reconcile(ev);
    const after = (await open(a.token, ev)).json().data.predictions as { kind: string; points: number }[];
    expect(after.find((p) => p.kind === 'exact_score')!.points).toBe(0);
    const [rev] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from ops.change_feed where topic = 'game.prediction.reverted'`,
    );
    expect(rev!.n).toBeGreaterThan(0);

    // o gol volta e o jogo termina 2 x 1; antes da janela de correção nada fecha
    await setEvent(ev, { score: { home: 2, away: 1 }, status: 'finished' });
    clock = Date.now();
    expect(await scorer.sweep()).toMatchObject({ finalized: 0 });
    clock = Date.now() + 120_000;
    expect((await scorer.sweep()).finalized).toBe(5);
    // outra réplica não fecha de novo
    expect((await scorer.sweep()).finalized).toBe(0);

    const final = (await open(a.token, ev)).json().data.predictions as {
      kind: string;
      points: number;
      state: string;
    }[];
    expect(final.every((p) => p.state === 'final')).toBe(true);
    expect(final.find((p) => p.kind === 'exact_score')).toMatchObject({ points: 120 });

    // Pontos na carteira, uma vez por Palpite
    const [wallet] = await db.execute<{ points: string }>(
      sql`select w.points from fan.wallet w join fan.profile p on p.tenant_id = w.tenant_id and p.id = w.profile_id
           where p.external_profile_id = ${a.profile}`,
    );
    // três Palpites certos (120 + 40 + 120) e os bônus do primeiro Degrau de "Palpiteiro", "Na mosca" e, com os dois
    // placares exatos, "Acerto em cheio" (20 + 20 + 20; Catálogo importado, #1275). Os três fecham na mesma varredura e
    // contam na sequência de acertos (#1280): Bronze da do futebol e da geral (20 + 20)
    expect(Number(wallet!.points)).toBe(120 + 40 + 120 + 20 + 20 + 20 + 20 + 20);

    // Conquistas e Cartas: o primeiro Degrau de "Palpiteiro" (3 acertos) e de "Na mosca" (1 placar exato)
    const shelf = await app.inject({
      method: 'GET',
      url: '/v1/fans/me/achievements',
      headers: auth(a.token),
    });
    expect(shelf.statusCode).toBe(200);
    const mine = shelf.json().data.achievements as {
      achievement_id: string;
      season: string;
      count: number;
      steps: number;
    }[];
    expect(mine.find((x) => x.achievement_id === 'predictions.correct' && x.season === 'all')).toMatchObject({
      count: 3,
      steps: 1,
      ends_at: null,
    });
    const cards = await app.inject({ method: 'GET', url: '/v1/fans/me/cards', headers: auth(a.token) });
    const keys = (cards.json().data.cards as { card_key: string; season: string }[])
      .filter((c) => c.season === 'all')
      .map((c) => c.card_key)
      .sort();
    expect(keys).toEqual([
      'common.predictions.full_hit.1',
      'common.predictions.streak.1',
      'football.predictions.hit_streak.1',
      'predictions.correct.1',
      'predictions.exact_score.1',
    ]);

    // a raridade da Carta vem do Catálogo, com a Coleção dela (#1281)
    const full = (
      cards.json().data.cards as { card_key: string; rarity: string; collection_id: string }[]
    ).find((c) => c.card_key === 'common.predictions.full_hit.1');
    expect(full).toMatchObject({ rarity: expect.any(String), collection_id: 'common.predictions' });
    // estante de Coleções (#1281): as Cartas da Coleção, as que ele tem e se ela pode fechar
    const albums = await app.inject({
      method: 'GET',
      url: '/v1/fans/me/collections?sport=football',
      headers: auth(a.token),
    });
    expect(albums.statusCode).toBe(200);
    const collections = albums.json().data.collections as {
      collection_id: string;
      sport: string | null;
      cards_total: number;
      cards_owned: number;
      completable: boolean;
      completed_at: string | null;
      unlock: { kind: string; id: string };
      cards: { card_key: string; owned: boolean; available: boolean }[];
    }[];
    expect(collections.every((c) => c.sport === 'football' || c.sport === null)).toBe(true);
    const predictions = collections.find((c) => c.collection_id === 'common.predictions')!;
    expect(predictions.cards_owned).toBe(predictions.cards.filter((c) => c.owned).length);
    expect(predictions.cards_owned).toBeGreaterThanOrEqual(3);
    expect(predictions.cards_total).toBe(predictions.cards.length);
    expect(predictions.completed_at).toBeNull();
    expect(['frame', 'background', 'title']).toContain(predictions.unlock.kind);
    // Carta de Conquista desligada no Catálogo aparece em silhueta e a Coleção dela não fecha
    for (const c of collections) expect(c.completable).toBe(c.cards.every((k) => k.available));
    // armário de cosméticos (#1282): a moldura do Nível 1 vem destravada; o resto mostra o que destrava
    const locker = await app.inject({
      method: 'GET',
      url: '/v1/fans/me/cosmetics?kind=frame',
      headers: auth(a.token),
    });
    expect(locker.statusCode).toBe(200);
    const lockerData = locker.json().data as {
      equipped: { frame: string | null };
      cosmetics: { id: string; kind: string; owned: boolean; unlock: { kind: string } }[];
    };
    expect(lockerData.cosmetics).toHaveLength(32);
    expect(lockerData.cosmetics.every((c) => c.kind === 'frame')).toBe(true);
    expect(lockerData.cosmetics.find((c) => c.id === 'frame.level_1_2')).toMatchObject({ owned: true });
    const locked = lockerData.cosmetics.find((c) => !c.owned)!;
    const equip = (payload: Record<string, string | null>) =>
      app.inject({ method: 'PUT', url: '/v1/fans/me/profile/cosmetics', headers: auth(a.token), payload });
    expect((await equip({ frame: locked.id })).statusCode).toBe(409);
    expect((await equip({ title: 'frame.level_1_2' })).statusCode).toBe(409);
    expect((await equip({})).statusCode).toBe(400);
    const equipped = await equip({ frame: 'frame.level_1_2' });
    expect(equipped.statusCode).toBe(200);
    expect(equipped.json().data.equipped).toEqual({
      frame: 'frame.level_1_2',
      background: null,
      title: null,
    });
    // Catálogo ativo do programa (#919): a estante mostra também as bloqueadas, com nome e Degraus
    const catalog = await app.inject({ method: 'GET', url: '/v1/achievements', headers: auth(a.token) });
    expect(catalog.statusCode).toBe(200);
    const all = catalog.json().data.achievements as {
      id: string;
      sport: string | null;
      name: Record<string, string>;
      steps: { step: number; threshold: number; card_key: string | null }[];
    }[];
    const correct = all.find((x) => x.id === 'predictions.correct');
    expect(correct?.name.pt).toBeTruthy();
    expect(correct?.steps[0]).toMatchObject({ step: 1, threshold: 3, card_key: 'predictions.correct.1' });
    // sem desligamento agendado pelo cliente (#1726)
    expect(correct).toMatchObject({ ends_at: null });
    const football = await app.inject({
      method: 'GET',
      url: '/v1/achievements?sport=football',
      headers: auth(a.token),
    });
    const sports = new Set(
      (football.json().data.achievements as { sport: string | null }[]).map((x) => x.sport),
    );
    expect([...sports].every((s) => s === null || s === 'football')).toBe(true);
    const bad = await app.inject({
      method: 'GET',
      url: '/v1/achievements?sport=X%20Y',
      headers: auth(a.token),
    });
    expect(bad.statusCode).toBe(400);

    const [steps] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from ops.change_feed where topic = 'game.achievement.step_reached'`,
    );
    // vitalícia e temporada de cada um (Palpiteiro, Na mosca e Acerto em cheio, #1275, e as duas sequências, #1280)
    expect(steps!.n).toBe(10);

    // webhooks do #913: a Carta de cada Degrau e o Nível pelos Pontos (380 = Nível 3), com a regra e o fato
    const feed = async (topic: string) =>
      (
        await db.execute<{ data: Record<string, unknown> }>(
          sql`select payload->'data' as data from ops.change_feed where topic = ${topic} order by id`,
        )
      ).map((r) => r.data);
    const granted = await feed('game.card.granted');
    expect(granted.map((d) => d.card_key).sort()).toEqual(
      expect.arrayContaining(['predictions.correct.1', 'predictions.exact_score.1']),
    );
    expect(granted[0]).toMatchObject({ rule_version: 1, program_country: 'BR' });
    expect(typeof granted[0]!.source_event).toBe('string');
    expect((await feed('game.achievement.step_reached'))[0]).toHaveProperty('source_event');
    const levels = await feed('game.level.reached');
    expect(levels.length).toBeGreaterThanOrEqual(1);
    expect(levels.at(-1)).toMatchObject({ level: 3, min_points: 300 });
    expect(Number(levels.at(-1)!.points)).toBeGreaterThanOrEqual(300);
    expect(levels.every((d) => !('email' in d) && !('nickname' in d))).toBe(true);
    const walletRes = await app.inject({ method: 'GET', url: '/v1/fans/me/wallet', headers: auth(a.token) });
    expect(walletRes.json().data[0]).toMatchObject({
      points: 380,
      level: { level: 3, min_points: 300, next_min_points: 700 },
    });

    // leitura pelo servidor do cliente (chave secreta), pelos ids do sistema dele
    const summary = await app.inject({
      method: 'GET',
      url: `/v1/fans/${a.account}/profiles/${a.profile}/game`,
      headers: { 'x-galaxie-key': t.key },
    });
    expect(summary.statusCode).toBe(200);
    expect(summary.json().data).toMatchObject({ program_country: 'BR', points: 380, level: { level: 3 } });
    expect((summary.json().data.cards as unknown[]).length).toBeGreaterThanOrEqual(2);
    // o token do torcedor não serve nessa rota
    const asFan = await app.inject({
      method: 'GET',
      url: `/v1/fans/${a.account}/profiles/${a.profile}/game`,
      headers: auth(a.token),
    });
    expect(asFan.statusCode).toBe(401);
    const missing = await app.inject({
      method: 'GET',
      url: `/v1/fans/${a.account}/profiles/nao_existe/game`,
      headers: { 'x-galaxie-key': t.key },
    });
    expect(missing.statusCode).toBe(404);

    // quem já ganhou: o total conta todos; a lista só mostra quem deixou as Conquistas públicas
    const earners = () =>
      app.inject({
        method: 'GET',
        url: '/v1/achievements/predictions.correct/earners',
        headers: auth(c.token),
      });
    expect((await earners()).json().data).toMatchObject({ total: 1, earners: [] });
    const open1 = await app.inject({
      method: 'PATCH',
      url: '/v1/fans/me',
      headers: auth(a.token),
      payload: { visibility: { badges: 'public' } },
    });
    expect(open1.statusCode).toBe(200);
    expect((await earners()).json().data.earners).toEqual([
      expect.objectContaining({ nickname: expect.any(String), avatar_url: null, step: 1 }),
    ]);

    const period = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
    })
      .format(new Date(Date.now() - 60_000))
      .slice(0, 7);
    const ranking = await app.inject({
      method: 'GET',
      url: `/v1/rankings/${period}`,
      headers: auth(c.token),
    });
    expect(ranking.statusCode).toBe(200);
    const entries = ranking.json().data.entries as { position: number; nickname: string; points: number }[];
    expect(entries.map((e) => e.points)).toEqual([380, 40]);
    expect(ranking.json().data.program_country).toBe('BR');
    // moldura e título ao lado do Apelido (#1747): o adulto que equipou mostra; o menor nunca
    const aId = (ranking.json().data.entries as { profile_id: string }[])[0]!.profile_id;
    const bProfileId = (ranking.json().data.entries as { profile_id: string }[])[1]!.profile_id;
    expect(ranking.json().data.entries[0]).toMatchObject({ frame: 'frame.level_1_2', title: null });
    expect(ranking.json().data.entries[1]).toMatchObject({ frame: null, title: null });

    // Vitrine (#1747): sem arrumação, as peças mais recentes; arrumar só com o que tem
    const showcase = await app.inject({ method: 'GET', url: '/v1/fans/me/showcase', headers: auth(a.token) });
    expect(showcase.statusCode).toBe(200);
    const vitrine = showcase.json().data as {
      level: number;
      slots: number;
      custom: boolean;
      items: { ref: string; kind: string }[];
    };
    expect(vitrine).toMatchObject({ program_country: 'BR', custom: false });
    expect(vitrine.slots).toBeGreaterThanOrEqual(3);
    expect(vitrine.items.length).toBeGreaterThan(0);
    const arrange = (payload: { showcase: string[] | null }) =>
      app.inject({ method: 'PUT', url: '/v1/fans/me/profile/showcase', headers: auth(a.token), payload });
    expect((await arrange({ showcase: ['qualquer'] })).statusCode).toBe(400);
    expect((await arrange({ showcase: ['achievement:loyalty.nao_tem'] })).statusCode).toBe(409);
    expect((await arrange({ showcase: [vitrine.items[0]!.ref, vitrine.items[0]!.ref] })).statusCode).toBe(
      409,
    );
    const arranged = await arrange({ showcase: [vitrine.items[0]!.ref] });
    expect(arranged.statusCode).toBe(200);
    expect(arranged.json().data).toMatchObject({ custom: true, items: [{ ref: vitrine.items[0]!.ref }] });

    // Perfil público: o outro torcedor vê a moldura e a Vitrine; do menor, só o Apelido
    const publicOf = (id: string, token: string) =>
      app.inject({ method: 'GET', url: `/v1/fans/profiles/${id}`, headers: auth(token) });
    const seen = await publicOf(aId, c.token);
    expect(seen.statusCode).toBe(200);
    expect(seen.json().data).toMatchObject({
      profile_id: aId,
      frame: 'frame.level_1_2',
      background: null,
      showcase: { custom: true, items: [{ ref: vitrine.items[0]!.ref }] },
    });
    expect((await publicOf(bProfileId, c.token)).json().data).toMatchObject({ frame: null, showcase: null });
    expect((await publicOf('00000000-0000-7000-8000-000000000000', c.token)).statusCode).toBe(404);
    // escondeu a moldura: some do Perfil público e do Ranking para os outros, o próprio ainda vê
    const hideFrame = await app.inject({
      method: 'PATCH',
      url: '/v1/fans/me',
      headers: auth(a.token),
      payload: { visibility: { frame: 'private', level: 'private' } },
    });
    expect(hideFrame.statusCode).toBe(200);
    // o Nível escondido some da Vitrine pública (as vagas entregariam o Nível); a Vitrine continua
    const hiddenLevel = (await publicOf(aId, c.token)).json().data;
    expect(hiddenLevel.frame).toBeNull();
    expect(hiddenLevel.showcase).toMatchObject({ level: null, slots: null, custom: true });
    const ownView = (await publicOf(aId, a.token)).json().data;
    expect(ownView.frame).toBe('frame.level_1_2');
    expect(ownView.showcase.level).toBe(vitrine.level);
    const noFrame = await app.inject({
      method: 'GET',
      url: `/v1/rankings/${period}`,
      headers: auth(c.token),
    });
    expect(noFrame.json().data.entries[0].frame).toBeNull();

    const me = await app.inject({ method: 'GET', url: `/v1/rankings/${period}/me`, headers: auth(b.token) });
    expect(me.json().data).toMatchObject({ position: 2, points: 40 });
    const meC = await app.inject({ method: 'GET', url: `/v1/rankings/${period}/me`, headers: auth(c.token) });
    expect(meC.json().data).toMatchObject({ position: null, points: 0 });

    // responsável autorizou pela Galaxie sem `ranking` (#1108): segue na contagem, sem o apelido para os outros
    const bId = (ranking.json().data.entries as { profile_id: string }[])[1]!.profile_id;
    await db
      .update(fanProfile)
      .set({ guardianStatus: 'granted', guardianConsentId: 'galaxie:teste', guardianFeatures: ['read'] })
      .where(eq(fanProfile.id, bId));
    const hidden = await app.inject({ method: 'GET', url: `/v1/rankings/${period}`, headers: auth(c.token) });
    expect(hidden.json().data.entries[1]).toMatchObject({
      position: 2,
      profile_id: bId,
      nickname: null,
      points: 40,
    });
    const own = await app.inject({ method: 'GET', url: `/v1/rankings/${period}`, headers: auth(b.token) });
    expect(own.json().data.entries[1]).toMatchObject({ nickname: expect.any(String), is_me: true });
    await db
      .update(fanProfile)
      .set({ guardianFeatures: ['read', 'ranking'] })
      .where(eq(fanProfile.id, bId));
    const shown = await app.inject({ method: 'GET', url: `/v1/rankings/${period}`, headers: auth(c.token) });
    expect(shown.json().data.entries[1].nickname).toEqual(expect.any(String));

    // outro cliente não vê este Ranking
    const other = await tenantKey('game-b', ['core_data', 'gamification']);
    const o = await fan(other.key);
    const otherRanking = await app.inject({
      method: 'GET',
      url: `/v1/rankings/${period}`,
      headers: auth(o.token),
    });
    expect(otherRanking.json().data.entries).toEqual([]);
    // outro cliente, pela chave secreta dele, não acha o Perfil deste
    const crossTenant = await app.inject({
      method: 'GET',
      url: `/v1/fans/${a.account}/profiles/${a.profile}/game`,
      headers: { 'x-galaxie-key': other.key },
    });
    expect(crossTenant.statusCode).toBe(404);

    // Ranking pelo servidor do cliente: o mesmo do torcedor
    const serverRanking = await app.inject({
      method: 'GET',
      url: `/v1/game/rankings/${period}?country=BR`,
      headers: { 'x-galaxie-key': t.key },
    });
    expect(serverRanking.statusCode).toBe(200);
    expect((serverRanking.json().data.entries as { points: number }[]).map((e) => e.points)).toEqual([
      380, 40,
    ]);
    const noCountry = await app.inject({
      method: 'GET',
      url: `/v1/game/rankings/${period}`,
      headers: { 'x-galaxie-key': t.key },
    });
    expect(noCountry.statusCode).toBe(400);

    // exclusão do torcedor tira do Ranking
    await eraseFan(db, {
      tenantId: t.id,
      externalAccountId: a.account,
      externalProfileId: a.profile,
      requestedBy: 'test',
    });
    const afterErase = await app.inject({
      method: 'GET',
      url: `/v1/rankings/${period}`,
      headers: auth(c.token),
    });
    expect((afterErase.json().data.entries as unknown[]).length).toBe(1);
  });

  it('o Catálogo da migration é o do @galaxie/game-rules', async () => {
    const rows = await db.execute<{ id: string; active: boolean; steps: number }>(sql`
      select a.id, a.active, (select count(*)::int from game.catalog_step s where s.achievement_id = a.id) as steps
        from game.catalog_achievement a order by a.id`);
    // as 9 do seed da 0179 continuam iguais às do pacote; o resto do Catálogo veio da importação (#1275, 0202)
    const want = [...INITIAL_CATALOG]
      .map((e) => ({ id: e.id, active: e.active, steps: e.steps.length }))
      .sort((x, y) => x.id.localeCompare(y.id));
    const ids = new Set(want.map((w) => w.id));
    expect([...rows].filter((r) => ids.has(r.id))).toEqual(want);
    expect(rows.length).toBe(360);
    const [levels] = await db.execute<{ n: number }>(sql`select count(*)::int as n from game.level_def`);
    expect(levels!.n).toBe(LEVELS.length);
  });

  it('jogo assistido de cliente com trial vencido não dá Pontos, mesmo com a Gamificação na coluna (#2409)', async () => {
    const t = await tenantKey('game-watch-trial', ['core_data', 'gamification']);
    const f = await fan(t.key);
    const start = new Date(Date.now() - 3 * 3_600_000);
    const end = new Date(start.getTime() + 90 * 60_000);
    const [row] = await db
      .insert(event)
      .values({
        sport: 'football',
        startsAt: start,
        endsAtExpected: end,
        status: 'finished',
        score: { home: 1, away: 0 },
      })
      .returning({ id: event.id });
    await db.execute(sql`
      insert into fan.presence_window (tenant_id, profile_id, event_id, started_at, last_seen_at, last_interaction_at)
      select p.tenant_id, p.id, ${row!.id}::uuid, ${start.toISOString()}::timestamptz,
             ${new Date(start.getTime() + 80 * 60_000).toISOString()}::timestamptz, ${start.toISOString()}::timestamptz
        from fan.profile p where p.tenant_id = ${t.id} and p.external_profile_id = ${f.profile}`);
    // o painel renova os direitos e a memória do cliente
    const touch = async () =>
      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: `/internal/admin/tenants/${t.id}`,
            remoteAddress: '10.1.2.3',
            headers: { 'x-galaxie-admin-key': ADMIN_KEY },
            payload: { name: 'game-watch-trial' },
          })
        ).statusCode,
      ).toBe(200);
    await db.execute(
      sql`update api.tenant set state = 'trial', trial_ends_at = now() - interval '1 day' where id = ${t.id}`,
    );
    await touch();
    clock = Date.now() + 120_000;
    expect((await scorer.sweep()).watched).toBe(0);
    // trial renovado: o jogo (ainda na janela) passa a contar
    await db.execute(sql`update api.tenant set trial_ends_at = now() + interval '7 days' where id = ${t.id}`);
    await touch();
    expect((await scorer.sweep()).watched).toBe(1);
  });

  it('jogo assistido: presença em pelo menos 2/3 do jogo dá Pontos e a Conquista "Fiel"', async () => {
    const t = await tenantKey('game-watch', ['core_data', 'gamification']);
    const [full, half] = [await fan(t.key), await fan(t.key)];
    const start = new Date(Date.now() - 3 * 3_600_000);
    const end = new Date(start.getTime() + 90 * 60_000);
    const [row] = await db
      .insert(event)
      .values({
        sport: 'football',
        startsAt: start,
        endsAtExpected: end,
        status: 'finished',
        score: { home: 1, away: 0 },
      })
      .returning({ id: event.id });
    const ev = row!.id;
    const window = async (externalProfileId: string, minutes: number) => {
      await db.execute(sql`
        insert into fan.presence_window (tenant_id, profile_id, event_id, started_at, last_seen_at, last_interaction_at)
        select p.tenant_id, p.id, ${ev}::uuid, ${start.toISOString()}::timestamptz,
               ${new Date(start.getTime() + minutes * 60_000).toISOString()}::timestamptz, ${start.toISOString()}::timestamptz
          from fan.profile p where p.tenant_id = ${t.id} and p.external_profile_id = ${externalProfileId}`);
    };
    await window(full.profile, 61); // 61 de 90 min: passa de 2/3
    await window(half.profile, 59); // 59 de 90: não passa
    clock = Date.now() + 120_000;
    expect((await scorer.sweep()).watched).toBe(1);
    expect((await scorer.sweep()).watched).toBe(0);
    const shelf = await app.inject({
      method: 'GET',
      url: '/v1/fans/me/achievements',
      headers: auth(full.token),
    });
    expect(
      (shelf.json().data.achievements as { achievement_id: string; season: string; steps: number }[]).find(
        (a) => a.achievement_id === 'loyalty.watched' && a.season === 'all',
      ),
    ).toMatchObject({ steps: 1 });
    const [w] = await db.execute<{ points: string }>(
      sql`select w.points from fan.wallet w join fan.profile p on p.tenant_id = w.tenant_id and p.id = w.profile_id
           where p.external_profile_id = ${full.profile}`,
    );
    expect(Number(w!.points)).toBe(20);
    const halfShelf = await app.inject({
      method: 'GET',
      url: '/v1/fans/me/achievements',
      headers: auth(half.token),
    });
    expect(halfShelf.json().data.achievements).toEqual([]);
  });

  it('trivia: cada acerto dá Pontos uma vez, erro não conta, e o terceiro acerto sobe a Conquista "Conhecedor"', async () => {
    const t = await tenantKey('game-trivia', ['core_data', 'gamification']);
    const player = await fan(t.key);
    const [p] = await db.execute<{ id: string }>(
      sql`select id from fan.profile where tenant_id = ${t.id} and external_profile_id = ${player.profile}`,
    );
    const at = new Date(Date.now() - 60_000);
    const ask = async (correct: boolean) => {
      const q = await createTrivia(db, {
        tenantId: t.id,
        scope: 'room',
        communityId: null,
        eventId: randomUUID(),
        question: 'Pergunta?',
        options: ['A', 'B'],
        correctIndex: 0,
        explanation: null,
        source: 'staff',
        draft: false,
        closesAt: null,
        createdBy: 'tenant:x',
        now: at,
      });
      await answerTrivia(db, {
        tenantId: t.id,
        questionId: q.id,
        profileId: p!.id,
        optionIndex: correct ? 0 : 1,
        now: at,
      });
    };
    await ask(true);
    await ask(true);
    await ask(false);
    clock = Date.now() + 1_000;
    expect((await scorer.sweep()).trivia).toBe(2);
    expect((await scorer.sweep()).trivia).toBe(0);
    const points = async () =>
      Number(
        (
          await db.execute<{ points: string }>(
            sql`select points from fan.wallet where tenant_id = ${t.id} and profile_id = ${p!.id}`,
          )
        )[0]!.points,
      );
    expect(await points()).toBe(20);
    const shelf = async () =>
      (
        (
          await app.inject({ method: 'GET', url: '/v1/fans/me/achievements', headers: auth(player.token) })
        ).json().data.achievements as { achievement_id: string; season: string; steps: number }[]
      ).find((a) => a.achievement_id === 'knowledge.trivia');
    expect((await shelf())?.steps ?? 0).toBe(0);
    await ask(true);
    expect((await scorer.sweep()).trivia).toBe(1);
    expect(await points()).toBe(30);
    expect(await shelf()).toMatchObject({ steps: 1 });
  });

  it('trivia de cliente com trial vencido não dá Pontos, mesmo com a Gamificação na coluna (#2409)', async () => {
    const t = await tenantKey('game-trivia-trial', ['core_data', 'gamification']);
    const player = await fan(t.key);
    const [p] = await db.execute<{ id: string }>(
      sql`select id from fan.profile where tenant_id = ${t.id} and external_profile_id = ${player.profile}`,
    );
    const at = new Date(Date.now() - 60_000);
    const q = await createTrivia(db, {
      tenantId: t.id,
      scope: 'room',
      communityId: null,
      eventId: randomUUID(),
      question: 'Pergunta?',
      options: ['A', 'B'],
      correctIndex: 0,
      explanation: null,
      source: 'staff',
      draft: false,
      closesAt: null,
      createdBy: 'tenant:x',
      now: at,
    });
    await answerTrivia(db, { tenantId: t.id, questionId: q.id, profileId: p!.id, optionIndex: 0, now: at });
    // o painel renova os direitos e a memória do cliente
    const touch = async () =>
      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: `/internal/admin/tenants/${t.id}`,
            remoteAddress: '10.1.2.3',
            headers: { 'x-galaxie-admin-key': ADMIN_KEY },
            payload: { name: 'game-trivia-trial' },
          })
        ).statusCode,
      ).toBe(200);
    await db.execute(
      sql`update api.tenant set state = 'trial', trial_ends_at = now() - interval '1 day' where id = ${t.id}`,
    );
    await touch();
    clock = Date.now() + 1_000;
    await scorer.sweep();
    const counted = async () =>
      (
        await db.execute<{ n: number }>(
          sql`select count(*)::int as n from game.participation_daily
               where tenant_id = ${t.id} and profile_id = ${p!.id} and action = 'trivia'`,
        )
      )[0]!.n;
    expect(await counted()).toBe(0);
    // trial renovado: o acerto (ainda nas 48 h) passa a contar
    await db.execute(sql`update api.tenant set trial_ends_at = now() + interval '7 days' where id = ${t.id}`);
    await touch();
    await scorer.sweep();
    expect(await counted()).toBe(1);
  });

  it('jogo cancelado anula os Palpites, sem Pontos', async () => {
    const t = await tenantKey('game-c', ['core_data', 'gamification']);
    const f = await fan(t.key);
    const ev = await game();
    expect((await put(f.token, ev, [{ kind: 'winner', pick: 'home' }])).statusCode).toBe(200);
    await setEvent(ev, { status: 'cancelled', startsAt: new Date(Date.now() - 60_000) });
    expect((await scorer.sweep()).voided).toBe(1);
    const rows = (await open(f.token, ev)).json().data.predictions as { state: string; points: number }[];
    expect(rows).toEqual([expect.objectContaining({ state: 'void', points: 0 })]);
  });

  it('esporte sem Palpite e menor de 13 ficam fora', async () => {
    const t = await tenantKey('game-d', ['core_data', 'gamification']);
    const f = await fan(t.key);
    expect((await open(f.token, await game({ sport: 'mma' }))).statusCode).toBe(404);
    const kid = await app.inject({
      method: 'POST',
      url: '/v1/fans/tokens',
      headers: { 'x-galaxie-key': t.key },
      payload: {
        externalAccountId: 'acc_kid',
        externalProfileId: 'prof_kid',
        nickname: 'Kid',
        ageBand: 'under13',
        country: 'br',
        locale: 'pt-BR',
      },
    });
    if (kid.statusCode === 201) {
      const res = await open(kid.json().data.token, await game());
      expect(res.statusCode).toBe(403);
    } else {
      // a emissão de token já recusa menor de 13
      expect([400, 403]).toContain(kid.statusCode);
    }
  });
});

describe('Conquistas de momento no futebol (#1277)', () => {
  it('o critério de gol anulado do motor segue igual ao do @galaxie/contracts', () => {
    expect(GOAL_CANCELLING_VAR_DETAIL.source).toBe(CONTRACT_VAR_DETAIL.source);
    expect(GOAL_CANCELLING_VAR_DETAIL.flags).toBe(CONTRACT_VAR_DETAIL.flags);
  });

  it('gol nos acréscimos do time do coração conta só para quem estava lá; gol anulado não conta; uma vez por jogo', async () => {
    const ids = ['football.moments.stoppage_time_goal', 'football.moments.red_card_opponent'];
    // desde a conferência na produção (#1276, 0246) as duas já ligam no Catálogo; o teste garante e devolve como achou
    const before = await db.execute<{ id: string; active: boolean; inactive_reason: string | null }>(sql`
      select id, active, inactive_reason from game.catalog_achievement where id in (${sql.join(
        ids.map((i) => sql`${i}`),
        sql`, `,
      )})`);
    await db.execute(sql`update game.catalog_achievement set active = true, inactive_reason = null, inactive_source = null
                          where id in (${sql.join(
                            ids.map((i) => sql`${i}`),
                            sql`, `,
                          )})`);
    try {
      const t = await tenantKey('game-moment', ['core_data', 'gamification']);
      const [there, left, other, switched, regretted] = [
        await fan(t.key),
        await fan(t.key),
        await fan(t.key),
        await fan(t.key),
        await fan(t.key),
      ];
      const [home, away] = await db
        .insert(participant)
        .values([
          { sport: 'football', kind: 'club', name: 'Casa FC' },
          { sport: 'football', kind: 'club', name: 'Fora FC' },
        ])
        .returning({ id: participant.id });
      const kickoff = new Date(Date.now() - 3 * 3_600_000);
      const at = (min: number) => new Date(kickoff.getTime() + min * 60_000).toISOString();
      const [row] = await db
        .insert(event)
        .values({
          sport: 'football',
          startsAt: kickoff,
          endsAtExpected: new Date(kickoff.getTime() + 112 * 60_000),
          status: 'finished',
          statusDetail: 'FT',
          score: { home: 1, away: 0 },
        })
        .returning({ id: event.id });
      const ev = row!.id;
      await db.execute(sql`insert into core.event_participant (event_id, participant_id, side)
                            values (${ev}, ${home!.id}, 'home'), (${ev}, ${away!.id}, 'away')`);
      // 1º tempo 0'–47', intervalo, 2º tempo a partir de 62'; fim aos 112'
      await db.execute(sql`insert into core.event_state_log (event_id, from_status, to_status, reason, payload, occurred_at) values
        (${ev}, 'scheduled', 'live', 'provider', '{"statusDetail":"1H"}', ${at(0)}::timestamptz),
        (${ev}, 'live', 'break', 'provider', '{"statusDetail":"HT"}', ${at(47)}::timestamptz),
        (${ev}, 'break', 'live', 'provider', '{"statusDetail":"2H"}', ${at(62)}::timestamptz),
        (${ev}, 'live', 'finished', 'provider', '{"statusDetail":"FT"}', ${at(112)}::timestamptz)`);
      // gol válido do time da casa aos 90+3; gol da casa aos 90+5 anulado pelo VAR; vermelho para o visitante aos 70;
      // a cobrança da disputa (não houve, mas veio no feed) não é gol do jogo
      await db.execute(sql`insert into core.event_incident (event_id, sequence, minute, extra, type, detail, participant_id, data) values
        (${ev}, 1, 70, null, 'card', 'Red Card', ${away!.id}, null),
        (${ev}, 2, 90, 3, 'goal', 'Normal Goal', ${home!.id}, null),
        (${ev}, 3, 90, 5, 'goal', 'Normal Goal', ${home!.id}, null),
        (${ev}, 4, 90, 6, 'var', 'Goal cancelled', ${home!.id}, null),
        (${ev}, 5, 120, null, 'penalty_missed', 'Missed Penalty', ${away!.id}, '{"comments":"Penalty Shootout"}')`);
      const favorite = async (externalProfileId: string, team: string) =>
        db.execute(
          sql`update fan.profile set favorite_team_id = ${team} where tenant_id = ${t.id} and external_profile_id = ${externalProfileId}`,
        );
      await favorite(there.profile, home!.id);
      await favorite(left.profile, home!.id);
      await favorite(other.profile, away!.id);
      // trocou para o time da casa depois do início do jogo: o lance desse jogo não vale com o time novo
      await favorite(switched.profile, home!.id);
      await db.execute(sql`update fan.profile set favorite_team_since = ${at(5)}::timestamptz
                            where tenant_id = ${t.id} and external_profile_id = ${switched.profile}`);
      // torcia para a casa antes do jogo e trocou para o visitante depois do início, antes da varredura: conta pela casa
      await db.execute(sql`update fan.profile set favorite_team_id = ${away!.id}, favorite_team_since = ${at(100)}::timestamptz,
                                  favorite_team_prev_id = ${home!.id}, favorite_team_prev_since = ${at(-60)}::timestamptz
                            where tenant_id = ${t.id} and external_profile_id = ${regretted.profile}`);
      const window = async (externalProfileId: string, from: number, to: number) =>
        db.execute(sql`
          insert into fan.presence_window (tenant_id, profile_id, event_id, started_at, last_seen_at, last_interaction_at)
          select p.tenant_id, p.id, ${ev}::uuid, ${at(from)}::timestamptz, ${at(to)}::timestamptz, ${at(from)}::timestamptz
            from fan.profile p where p.tenant_id = ${t.id} and p.external_profile_id = ${externalProfileId}`);
      await window(there.profile, 0, 112); // o jogo todo
      await window(left.profile, 0, 100); // viu o vermelho (70' = 86') e saiu antes dos acréscimos (90+3 = 109')
      await window(other.profile, 0, 112); // torce para o visitante
      await window(switched.profile, 0, 112);
      await window(regretted.profile, 0, 112);
      clock = Date.now() + 120_000;
      const first = await scorer.sweep();
      // there, left e regretted (time da casa) e other (o VAR anulou um gol do adversário dele); switched não conta
      expect(first.moments).toBe(4);
      expect((await scorer.sweep()).moments).toBe(0);
      const got = await db.execute<{ ext: string; achievement_id: string; count: number }>(sql`
        select p.external_profile_id as ext, ap.achievement_id, ap.count
          from game.achievement_progress ap join fan.profile p on p.tenant_id = ap.tenant_id and p.id = ap.profile_id
         where ap.tenant_id = ${t.id} and ap.season = 'all' and ap.achievement_id like '%.moments.%' order by 1, 2`);
      // com o Catálogo conferido (#1276), as outras de momento do jogo também contam: vitória do time do coração, gol
      // da vitória nos acréscimos e gol do adversário anulado pelo VAR
      expect([...got].map((g) => `${g.ext}:${g.achievement_id}:${g.count}`).sort()).toEqual(
        [
          ...[there, left, regretted].map((f) => `${f.profile}:common.moments.favorite_win:1`),
          ...[there, left, regretted].map((f) => `${f.profile}:football.moments.red_card_opponent:1`),
          ...[there, regretted].flatMap((f) => [
            `${f.profile}:football.moments.stoppage_time_goal:1`,
            `${f.profile}:football.moments.late_winner:1`,
          ]),
          `${other.profile}:football.moments.var_goal_disallowed:1`,
        ].sort(),
      );
      // where (#1279), pelo jogo assistido: os quatro viram 2/3 do jogo com o time do coração em campo; não é clássico
      // nem final, então essas não contam. Quem escolheu o time depois do início não conta o jogo como do seu time; quem trocou depois conta pelo anterior
      const loyalty = await db.execute<{ ext: string; achievement_id: string }>(sql`
        select p.external_profile_id as ext, ap.achievement_id
          from game.achievement_progress ap join fan.profile p on p.tenant_id = ap.tenant_id and p.id = ap.profile_id
         where ap.tenant_id = ${t.id} and ap.season = 'all'
           and ap.achievement_id in ('football.loyalty.favorite_games', 'football.loyalty.derby_watched',
                                     'football.loyalty.finals_watched', 'common.loyalty.favorite_watched')`);
      expect([...loyalty].map((g) => `${g.ext}:${g.achievement_id}`).sort()).toEqual(
        [there, left, other, regretted]
          .flatMap((f) => [
            `${f.profile}:football.loyalty.favorite_games`,
            `${f.profile}:common.loyalty.favorite_watched`,
          ])
          .sort(),
      );
      // os cinco foram avaliados uma vez só, inclusive quem não ganhou nada
      const [marks] = await db.execute<{ n: number }>(
        sql`select count(*)::int as n from game.moment_counted where tenant_id = ${t.id} and event_id = ${ev}`,
      );
      expect(marks!.n).toBe(5);
      const [audit] = await db.execute<{ n: number }>(sql`
        select count(*)::int as n from game.audit_log
         where tenant_id = ${t.id} and kind in ('achievement.step_reached', 'achievement.completed') and source_event = ${'moment:' + ev}`);
      // 14 Conquistas que contaram (as 11 acima e o jogo sem sofrer gol dos três da casa), na vitalícia e na temporada
      expect(audit!.n).toBe(28);
    } finally {
      for (const b of before)
        await db.execute(sql`update game.catalog_achievement set active = ${b.active},
                               inactive_reason = ${b.inactive_reason} where id = ${b.id}`);
    }
  });
});

describe('Contagem distinct e streak (#1280)', () => {
  it('jogos seguidos do time do coração: o jogo que ficou sem ver zera a sequência e o Degrau fica; competições diferentes contam uma vez', async () => {
    const t = await tenantKey('game-count', ['core_data', 'gamification']);
    const f = await fan(t.key);
    const [home, rival] = await db
      .insert(participant)
      .values([
        { sport: 'football', kind: 'club', name: 'Coração FC' },
        { sport: 'football', kind: 'club', name: 'Rival FC' },
      ])
      .returning({ id: participant.id });
    const [compA, compB] = await db
      .insert(competition)
      .values([
        { sport: 'football', slug: 'liga-a-1280', name: 'Liga A', type: 'league' },
        { sport: 'football', slug: 'copa-b-1280', name: 'Copa B', type: 'cup' },
      ])
      .returning({ id: competition.id });
    await db.execute(
      sql`update fan.profile set favorite_team_id = ${home!.id} where tenant_id = ${t.id} and external_profile_id = ${f.profile}`,
    );
    const play = async (competitionId: string, hoursAgo: number, watched: boolean) => {
      const start = new Date(Date.now() - hoursAgo * 3_600_000);
      const [row] = await db
        .insert(event)
        .values({
          sport: 'football',
          competitionId,
          startsAt: start,
          endsAtExpected: new Date(start.getTime() + 90 * 60_000),
          status: 'finished',
          score: { home: 1, away: 0 },
        })
        .returning({ id: event.id });
      const ev = row!.id;
      await db.execute(sql`insert into core.event_participant (event_id, participant_id, side)
                            values (${ev}, ${home!.id}, 'home'), (${ev}, ${rival!.id}, 'away')`);
      if (watched)
        await db.execute(sql`
          insert into fan.presence_window (tenant_id, profile_id, event_id, started_at, last_seen_at, last_interaction_at)
          select p.tenant_id, p.id, ${ev}::uuid, ${start.toISOString()}::timestamptz,
                 ${new Date(start.getTime() + 90 * 60_000).toISOString()}::timestamptz, ${start.toISOString()}::timestamptz
            from fan.profile p where p.tenant_id = ${t.id} and p.external_profile_id = ${f.profile}`);
      clock = Date.now() + 120_000;
      return (await scorer.sweep()).watched;
    };
    const progress = async (id: string) => {
      const [row] = await db.execute<{ count: number; streak_len: number }>(sql`
        select ap.count, ap.streak_len from game.achievement_progress ap
          join fan.profile p on p.tenant_id = ap.tenant_id and p.id = ap.profile_id
         where ap.tenant_id = ${t.id} and p.external_profile_id = ${f.profile}
           and ap.achievement_id = ${id} and ap.season = 'all'`);
      return row ? { count: row.count, streak: row.streak_len } : null;
    };
    const steps = async (id: string) => {
      const rows = await db.execute<{ step: number }>(sql`
        select sg.step from game.step_grant sg join fan.profile p on p.tenant_id = sg.tenant_id and p.id = sg.profile_id
         where sg.tenant_id = ${t.id} and p.external_profile_id = ${f.profile}
           and sg.achievement_id = ${id} and sg.season = 'all' order by 1`);
      return rows.map((r) => r.step);
    };
    expect(await play(compA!.id, 40, true)).toBe(1);
    expect(await play(compA!.id, 30, true)).toBe(1);
    expect(await progress('football.loyalty.favorite_streak')).toEqual({ count: 2, streak: 2 });
    expect(await steps('football.loyalty.favorite_streak')).toEqual([1]); // Bronze: 2 jogos seguidos
    expect(await progress('common.explorer.competitions')).toMatchObject({ count: 1 }); // a Liga A duas vezes
    expect(await play(compB!.id, 20, false)).toBe(0); // jogo do time que ele não viu
    expect(await play(compB!.id, 10, true)).toBe(1);
    expect(await progress('football.loyalty.favorite_streak')).toEqual({ count: 1, streak: 1 });
    expect(await steps('football.loyalty.favorite_streak')).toEqual([1]); // o Degrau fica
    expect(await progress('common.explorer.competitions')).toMatchObject({ count: 2 });
    expect(await steps('common.explorer.competitions')).toEqual([1]);
    const [keys] = await db.execute<{ n: number }>(sql`
      select count(*)::int as n from game.achievement_progress_key
       where tenant_id = ${t.id} and achievement_id = 'common.explorer.competitions' and season = 'all'`);
    expect(keys!.n).toBe(2);
    // a exclusão do torcedor leva as chaves junto
    await eraseFan(db, {
      tenantId: t.id,
      externalAccountId: f.account,
      externalProfileId: f.profile,
      requestedBy: 'test',
    });
    const [left] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from game.achievement_progress_key where tenant_id = ${t.id}`,
    );
    expect(left!.n).toBe(0);
  });
});

describe('Conquistas de momento fora do futebol (#1278)', () => {
  it('quarto de 40 pontos na NBA, piloto que sobe 10 posições na F1 e decisão no MMA', async () => {
    const ids = ['nba.moments.big_quarter', 'formula_1.moments.big_climb', 'mma.moments.decision'];
    // a da F1 por posições ganhas espera o grid na base (#1276): o teste liga as três e devolve como achou
    const before = await db.execute<{ id: string; active: boolean; inactive_reason: string | null }>(sql`
      select id, active, inactive_reason from game.catalog_achievement where id in (${sql.join(
        ids.map((i) => sql`${i}`),
        sql`, `,
      )})`);
    await db.execute(sql`update game.catalog_achievement set active = true, inactive_reason = null, inactive_source = null
                          where id in (${sql.join(
                            ids.map((i) => sql`${i}`),
                            sql`, `,
                          )})`);
    try {
      await db.execute(sql`insert into core.sport (slug, name) values
        ('nba', '{"pt-BR":"NBA"}'), ('formula-1', '{"pt-BR":"Fórmula 1"}'), ('mma', '{"pt-BR":"MMA"}')
        on conflict do nothing`);
      const t = await tenantKey('game-moment-other', ['core_data', 'gamification']);
      const [nbaFan, f1Fan, mmaFan, nbaRival] = [
        await fan(t.key),
        await fan(t.key),
        await fan(t.key),
        await fan(t.key),
      ];
      const start = new Date(Date.now() - 4 * 3_600_000);
      const end = new Date(start.getTime() + 120 * 60_000);
      const newEvent = async (sport: string, score: unknown) => {
        const [row] = await db
          .insert(event)
          .values({ sport, startsAt: start, endsAtExpected: end, status: 'finished', score: score as never })
          .returning({ id: event.id });
        await db.execute(sql`insert into core.event_state_log (event_id, from_status, to_status, reason, occurred_at) values
          (${row!.id}, 'scheduled', 'live', 'provider', ${start.toISOString()}::timestamptz),
          (${row!.id}, 'live', 'finished', 'provider', ${end.toISOString()}::timestamptz)`);
        return row!.id;
      };
      const people = async (sport: string, kind: 'club' | 'driver' | 'fighter', names: string[]) =>
        db
          .insert(participant)
          .values(names.map((name) => ({ sport, kind, name })))
          .returning({ id: participant.id });
      // NBA: a casa fez 40 no 1º quarto
      const [lakers, celtics] = await people('nba', 'club', ['Casa NBA', 'Fora NBA']);
      const nba = await newEvent('nba', {
        home: 110,
        away: 100,
        periods: {
          q1: { home: 40, away: 20 },
          q2: { home: 20, away: 30 },
          q3: { home: 25, away: 25 },
          q4: { home: 25, away: 25 },
        },
      });
      await db.execute(sql`insert into core.event_participant (event_id, participant_id, side)
                            values (${nba}, ${lakers!.id}, 'home'), (${nba}, ${celtics!.id}, 'away')`);
      // F1: largou em 15º e terminou em 3º
      const drivers = await people('formula-1', 'driver', ['P1', 'P2', 'P3']);
      const f1 = await newEvent('formula-1', null);
      await db.execute(sql`insert into core.event_participant (event_id, participant_id, side, position, result) values
        (${f1}, ${drivers[0]!.id}, 'grid', 1, '{"grid":1,"pits":2}'),
        (${f1}, ${drivers[1]!.id}, 'grid', 2, '{"grid":2,"pits":2}'),
        (${f1}, ${drivers[2]!.id}, 'grid', 3, '{"grid":15,"pits":1}')`);
      // a sessão do GP (#1742): só a corrida conta em race.result
      await db.execute(sql`insert into core.sport_event_detail (event_id, sport, provider, provider_event_id, kind, summary)
        values (${f1}, 'formula-1', 'api-sports', ${'t-' + f1}, 'race', '{"type":"Race"}')`);
      // MMA: vitória por pontos (decisão)
      const fighters = await people('mma', 'fighter', ['Vermelho', 'Azul']);
      const mma = await newEvent('mma', null);
      await db.execute(sql`insert into core.event_participant (event_id, participant_id, side) values
        (${mma}, ${fighters[0]!.id}, 'corner_red'), (${mma}, ${fighters[1]!.id}, 'corner_blue')`);
      const setFavorite = async (externalProfileId: string, team: string) =>
        db.execute(
          sql`update fan.profile set favorite_team_id = ${team} where tenant_id = ${t.id} and external_profile_id = ${externalProfileId}`,
        );
      await setFavorite(nbaFan.profile, lakers!.id);
      await setFavorite(nbaRival.profile, celtics!.id);
      const watch = async (externalProfileId: string, ev: string) =>
        db.execute(sql`
          insert into fan.presence_window (tenant_id, profile_id, event_id, started_at, last_seen_at, last_interaction_at)
          select p.tenant_id, p.id, ${ev}::uuid, ${start.toISOString()}::timestamptz, ${end.toISOString()}::timestamptz,
                 ${start.toISOString()}::timestamptz
            from fan.profile p where p.tenant_id = ${t.id} and p.external_profile_id = ${externalProfileId}`);
      await watch(nbaFan.profile, nba);
      await watch(nbaRival.profile, nba); // torce para o time que levou o quarto de 40: não conta
      await watch(f1Fan.profile, f1);
      await watch(mmaFan.profile, mma);
      clock = Date.now() + 120_000;
      await scorer.sweep();
      // o resultado da luta ainda não chegou (espelho diário): a luta não é marcada e volta na varredura seguinte
      const marksBefore = await db.execute<{ ext: string }>(sql`
        select p.external_profile_id as ext from game.moment_counted m
          join fan.profile p on p.tenant_id = m.tenant_id and p.id = m.profile_id where m.tenant_id = ${t.id}`);
      expect([...marksBefore].map((m) => m.ext)).not.toContain(mmaFan.profile);
      await db.execute(sql`insert into core.sport_event_detail (event_id, sport, provider, provider_event_id, kind, summary, detail)
        values (${mma}, 'mma', 'api-sports', ${'t-' + mma}, 'fight', '{}',
                '{"result":{"won_type":"Points","round":3,"minute":"5:00"}}')`);
      clock = Date.now() + 120_000;
      await scorer.sweep();
      const got = await db.execute<{ ext: string; achievement_id: string }>(sql`
        select p.external_profile_id as ext, ap.achievement_id
          from game.achievement_progress ap join fan.profile p on p.tenant_id = ap.tenant_id and p.id = ap.profile_id
         where ap.tenant_id = ${t.id} and ap.season = 'all' and ap.achievement_id like '%.moments.%'`);
      expect([...got].map((g) => `${g.ext}:${g.achievement_id}`).sort()).toEqual(
        [
          `${nbaFan.profile}:common.moments.favorite_win`, // do Catálogo conferido (#1276): o time dele venceu
          `${nbaFan.profile}:nba.moments.big_quarter`,
          `${f1Fan.profile}:formula_1.moments.big_climb`,
          `${mmaFan.profile}:mma.moments.decision`,
        ].sort(),
      );
      const [marks] = await db.execute<{ n: number }>(
        sql`select count(*)::int as n from game.moment_counted where tenant_id = ${t.id}`,
      );
      expect(marks!.n).toBe(4);
    } finally {
      for (const b of before)
        await db.execute(sql`update game.catalog_achievement set active = ${b.active},
                               inactive_reason = ${b.inactive_reason} where id = ${b.id}`);
    }
  });
});

describe('Linguagem de regras, rodada 2 (#1284)', () => {
  it('estatística do futebol pelo espelho do fornecedor: muralha (5+ defesas e gol zerado) e nota 9+', async () => {
    const ids = ['football.moments.keeper_wall', 'football.moments.player_rating'];
    const old = await db.execute<{
      id: string;
      rule: unknown;
      active: boolean;
      inactive_reason: string | null;
    }>(
      sql`select id, rule, active, inactive_reason from game.catalog_achievement where id in (${sql.join(
        ids.map((i) => sql`${i}`),
        sql`, `,
      )})`,
    );
    expect(old.length).toBe(2);
    // a regra nova entra junto com a conferência contra jogos reais (#1276); o teste liga as duas só aqui
    await db.execute(sql`update game.catalog_achievement set active = true, inactive_reason = null, inactive_source = null,
      rule = ${JSON.stringify({
        input: 'moment',
        fact: 'football.team_stat',
        params: { team: 'favorite', stat: 'saves', min: 5, clean_sheet: true },
        presence: 'game',
      })}::jsonb where id = 'football.moments.keeper_wall'`);
    await db.execute(sql`update game.catalog_achievement set active = true, inactive_reason = null, inactive_source = null,
      rule = ${JSON.stringify({
        input: 'moment',
        fact: 'football.player_stat',
        params: { team: 'favorite', stat: 'rating', min: 9, min_minutes: 45 },
        presence: 'game',
      })}::jsonb where id = 'football.moments.player_rating'`);
    try {
      const t = await tenantKey('game-stats', ['core_data', 'gamification']);
      const [homeFan, awayFan] = [await fan(t.key), await fan(t.key)];
      const [home, away] = await db
        .insert(participant)
        .values([
          { sport: 'football', kind: 'club', name: 'Muralha FC' },
          { sport: 'football', kind: 'club', name: 'Ataque FC' },
        ])
        .returning({ id: participant.id });
      const kickoff = new Date(Date.now() - 3 * 3_600_000);
      const [row] = await db
        .insert(event)
        .values({
          sport: 'football',
          startsAt: kickoff,
          endsAtExpected: new Date(kickoff.getTime() + 112 * 60_000),
          status: 'finished',
          statusDetail: 'FT',
          score: { home: 0, away: 0 },
        })
        .returning({ id: event.id });
      const ev = row!.id;
      await db.execute(sql`insert into core.event_participant (event_id, participant_id, side)
                            values (${ev}, ${home!.id}, 'home'), (${ev}, ${away!.id}, 'away')`);
      await db.execute(sql`insert into core.event_state_log (event_id, from_status, to_status, reason, payload, occurred_at)
        values (${ev}, 'live', 'finished', 'provider', '{"statusDetail":"FT"}',
                ${new Date(kickoff.getTime() + 112 * 60_000).toISOString()}::timestamptz)`);
      await db.insert(footballFixture).values({
        eventId: ev,
        providerFixtureId: 9_128_401,
        summary: { teams: { home: { id: 501 }, away: { id: 502 } } },
        // baixado depois do apito final (o do meio do jogo não vale)
        detailFetchedAt: new Date(kickoff.getTime() + 130 * 60_000),
        detail: {
          statistics: [
            { team: { id: 501 }, statistics: [{ type: 'Goalkeeper Saves', value: 7 }] },
            { team: { id: 502 }, statistics: [{ type: 'Goalkeeper Saves', value: 2 }] },
          ],
          players: [
            {
              team: { id: 501 },
              players: [{ player: { id: 1 }, statistics: [{ games: { minutes: 90, rating: '9.3' } }] }],
            },
            {
              team: { id: 502 },
              players: [{ player: { id: 2 }, statistics: [{ games: { minutes: 30, rating: '9.9' } }] }],
            },
          ],
        },
      });
      const favorite = async (externalProfileId: string, team: string) =>
        db.execute(
          sql`update fan.profile set favorite_team_id = ${team} where tenant_id = ${t.id} and external_profile_id = ${externalProfileId}`,
        );
      await favorite(homeFan.profile, home!.id);
      await favorite(awayFan.profile, away!.id);
      for (const f of [homeFan, awayFan])
        await db.execute(sql`
          insert into fan.presence_window (tenant_id, profile_id, event_id, started_at, last_seen_at, last_interaction_at)
          select p.tenant_id, p.id, ${ev}::uuid, ${kickoff.toISOString()}::timestamptz,
                 ${new Date(kickoff.getTime() + 112 * 60_000).toISOString()}::timestamptz, ${kickoff.toISOString()}::timestamptz
            from fan.profile p where p.tenant_id = ${t.id} and p.external_profile_id = ${f.profile}`);
      clock = Date.now() + 120_000;
      await scorer.sweep();
      const got = await db.execute<{ ext: string; achievement_id: string }>(sql`
        select p.external_profile_id as ext, ap.achievement_id
          from game.achievement_progress ap join fan.profile p on p.tenant_id = ap.tenant_id and p.id = ap.profile_id
         where ap.tenant_id = ${t.id} and ap.season = 'all'
           and ap.achievement_id in (${sql.join(
             ids.map((i) => sql`${i}`),
             sql`, `,
           )})`);
      // o visitante defendeu 2 e o 9.9 dele jogou 30 min: nada para quem torce por ele
      expect([...got].map((g) => `${g.ext}:${g.achievement_id}`).sort()).toEqual(
        ids.map((i) => `${homeFan.profile}:${i}`).sort(),
      );
    } finally {
      for (const o of old)
        await db.execute(sql`update game.catalog_achievement set active = ${o.active},
          inactive_reason = ${o.inactive_reason}, rule = ${JSON.stringify(o.rule)}::jsonb where id = ${o.id}`);
    }
  });

  it('eventos seguidos (unit: event): evento do alcance que ficou sem ver zera; fora do alcance não', async () => {
    const id = 'football.loyalty.favorite_streak';
    const [old] = await db.execute<{ rule: unknown }>(
      sql`select rule from game.catalog_achievement where id = ${id}`,
    );
    const t = await tenantKey('game-event-streak', ['core_data', 'gamification']);
    const f = await fan(t.key);
    const [a, b] = await db
      .insert(participant)
      .values([
        { sport: 'football', kind: 'club', name: 'Seq A' },
        { sport: 'football', kind: 'club', name: 'Seq B' },
      ])
      .returning({ id: participant.id });
    const [cup, other] = await db
      .insert(competition)
      .values([
        { sport: 'football', slug: 'copa-1284', name: 'Copa 1284', type: 'cup' },
        { sport: 'football', slug: 'liga-1284', name: 'Liga 1284', type: 'league' },
      ])
      .returning({ id: competition.id });
    await db.execute(
      sql`update game.catalog_achievement set rule = ${JSON.stringify({
        input: 'participation',
        action: 'watched',
        where: { competition: [cup!.id] },
        count: { mode: 'streak', unit: 'event' },
      })}::jsonb where id = ${id}`,
    );
    try {
      const base = Date.now();
      const insertGame = async (competitionId: string, hoursAgo: number, watched: boolean) => {
        const start = new Date(base - hoursAgo * 3_600_000);
        const [row] = await db
          .insert(event)
          .values({
            sport: 'football',
            competitionId,
            startsAt: start,
            endsAtExpected: new Date(start.getTime() + 90 * 60_000),
            status: 'finished',
            score: { home: 1, away: 0 },
          })
          .returning({ id: event.id });
        const ev = row!.id;
        await db.execute(sql`insert into core.event_participant (event_id, participant_id, side)
                              values (${ev}, ${a!.id}, 'home'), (${ev}, ${b!.id}, 'away')`);
        if (watched)
          await db.execute(sql`
            insert into fan.presence_window (tenant_id, profile_id, event_id, started_at, last_seen_at, last_interaction_at)
            select p.tenant_id, p.id, ${ev}::uuid, ${start.toISOString()}::timestamptz,
                   ${new Date(start.getTime() + 90 * 60_000).toISOString()}::timestamptz, ${start.toISOString()}::timestamptz
              from fan.profile p where p.tenant_id = ${t.id} and p.external_profile_id = ${f.profile}`);
      };
      const play = async (competitionId: string, hoursAgo: number, watched: boolean) => {
        await insertGame(competitionId, hoursAgo, watched);
        clock = Date.now() + 120_000;
        await scorer.sweep();
      };
      const streak = async () => {
        const [row] = await db.execute<{ streak_len: number }>(sql`
          select ap.streak_len from game.achievement_progress ap
            join fan.profile p on p.tenant_id = ap.tenant_id and p.id = ap.profile_id
           where ap.tenant_id = ${t.id} and p.external_profile_id = ${f.profile}
             and ap.achievement_id = ${id} and ap.season = 'all'`);
        return row?.streak_len ?? 0;
      };
      await play(cup!.id, 46, true);
      await play(other!.id, 40, false); // outra competição: fora do alcance
      await play(cup!.id, 34, true);
      expect(await streak()).toBe(2);
      await play(cup!.id, 22, false); // da Copa, sem ver
      await play(cup!.id, 10, true);
      expect(await streak()).toBe(1);
      // dois jogos da Copa no mesmo horário, os dois vistos: os dois contam, e o seguinte não acha o primeiro como perdido
      await insertGame(cup!.id, 6, true);
      await insertGame(cup!.id, 6, true);
      clock = Date.now() + 120_000;
      await scorer.sweep();
      expect(await streak()).toBe(3);
      await play(cup!.id, 2, true);
      expect(await streak()).toBe(4);
    } finally {
      await db.execute(
        sql`update game.catalog_achievement set rule = ${JSON.stringify(old!.rule)}::jsonb where id = ${id}`,
      );
    }
  });
  it('pódio do seu piloto e vitória do seu lutador (#1286): escolhido depois do início não vale', async () => {
    const ids = ['formula_1.moments.favorite_driver_podium', 'mma.moments.favorite_fighter_win'];
    // a 0216 dá a regra nova às duas e a 0246 (#1276) liga; o teste garante ligadas (as outras de momento também pontuam,
    // por isso a conferência abaixo olha só as duas)
    const [before] = await db.execute<{ rules: unknown }>(sql`
      select jsonb_object_agg(id, rule) as rules from game.catalog_achievement where id in (${sql.join(
        ids.map((i) => sql`${i}`),
        sql`, `,
      )})`);
    expect(before!.rules).toEqual({
      'formula_1.moments.favorite_driver_podium': {
        input: 'moment',
        fact: 'race.result',
        params: { driver: 'favorite', position_max: 3 },
        presence: 'game',
      },
      'mma.moments.favorite_fighter_win': {
        input: 'moment',
        fact: 'fight.result',
        params: { fighter: 'favorite' },
        presence: 'game',
      },
    });
    await db.execute(sql`update game.catalog_achievement set active = true, inactive_reason = null, inactive_source = null
                          where id in (${sql.join(
                            ids.map((i) => sql`${i}`),
                            sql`, `,
                          )})`);
    try {
      await db.execute(sql`insert into core.sport (slug, name) values
        ('formula-1', '{"pt-BR":"Fórmula 1"}'), ('mma', '{"pt-BR":"MMA"}') on conflict do nothing`);
      const t = await tenantKey('game-moment-person', ['core_data', 'gamification']);
      const [podiumFan, outFan, lateFan, winFan, loseFan] = [
        await fan(t.key),
        await fan(t.key),
        await fan(t.key),
        await fan(t.key),
        await fan(t.key),
      ];
      const start = new Date(Date.now() - 4 * 3_600_000);
      const end = new Date(start.getTime() + 120 * 60_000);
      const newEvent = async (sport: string) => {
        const [row] = await db
          .insert(event)
          .values({ sport, startsAt: start, endsAtExpected: end, status: 'finished' })
          .returning({ id: event.id });
        await db.execute(sql`insert into core.event_state_log (event_id, from_status, to_status, reason, occurred_at) values
          (${row!.id}, 'scheduled', 'live', 'provider', ${start.toISOString()}::timestamptz),
          (${row!.id}, 'live', 'finished', 'provider', ${end.toISOString()}::timestamptz)`);
        return row!.id;
      };
      const people = async (sport: string, kind: 'driver' | 'fighter', names: string[]) =>
        db
          .insert(participant)
          .values(names.map((name) => ({ sport, kind, name })))
          .returning({ id: participant.id });
      const drivers = await people('formula-1', 'driver', ['D1', 'D2', 'D3', 'D4']);
      const f1 = await newEvent('formula-1');
      await db.execute(sql`insert into core.event_participant (event_id, participant_id, side, position, result) values
        (${f1}, ${drivers[0]!.id}, 'grid', 1, '{"grid":2}'),
        (${f1}, ${drivers[1]!.id}, 'grid', 2, '{"grid":1}'),
        (${f1}, ${drivers[2]!.id}, 'grid', 3, '{"grid":3}'),
        (${f1}, ${drivers[3]!.id}, 'grid', 4, '{"grid":4}')`);
      await db.execute(sql`insert into core.sport_event_detail (event_id, sport, provider, provider_event_id, kind, summary)
        values (${f1}, 'formula-1', 'api-sports', ${'t-' + f1}, 'race', '{"type":"Race"}')`);
      const fighters = await people('mma', 'fighter', ['Vermelho', 'Azul']);
      const mma = await newEvent('mma');
      await db.execute(sql`insert into core.event_participant (event_id, participant_id, side, result) values
        (${mma}, ${fighters[0]!.id}, 'corner_red', '{"winner":true}'),
        (${mma}, ${fighters[1]!.id}, 'corner_blue', '{"winner":false}')`);
      await db.execute(sql`insert into core.sport_event_detail (event_id, sport, provider, provider_event_id, kind, summary, detail)
        values (${mma}, 'mma', 'api-sports', ${'t-' + mma}, 'fight', '{}',
                '{"result":{"won_type":"KO","round":1,"minute":"2:00"}}')`);
      // escolha antes da corrida e da luta (o PATCH grava agora, depois do início: só vale no evento seguinte)
      const before = new Date(start.getTime() - 86_400_000).toISOString();
      const setPerson = async (externalProfileId: string, person: string) =>
        db.execute(sql`update fan.profile set favorite_person_id = ${person}, favorite_person_since = ${before}::timestamptz
                        where tenant_id = ${t.id} and external_profile_id = ${externalProfileId}`);
      await setPerson(podiumFan.profile, drivers[2]!.id); // 3º: pódio
      await setPerson(outFan.profile, drivers[3]!.id); // 4º: fora do pódio
      await setPerson(winFan.profile, fighters[0]!.id);
      await setPerson(loseFan.profile, fighters[1]!.id);
      const patch = await app.inject({
        method: 'PATCH',
        url: '/v1/fans/me',
        headers: { authorization: `Bearer ${lateFan.token}` },
        payload: { favoritePersonId: drivers[0]!.id },
      });
      expect(patch.statusCode).toBe(200);
      expect(patch.json().data.favorite_person_id).toBe(drivers[0]!.id);
      const watch = async (externalProfileId: string, ev: string) =>
        db.execute(sql`
          insert into fan.presence_window (tenant_id, profile_id, event_id, started_at, last_seen_at, last_interaction_at)
          select p.tenant_id, p.id, ${ev}::uuid, ${start.toISOString()}::timestamptz, ${end.toISOString()}::timestamptz,
                 ${start.toISOString()}::timestamptz
            from fan.profile p where p.tenant_id = ${t.id} and p.external_profile_id = ${externalProfileId}`);
      await watch(podiumFan.profile, f1);
      await watch(outFan.profile, f1);
      await watch(lateFan.profile, f1); // o vencedor, mas escolhido depois da largada
      await watch(winFan.profile, mma);
      await watch(loseFan.profile, mma);
      clock = Date.now() + 120_000;
      await scorer.sweep();
      const got = await db.execute<{ ext: string; achievement_id: string }>(sql`
        select p.external_profile_id as ext, ap.achievement_id
          from game.achievement_progress ap join fan.profile p on p.tenant_id = ap.tenant_id and p.id = ap.profile_id
         where ap.tenant_id = ${t.id} and ap.season = 'all' and ap.achievement_id in (${sql.join(
           ids.map((i) => sql`${i}`),
           sql`, `,
         )})`);
      expect([...got].map((g) => `${g.ext}:${g.achievement_id}`).sort()).toEqual(
        [
          `${podiumFan.profile}:formula_1.moments.favorite_driver_podium`,
          `${winFan.profile}:mma.moments.favorite_fighter_win`,
        ].sort(),
      );
    } finally {
      await db.execute(sql`update game.catalog_achievement set active = false,
                             inactive_reason = 'Importada inativa: falta conferir o fato contra jogos reais da base (#1276).'
                            where id in (${sql.join(
                              ids.map((i) => sql`${i}`),
                              sql`, `,
                            )})`);
    }
  });
});

describe("Pick'em semanal e beisebol (#972)", () => {
  it('beisebol: Palpite com Piso do total', async () => {
    await db
      .insert(sport)
      .values({ slug: 'baseball', name: { 'pt-BR': 'Beisebol' } })
      .onConflictDoNothing();
    const t = await tenantKey('game-baseball', ['core_data', 'gamification']);
    const f = await fan(t.key);
    const ev = await game({ sport: 'baseball' });
    const o = await open(f.token, ev);
    expect(o.statusCode).toBe(200);
    expect(o.json().data).toMatchObject({ floors: { total_score: 5 } });
    expect(
      (await put(f.token, ev, [{ kind: 'quantity', subject: 'total_score', atLeast: 4 }])).statusCode,
    ).toBe(400);
    expect(
      (
        await put(f.token, ev, [
          { kind: 'winner', pick: 'home' },
          { kind: 'quantity', subject: 'total_score', atLeast: 9 },
        ])
      ).statusCode,
    ).toBe(200);
  });

  it('semana da NFL: escolhas, chute do desempate e tabela da semana', async () => {
    await db
      .insert(sport)
      .values({ slug: 'american-football', name: { 'pt-BR': 'Futebol americano' } })
      .onConflictDoNothing();
    const t = await tenantKey('game-pickem', ['core_data', 'gamification']);
    const fans = [await fan(t.key), await fan(t.key), await fan(t.key)];
    const teams = await db
      .insert(participant)
      .values(
        ['Lobos', 'Touros', 'Falcões', 'Ursos', 'Tubarões', 'Raios'].map((name) => ({
          sport: 'american-football',
          kind: 'club' as const,
          name,
        })),
      )
      .returning({ id: participant.id });
    const [nfl, soccer] = await db
      .insert(competition)
      .values([
        { sport: 'american-football', slug: 'liga-972', name: 'Liga 972', type: 'league' },
        { sport: 'football', slug: 'futebol-972', name: 'Futebol 972', type: 'league' },
      ])
      .returning({ id: competition.id });
    // semana que vem (no fuso da liga, Nova York, mesmo com o torcedor no Brasil): todos os jogos ainda abertos
    const tz = 'America/New_York';
    const key = shiftPickemWeek(pickemWeekOf(new Date(), tz).key, 1);
    const week = pickemWeekByKey(key, tz)!;
    const day = 86_400_000;
    const games: string[] = [];
    for (const [i, offset] of [2, 5, 6].entries()) {
      const startsAt = new Date(week.startsAt.getTime() + offset * day + 20 * 3_600_000);
      const [row] = await db
        .insert(event)
        .values({
          sport: 'american-football',
          competitionId: nfl!.id,
          startsAt,
          endsAtExpected: new Date(startsAt.getTime() + 3 * 3_600_000),
          status: 'scheduled',
        })
        .returning({ id: event.id });
      await db.execute(sql`insert into core.event_participant (event_id, participant_id, side)
        values (${row!.id}, ${teams[2 * i]!.id}, 'home'), (${row!.id}, ${teams[2 * i + 1]!.id}, 'away')`);
      games.push(row!.id);
    }
    // jogo de outra semana não entra
    await db.insert(event).values({
      sport: 'american-football',
      competitionId: nfl!.id,
      startsAt: new Date(week.endsAt.getTime() + day),
      endsAtExpected: new Date(week.endsAt.getTime() + day + 3 * 3_600_000),
      status: 'scheduled',
    });
    const [g1, g2, g3] = games as [string, string, string];
    const picks: [string, string, string][] = [
      ['home', 'away', 'home'],
      ['home', 'away', 'home'],
      ['away', 'away', 'home'],
    ];
    const guesses = [44, 50, 47];
    for (const [i, f] of fans.entries()) {
      for (const [j, ev] of games.entries())
        expect((await put(f.token, ev, [{ kind: 'winner', pick: picks[i]![j] }])).statusCode).toBe(200);
      if (i < 2)
        expect(
          (await put(f.token, g3, [{ kind: 'quantity', subject: 'total_score', atLeast: guesses[i] }]))
            .statusCode,
        ).toBe(200);
    }
    // abaixo do Piso do futebol americano (20) não vale como chute
    expect(
      (await put(fans[2]!.token, g3, [{ kind: 'quantity', subject: 'total_score', atLeast: 19 }])).statusCode,
    ).toBe(400);
    expect(
      (await put(fans[2]!.token, g3, [{ kind: 'quantity', subject: 'total_score', atLeast: 47 }])).statusCode,
    ).toBe(200);

    const get = (token: string, url: string) => app.inject({ method: 'GET', url, headers: auth(token) });
    const w = await get(fans[0]!.token, `/v1/pickem/${nfl!.id}?week=${key}`);
    expect(w.statusCode).toBe(200);
    const data = w.json().data;
    expect(data.week).toMatchObject({
      key,
      starts_at: week.startsAt.toISOString(),
      previous: shiftPickemWeek(key, -1),
      next: shiftPickemWeek(key, 1),
    });
    expect(data.games.map((g: { event_id: string }) => g.event_id)).toEqual(games);
    expect(data.games.map((g: { pick: string }) => g.pick)).toEqual(picks[0]);
    expect(data.games.map((g: { is_tiebreak: boolean }) => g.is_tiebreak)).toEqual([false, false, true]);
    expect(data.games[0]).toMatchObject({ open: true, home: { name: 'Lobos' }, away: { name: 'Touros' } });
    expect(data.tiebreak).toEqual({
      event_id: g3,
      subject: 'total_score',
      floor: 20,
      guess: 44,
      total: null,
    });

    // fim de semana: 24-17, 10-20 e 27-20 (total do último jogo: 47)
    for (const [ev, home, away] of [
      [g1, 24, 17],
      [g2, 10, 20],
      [g3, 27, 20],
    ] as const)
      await setEvent(ev, { status: 'finished', score: { home, away } });
    const after = (await get(fans[0]!.token, `/v1/pickem/${nfl!.id}?week=${key}`)).json().data;
    expect(after.games.map((g: { result: string }) => g.result)).toEqual(['home', 'away', 'home']);
    expect(after.games.every((g: { open: boolean }) => !g.open)).toBe(true);
    expect(after.tiebreak.total).toBe(47);

    // 1º e 2º acertaram os 3 e chutaram a 3 do total: dividem a posição; o 3º acertou 2 (o chute exato não basta)
    const st = (await get(fans[2]!.token, `/v1/pickem/${nfl!.id}/standings?week=${key}`)).json().data;
    expect(
      st.standings.map((r: { position: number; correct: number; tiebreak_distance: number | null }) => [
        r.position,
        r.correct,
        r.tiebreak_distance,
      ]),
    ).toEqual([
      [1, 3, 3],
      [1, 3, 3],
      [3, 2, 0],
    ]);
    expect(st.me).toMatchObject({ position: 3, is_me: true, picks: 3, tiebreak_guess: 47 });
    // fora do top, a própria linha vem só no `me`
    const top1 = (await get(fans[2]!.token, `/v1/pickem/${nfl!.id}/standings?week=${key}&limit=1`)).json()
      .data;
    expect(top1.standings).toHaveLength(1);
    expect(top1.me).toMatchObject({ position: 3 });

    // terça é obrigatória; liga sem pick'em é 404
    // último jogo adiado: o desempate passa para o jogo anterior que ainda chega ao total
    await setEvent(g3, { status: 'postponed' });
    const moved = (await get(fans[0]!.token, `/v1/pickem/${nfl!.id}?week=${key}`)).json().data;
    expect(moved.tiebreak.event_id).toBe(g2);
    expect(moved.games.map((g: { is_tiebreak: boolean }) => g.is_tiebreak)).toEqual([false, true, false]);
    expect(moved.time_zone).toBe('America/New_York');

    const wednesday = new Date(Date.parse(`${key}T00:00:00Z`) + day).toISOString().slice(0, 10);
    expect((await get(fans[0]!.token, `/v1/pickem/${nfl!.id}?week=${wednesday}`)).statusCode).toBe(400);
    expect((await get(fans[0]!.token, `/v1/pickem/${soccer!.id}`)).statusCode).toBe(404);
  });

  it("Palpite e pick'em só nos esportes do plano do cliente (#2499)", async () => {
    await db
      .insert(sport)
      .values([
        { slug: 'baseball', name: { 'pt-BR': 'Beisebol' } },
        { slug: 'american-football', name: { 'pt-BR': 'Futebol americano' } },
      ])
      .onConflictDoNothing();
    const t = await tenantKey('game-plan-sports', ['core_data', 'gamification']);
    // plano só com beisebol, gravado antes do primeiro pedido do torcedor (o acesso guarda o cliente por 30 s)
    await db
      .update(tenant)
      .set({ sports: ['baseball'] })
      .where(eq(tenant.id, t.id));
    const f = await fan(t.key);
    const futebol = await game();
    const fora = await open(f.token, futebol);
    expect(fora.statusCode).toBe(403);
    expect(fora.json().code).toBe('MODULE_NOT_IN_PLAN');
    expect((await put(f.token, futebol, [{ kind: 'winner', pick: 'home' }])).statusCode).toBe(403);
    expect((await open(f.token, await game({ sport: 'baseball' }))).statusCode).toBe(200);
    const [nfl] = await db
      .insert(competition)
      .values({ sport: 'american-football', slug: 'liga-2499', name: 'Liga 2499', type: 'league' })
      .returning({ id: competition.id });
    const get = (token: string, url: string) => app.inject({ method: 'GET', url, headers: auth(token) });
    expect((await get(f.token, `/v1/pickem/${nfl!.id}`)).statusCode).toBe(403);
    expect((await get(f.token, `/v1/pickem/${nfl!.id}/standings`)).statusCode).toBe(403);
  });
});

describe('Antifraude (#934)', () => {
  it('Palpites iguais em bloco na mesma Conta viram alerta; confirmar congela e liberar solta', async () => {
    const t = await tenantKey('game-fraude', ['core_data', 'gamification']);
    // três Perfis da mesma Conta (a família toda num aparelho, ou uma fazenda de contas)
    const tokens: string[] = [];
    for (const p of ['p1', 'p2', 'p3']) {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/fans/tokens',
        headers: { 'x-galaxie-key': t.key },
        payload: {
          externalAccountId: 'acc_fraude',
          externalProfileId: `prof_fraude_${p}`,
          nickname: `Fraude${p}`,
          ageBand: '18plus',
          country: 'br',
          locale: 'pt-BR',
          ageAssurance: { method: 'estimated', at: '2026-11-01' },
        },
      });
      expect(res.statusCode).toBe(201);
      tokens.push(res.json().data.token as string);
    }
    const ev = await game();
    for (const token of tokens)
      expect((await put(token, ev, [{ kind: 'exact_score', home: 4, away: 0 }])).statusCode).toBe(200);

    const first = await detectFraudSignals(db);
    expect(first.predictionBurst).toBe(1);
    // outra réplica (ou a próxima passada) não repete o alerta do dia
    expect((await detectFraudSignals(db)).predictionBurst).toBe(0);

    const open = await listFraudSignals(db, { tenantId: t.id, status: 'open' });
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ kind: 'prediction_burst', programCountry: 'BR' });
    expect(open[0]!.profileIds).toHaveLength(3);
    // apelidos de quem está no alerta, para o painel do cliente (#1948)
    const names = await fanNicknames(db, t.id, open[0]!.profileIds);
    expect(names.size).toBe(3);
    expect([...names.values()].every((v) => typeof v === 'string')).toBe(true);
    // outro cliente não vê o alerta
    const other = await tenantKey('game-fraude-b', ['core_data', 'gamification']);
    expect(await listFraudSignals(db, { tenantId: other.id })).toEqual([]);

    // crédito feito antes do congelamento: a repetição depois continua devolvendo o lançamento (idempotente)
    const before = {
      tenantId: t.id,
      profileId: open[0]!.profileIds[0]!,
      programCountry: 'BR',
      amount: 5,
      reason: 'prediction' as const,
      source: 'gamification' as const,
      sourceEvent: 'teste:fraude:0',
    };
    expect((await creditPoints(db, before)).ok).toBe(true);

    const reviewed = await reviewFraudSignal(db, {
      tenantId: t.id,
      signalId: open[0]!.id,
      decision: 'confirmed',
      actor: 'panel:teste',
    });
    expect(reviewed?.frozen).toHaveLength(3);
    // revisar de novo: já foi revisado
    expect(
      await reviewFraudSignal(db, {
        tenantId: t.id,
        signalId: open[0]!.id,
        decision: 'dismissed',
        actor: 'x',
      }),
    ).toBeNull();

    // congelado não ganha Pontos da Gamificação (os de outro módulo seguem)
    const target = open[0]!.profileIds[0]!;
    const key = { tenantId: t.id, profileId: target, programCountry: 'BR' };
    expect(await isProfileFrozen(db, key)).toBe(true);
    const credit = await creditPoints(db, {
      ...key,
      amount: 10,
      reason: 'prediction',
      source: 'gamification',
      sourceEvent: 'teste:fraude:1',
    });
    expect(credit).toMatchObject({ ok: false, error: 'frozen' });
    expect(await creditPoints(db, before)).toMatchObject({ ok: true, duplicate: true });

    const audit = await db.execute<{ subject: string }>(
      sql`select subject from game.audit_log where tenant_id = ${t.id} and kind = 'fraud.flagged' order by id`,
    );
    expect(audit.map((r) => r.subject)).toEqual([`fraud:confirmed:${open[0]!.id}`]);

    expect(await releaseProfileFreeze(db, { ...key, actor: 'galaxie:teste' })).toBe(true);
    expect(await isProfileFrozen(db, key)).toBe(false);
    expect(await releaseProfileFreeze(db, { ...key, actor: 'galaxie:teste' })).toBe(false);
    const again = await creditPoints(db, {
      ...key,
      amount: 10,
      reason: 'prediction',
      source: 'gamification',
      sourceEvent: 'teste:fraude:2',
    });
    expect(again.ok).toBe(true);
  });

  it('um palpite igual mais antigo não esconde a rajada (janela deslizante)', async () => {
    const t = await tenantKey('game-fraude-janela', ['core_data', 'gamification']);
    const tokens: string[] = [];
    for (const p of ['j1', 'j2', 'j3', 'j4']) {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/fans/tokens',
        headers: { 'x-galaxie-key': t.key },
        payload: {
          externalAccountId: 'acc_janela',
          externalProfileId: `prof_janela_${p}`,
          nickname: `Janela${p}`,
          ageBand: '18plus',
          country: 'br',
          locale: 'pt-BR',
          ageAssurance: { method: 'estimated', at: '2026-11-01' },
        },
      });
      expect(res.statusCode).toBe(201);
      tokens.push(res.json().data.token as string);
    }
    const ev = await game();
    for (const token of tokens)
      expect((await put(token, ev, [{ kind: 'exact_score', home: 5, away: 1 }])).statusCode).toBe(200);
    // o primeiro palpite foi 20 minutos antes; os outros três, agora
    await db.execute(sql`
      update game.prediction p set created_at = now() - interval '20 minutes'
        from fan.profile f
       where f.tenant_id = p.tenant_id and f.id = p.profile_id
         and f.tenant_id = ${t.id} and f.external_profile_id = 'prof_janela_j1'`);
    await detectFraudSignals(db);
    const open = await listFraudSignals(db, { tenantId: t.id, status: 'open' });
    expect(open).toHaveLength(1);
    expect(open[0]!.profileIds).toHaveLength(3);
  });
});

describe('Ranking provisório ao vivo no Valkey (#1371)', () => {
  it('soma o provisório dos jogos em andamento, acompanha a virada e fecha igual ao definitivo', async () => {
    const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', { maxRetriesPerRequest: 1 });
    const prefix = `gs-test-live-${randomBytes(4).toString('hex')}:`;
    const liveApp = buildServer({
      db,
      redis,
      keyPrefix: prefix,
      usagePersist: false,
      moduleUsage: false,
      authenticator: { cacheTtlMs: 0 },
      fanTokens: new FanTokenSigner({ secret: 's'.repeat(48) }),
    });
    await liveApp.ready();
    const live = new LiveRanking(redis, prefix, { now: () => clock, rebuildMs: 60_000 });
    const liveScorer = new GameScorer(db, {
      now: () => clock,
      correctionWindowMs: 60_000,
      throttleMs: 0,
      liveRanking: live,
    });
    try {
      const t = await tenantKey('game-live', ['core_data', 'gamification']);
      const [a, b] = [await fan(t.key), await fan(t.key)];
      const ev = await game();
      expect((await put(a.token, ev, [{ kind: 'exact_score', home: 2, away: 1 }])).statusCode).toBe(200);
      expect((await put(b.token, ev, [{ kind: 'winner', pick: 'away' }])).statusCode).toBe(200);
      clock = Date.now();
      const ranking = (token: string, q = '?live=true', period = 'current-month') =>
        liveApp.inject({ method: 'GET', url: `/v1/rankings/${period}${q}`, headers: auth(token) });
      const mine = (token: string) =>
        liveApp.inject({
          method: 'GET',
          url: '/v1/rankings/current-month/me?live=true',
          headers: auth(token),
        });
      const points = async (token: string, q?: string) =>
        (
          (await ranking(token, q)).json().data.entries as {
            points: number;
            full_hits: number;
            is_me: boolean;
          }[]
        ).map((e) => [e.points, e.full_hits, e.is_me]);

      // ainda sem jogo: o ao vivo nasce vazio (reconstruído do banco na primeira leitura)
      expect((await ranking(a.token)).json().data).toMatchObject({ provisional: true, entries: [] });

      await setEvent(ev, {
        startsAt: new Date(Date.now() - 60_000),
        status: 'live',
        score: { home: 2, away: 1 },
      });
      await liveScorer.reconcile(ev);
      expect(await points(a.token)).toEqual([[120, 1, true]]);
      expect((await mine(a.token)).json().data).toMatchObject({
        position: 1,
        points: 120,
        full_hits: 1,
        provisional: true,
      });
      // o definitivo ainda não tem nada
      expect((await ranking(a.token, '')).json().data).toMatchObject({ provisional: false, entries: [] });
      // Perfil congelado pelo antifraude não soma no definitivo, então também não aparece no ao vivo
      await db.execute(sql`
        insert into game.profile_freeze (tenant_id, program_country, profile_id, frozen_by)
        select tenant_id, 'BR', id, 'galaxie:teste' from fan.profile
         where tenant_id = ${t.id} and external_profile_id = ${a.profile}`);
      await liveScorer.reconcile(ev);
      expect(await points(b.token)).toEqual([]);
      await db.execute(sql`delete from game.profile_freeze where tenant_id = ${t.id}`);
      await liveScorer.reconcile(ev);
      expect(await points(a.token)).toEqual([[120, 1, true]]);

      // virada: 1 x 2. A sai do ao vivo, B entra
      await setEvent(ev, { score: { home: 1, away: 2 } });
      await liveScorer.reconcile(ev);
      expect(await points(b.token)).toEqual([[40, 0, true]]);
      expect((await mine(a.token)).json().data).toMatchObject({
        position: null,
        points: 0,
        provisional: true,
      });

      // fim: fecha no definitivo, e o ao vivo fica igual a ele
      await setEvent(ev, { status: 'finished' });
      clock = Date.now() + 120_000;
      // a varredura fecha também os jogos de outros testes do arquivo (o pick'em deixa 6 encerrados): pelo menos os 2 daqui
      expect((await liveScorer.sweep()).finalized).toBeGreaterThanOrEqual(2);
      expect(await points(b.token)).toEqual([[40, 0, true]]);
      expect(await points(b.token, '')).toEqual([[40, 0, true]]);

      // sem o sorted set (Valkey reiniciado), a leitura reconstrói do banco
      await redis.del(`${prefix}game:rank:built`);
      expect(await points(b.token)).toEqual([[40, 0, true]]);

      // sorted set despejado com a marca de pé (allkeys-lru): a leitura também reconstrói
      const sets = (await redis.keys(`${prefix}game:rank:*`)).filter((k) => !k.endsWith(':built'));
      expect(sets.length).toBeGreaterThan(0);
      await redis.del(...sets);
      expect(await points(b.token)).toEqual([[40, 0, true]]);

      // período passado não tem ao vivo: responde o definitivo
      const past = await ranking(b.token, '?live=true', '2020-01');
      expect(past.json().data).toMatchObject({ provisional: false, entries: [] });
    } finally {
      const keys = await redis.keys(`${prefix}*`);
      if (keys.length > 0) await redis.del(...keys);
      await liveApp.close();
      redis.disconnect();
    }
  });
});
