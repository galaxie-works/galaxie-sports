import { randomBytes } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '@galaxie/db';

/*
 * Versões fixas do embed.js (#2185) contra um Postgres descartável: a gravação idempotente, o limite de versões
 * guardadas (a atual nunca sai) e a rota /embed/v/<versão>/embed.js servindo a atual, uma anterior e 404.
 */

// fora de uma requisição do Next, connection() lança: aqui a rota é chamada direto
vi.mock('next/server', async (orig) => ({
  ...(await orig<typeof import('next/server')>()),
  connection: async () => {},
}));

const adminUrl = process.env.DATABASE_URL;
if (!adminUrl) throw new Error('DATABASE_URL é obrigatória para os testes de integração.');
const dbName = `galaxie_test_${randomBytes(4).toString('hex')}`;
const testUrl = (() => {
  const u = new URL(adminUrl);
  u.pathname = `/${dbName}`;
  return u.toString();
})();

let sql: Client;
let versions: typeof import('../src/lib/embed/versions');
let store: typeof import('../src/lib/builder/store');
let route: typeof import('../src/app/embed/v/[version]/embed.js/route');

beforeAll(async () => {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`create database ${dbName}`);
  await admin.end();
  await runMigrations(testUrl);
  sql = new Client({ connectionString: testUrl });
  await sql.connect();
  process.env.DEMO_DATABASE_URL = testUrl;
  versions = await import('../src/lib/embed/versions');
  store = await import('../src/lib/builder/store');
  route = await import('../src/app/embed/v/[version]/embed.js/route');
}, 120_000);

afterAll(async () => {
  await sql?.end();
  await globalThis.__galaxieBuilderDb?.$client.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`drop database if exists ${dbName} with (force)`);
  await admin.end();
});

const release = (n: number) => ({
  version: n.toString(16).padStart(12, '0'),
  script: `/* versão ${n} */`,
  integrity: `sha384-teste${n}`,
});

const stored = async () =>
  (
    await sql.query<{ version: string }>('select version from ops.embed_script_version order by version')
  ).rows.map((r) => r.version);

const get = (version: string) =>
  route.GET(new Request(`http://localhost/embed/v/${version}/embed.js`), {
    params: Promise.resolve({ version }),
  } as never);

describe('versões fixas do embed.js', () => {
  it('grava a versão uma vez só e guarda no máximo N, sem descartar a atual', async () => {
    const db = store.builderDb();
    for (let n = 1; n <= 4; n++) {
      await versions.publishRelease(db, release(n), 3);
      await versions.publishRelease(db, release(n), 3);
      // published_at distinto, para a ordem não depender do relógio
      await sql.query(
        `update ops.embed_script_version set published_at = now() - make_interval(mins => $1) where version = $2`,
        [10 - n, release(n).version],
      );
    }
    expect(await stored()).toEqual([2, 3, 4].map((n) => release(n).version));
    // republicar uma versão velha (volta de versão) não a apaga, mesmo fora das N mais novas
    await sql.query(
      `update ops.embed_script_version set published_at = now() - interval '1 day' where version = $1`,
      [release(2).version],
    );
    await versions.publishRelease(db, release(2), 1);
    expect(await stored()).toEqual([release(2).version, release(4).version].sort());
  });

  it('a rota serve uma versão guardada com cache imutável e responde 404 às que não existem', async () => {
    const ok = await get(release(4).version);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toContain('immutable');
    expect(ok.headers.get('x-galaxie-embed-integrity')).toBe('sha384-teste4');
    expect(await ok.text()).toBe('/* versão 4 */');
    expect((await get(release(3).version)).status).toBe(404);
    expect((await get('../../etc')).status).toBe(404);
  });

  it('a versão atual sai da memória e fica gravada para quando o app trocar de versão', async () => {
    const { EMBED_VERSION } = await import('@galaxie/widgets/embed-script');
    const res = await get(EMBED_VERSION);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('galaxie-widget');
    await versions.ensurePublished(store.builderDb, {
      version: EMBED_VERSION,
      script: 'x',
      integrity: 'sha384-x',
    });
    expect(await stored()).toContain(EMBED_VERSION);
  });
});
