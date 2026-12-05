/**
 * Campanha e Prêmios da Gamificação (#941, #945): montagem com o portão jurídico, fechamento do Ranking (uma por
 * Conta, Titular menor passa ao próximo, sem informação fica pendente, congelado fora), gatilho de Nível por ordem de
 * chegada, código do lote só para Perfil 18+ e as rotas do torcedor.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addPrizeCodes,
  cancelCampaign,
  campaignRegulation,
  classifyCampaign,
  closeDb,
  closeDueCampaigns,
  createCampaign,
  createDb,
  creditPoints,
  listCampaignAwards,
  listTenantCampaigns,
  markPrizeDelivered,
  publishCampaign,
  runMigrations,
  savePrize,
  WEBHOOK_KEK_ENV,
  WebhookSecretBox,
  type Database,
} from '@galaxie/db';
import { buildRegulation } from '@galaxie/game-rules';
import { sql } from 'drizzle-orm';
import { generateAdminKey, hashAdminKey } from '../src/admin/guard.js';
import { loadPlans } from '../src/admin/plans.js';
import { FanTokenSigner } from '../src/engage/fan-token.js';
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
const box = new WebhookSecretBox(['k'.repeat(40)]);

let pg: postgres.Sql;
let db: Database;
let app: FastifyInstance;

beforeAll(async () => {
  pg = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await pg.unsafe(`CREATE DATABASE ${dbName}`);
  await runMigrations(testUrl);
  db = createDb(testUrl, { max: 5 });
  process.env[WEBHOOK_KEK_ENV] = 'k'.repeat(40);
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
}, 60_000);

afterAll(async () => {
  await app?.close();
  if (db) await closeDb(db);
  await pg.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await pg.end();
});

async function tenantKey(slug: string): Promise<{ id: string; key: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/internal/admin/tenants',
    remoteAddress: '10.1.2.3',
    headers: { 'x-galaxie-admin-key': ADMIN_KEY },
    payload: { slug, name: slug, plan: 'enterprise', modules: ['core_data', 'gamification'] },
  });
  expect(res.statusCode).toBe(201);
  return { id: res.json().tenant.id, key: res.json().key.key };
}

let n = 0;
async function fan(
  t: { id: string; key: string },
  opts: { account?: string; holderAdult?: 'yes' | 'no' | 'unknown'; ageBand?: string } = {},
) {
  n += 1;
  const ageBand = opts.ageBand ?? '18plus';
  const account = opts.account ?? `acc_${n}`;
  const res = await app.inject({
    method: 'POST',
    url: '/v1/fans/tokens',
    headers: { 'x-galaxie-key': t.key },
    payload: {
      externalAccountId: account,
      externalProfileId: `prof_${n}`,
      nickname: `Torcedor${n}`,
      ageBand,
      country: 'br',
      locale: 'pt-BR',
      holderAdult: opts.holderAdult ?? 'yes',
      ageAssurance: { method: 'estimated', at: '2026-11-01' },
      ...(ageBand === '13_17' ? { guardian: { status: 'granted', linkedAccount: true } } : {}),
    },
  });
  expect(res.statusCode).toBe(201);
  const [row] = await db.execute<{ id: string }>(
    sql`select id from fan.profile where tenant_id = ${t.id} and external_profile_id = ${`prof_${n}`}`,
  );
  return { token: res.json().data.token as string, account, profileId: row!.id };
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });
const get = (token: string, url: string) => app.inject({ method: 'GET', url, headers: auth(token) });

const POLICY = { maxValue: 5_000, legalClassificationRequired: true, excludedRegions: [] };
/** Antes dos períodos usados aqui (set/out 2026): criar e publicar Campanha de período já encerrado é recusado. */
const BEFORE = new Date('2026-09-01T12:00:00Z');

async function points(tenantId: string, period: string, profileId: string, pts: number, reachedMin = 0) {
  await db.execute(sql`
    insert into game.period_points (tenant_id, program_country, period, profile_id, points, full_hits, reached_at)
    values (${tenantId}, 'BR', ${period}, ${profileId}, ${pts}, 0,
            ${new Date(Date.UTC(2026, 9, 10) + reachedMin * 60_000).toISOString()}::timestamptz)`);
}

describe('Campanha de Ranking (#941, #945)', () => {
  it('monta com o portão jurídico, fecha uma vez e premia pela regra da Conta e do Titular', async () => {
    const t = await tenantKey(`camp-${randomBytes(3).toString('hex')}`);
    const a1 = await fan(t, { holderAdult: 'yes' });
    // primeira leitura cria o programa (cliente + país)
    expect((await get(a1.token, '/v1/campaigns')).json().data.campaigns).toEqual([]);
    const a2 = await fan(t, { account: a1.account });
    const kid = await fan(t, { account: a1.account, ageBand: '13_17' });
    const minorHolder = await fan(t, { holderAdult: 'no' });
    const unknown = await fan(t, { holderAdult: 'unknown' });
    const frozen = await fan(t, { holderAdult: 'yes' });
    const d = await fan(t, { holderAdult: 'yes' });
    const e = await fan(t, { holderAdult: 'yes' });

    const created = await createCampaign(
      db,
      {
        tenantId: t.id,
        programCountry: 'BR',
        basis: 'ranking_month',
        period: '2026-10',
        title: { pt: 'Craque de outubro' },
        currency: 'BRL',
        actor: 'panel:u1',
      },
      BEFORE,
    );
    expect(created.ok).toBe(true);
    const campaignId = (created as { id: string }).id;
    expect(
      await createCampaign(
        db,
        {
          tenantId: t.id,
          programCountry: 'BR',
          basis: 'ranking_month',
          period: '2026',
          title: { pt: 'x' },
          currency: 'BRL',
          actor: 'panel:u1',
        },
        BEFORE,
      ),
    ).toEqual({ ok: false, error: 'invalid_period' });

    // teto da ficha do país
    expect(
      await savePrize(db, {
        tenantId: t.id,
        campaignId,
        policy: POLICY,
        prize: {
          kind: 'physical',
          name: { pt: 'Moto' },
          unitValue: 9_000,
          trigger: 'rank',
          rankFrom: 1,
          rankTo: 1,
        },
      }),
    ).toEqual({ ok: false, error: 'prize_over_cap' });
    const coupon = await savePrize(db, {
      tenantId: t.id,
      campaignId,
      policy: POLICY,
      prize: {
        kind: 'coupon',
        name: { pt: 'Cupom 50%' },
        unitValue: 100,
        trigger: 'rank',
        rankFrom: 1,
        rankTo: 1,
      },
    });
    const shirt = await savePrize(db, {
      tenantId: t.id,
      campaignId,
      policy: POLICY,
      prize: {
        kind: 'physical',
        name: { pt: 'Camisa' },
        unitValue: 300,
        trigger: 'rank',
        rankFrom: 2,
        rankTo: 3,
      },
    });
    expect(coupon.ok && shirt.ok).toBe(true);
    const couponId = (coupon as { id: string }).id;
    const shirtId = (shirt as { id: string }).id;
    expect(
      (await addPrizeCodes(db, box, { tenantId: t.id, prizeId: couponId, codes: ['CUPOM-1', 'CUPOM-1'] })).ok,
    ).toBe(true);

    const regulation = {
      pt: buildRegulation(
        {
          organizer: 'Clube Teste',
          title: 'Craque de outubro',
          country: 'BR',
          basis: 'ranking_month',
          period: '2026-10',
          currency: 'BRL',
          timeZone: 'America/Sao_Paulo',
          prizes: [
            { kind: 'coupon', name: 'Cupom 50%', unitValue: 100, trigger: 'rank', rankFrom: 1, rankTo: 1 },
          ],
        },
        'pt',
      ),
      es: 'Reglamento de prueba',
    };
    expect(regulation.pt).toContain('Nunca há sorteio');
    expect(regulation.pt).toContain('Apple e Google não patrocinam');

    // sem classificação jurídica a ficha não deixa publicar; sem o organizador, também não
    expect(
      await publishCampaign(
        db,
        {
          tenantId: t.id,
          campaignId,
          actor: 'panel:u1',
          policy: POLICY,
          regulation: () => regulation,
        },
        BEFORE,
      ),
    ).toEqual({
      ok: false,
      error: 'legal_classification_required',
    });
    await classifyCampaign(db, {
      tenantId: t.id,
      campaignId,
      legalClassification: 'Concurso cultural (Lei 5.768, art. 3º, II)',
      organizerAccepted: false,
      actor: 'panel:u1',
    });
    expect(
      await publishCampaign(
        db,
        {
          tenantId: t.id,
          campaignId,
          actor: 'panel:u1',
          policy: POLICY,
          regulation: () => regulation,
        },
        BEFORE,
      ),
    ).toEqual({
      ok: false,
      error: 'organizer_required',
    });
    await classifyCampaign(db, {
      tenantId: t.id,
      campaignId,
      legalClassification: 'Concurso cultural (Lei 5.768, art. 3º, II)',
      organizerAccepted: true,
      actor: 'panel:u1',
    });
    expect(
      await publishCampaign(
        db,
        {
          tenantId: t.id,
          campaignId,
          actor: 'panel:u1',
          policy: POLICY,
          regulation: () => regulation,
        },
        BEFORE,
      ),
    ).toEqual({
      ok: true,
    });
    // publicada não muda Prêmio
    expect(
      await savePrize(db, {
        tenantId: t.id,
        campaignId,
        policy: POLICY,
        prize: { kind: 'badge', name: { pt: 'Selo' }, trigger: 'rank', rankFrom: 4, rankTo: 4 },
      }),
    ).toEqual({ ok: false, error: 'not_draft' });

    const listed = (await get(a1.token, '/v1/campaigns')).json().data;
    // as datas da Campanha valem no fuso do país do programa
    expect(listed.time_zone).toBe('America/Sao_Paulo');
    const list = listed.campaigns;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: campaignId, status: 'published', period: '2026-10' });
    expect(list[0].prizes.map((p: { rank_from: number }) => p.rank_from)).toEqual([1, 2]);
    const values = (rows: { unit_value: number | null }[]) => rows.map((p) => p.unit_value);
    // no Brasil a ficha esconde o valor de referência na vitrine (#1884, migration 0281); o regulamento segue igual
    expect(values(list[0].prizes).every((v: number | null) => v === null)).toBe(true);
    // país que mostra o valor: a vitrine traz o valor de cada Prêmio
    await db.execute(sql`update engage.country_policy
      set policy = jsonb_set(policy, '{prizeCampaign,showValueToFan}', 'true'::jsonb) where country = 'BR'`);
    try {
      const shown = (await get(a1.token, '/v1/campaigns')).json().data.campaigns[0];
      expect(values(shown.prizes).some((v: number | null) => v !== null)).toBe(true);
    } finally {
      await db.execute(sql`update engage.country_policy
        set policy = jsonb_set(policy, '{prizeCampaign,showValueToFan}', 'false'::jsonb) where country = 'BR'`);
    }
    const reg = await get(a1.token, `/v1/campaigns/${campaignId}/regulation?locale=en`);
    expect(reg.statusCode).toBe(200);
    expect(reg.json().data.locale).toBe('pt'); // sem inglês, cai no pt
    expect((await get(a1.token, `/v1/campaigns/${campaignId}/regulation?locale=es`)).json().data.body).toBe(
      'Reglamento de prueba',
    );

    // Ranking de outubro: a2 é da mesma Conta do a1; frozen está congelado pelo antifraude
    await points(t.id, '2026-10', a1.profileId, 600);
    await points(t.id, '2026-10', a2.profileId, 590);
    await points(t.id, '2026-10', minorHolder.profileId, 580);
    await points(t.id, '2026-10', frozen.profileId, 575);
    await points(t.id, '2026-10', unknown.profileId, 570);
    await points(t.id, '2026-10', d.profileId, 560);
    await points(t.id, '2026-10', e.profileId, 560, 5); // empate com d: d chegou primeiro
    await db.execute(sql`
      insert into game.profile_freeze (tenant_id, program_country, profile_id, frozen_by)
      values (${t.id}, 'BR', ${frozen.profileId}, 'panel:u1')`);

    // ainda dentro da folga do fim de outubro: não fecha
    expect((await closeDueCampaigns(db, new Date('2026-11-01T06:00:00Z'))).closed).toBe(0);
    const closed = await closeDueCampaigns(db, new Date('2026-11-02T12:00:00Z'));
    expect(closed).toEqual({ closed: 1, awarded: 2, pendingClient: 1 });
    expect((await closeDueCampaigns(db, new Date('2026-11-03T12:00:00Z'))).closed).toBe(0);

    const awards = await listCampaignAwards(db, { tenantId: t.id, campaignId });
    expect(awards.map((w) => [w.externalAccountId, w.position, w.status, w.prizeId])).toEqual([
      [a1.account, 1, 'awarded', couponId],
      [minorHolder.account, 3, 'skipped_minor_holder', shirtId],
      [unknown.account, 5, 'pending_client', shirtId],
      [d.account, 6, 'awarded', shirtId],
    ]);

    const hooks = await db.execute<{
      data: { status: string; has_code: boolean; external_account_id: string };
    }>(
      sql`select payload->'data' as data from ops.change_feed where topic = 'game.prize.awarded'
           and payload->>'tenant_id' = ${t.id} order by id`,
    );
    expect(hooks.map((h) => [h.data.external_account_id, h.data.status, h.data.has_code])).toEqual([
      [a1.account, 'awarded', true],
      [unknown.account, 'pending_client', false],
      [d.account, 'awarded', false],
    ]);
    const [closedHook] = await db.execute<{ data: { awarded: number; pending_client: number } }>(
      sql`select payload->'data' as data from ops.change_feed where topic = 'game.campaign.closed'
           and payload->>'tenant_id' = ${t.id}`,
    );
    expect(closedHook!.data).toMatchObject({ awarded: 3, pending_client: 1 });

    // o Prêmio é da Conta: o outro Perfil adulto vê o código; o Perfil menor vê o Prêmio sem código
    const mine = (await get(a2.token, '/v1/fans/me/prizes')).json().data.prizes;
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ status: 'awarded', position: 1, code: 'CUPOM-1' });
    const kids = (await get(kid.token, '/v1/fans/me/prizes')).json().data.prizes;
    expect(kids[0]).toMatchObject({ status: 'awarded', code: null });
    // pendente com o cliente não mostra código; Titular menor não vê Prêmio
    expect((await get(unknown.token, '/v1/fans/me/prizes')).json().data.prizes[0]).toMatchObject({
      status: 'pending_client',
      code: null,
    });
    expect((await get(minorHolder.token, '/v1/fans/me/prizes')).json().data.prizes).toEqual([]);

    // o cliente marca a entrega
    expect(
      await markPrizeDelivered(db, { tenantId: t.id, awardId: awards[0]!.awardId, actor: 'panel:u1' }),
    ).toEqual({
      ok: true,
    });
    expect((await get(a1.token, '/v1/fans/me/prizes')).json().data.prizes[0].status).toBe('delivered');
    // fechada continua na lista por 60 dias
    expect((await get(a1.token, '/v1/campaigns')).json().data.campaigns[0].status).toBe('closed');

    // o painel lista a Campanha com códigos e o placar dos ganhadores
    const panel = await listTenantCampaigns(db, { tenantId: t.id, programCountry: 'BR' });
    expect(panel).toHaveLength(1);
    expect(panel[0]).toMatchObject({ id: campaignId, status: 'closed', organizerAccepted: true });
    expect(panel[0]!.codes[couponId]).toEqual({ free: 0, used: 1 });
    expect(panel[0]!.awards).toEqual({ awarded: 1, pendingClient: 1, delivered: 1, skippedMinorHolder: 1 });
    // outro cliente não vê nada
    expect(await listTenantCampaigns(db, { tenantId: randomUUID(), programCountry: 'BR' })).toEqual([]);
    // patrocinador que não é do cliente é recusado
    expect(
      await createCampaign(
        db,
        {
          tenantId: t.id,
          programCountry: 'BR',
          basis: 'ranking_month',
          period: '2026-12',
          title: { pt: 'Dezembro' },
          currency: 'BRL',
          sponsorId: randomUUID(),
          actor: 'panel:u1',
        },
        BEFORE,
      ),
    ).toEqual({ ok: false, error: 'invalid_sponsor' });
  });
});

describe('Faixa de posição e cancelamento (#945)', () => {
  it('respeita a posição inicial da faixa e cancela rascunho', async () => {
    const t = await tenantKey(`camp-${randomBytes(3).toString('hex')}`);
    const fans = [];
    for (let i = 0; i < 4; i++) fans.push(await fan(t, { holderAdult: 'yes' }));
    await get(fans[0]!.token, '/v1/campaigns'); // cria o programa
    for (const [i, f] of fans.entries()) await points(t.id, '2026-09', f.profileId, 400 - i * 100);

    const draft = await createCampaign(
      db,
      {
        tenantId: t.id,
        programCountry: 'BR',
        basis: 'ranking_month',
        period: '2026-09',
        title: { pt: 'Rascunho' },
        currency: 'BRL',
        actor: 'panel:u1',
      },
      BEFORE,
    );
    expect(await cancelCampaign(db, { tenantId: t.id, campaignId: (draft as { id: string }).id })).toEqual({
      ok: true,
    });

    const created = await createCampaign(
      db,
      {
        tenantId: t.id,
        programCountry: 'BR',
        basis: 'ranking_month',
        period: '2026-09',
        title: { pt: 'Só o 3º' },
        currency: 'BRL',
        actor: 'panel:u1',
      },
      BEFORE,
    );
    const campaignId = (created as { id: string }).id;
    const prize = await savePrize(db, {
      tenantId: t.id,
      campaignId,
      policy: POLICY,
      prize: { kind: 'badge', name: { pt: 'Selo' }, trigger: 'rank', rankFrom: 3, rankTo: 3 },
    });
    expect(prize.ok).toBe(true);
    // selo não leva código
    expect(
      await addPrizeCodes(db, box, { tenantId: t.id, prizeId: (prize as { id: string }).id, codes: ['X'] }),
    ).toEqual({ ok: false, error: 'codes_not_allowed' });
    expect(
      await publishCampaign(
        db,
        {
          tenantId: t.id,
          campaignId,
          actor: 'panel:u1',
          policy: POLICY,
          regulation: () => ({ pt: 'x' }),
        },
        BEFORE,
      ),
    ).toEqual({ ok: true });
    await closeDueCampaigns(db, new Date('2026-10-02T12:00:00Z'));
    const awards = await listCampaignAwards(db, { tenantId: t.id, campaignId });
    expect(awards.map((w) => [w.externalAccountId, w.position])).toEqual([[fans[2]!.account, 3]]);
  });
});

describe('Prêmio preso ao Nível (#945, #931)', () => {
  it('sai uma vez por Conta, por ordem de chegada até a quantidade, e pendente para Titular menor', async () => {
    const t = await tenantKey(`lvl-${randomBytes(3).toString('hex')}`);
    const first = await fan(t, { holderAdult: 'yes' });
    await get(first.token, '/v1/campaigns');
    const sameAccount = await fan(t, { account: first.account });
    const minor = await fan(t, { holderAdult: 'no' });
    const late = await fan(t, { holderAdult: 'yes' });

    const created = await createCampaign(db, {
      tenantId: t.id,
      programCountry: 'BR',
      basis: 'achievements',
      startsAt: new Date(Date.now() - 3_600_000),
      endsAt: new Date(Date.now() + 86_400_000),
      title: { pt: 'Suba de Nível' },
      currency: 'BRL',
      actor: 'panel:u1',
    });
    const campaignId = (created as { id: string }).id;
    const prize = await savePrize(db, {
      tenantId: t.id,
      campaignId,
      policy: POLICY,
      prize: {
        kind: 'ticket',
        name: { pt: 'Ingresso' },
        unitValue: 80,
        trigger: 'level',
        level: 2,
        quantity: 2,
      },
    });
    expect(prize.ok).toBe(true);
    // Prêmio de Nível não cabe em Campanha de Ranking
    expect(
      await savePrize(db, {
        tenantId: t.id,
        campaignId,
        policy: POLICY,
        prize: { kind: 'badge', name: { pt: 'Selo' }, trigger: 'rank', rankFrom: 1, rankTo: 1 },
      }),
    ).toEqual({ ok: false, error: 'invalid_prize' });
    await classifyCampaign(db, {
      tenantId: t.id,
      campaignId,
      legalClassification: 'Concurso cultural',
      organizerAccepted: true,
      actor: 'panel:u1',
    });
    expect(
      await publishCampaign(
        db,
        {
          tenantId: t.id,
          campaignId,
          actor: 'panel:u1',
          policy: POLICY,
          regulation: () => ({ pt: 'Regulamento' }),
        },
        BEFORE,
      ),
    ).toEqual({ ok: true });

    const credit = (profileId: string, amount: number, ev: string) =>
      creditPoints(db, {
        tenantId: t.id,
        programCountry: 'BR',
        profileId,
        amount,
        reason: 'prediction',
        source: 'gamification',
        sourceEvent: ev,
      });
    // passa do Nível 2 (100) direto para o 3 (300): o Prêmio do Nível 2 sai mesmo assim
    expect((await credit(first.profileId, 350, 'lvl:1')).ok).toBe(true);
    // outro Perfil da mesma Conta não leva de novo
    expect((await credit(sameAccount.profileId, 150, 'lvl:2')).ok).toBe(true);
    // Titular menor: pendente com o cliente (não passa a ninguém)
    expect((await credit(minor.profileId, 150, 'lvl:3')).ok).toBe(true);
    // a quantidade (2) acabou
    expect((await credit(late.profileId, 150, 'lvl:4')).ok).toBe(true);

    const awards = await listCampaignAwards(db, { tenantId: t.id, campaignId });
    expect(awards.map((w) => [w.externalAccountId, w.status])).toEqual([
      [first.account, 'awarded'],
      [minor.account, 'pending_client'],
    ]);

    const closed = await closeDueCampaigns(db, new Date(Date.now() + 2 * 86_400_000));
    expect(closed).toEqual({ closed: 1, awarded: 1, pendingClient: 1 });
  });
});

describe('Período encerrado e passo jurídico opcional (#1664)', () => {
  it('recusa criar ou publicar Campanha cujo período já terminou; declara o organizador sem classificação', async () => {
    const t = await tenantKey(`end-${randomBytes(3).toString('hex')}`);
    const f = await fan(t, { holderAdult: 'yes' });
    await get(f.token, '/v1/campaigns'); // cria o programa
    const base = {
      tenantId: t.id,
      programCountry: 'BR',
      basis: 'ranking_month' as const,
      period: '2026-10',
      title: { pt: 'Outubro' },
      currency: 'BRL',
      actor: 'panel:u1',
    };
    // 1º/11 às 13h em São Paulo: outubro acabou e a folga de 12 h passou
    expect(await createCampaign(db, base, new Date('2026-11-01T16:00:00Z'))).toEqual({
      ok: false,
      error: 'period_ended',
    });
    const created = await createCampaign(db, base, BEFORE);
    const campaignId = (created as { id: string }).id;
    await savePrize(db, {
      tenantId: t.id,
      campaignId,
      policy: POLICY,
      prize: {
        kind: 'physical',
        name: { pt: 'Camisa' },
        unitValue: 300,
        trigger: 'rank',
        rankFrom: 1,
        rankTo: 1,
      },
    });
    // país sem classificação obrigatória: só a declaração do organizador
    expect(
      await classifyCampaign(db, {
        tenantId: t.id,
        campaignId,
        legalClassification: '  ',
        organizerAccepted: true,
        actor: 'panel:u1',
      }),
    ).toEqual({ ok: true });
    const policy = { maxValue: 5_000, legalClassificationRequired: false, excludedRegions: ['Quebec'] };
    const publish = (now: Date, confirmed: string[] = ['excluded_regions']) =>
      publishCampaign(
        db,
        { tenantId: t.id, campaignId, actor: 'panel:u1', policy, confirmed, regulation: () => ({ pt: 'R' }) },
        now,
      );
    // lista de checagem do país (#1730): região excluída pela ficha só passa com a confirmação do organizador
    expect(await publish(BEFORE, [])).toEqual({ ok: false, error: 'checklist_pending' });
    expect(await publish(new Date('2026-11-01T16:00:00Z'))).toEqual({ ok: false, error: 'period_ended' });
    // o regulamento é gerado com os Prêmios lidos na transação
    let seen: string[] = [];
    expect(
      await publishCampaign(
        db,
        {
          tenantId: t.id,
          campaignId,
          actor: 'panel:u1',
          policy,
          confirmed: ['excluded_regions'],
          regulation: (c) => {
            seen = c.prizes.map((p) => p.name.pt ?? '');
            return { pt: 'R' };
          },
        },
        BEFORE,
      ),
    ).toEqual({ ok: true });
    expect(seen).toEqual(['Camisa']);
    const [row] = await listTenantCampaigns(db, { tenantId: t.id, programCountry: 'BR', campaignId });
    expect(row).toMatchObject({ id: campaignId, legalClassification: null, organizerAccepted: true });
    // publicada mostra o texto gravado, não um gerado de novo com a ficha de hoje
    expect(await campaignRegulation(db, { tenantId: t.id, campaignId })).toEqual({ pt: 'R' });
  });
});

describe('Campanha com liga (#1962)', () => {
  it('o Ranking conta só os Palpites fechados dos jogos da liga no período; sem liga, o do programa', async () => {
    const t = await tenantKey(`camp-${randomBytes(3).toString('hex')}`);
    const [a, b, c] = [await fan(t), await fan(t), await fan(t)];
    await get(a.token, '/v1/campaigns'); // cria o programa
    await db.execute(sql`insert into core.sport (slug, name) values ('football', '{"pt-BR":"Futebol"}'),
                           ('chess', '{"pt-BR":"Xadrez"}') on conflict do nothing`);
    const comp = async (sport: string, slug: string) =>
      (
        await db.execute<{ id: string }>(sql`insert into core.competition (sport, slug, name, type)
           values (${sport}, ${slug}, ${slug}, 'league') returning id`)
      )[0]!.id;
    const league = await comp('football', `liga-${randomBytes(3).toString('hex')}`);
    const other = await comp('football', `outra-${randomBytes(3).toString('hex')}`);
    const chess = await comp('chess', `xadrez-${randomBytes(3).toString('hex')}`);
    const event = async (competitionId: string, startsAt: string) =>
      (
        await db.execute<{
          id: string;
        }>(sql`insert into core.event (sport, competition_id, starts_at, ends_at_expected, status)
           values ('football', ${competitionId}::uuid, ${startsAt}::timestamptz,
                   ${startsAt}::timestamptz + interval '2 hours', 'finished') returning id`)
      )[0]!.id;
    const inLeague = await event(league, '2026-10-12T22:00:00Z');
    const inLeague2 = await event(league, '2026-10-20T22:00:00Z');
    // 1º/11 01:00 UTC ainda é 31/10 em São Paulo: entra no mês de outubro do programa
    const lateOct = await event(league, '2026-11-01T01:00:00Z');
    const novLeague = await event(league, '2026-11-05T22:00:00Z');
    const otherGame = await event(other, '2026-10-12T22:00:00Z');
    const [prog] = await db.execute<{ rule_version: number }>(
      sql`select rule_version from game.program where tenant_id = ${t.id} and program_country = 'BR'`,
    );
    const predict = async (
      profileId: string,
      eventId: string,
      pts: number | null,
      fullHit = false,
      scoredAt = '2026-10-25T00:00:00Z',
    ) =>
      db.execute(sql`insert into game.prediction (tenant_id, program_country, profile_id, event_id, kind, value,
                       lock_at, state, final_points, full_hit, rule_version, scored_at)
        values (${t.id}, 'BR', ${profileId}, ${eventId}::uuid, 'winner', '{}'::jsonb, now(),
                ${pts === null ? 'locked' : 'final'}, ${pts}, ${fullHit}, ${prog!.rule_version},
                ${scoredAt}::timestamptz)`);
    // a: 10 na liga em outubro + 50 em outra liga + 99 em novembro na liga
    await predict(a.profileId, inLeague, 10);
    await predict(a.profileId, otherGame, 50);
    await predict(a.profileId, novLeague, 99);
    // b: 10 na liga com acerto cheio (desempata na frente de a) + Palpite ainda aberto
    await predict(b.profileId, inLeague, 10, true);
    await predict(b.profileId, inLeague2, null);
    // c: 25 na liga, um deles no fim de outubro no fuso do país
    await predict(c.profileId, inLeague2, 15);
    await predict(c.profileId, lateOct, 10);
    // Ranking geral do programa: a vence (os Pontos de outra liga e de Conquista contam)
    await points(t.id, '2026-10', a.profileId, 500);

    const base = {
      tenantId: t.id,
      programCountry: 'BR',
      basis: 'ranking_month' as const,
      period: '2026-10',
      title: { pt: 'Desafio da liga' },
      currency: 'BRL',
      predictionSports: ['football'],
      actor: 'panel:u1',
    };
    expect(await createCampaign(db, { ...base, competitionId: chess }, BEFORE)).toEqual({
      ok: false,
      error: 'invalid_competition',
    });
    expect(await createCampaign(db, { ...base, competitionId: randomUUID() }, BEFORE)).toEqual({
      ok: false,
      error: 'invalid_competition',
    });
    expect(
      await createCampaign(
        db,
        {
          ...base,
          basis: 'achievements',
          period: null,
          startsAt: new Date('2026-10-01T03:00:00Z'),
          endsAt: new Date('2026-11-01T03:00:00Z'),
          competitionId: league,
        },
        BEFORE,
      ),
    ).toEqual({ ok: false, error: 'invalid_competition' });
    const created = await createCampaign(db, { ...base, competitionId: league }, BEFORE);
    expect(created.ok).toBe(true);
    const campaignId = (created as { id: string }).id;
    const prize = await savePrize(db, {
      tenantId: t.id,
      campaignId,
      policy: POLICY,
      prize: { kind: 'badge', name: { pt: 'Selo' }, trigger: 'rank', rankFrom: 1, rankTo: 3 },
    });
    expect(prize.ok).toBe(true);
    expect(
      await publishCampaign(
        db,
        { tenantId: t.id, campaignId, actor: 'panel:u1', policy: POLICY, regulation: () => ({ pt: 'x' }) },
        BEFORE,
      ),
    ).toEqual({ ok: true });
    const listed = (await get(a.token, '/v1/campaigns')).json().data.campaigns;
    expect(listed.find((x: { id: string }) => x.id === campaignId).competition_id).toBe(league);
    expect(
      (await listTenantCampaigns(db, { tenantId: t.id, programCountry: 'BR', campaignId }))[0],
    ).toMatchObject({ competitionId: league });

    await closeDueCampaigns(db, new Date('2026-11-02T12:00:00Z'));
    const snap = await db.execute<{
      position: number;
      profile_id: string;
      points: number;
      full_hits: number;
    }>(sql`
      select position, profile_id, points, full_hits from game.ranking_snapshot
       where tenant_id = ${t.id} and campaign_id = ${campaignId} order by position`);
    expect(snap.map((r) => [r.profile_id, Number(r.points), r.full_hits])).toEqual([
      [c.profileId, 25, 0],
      [b.profileId, 10, 1],
      [a.profileId, 10, 0],
    ]);
    const awards = await listCampaignAwards(db, { tenantId: t.id, campaignId });
    expect(awards.map((w) => [w.externalAccountId, w.position])).toEqual([
      [c.account, 1],
      [b.account, 2],
      [a.account, 3],
    ]);
  });
});
