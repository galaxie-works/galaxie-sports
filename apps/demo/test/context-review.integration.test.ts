import { randomBytes } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql as drizzleSql } from 'drizzle-orm';
import {
  closeDb,
  createDb,
  lockEventContext,
  readEventContext,
  runMigrations,
  type Database,
} from '@galaxie/db';
import { decideEventContextReview, EventContextReviewError } from '@galaxie/db/event-context-review';

/*
 * Ajustes → Revisão → Textos de contexto (#2641) contra um Postgres descartável com as migrations reais: a fila separa
 * o que dá para publicar do que ficou velho, aprovar publica a versão nova (e avisa o change feed) e descartar mantém o
 * texto no ar. Nomes genéricos.
 */

const adminUrl = process.env.DATABASE_URL;
if (!adminUrl) throw new Error('DATABASE_URL é obrigatória para os testes de integração.');
const dbName = `galaxie_test_${randomBytes(4).toString('hex')}`;
const testUrl = (() => {
  const u = new URL(adminUrl);
  u.pathname = `/${dbName}`;
  return u.toString();
})();

let server: typeof import('../src/lib/context-review/server');
let db: Database;
let sql: Client;
let eventId: string;

const FITS = { tv: true, mobile: true, web: true };

/** Texto automático no ar e o rascunho reprovado, com o hash dos fatos de cada um. */
async function seed(locale: string, servedHash: string, draftHash: string, measured = true) {
  await sql.query(
    `insert into enrich.event_context (event_id, locale, kind, content, sources, model, confidence, review_status, created_at)
     values ($1, $2, 'scenario', $3, '[{"kind":"core","ref":"x"}]', 'template:x', 1, 'auto', now() - interval '1 hour')`,
    [
      eventId,
      locale,
      JSON.stringify({
        text: 'Texto automático.',
        sentences: ['Texto automático.'],
        origin: 'fallback',
        fallbackReason: 'rejected',
        factsHash: servedHash,
        generatedAt: '2026-12-20T10:00:00.000Z',
        fits: FITS,
        data: { stakes: 1 },
      }),
    ],
  );
  const sentences = ['O São Exemplo vence por 3.', 'Vale vaga.'];
  const { rows } = await sql.query<{ id: string; updated_at: Date }>(
    `insert into enrich.event_context_review (event_id, locale, kind, sentences, attempts, model, facts_hash)
     values ($1, $2, 'scenario', $3, $4, 'modelo-x', $5) returning id::text, updated_at`,
    [
      eventId,
      locale,
      JSON.stringify(sentences),
      JSON.stringify([
        { attempt: 1, sentences: ['Antes.'], violations: [{ kind: 'too_long', value: 'x' }] },
        {
          attempt: 2,
          sentences,
          violations: [
            { kind: 'unknown_number', value: '3' },
            { kind: 'unknown_number', value: '3' },
          ],
          ...(measured ? { text: sentences.join(' '), fits: { ...FITS, tv: false } } : {}),
        },
      ]),
      draftHash,
    ],
  );
  return { id: rows[0]!.id, seenAt: rows[0]!.updated_at.toISOString() };
}

const served = async (locale: string) =>
  (await readEventContext(db, eventId, { kinds: ['scenario'], locales: [locale] }))[0]!;
const decide = (r: { id: string; seenAt: string }, decision: 'approve' | 'discard') =>
  decideEventContextReview(db, { ...r, decision, decidedBy: 'admin@exemplo.test' });
const codeOf = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: unknown) => (e instanceof EventContextReviewError ? e.code : String(e)),
  );

beforeAll(async () => {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`create database ${dbName}`);
  await admin.end();
  await runMigrations(testUrl);
  sql = new Client({ connectionString: testUrl });
  await sql.connect();
  await sql.query(`insert into core.sport (slug, name) values ('football', '{"pt-BR":"Futebol"}')`);
  const comp = await sql.query<{ id: string }>(
    `insert into core.competition (sport, slug, name, type)
     values ('football', 'liga-exemplo', 'Liga Exemplo', 'league') returning id::text`,
  );
  const event = await sql.query<{ id: string }>(
    `insert into core.event (sport, competition_id, starts_at, ends_at_expected, status)
     values ('football', $1, now() + interval '1 day', now() + interval '26 hours', 'scheduled') returning id::text`,
    [comp.rows[0]!.id],
  );
  eventId = event.rows[0]!.id;
  db = createDb(testUrl, { max: 2 });
  process.env.DEMO_DATABASE_URL = testUrl;
  server = await import('../src/lib/context-review/server');
});

afterAll(async () => {
  await sql.end();
  await closeDb(db);
  const { pool } = await import('../src/lib/auth/db');
  await pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`drop database if exists ${dbName} with (force)`);
  await admin.end();
});

describe('textos de contexto reprovados', () => {
  it('a fila traz o rascunho, o texto no ar e o que o validador apontou; o desatualizado fica à parte', async () => {
    const fresh = await seed('pt-BR', 'h1', 'h1');
    const old = await seed('es-AR', 'h2', 'h1');
    const rows = await server.listContextReviews('pending');
    expect(rows.map((r) => r.id)).toEqual([fresh.id]);
    expect(rows[0]).toMatchObject({
      locale: 'pt-BR',
      kind: 'scenario',
      current: 'Texto automático.',
      draft: 'O São Exemplo vence por 3. Vale vaga.',
      violations: [{ kind: 'unknown_number', value: '3' }],
      event: { id: eventId, competition: 'Liga Exemplo' },
    });
    expect((await server.listContextReviews('outdated')).map((r) => r.id)).toEqual([old.id]);
    expect(await server.countContextReviews()).toBe(1);

    // o que ficou velho não pode ir ao ar, só sair da lista
    expect(await codeOf(decide(old, 'approve'))).toBe('outdated');
    expect((await served('es-AR')).content.text).toBe('Texto automático.');
    await decide(old, 'discard');
    expect(await server.listContextReviews('outdated')).toEqual([]);
  });

  it('aprovar publica o rascunho como revisado, com os fatos do texto no ar, e avisa o change feed', async () => {
    const [row] = await server.listContextReviews('pending');
    const before = await sql.query<{ id: string }>(
      `select coalesce(max(id), 0)::text as id from ops.change_feed`,
    );
    expect(await decide({ id: row!.id, seenAt: row!.updatedAt }, 'approve')).toEqual({ eventId });
    const now = await served('pt-BR');
    expect(now).toMatchObject({ reviewStatus: 'reviewed', model: 'modelo-x', confidence: 0.8 });
    expect(now.content).toMatchObject({
      text: 'O São Exemplo vence por 3. Vale vaga.',
      origin: 'llm',
      factsHash: 'h1',
      data: { stakes: 1 },
      reviewId: row!.id,
      fits: { tv: false, mobile: true, web: true },
    });
    expect(now.content).not.toHaveProperty('fallbackReason');
    const feed = await sql.query<{ topic: string; entity_id: string; payload: { tags: string[] } }>(
      `select topic, entity_id, payload from ops.change_feed where id > $1`,
      [before.rows[0]!.id],
    );
    expect(feed.rows).toHaveLength(1);
    expect(feed.rows[0]).toMatchObject({ topic: 'event.context_published', entity_id: eventId });
    expect(feed.rows[0]!.payload.tags).toEqual(
      expect.arrayContaining([`event_context:${eventId}`, `event:${eventId}`]),
    );
    expect(await server.countContextReviews()).toBe(0);
    expect((await server.listContextReviews('decided'))[0]).toMatchObject({
      status: 'approved',
      decidedBy: 'admin@exemplo.test',
    });
    expect(await codeOf(decide({ id: row!.id, seenAt: row!.updatedAt }, 'discard'))).toBe('decided');
  });

  it('descartar mantém o texto no ar; rascunho trocado depois da leitura não é decidido às cegas', async () => {
    const r = await seed('en', 'h1', 'h1', false);
    expect(await codeOf(decide({ ...r, seenAt: '2026-12-01T00:00:00.000Z' }, 'approve'))).toBe('changed');
    await decide(r, 'discard');
    expect(await served('en')).toMatchObject({
      reviewStatus: 'auto',
      content: { text: 'Texto automático.' },
    });
    expect(await codeOf(decide({ id: eventId, seenAt: r.seenAt }, 'approve'))).toBe('not_found');
  });

  it('texto da IA já aceito com os mesmos fatos não é trocado pelo rascunho reprovado', async () => {
    const r = await seed('es-CL', 'h1', 'h1');
    await sql.query(
      `insert into enrich.event_context (event_id, locale, kind, content, sources, model, confidence, review_status)
       values ($1, 'es-CL', 'scenario', $2, '[]', 'modelo-x', 0.9, 'auto')`,
      [eventId, JSON.stringify({ text: 'Aceito.', sentences: ['Aceito.'], origin: 'llm', factsHash: 'h1' })],
    );
    expect(await codeOf(decide(r, 'approve'))).toBe('outdated');
    expect((await server.listContextReviews('outdated')).map((x) => x.id)).toContain(r.id);
  });

  it('aprovação espera a geração em andamento e não passa por cima do texto novo', async () => {
    const r = await seed('es-CO', 'h1', 'h1');
    let approval: Promise<string> | undefined;
    await db.transaction(async (tx) => {
      await lockEventContext(tx, eventId);
      approval = codeOf(decide(r, 'approve'));
      // a aprovação já está parada na trava quando a geração grava. O prazo padrão do poll (1 s) não basta no CI
      // carregado: antes da trava a aprovação ainda abre conexão e lê a pendência
      await expect
        .poll(
          async () =>
            (
              await sql.query(
                `select 1 from pg_locks where locktype = 'advisory' and not granted
                   and database = (select oid from pg_database where datname = current_database())`,
              )
            ).rowCount,
          { timeout: 15_000, interval: 50 },
        )
        .toBe(1);
      await tx.execute(drizzleSql`
        insert into enrich.event_context (event_id, locale, kind, content, sources, model, confidence, review_status)
        values (${eventId}, 'es-CO', 'scenario', '{"text":"Fatos novos.","origin":"llm","factsHash":"h9"}', '[]', 'm', 0.9, 'auto')`);
    });
    expect(await approval).toBe('outdated');
    expect((await served('es-CO')).content.text).toBe('Fatos novos.');
  });

  it('pendência antiga, sem a medida gravada, não promete caber em nenhuma superfície', async () => {
    await decide(await seed('es-MX', 'h1', 'h1', false), 'approve');
    expect((await served('es-MX')).content).toMatchObject({
      text: 'O São Exemplo vence por 3. Vale vaga.',
      fits: { tv: false, mobile: false, web: false },
    });
  });

  it('cenário de jogo que já começou fica desatualizado', async () => {
    const r = await seed('es-PE', 'h1', 'h1');
    expect((await server.listContextReviews('pending')).map((x) => x.id)).toEqual([r.id]);
    await sql.query(
      `update core.event set status = 'live', starts_at = now() - interval '5 min' where id = $1`,
      [eventId],
    );
    expect(await server.listContextReviews('pending')).toEqual([]);
    expect(await codeOf(decide(r, 'approve'))).toBe('outdated');
  });

  it.each([
    ['futebol', 'pt-PT', { final_score: { home: 2, away: 1 } }],
    ['ligas', 'en-GB', { facts: { result: { home: 2, away: 1, periods: [] } } }],
  ])('resumo só vale com o jogo encerrado e o mesmo placar: %s', async (_, locale, data) => {
    const r = await seed(locale, 'h1', 'h1');
    await sql.query(`update enrich.event_context_review set kind = 'recap' where id = $1`, [r.id]);
    await sql.query(
      `update enrich.event_context set kind = 'recap', content = jsonb_set(content, '{data}', $3::jsonb)
        where event_id = $1 and locale = $2`,
      [eventId, locale, JSON.stringify(data)],
    );
    const game = (status: string, home: number) =>
      sql.query(`update core.event set status = $2::core.event_status, score = $3 where id = $1`, [
        eventId,
        status,
        JSON.stringify({ home, away: 1 }),
      ]);
    const pending = async () => (await server.listContextReviews('pending')).some((x) => x.id === r.id);
    await game('finished', 2);
    expect(await pending()).toBe(true);
    await game('live', 2);
    expect(await pending()).toBe(false);
    await game('finished', 3);
    expect(await pending()).toBe(false);
    expect(await codeOf(decide(r, 'approve'))).toBe('outdated');
  });
});
