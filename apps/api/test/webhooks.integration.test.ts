import { randomBytes } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { eq } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  broadcastOption,
  changeFeed,
  closeDb,
  competition,
  createDb,
  event,
  publishWebhookEvent,
  runMigrations,
  sport,
  tenant,
  tenantOverride,
  webhookDelivery,
  webhookEndpoint,
  type Database,
} from '@galaxie/db';
import {
  createTenantWebhook,
  rotateTenantWebhookSecret,
  sendTenantWebhookTest,
  setWebhookDelivery,
  webhookAdminOverview,
} from '@galaxie/db/webhooks';
import { upsertTenant } from '../src/auth/admin.js';
import {
  createWebhookEndpoint,
  listDeadDeliveries,
  replayDeadDeliveries,
  sealWebhookSecrets,
  setWebhookActive,
  type WebhookInput,
} from '../src/webhooks/admin.js';
import { WebhookSecretBox } from '../src/webhooks/secret-box.js';
import { generateWebhookSecret, verifyWebhookSignature } from '../src/webhooks/signature.js';
import { WebhookWorker } from '../src/webhooks/worker.js';

const adminUrl = process.env.DATABASE_URL;
if (!adminUrl) throw new Error('DATABASE_URL é obrigatória para os testes de integração (pnpm infra:up).');

const dbName = `galaxie_test_${randomBytes(4).toString('hex')}`;
const testUrl = (() => {
  const u = new URL(adminUrl);
  u.pathname = `/${dbName}`;
  return u.toString();
})();

interface Received {
  path: string;
  headers: IncomingHttpHeaders;
  body: string;
  at: number;
}

let admin: postgres.Sql;
let db: Database;
let receiver: Server;
let base: string;
let worker: WebhookWorker;
let competitionId: string;
const received: Received[] = [];
/** Respostas programadas por caminho (fila); vazia → 200. */
const script: Record<string, number[]> = {};
const latencies: Record<string, number> = {};

const hits = (path: string) => received.filter((r) => r.path === path);
/** KEK do worker e da "CLI" deste teste. */
const kek = randomBytes(32).toString('base64');
const secrets = new WebhookSecretBox([kek]);
const create = (input: WebhookInput) => createWebhookEndpoint(db, input, secrets);

async function newEvent(): Promise<string> {
  const now = Date.now();
  const [row] = await db
    .insert(event)
    .values({
      sport: 'football',
      competitionId,
      startsAt: new Date(now - 10 * 60_000),
      endsAtExpected: new Date(now + 100 * 60_000),
      status: 'live',
      score: { home: 0, away: 0 },
    })
    .returning();
  return row!.id;
}

beforeAll(async () => {
  admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  await runMigrations(testUrl);
  db = createDb(testUrl, { max: 5 });

  await db.insert(sport).values({ slug: 'football', name: { 'pt-BR': 'Futebol' } });
  const [comp] = await db
    .insert(competition)
    .values({ sport: 'football', slug: 'serie-a', name: 'Serie A', type: 'league', tier: 1 })
    .returning();
  competitionId = comp!.id;
  await upsertTenant(db, { slug: 'portal', name: 'Portal', plan: 'enterprise' });
  await upsertTenant(db, { slug: 'portal-ar', name: 'Portal AR', plan: 'enterprise', markets: ['AR'] });

  // servidor HTTP local que faz o papel do cliente
  receiver = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString('utf8')));
    req.on('end', () => {
      received.push({ path: req.url!, headers: req.headers, body, at: Date.now() });
      res.statusCode = script[req.url!]?.shift() ?? 200;
      res.end('ok');
    });
  });
  await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}`;

  worker = new WebhookWorker(db, {
    baseDelayMs: 100,
    maxAttempts: 3,
    pollIntervalMs: 100,
    timeoutMs: 2_000,
    secrets,
    // o receptor do teste está em 127.0.0.1 (em produção, rede privada é bloqueada)
    allowPrivateTargets: true,
    // o teste do legado em texto puro precisa dele aceito; a recusa por padrão tem teste próprio
    env: { WEBHOOK_REJECT_PLAINTEXT_SECRETS: 'false' },
    // a cifra automática dos legados tem teste próprio; aqui ela não roda nem se o arquivo passar de 2 min
    sealDelayMs: Number.POSITIVE_INFINITY,
  });
  await worker.start();
}, 60_000);

afterAll(async () => {
  await worker?.stop();
  await new Promise((r) => receiver?.close(r));
  if (db) await closeDb(db);
  await admin.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await admin.end();
  if (Object.keys(latencies).length) console.log('latências webhook (ms):', latencies);
});

describe('webhooks assinados', () => {
  it('entrega a mudança com assinatura HMAC válida, idempotency key e cabeçalhos', async () => {
    const id = await newEvent();
    const ep = await create({
      tenantSlug: 'portal',
      url: `${base}/ok`,
      topics: ['score'],
      filters: { events: [id] },
    });
    const t0 = Date.now();
    await db
      .update(event)
      .set({ score: { home: 1, away: 0 } })
      .where(eq(event.id, id));
    await expect.poll(() => hits('/ok').length, { timeout: 5_000 }).toBe(1);
    const [hit] = hits('/ok');
    latencies.score = hit!.at - t0;

    expect(verifyWebhookSignature(ep.secret, hit!.body, hit!.headers['x-galaxie-signature'] as string)).toBe(
      true,
    );
    expect(
      verifyWebhookSignature('whsec_outro', hit!.body, hit!.headers['x-galaxie-signature'] as string),
    ).toBe(false);
    expect(hit!.headers).toMatchObject({
      'content-type': 'application/json',
      'user-agent': 'galaxie-sports-webhooks/0.1',
      'x-galaxie-event': 'event.score_changed',
      'x-galaxie-attempt': '1',
    });
    const body = JSON.parse(hit!.body);
    expect(body).toMatchObject({
      topic: 'event.score_changed',
      event_id: id,
      competition_id: competitionId,
      changed: ['score'],
      data: { score: { home: 1, away: 0 } },
    });
    expect(hit!.headers['idempotency-key']).toBe(`${ep.id}:${body.id}`);

    await expect
      .poll(
        async () => (await db.select().from(webhookDelivery).where(eq(webhookDelivery.endpointId, ep.id)))[0],
      )
      .toMatchObject({ status: 'delivered', attempts: 1, responseCode: 200 });

    // o enfileiramento é idempotente
    await worker.enqueue();
    expect(await db.select().from(webhookDelivery).where(eq(webhookDelivery.endpointId, ep.id))).toHaveLength(
      1,
    );
  });

  it('portal do cliente: segredo rotacionado assina a entrega de teste (webhook.test) feita pelo worker', async () => {
    const [t] = await db.select({ id: tenant.id }).from(tenant).where(eq(tenant.slug, 'portal'));
    const ep = await createTenantWebhook(
      db,
      t!.id,
      { url: `${base}/portal-test`, topics: [], filters: {}, description: 'portal' },
      secrets,
    );
    const rotated = await rotateTenantWebhookSecret(db, t!.id, ep.id, secrets);
    expect(rotated).not.toBe(ep.secret);
    expect(await sendTenantWebhookTest(db, t!.id, ep.id)).not.toBeNull();
    await expect.poll(() => hits('/portal-test').length, { timeout: 5_000 }).toBe(1);
    const [hit] = hits('/portal-test');
    const sig = hit!.headers['x-galaxie-signature'] as string;
    expect(verifyWebhookSignature(rotated!, hit!.body, sig)).toBe(true);
    expect(verifyWebhookSignature(ep.secret, hit!.body, sig)).toBe(false);
    expect(hit!.headers['x-galaxie-event']).toBe('webhook.test');
    expect(JSON.parse(hit!.body)).toMatchObject({
      topic: 'webhook.test',
      test: true,
      data: { code: 'test_delivery' },
    });
    // sem filtro, ele receberia as mudanças dos testes seguintes
    await db.delete(webhookEndpoint).where(eq(webhookEndpoint.id, ep.id));
  });

  it('pausa do painel: entrega fica na fila sem tentativa, o worker relata e religar entrega', async () => {
    const [t] = await db.select({ id: tenant.id }).from(tenant).where(eq(tenant.slug, 'portal'));
    const ep = await createTenantWebhook(
      db,
      t!.id,
      { url: `${base}/paused`, topics: [], filters: {}, description: 'pausa' },
      secrets,
    );
    await setWebhookDelivery(db, false, 'teste');
    await worker.refreshControls();
    expect(worker.isPaused).toBe(true);
    const overview = await webhookAdminOverview(db);
    expect(overview.controls.deliveryEnabled).toBe(false);
    expect(overview.worker).toMatchObject({ alive: true, kekConfigured: true, deliveryEnabled: false });

    const id = await sendTenantWebhookTest(db, t!.id, ep.id);
    await new Promise((r) => setTimeout(r, 600));
    expect(hits('/paused')).toHaveLength(0);
    const [d] = await db.select().from(webhookDelivery).where(eq(webhookDelivery.id, id!));
    expect(d).toMatchObject({ status: 'pending', attempts: 0 });

    await setWebhookDelivery(db, true, 'teste');
    await worker.refreshControls();
    expect(worker.isPaused).toBe(false);
    await expect.poll(() => hits('/paused').length, { timeout: 5_000 }).toBe(1);
    await db.delete(webhookEndpoint).where(eq(webhookEndpoint.id, ep.id));
  });

  it('retenta com backoff exponencial após 500 e reenvia o mesmo corpo e idempotency key', async () => {
    const id = await newEvent();
    script['/flaky'] = [500, 503];
    const ep = await create({
      tenantSlug: 'portal',
      url: `${base}/flaky`,
      topics: ['status'],
      filters: { events: [id] },
    });
    await db.update(event).set({ status: 'break', statusDetail: 'HT' }).where(eq(event.id, id));
    await expect.poll(() => hits('/flaky').length, { timeout: 10_000 }).toBe(3);
    const attempts = hits('/flaky');
    expect(attempts.map((a) => a.headers['x-galaxie-attempt'])).toEqual(['1', '2', '3']);
    expect(new Set(attempts.map((a) => a.body)).size).toBe(1);
    expect(new Set(attempts.map((a) => a.headers['idempotency-key'])).size).toBe(1);
    // cada tentativa é assinada na hora do envio (t= atual) e é válida
    for (const a of attempts)
      expect(verifyWebhookSignature(ep.secret, a.body, a.headers['x-galaxie-signature'] as string)).toBe(
        true,
      );
    // ~100 ms e ~200 ms (±20%) entre as tentativas
    expect(attempts[1]!.at - attempts[0]!.at).toBeGreaterThanOrEqual(70);
    expect(attempts[2]!.at - attempts[1]!.at).toBeGreaterThanOrEqual(150);
    // o 3º POST chega ao servidor antes de o worker gravar o resultado: espera a gravação
    await expect
      .poll(
        async () =>
          (
            await db.select().from(webhookDelivery).where(eq(webhookDelivery.topic, 'event.status_changed'))
          )[0],
        { timeout: 5_000 },
      )
      .toMatchObject({ status: 'delivered', attempts: 3, responseCode: 200 });
  });

  it('após N falhas vai para a DLQ; replay recoloca na fila e entrega', async () => {
    const id = await newEvent();
    script['/down'] = [500, 500, 500];
    const ep = await create({
      tenantSlug: 'portal',
      url: `${base}/down`,
      topics: ['score'],
      filters: { events: [id] },
    });
    await db
      .update(event)
      .set({ score: { home: 0, away: 1 } })
      .where(eq(event.id, id));
    await expect
      .poll(async () => (await listDeadDeliveries(db, { endpointId: ep.id })).length, { timeout: 10_000 })
      .toBe(1);
    const [dead] = await listDeadDeliveries(db, { endpointId: ep.id });
    expect(dead).toMatchObject({ attempts: 3, responseCode: 500, lastError: 'HTTP 500' });
    expect(hits('/down')).toHaveLength(3);

    expect(await replayDeadDeliveries(db, { endpointId: ep.id })).toBe(1);
    await expect.poll(() => hits('/down').length, { timeout: 5_000 }).toBe(4);
    await expect
      .poll(async () => (await db.select().from(webhookDelivery).where(eq(webhookDelivery.id, dead!.id)))[0])
      .toMatchObject({ status: 'delivered', attempts: 1 });
  });

  it('circuit breaker (#360): falhando há mais de 24 h, o endpoint é desativado; reativar zera a marca', async () => {
    const id = await newEvent();
    // 3 entregas × 3 tentativas (maxAttempts do worker do teste), todas com 500
    script['/breaker'] = Array<number>(9).fill(500);
    const ep = await create({
      tenantSlug: 'portal',
      url: `${base}/breaker`,
      topics: ['score'],
      filters: { events: [id] },
    });
    // a sequência de falhas começou há 25 h (sem nenhuma entrega com sucesso desde então)
    await db
      .update(webhookEndpoint)
      .set({ failingSince: new Date(Date.now() - 25 * 3_600_000) })
      .where(eq(webhookEndpoint.id, ep.id));
    // três mudanças: o breaker só desativa com pelo menos 3 entregas na DLQ desde o início da sequência
    for (const home of [1, 2, 3]) {
      await db
        .update(event)
        .set({ score: { home, away: 2 } })
        .where(eq(event.id, id));
      if (home < 3)
        await expect
          .poll(async () => (await listDeadDeliveries(db, { endpointId: ep.id })).length, { timeout: 10_000 })
          .toBe(home);
      // antes da 3ª entrega morrer, segue ativo
      if (home < 3)
        expect(
          (await db.select().from(webhookEndpoint).where(eq(webhookEndpoint.id, ep.id)))[0]?.active,
        ).toBe(true);
    }
    await expect
      .poll(async () => (await db.select().from(webhookEndpoint).where(eq(webhookEndpoint.id, ep.id)))[0], {
        timeout: 10_000,
      })
      .toMatchObject({ active: false, autoDisabledReason: 'HTTP 500' });
    const [off] = await db.select().from(webhookEndpoint).where(eq(webhookEndpoint.id, ep.id));
    expect(off!.autoDisabledAt).toBeInstanceOf(Date);

    expect(await setWebhookActive(db, ep.id, true)).toBe(true);
    const [on] = await db.select().from(webhookEndpoint).where(eq(webhookEndpoint.id, ep.id));
    expect(on).toMatchObject({
      active: true,
      failingSince: null,
      autoDisabledAt: null,
      autoDisabledReason: null,
    });
  });

  it('circuit breaker: falhas recentes só marcam a sequência (sem desativar), e o sucesso limpa', async () => {
    const id = await newEvent();
    // uma entrega com as 3 tentativas do worker do teste, todas com 500: vai para a DLQ
    script['/breaker-recente'] = [500, 500, 500];
    const ep = await create({
      tenantSlug: 'portal',
      url: `${base}/breaker-recente`,
      topics: ['score'],
      filters: { events: [id] },
    });
    await db
      .update(event)
      .set({ score: { home: 4, away: 0 } })
      .where(eq(event.id, id));
    await expect
      .poll(async () => (await listDeadDeliveries(db, { endpointId: ep.id })).length, { timeout: 10_000 })
      .toBe(1);
    const [mid] = await db.select().from(webhookEndpoint).where(eq(webhookEndpoint.id, ep.id));
    // a sequência começou agora: nada de desativar
    expect(mid!.failingSince).toBeInstanceOf(Date);
    expect(mid).toMatchObject({ active: true, autoDisabledAt: null });

    // o reenvio da DLQ dá 200: fim da sequência
    expect(await replayDeadDeliveries(db, { endpointId: ep.id })).toBe(1);
    await expect.poll(() => hits('/breaker-recente').length, { timeout: 5_000 }).toBe(4);
    await expect
      .poll(
        async () =>
          (await db.select().from(webhookEndpoint).where(eq(webhookEndpoint.id, ep.id)))[0]?.failingSince,
        { timeout: 5_000 },
      )
      .toBeNull();
  });

  it('respeita o contrato do tenant: onde assistir só para os mercados contratados', async () => {
    const id = await newEvent();
    await create({
      tenantSlug: 'portal-ar',
      url: `${base}/ar`,
      topics: ['where_to_watch'],
      filters: { events: [id] },
    });
    const option = (countryCode: string) => ({
      eventId: id,
      countryCode,
      providerName: 'Canal X',
      medium: 'free_tv' as const,
      accessModel: 'free' as const,
      status: 'confirmed' as const,
      confidence: '0.97',
      evidence: [],
      producedBy: 'editorial:teste',
    });
    await db.insert(broadcastOption).values(option('BR'));
    const t0 = Date.now();
    await db.insert(broadcastOption).values(option('AR'));
    await expect.poll(() => hits('/ar').length, { timeout: 5_000 }).toBe(1);
    latencies.where_to_watch = hits('/ar')[0]!.at - t0;
    await new Promise((r) => setTimeout(r, 300));
    expect(hits('/ar')).toHaveLength(1);
    expect(JSON.parse(hits('/ar')[0]!.body)).toMatchObject({
      topic: 'where_to_watch.changed',
      data: { countries: ['AR'] },
    });
  });

  it('módulo tirado pelo acordo (#2001): o webhook não entrega o tópico, como a API e o SSE', async () => {
    const { id: tenantId } = await upsertTenant(db, {
      slug: 'portal-revogado',
      name: 'Revogado',
      plan: 'enterprise',
    });
    await db.insert(tenantOverride).values({
      tenantId,
      kind: 'module_revoke',
      key: 'where_to_watch',
      reason: 'teste #2001',
      grantedBy: 'cli:teste',
      validUntil: new Date(Date.now() + 86_400_000),
    });
    const id = await newEvent();
    await create({
      tenantSlug: 'portal-revogado',
      url: `${base}/revogado`,
      topics: ['where_to_watch'],
      filters: { events: [id] },
    });
    await create({
      tenantSlug: 'portal',
      url: `${base}/controle-2001`,
      topics: ['where_to_watch'],
      filters: { events: [id] },
    });
    await db.insert(broadcastOption).values({
      eventId: id,
      countryCode: 'BR',
      providerName: 'Canal Y',
      medium: 'free_tv',
      accessModel: 'free',
      status: 'confirmed',
      confidence: '0.97',
      evidence: [],
      producedBy: 'editorial:teste',
    });
    // o controle (mesmo lote, tenant com o módulo) recebe; o tenant com o módulo tirado, não
    await expect.poll(() => hits('/controle-2001').length, { timeout: 5_000 }).toBe(1);
    // os dois endpoints estão no mesmo lote: o controle entregue prova que o lote já foi enfileirado
    const revoked = await db
      .select({ id: webhookDelivery.id })
      .from(webhookDelivery)
      .innerJoin(webhookEndpoint, eq(webhookEndpoint.id, webhookDelivery.endpointId))
      .where(eq(webhookEndpoint.url, `${base}/revogado`));
    expect(revoked).toHaveLength(0);
    expect(hits('/revogado')).toHaveLength(0);
  });

  it('evento de engajamento (#1023): só para o tenant dele, com o módulo ligado, sem dado pessoal', async () => {
    const profileId = '0192c7e2-6c1f-7a33-9a51-5b3e0f7c2d10';
    const com = await upsertTenant(db, {
      slug: 'com-chat',
      name: 'Com chat',
      plan: 'enterprise',
      // sem core_data: o webhook sem tópico marcado não recebe mudanças de jogo dos outros testes
      modules: ['live_chat'],
    });
    const sem = await upsertTenant(db, {
      slug: 'sem-engajamento',
      name: 'Sem engajamento',
      plan: 'enterprise',
      modules: ['core_data'],
    });
    await create({ tenantSlug: 'com-chat', url: `${base}/fan-on`, topics: ['fan.profile.deleted'] });
    await create({ tenantSlug: 'sem-engajamento', url: `${base}/fan-off`, topics: ['fan.profile.deleted'] });
    // sem tópico marcado: tópico "em breve" não entra no "todos"
    await create({ tenantSlug: 'com-chat', url: `${base}/fan-all` });

    for (const t of [com, sem])
      await publishWebhookEvent(db, {
        tenantId: t.id,
        topic: 'fan.profile.deleted',
        data: { profile_id: profileId, email: 'torcedor@exemplo.com' },
      });
    await expect.poll(() => hits('/fan-on').length, { timeout: 5_000 }).toBe(1);
    await new Promise((r) => setTimeout(r, 300));
    expect(hits('/fan-off')).toHaveLength(0);
    expect(hits('/fan-all')).toHaveLength(0);
    const hit = hits('/fan-on')[0]!;
    expect(hit.headers['x-galaxie-event']).toBe('fan.profile.deleted');
    const body = JSON.parse(hit.body);
    expect(body).toMatchObject({ topic: 'fan.profile.deleted', data: { profile_id: profileId } });
    expect(hit.body).not.toContain('torcedor@exemplo.com');
    expect(hit.body).not.toContain(com.id);
  });

  it('plano trial não tem webhooks: cadastro recusado', async () => {
    await upsertTenant(db, { slug: 'em-trial', name: 'Trial', plan: 'trial' });
    await expect(create({ tenantSlug: 'em-trial', url: `${base}/trial` })).rejects.toThrow(
      /não inclui webhooks/,
    );
  });

  it('webhook desativado não recebe; URL insegura é recusada no cadastro', async () => {
    const id = await newEvent();
    const ep = await create({
      tenantSlug: 'portal',
      url: `${base}/off`,
      filters: { events: [id] },
    });
    expect(await setWebhookActive(db, ep.id, false)).toBe(true);
    await db
      .update(event)
      .set({ score: { home: 2, away: 2 } })
      .where(eq(event.id, id));
    // O worker roda em segundo plano: uma rodada entre o cadastro (ativo) e a desativação pode enfileirar a
    // entrega do evento recém-criado. O que importa é que nada seja enviado: a linha, se existir, vira `dead`.
    // tick() devolve o ciclo em andamento quando há um; idle() espera também o ciclo coalescido, que já vê a
    // mudança acima — sem isso a fila "vazia" podia ser só a mudança ainda não enfileirada.
    await worker.tick();
    await worker.idle();
    const deliveries = () => db.select().from(webhookDelivery).where(eq(webhookDelivery.endpointId, ep.id));
    expect((await deliveries()).filter((d) => d.status === 'pending')).toHaveLength(0);
    expect(hits('/off')).toHaveLength(0);
    for (const d of await deliveries()) {
      expect(d).toMatchObject({ status: 'dead', lastError: 'endpoint_disabled: the endpoint is disabled' });
    }

    await expect(create({ tenantSlug: 'portal', url: 'http://cliente.example/hook' })).rejects.toThrow(
      /https/,
    );
    await expect(create({ tenantSlug: 'nao-existe', url: `${base}/x` })).rejects.toThrow(/Tenant/);
  });

  it('ligar sem passo manual (#360): passada a carência, o worker cifra o legado e passa a recusar texto puro', async () => {
    const legacySecret = generateWebhookSecret();
    const [tenantRow] = await db.select({ id: tenant.id }).from(tenant).where(eq(tenant.slug, 'portal'));
    const [legacy] = await db
      .insert(webhookEndpoint)
      .values({
        tenantId: tenantRow!.id,
        url: `${base}/subida`,
        secret: legacySecret,
        topics: [],
        active: false,
      })
      .returning();
    // a mesma KEK, noutra caixa: a recusa ligada aqui não vaza para o worker de fundo dos outros testes
    const box = new WebhookSecretBox([kek]);
    const fresh = new WebhookWorker(db, {
      listen: false,
      secrets: box,
      env: {},
      cursorName: 'subida',
      sealDelayMs: 0,
    });
    // a rodada de controles, sem o ciclo de entrega: o worker de fundo segue sendo o único a entregar
    await fresh.refreshControls();
    const [row] = await db.select().from(webhookEndpoint).where(eq(webhookEndpoint.id, legacy!.id));
    expect(row!.secret).toMatch(/^enc:v1:/);
    expect(box.open(row!.secret, legacy!.id)).toBe(legacySecret);
    expect(box.rejectsPlaintext).toBe(true);

    // sem KEK: nada é cifrado e a recusa não liga sozinha
    const none = new WebhookSecretBox([]);
    const noKek = new WebhookWorker(db, {
      listen: false,
      secrets: none,
      env: {},
      cursorName: 'subida-sem-kek',
      sealDelayMs: 0,
    });
    await noKek.refreshControls();
    expect(none.rejectsPlaintext).toBe(false);
    await db.delete(webhookEndpoint).where(eq(webhookEndpoint.id, legacy!.id));
  });

  it('segredo cifrado com a KEK no banco; legado em texto puro segue entregue e é migrado (auditoria API-9)', async () => {
    const id = await newEvent();
    const ep = await create({
      tenantSlug: 'portal',
      url: `${base}/sealed`,
      topics: ['score'],
      filters: { events: [id] },
    });
    const [stored] = await db.select().from(webhookEndpoint).where(eq(webhookEndpoint.id, ep.id));
    expect(stored!.secret).toMatch(/^enc:v1:/);
    expect(stored!.secret).not.toContain(ep.secret.slice(6));

    // linha gravada antes da cifra: segredo em texto puro
    const legacySecret = generateWebhookSecret();
    const [tenantRow] = await db.select({ id: tenant.id }).from(tenant).where(eq(tenant.slug, 'portal'));
    const [legacy] = await db
      .insert(webhookEndpoint)
      .values({
        tenantId: tenantRow!.id,
        url: `${base}/legacy`,
        secret: legacySecret,
        topics: ['event.score_changed'],
        filters: { events: [id] },
      })
      .returning();

    await db
      .update(event)
      .set({ score: { home: 3, away: 0 } })
      .where(eq(event.id, id));
    await expect.poll(() => hits('/sealed').length + hits('/legacy').length, { timeout: 5_000 }).toBe(2);
    const sig = (h: Received) => h.headers['x-galaxie-signature'] as string;
    expect(verifyWebhookSignature(ep.secret, hits('/sealed')[0]!.body, sig(hits('/sealed')[0]!))).toBe(true);
    expect(verifyWebhookSignature(legacySecret, hits('/legacy')[0]!.body, sig(hits('/legacy')[0]!))).toBe(
      true,
    );

    // migração: cifra o legado (idempotente) e a entrega continua com o mesmo segredo
    expect(await sealWebhookSecrets(db, secrets)).toMatchObject({ sealed: 1, failed: [] });
    expect((await sealWebhookSecrets(db, secrets)).sealed).toBe(0);
    const [migrated] = await db.select().from(webhookEndpoint).where(eq(webhookEndpoint.id, legacy!.id));
    expect(migrated!.secret).toMatch(/^enc:v1:/);
    expect(secrets.open(migrated!.secret, legacy!.id)).toBe(legacySecret);
    await db
      .update(event)
      .set({ score: { home: 3, away: 1 } })
      .where(eq(event.id, id));
    await expect.poll(() => hits('/legacy').length, { timeout: 5_000 }).toBe(2);
    expect(verifyWebhookSignature(legacySecret, hits('/legacy')[1]!.body, sig(hits('/legacy')[1]!))).toBe(
      true,
    );
  });

  it('segredo cifrado com uma KEK que o worker não tem: nada é enviado, a entrega falha com erro explícito', async () => {
    const id = await newEvent();
    const other = new WebhookSecretBox([randomBytes(32).toString('base64')]);
    const ep = await createWebhookEndpoint(
      db,
      { tenantSlug: 'portal', url: `${base}/wrong-kek`, topics: ['score'], filters: { events: [id] } },
      other,
    );
    await db
      .update(event)
      .set({ score: { home: 4, away: 0 } })
      .where(eq(event.id, id));
    await expect
      .poll(async () => (await listDeadDeliveries(db, { endpointId: ep.id })).length, { timeout: 10_000 })
      .toBe(1);
    const [dead] = await listDeadDeliveries(db, { endpointId: ep.id });
    expect(dead!.lastError).toMatch(/^WebhookSecretError: secret_unavailable: /);
    expect(hits('/wrong-kek')).toHaveLength(0);
    // seal-secrets: a linha que não abre é reportada, sem abortar a migração das demais
    const legacySecret = generateWebhookSecret();
    const [tenantRow] = await db.select({ id: tenant.id }).from(tenant).where(eq(tenant.slug, 'portal'));
    const [legacy] = await db
      .insert(webhookEndpoint)
      .values({
        tenantId: tenantRow!.id,
        url: `${base}/legacy-2`,
        secret: legacySecret,
        topics: ['event.score_changed'],
        active: false,
      })
      .returning();
    const report = await sealWebhookSecrets(db, secrets);
    expect(report.failed.map((f) => f.id)).toEqual([ep.id]);
    expect(report.sealed).toBe(1);
    const [migrated] = await db.select().from(webhookEndpoint).where(eq(webhookEndpoint.id, legacy!.id));
    expect(secrets.open(migrated!.secret, legacy!.id)).toBe(legacySecret);
    // sem KEK nenhuma, o cadastro é recusado (nunca grava texto puro)
    await expect(
      createWebhookEndpoint(db, { tenantSlug: 'portal', url: `${base}/x` }, new WebhookSecretBox([])),
    ).rejects.toThrow(/WEBHOOK_SIGNING_SECRET/);
  });

  it('tenant suspenso: entregas já enfileiradas não são enviadas (auditoria API-15)', async () => {
    const id = await newEvent();
    const { id: tenantId } = await upsertTenant(db, {
      slug: 'portal-susp',
      name: 'Suspenso',
      plan: 'enterprise',
    });
    const ep = await create({
      tenantSlug: 'portal-susp',
      url: `${base}/susp`,
      topics: ['score'],
      filters: { events: [id] },
    });
    await db.update(tenant).set({ status: 'suspended', state: 'suspended' }).where(eq(tenant.id, tenantId));
    // entrega que já estava na fila (ou em retentativa) quando o tenant foi suspenso
    const [row] = await db
      .insert(webhookDelivery)
      .values({ endpointId: ep.id, changeId: 1, topic: 'event.score_changed', payload: { id: '1' } })
      .returning();
    await expect
      .poll(async () => (await db.select().from(webhookDelivery).where(eq(webhookDelivery.id, row!.id)))[0], {
        timeout: 5_000,
      })
      .toMatchObject({ status: 'dead', lastError: 'tenant_suspended: the account is suspended' });
    expect(hits('/susp')).toHaveLength(0);
  });

  it('tenant em trial (estado, F3): entregas enfileiradas vão para a DLQ sem envio, mesmo com plano pago', async () => {
    const id = await newEvent();
    const { id: tenantId } = await upsertTenant(db, {
      slug: 'portal-trial',
      name: 'Em trial',
      plan: 'enterprise',
    });
    const ep = await create({
      tenantSlug: 'portal-trial',
      url: `${base}/trial-state`,
      topics: ['score'],
      filters: { events: [id] },
    });
    await db.update(tenant).set({ state: 'trial' }).where(eq(tenant.id, tenantId));
    const [row] = await db
      .insert(webhookDelivery)
      .values({ endpointId: ep.id, changeId: 1, topic: 'event.score_changed', payload: { id: '1' } })
      .returning();
    await expect
      .poll(async () => (await db.select().from(webhookDelivery).where(eq(webhookDelivery.id, row!.id)))[0], {
        timeout: 5_000,
      })
      .toMatchObject({
        status: 'dead',
        lastError: 'tenant_trial: webhooks are not available during the trial',
      });
    expect(hits('/trial-state')).toHaveLength(0);
  });

  it('tenant que passou a trial: entregas pendentes ou em retentativa são descartadas, sem envio', async () => {
    const id = await newEvent();
    const { id: tenantId } = await upsertTenant(db, {
      slug: 'portal-rebaixado',
      name: 'Rebaixado',
      plan: 'enterprise',
    });
    const ep = await create({
      tenantSlug: 'portal-rebaixado',
      url: `${base}/rebaixado`,
      topics: ['score'],
      filters: { events: [id] },
    });
    await db.update(tenant).set({ plan: 'trial' }).where(eq(tenant.id, tenantId));
    // entregas que já estavam na fila quando o plano mudou: uma nova e uma em retentativa
    const rows = await db
      .insert(webhookDelivery)
      .values([
        { endpointId: ep.id, changeId: 1, topic: 'event.score_changed', payload: { id: '1' } },
        { endpointId: ep.id, changeId: 2, topic: 'event.score_changed', payload: { id: '2' }, attempts: 2 },
      ])
      .returning();
    for (const row of rows)
      await expect
        .poll(
          async () => (await db.select().from(webhookDelivery).where(eq(webhookDelivery.id, row.id)))[0],
          {
            timeout: 5_000,
          },
        )
        .toMatchObject({
          status: 'dead',
          lastError: 'plan_without_webhooks: the plan does not include webhooks',
        });
    expect(hits('/rebaixado')).toHaveLength(0);
  });

  it('módulo tirado depois do enfileiramento (#2016): a entrega pendente vai para a DLQ, sem envio', async () => {
    const id = await newEvent();
    const { id: tenantId } = await upsertTenant(db, {
      slug: 'portal-perdeu-modulo',
      name: 'Perdeu módulo',
      plan: 'enterprise',
    });
    // o acordo tira o módulo antes de o endpoint existir: o worker guarda os direitos por 5 s e, se os lesse entre as
    // duas gravações, entregaria com os antigos. A entrega entra direto na fila, como se enfileirada antes disso
    await db.insert(tenantOverride).values({
      tenantId,
      kind: 'module_revoke',
      key: 'where_to_watch',
      reason: 'teste #2016',
      grantedBy: 'cli:teste',
      validUntil: new Date(Date.now() + 86_400_000),
    });
    const ep = await create({
      tenantSlug: 'portal-perdeu-modulo',
      url: `${base}/perdeu-modulo`,
      topics: ['where_to_watch'],
      filters: { events: [id] },
    });
    const [row] = await db
      .insert(webhookDelivery)
      .values({
        endpointId: ep.id,
        changeId: 3,
        topic: 'where_to_watch.changed',
        payload: { id: '3' },
        attempts: 1,
      })
      .returning();
    await expect
      .poll(async () => (await db.select().from(webhookDelivery).where(eq(webhookDelivery.id, row!.id)))[0], {
        timeout: 5_000,
      })
      .toMatchObject({
        status: 'dead',
        lastError: 'module_not_in_plan: the plan no longer includes the module of where_to_watch.changed',
      });
    expect(hits('/perdeu-modulo')).toHaveLength(0);
  });

  it('endpoint cadastrado durante um enfileiramento recebe a mudança commitada depois dele', async () => {
    // Reproduz de forma determinística a corrida que, sob carga, deixava os testes acima com 0 entregas:
    // o cadastro do endpoint e a mudança commitam enquanto um enfileiramento está em andamento, logo antes
    // de ele ler o change feed. O worker de fundo fica parado para não enfileirar no lugar deste.
    await worker.stop();
    try {
      const id = await newEvent();
      let ep: Awaited<ReturnType<typeof createWebhookEndpoint>> | undefined;
      let fired = false;
      const concurrentWriter = async () => {
        if (fired) return;
        fired = true;
        ep = await create({
          tenantSlug: 'portal',
          url: `${base}/race`,
          topics: ['score'],
          filters: { events: [id] },
        });
        await db
          .update(event)
          .set({ score: { home: 3, away: 0 } })
          .where(eq(event.id, id));
      };
      // a consulta ao change feed só executa depois do escritor concorrente (os builders do Drizzle
      // devolvem `this` a cada encadeamento e executam no `then`)
      const deferred = <T extends object>(builder: T): T =>
        new Proxy(builder, {
          get(target, prop) {
            const value = Reflect.get(target, prop, target) as unknown;
            if (prop === 'then')
              return (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) =>
                concurrentWriter().then(() => (value as PromiseLike<unknown>['then']).call(target, ok, fail));
            if (typeof value !== 'function') return value;
            return (...args: unknown[]) => {
              const out = (value as (...a: unknown[]) => unknown).apply(target, args);
              return out === target ? deferred(target) : out;
            };
          },
        });
      const racyDb = new Proxy(db, {
        get(target, prop) {
          if (prop !== 'transaction') return Reflect.get(target, prop, target);
          return (run: (tx: unknown) => Promise<unknown>) =>
            target.transaction((tx) =>
              run(
                new Proxy(tx, {
                  get(t, p) {
                    if (p !== 'select') return Reflect.get(t, p, t);
                    return (...args: Parameters<typeof t.select>) => {
                      const select = t.select(...args);
                      return new Proxy(select, {
                        get(s, q) {
                          if (q !== 'from') return Reflect.get(s, q, s);
                          return (table: Parameters<typeof s.from>[0]) => {
                            const query = s.from(table);
                            return table === changeFeed && !fired ? deferred(query) : query;
                          };
                        },
                      });
                    };
                  },
                }),
              ),
            );
        },
      }) as Database;
      const racer = new WebhookWorker(racyDb, { cursorName: 'race', listen: false, secrets });
      fired = true; // 1ª rodada só cria o cursor no fim do feed
      await racer.enqueue();
      fired = false;

      expect(await racer.enqueue()).toBe(1);
      expect(fired).toBe(true);
      expect(
        await db.select().from(webhookDelivery).where(eq(webhookDelivery.endpointId, ep!.id)),
      ).toMatchObject([{ status: 'pending', topic: 'event.score_changed' }]);
    } finally {
      await worker.start();
    }
    await expect.poll(() => hits('/race').length, { timeout: 5_000 }).toBe(1);
  });
});
