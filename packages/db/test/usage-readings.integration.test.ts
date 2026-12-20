import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  claimTenantNotification,
  closeDb,
  createDb,
  hasOrganizationNotification,
  organizationUsageReadings,
  runMigrations,
  type Database,
} from '../src/index.js';

/* A capacidade é da organização (#1965): o uso do mês de todas as marcas dela, e o aviso que sai uma vez só. */

const adminUrl = process.env.DATABASE_URL;
if (!adminUrl) throw new Error('DATABASE_URL é obrigatória para os testes de integração (pnpm infra:up).');

const dbName = `galaxie_test_${randomBytes(4).toString('hex')}`;
const testUrl = (() => {
  const u = new URL(adminUrl);
  u.pathname = `/${dbName}`;
  return u.toString();
})();

let admin: postgres.Sql;
let db: Database;

const id = async (q: ReturnType<typeof sql>) => (await db.execute<{ id: string }>(q))[0]!.id;
const org = (slug: string) =>
  id(sql`insert into billing.organization (slug, name, country, currency, billing_entity, created_by)
         values (${slug}, ${slug}, 'BR', 'brl', 'ltda', 'teste') returning id`);
const brand = (slug: string, organizationId: string | null) =>
  id(sql`insert into api.tenant (slug, name, plan, modules, organization_id)
         values (${slug}, ${slug}, 'enterprise', '{core_data}', ${organizationId}) returning id`);
const views = (tenantId: string, month: string, value: number) =>
  db.execute(sql`insert into api.module_usage_monthly (tenant_id, month, module, metric, value)
                 values (${tenantId}, ${month}, 'core_data', 'widget_views', ${value})`);

beforeAll(async () => {
  admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  await runMigrations(testUrl);
  db = createDb(testUrl, { max: 2 });
}, 60_000);

afterAll(async () => {
  if (db) await closeDb(db);
  await admin.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await admin.end();
});

describe('uso do mês por organização (#1965)', () => {
  it('traz as marcas da mesma organização, só no mês pedido; a marca sem organização, só o dela', async () => {
    const [o1, o2] = [await org('org-um'), await org('org-dois')];
    const [a, b] = [await brand('marca-a', o1), await brand('marca-b', o1)];
    const other = await brand('marca-c', o2);
    const [legacy, legacy2] = [await brand('legado-um', null), await brand('legado-dois', null)];
    for (const [t, v] of [
      [a, 10],
      [b, 20],
      [other, 40],
      [legacy, 80],
      [legacy2, 160],
    ] as const)
      await views(t, '2026-12-01', v);
    await views(b, '2026-11-01', 999);

    const read = async (t: string) =>
      (await organizationUsageReadings(db, t, '2026-12'))
        .map((r) => [r.tenantId, r.value] as const)
        .sort((x, y) => x[1] - y[1]);
    expect(await read(a)).toEqual([
      [a, 10],
      [b, 20],
    ]);
    expect(await read(b)).toEqual(await read(a));
    expect(await read(other)).toEqual([[other, 40]]);
    expect(await read(legacy)).toEqual([[legacy, 80]]);

    const key = { kind: 'usage_warn' as const, ref: '2026-12:capacity.viewsPerMonth' };
    expect(await hasOrganizationNotification(db, { organizationId: o1, ...key })).toBe(false);
    expect(await claimTenantNotification(db, { tenantId: a, ...key })).not.toBeNull();
    expect(await hasOrganizationNotification(db, { organizationId: o1, ...key })).toBe(true);
    expect(await hasOrganizationNotification(db, { organizationId: o2, ...key })).toBe(false);
  });
});
