import { LlmError } from '@galaxie/llm';
import { COSMOS_LIMIT_DEFAULTS } from '@galaxie/runtime-config';
import { randomBytes } from 'node:crypto';
import { ledger, reservation, staffUsage, tenant, type Database } from '@galaxie/db';
import type { CompletionClient, CompletionRequest } from '@galaxie/llm';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  addEntry,
  ensureWallet,
  getWallet,
  parseModelJson,
  runCosmosTask,
  TASK_RESERVATION_TTL_SECONDS,
  TaskRoundsExceededError,
  taskReservationTtlSeconds,
  upsertFunctionDef,
  type CosmosSettings,
  type TaskInput,
} from '../src/index.js';

import { createTempDb, type TempDb } from './test-db.js';

let temp: TempDb;
let db: Database;
// preço de teste, não o da tabela da Galaxie
const settings: CosmosSettings = { dailyUsdCeiling: null, creditUsd: 0.0001 };
const FN = 'widget.test';
const env = { COSMOS_ANTHROPIC_API_KEY: 'k' };

beforeAll(async () => {
  temp = await createTempDb();
  db = temp.db;
  await upsertFunctionDef(db, { name: FN, minCredits: 5, permission: 'settings.manage' });
});

afterAll(async () => {
  await temp?.close();
});

async function newTenant(credits = 1000): Promise<string> {
  const slug = `t-${randomBytes(4).toString('hex')}`;
  const [row] = await db
    .insert(tenant)
    .values({ slug, name: slug, plan: 'enterprise', modules: ['core_data', 'cosmos_ai'] })
    .returning({ id: tenant.id });
  await ensureWallet(db, row!.id);
  if (credits > 0)
    await addEntry(db, {
      tenantId: row!.id,
      kind: 'purchase',
      credits,
      idempotencyKey: `k-${randomBytes(6).toString('hex')}`,
    });
  return row!.id;
}

/** Provedor simulado: devolve o texto com uso fixo, ou falha. */
function fakeClient(text: string | Error, seen: CompletionRequest[] = []): CompletionClient {
  return {
    provider: 'fake',
    async complete(req) {
      seen.push(req);
      if (text instanceof Error) throw text;
      return {
        text,
        usage: { inputTokens: 1200, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 300 },
        final: true,
        finishReason: 'stop',
        provider: 'fake',
        model: req.model,
      };
    },
    stream() {
      throw new Error('não usado');
    },
  };
}

const input = (t: string, over: Partial<TaskInput<string[]>> = {}): TaskInput<string[]> => ({
  tenantId: t,
  userId: 'u1',
  functionName: FN,
  scope: 'builder',
  system: 'sistema',
  message: 'pedido do cliente',
  maxOutputTokens: 400,
  metadata: { mode: 'widget' },
  evaluate: async (text) => {
    const list = (parseModelJson(text)?.widgets as string[] | undefined) ?? [];
    return { usable: list.length > 0, value: list };
  },
  ...over,
});

const usage = (t: string) =>
  db
    .select()
    .from(ledger)
    .where(and(eq(ledger.tenantId, t), eq(ledger.kind, 'usage')));

describe('tarefa de uma chamada da Cosmos (#1005)', () => {
  it('resposta usável: cobra pelo uso, nunca abaixo do mínimo da função, e o extrato não leva o texto', async () => {
    const t = await newTenant();
    const seen: CompletionRequest[] = [];
    const r = await runCosmosTask(db, input(t), {
      client: fakeClient('```json\n{"widgets":["standings"]}\n```', seen),
      env,
      settings,
    });
    expect(r).toMatchObject({ ok: true, value: ['standings'] });
    expect(r.ok && r.charged).toBeGreaterThanOrEqual(5);
    expect(seen[0]).toMatchObject({ json: true, system: 'sistema', maxOutputTokens: 400 });
    const [u] = await usage(t);
    expect(u!.metadata).toMatchObject({ kind: FN, usable: true, mode: 'widget' });
    expect(JSON.stringify(u!.metadata)).not.toContain('pedido do cliente');
    const w = await getWallet(db, t);
    expect(w!.reserved).toBe(0);
  });

  it('resposta que não serve: o custo vai para o extrato sem débito', async () => {
    const t = await newTenant();
    const before = (await getWallet(db, t))!.available;
    const r = await runCosmosTask(db, input(t), { client: fakeClient('{"widgets":[]}'), env, settings });
    expect(r).toEqual({ ok: false, error: 'unreadable' });
    const w = await getWallet(db, t);
    expect(w!.available).toBe(before);
    expect(w!.reserved).toBe(0);
    expect((await usage(t))[0]!.metadata).toMatchObject({ usable: false });
  });

  it('falha no provedor: a reserva volta inteira e nada é cobrado', async () => {
    const t = await newTenant();
    const before = (await getWallet(db, t))!.available;
    const r = await runCosmosTask(db, input(t), { client: fakeClient(new Error('caiu')), env, settings });
    expect(r).toEqual({ ok: false, error: 'failed' });
    const w = await getWallet(db, t);
    expect(w).toMatchObject({ available: before, reserved: 0 });
    expect(await usage(t)).toHaveLength(0);
  });

  it('tempo esgotado: pode ter sido cobrado, então o custo estimado vai para o extrato sem débito (#2066)', async () => {
    const t = await newTenant();
    const before = (await getWallet(db, t))!.available;
    const timeout = Object.assign(new Error('Request timed out.'), { name: 'TimeoutError' });
    const r = await runCosmosTask(db, input(t), { client: fakeClient(timeout), env, settings });
    expect(r).toEqual({ ok: false, error: 'failed' });
    expect(await getWallet(db, t)).toMatchObject({ available: before, reserved: 0 });
    const [row] = await usage(t);
    expect(Number(row!.credits)).toBe(0);
    expect(Number(row!.costUsd)).toBeGreaterThan(0);
    expect(row!.metadata).toMatchObject({ failed: 'timeout', estimatedCost: true });
  });

  it('o nosso relógio cancela a chamada (cancelamento com causa TimeoutError): também entra pelo custo estimado', async () => {
    const t = await newTenant();
    const reason = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    const cancelled = new LlmError('anthropic: chamada cancelada por quem chamou.', 'provider', false, {
      cause: reason,
    });
    const r = await runCosmosTask(db, input(t), { client: fakeClient(cancelled), env, settings });
    expect(r).toEqual({ ok: false, error: 'failed' });
    const [row] = await usage(t);
    expect(Number(row!.costUsd)).toBeGreaterThan(0);
  });

  it('conferência que quebra depois da resposta: o custo vai para o extrato sem débito', async () => {
    const t = await newTenant();
    const before = (await getWallet(db, t))!.available;
    const r = await runCosmosTask(
      db,
      input(t, {
        evaluate: async () => {
          throw new Error('busca caiu');
        },
      }),
      { client: fakeClient('{"widgets":["x"]}'), env, settings },
    );
    expect(r).toEqual({ ok: false, error: 'unreadable' });
    expect(await getWallet(db, t)).toMatchObject({ available: before, reserved: 0 });
    expect((await usage(t))[0]!.metadata).toMatchObject({ usable: false });
  });

  it('sem saldo: nem chama o provedor', async () => {
    const t = await newTenant(0);
    const seen: CompletionRequest[] = [];
    const r = await runCosmosTask(db, input(t), { client: fakeClient('{}', seen), env, settings });
    expect(r).toEqual({ ok: false, error: 'insufficient' });
    expect(seen).toHaveLength(0);
  });

  it('função fora do catálogo ou sem chave do provedor: indisponível', async () => {
    const t = await newTenant();
    expect(await runCosmosTask(db, input(t, { functionName: 'nao.existe' }), { env, settings })).toEqual({
      ok: false,
      error: 'unavailable',
    });
    expect(await runCosmosTask(db, input(t), { env: {}, settings })).toEqual({
      ok: false,
      error: 'unavailable',
    });
  });

  it('limite por pessoa por minuto na função', async () => {
    const t = await newTenant();
    for (let i = 0; i < COSMOS_LIMIT_DEFAULTS.taskUserPerMinute; i++)
      await runCosmosTask(db, input(t), { client: fakeClient('{"widgets":["x"]}'), env, settings });
    const r = await runCosmosTask(db, input(t), { client: fakeClient('{"widgets":["x"]}'), env, settings });
    expect(r).toEqual({ ok: false, error: 'rate_limited' });
    // outra pessoa do mesmo tenant segue
    const other = await runCosmosTask(db, input(t, { userId: 'u2' }), {
      client: fakeClient('{"widgets":["x"]}'),
      env,
      settings,
    });
    expect(other.ok).toBe(true);
  });

  it('equipe Galaxie: não reserva nem cobra; o custo fica no uso da equipe', async () => {
    const t = await newTenant(0);
    const r = await runCosmosTask(
      db,
      input(t, { userId: 'staff-1', staff: { route: '/client/builder#x' } }),
      {
        client: fakeClient('{"widgets":["standings"]}'),
        env,
        settings,
      },
    );
    expect(r).toMatchObject({ ok: true, charged: 0, staff: true });
    expect(await db.select().from(reservation).where(eq(reservation.tenantId, t))).toHaveLength(0);
    const [row] = await db.select().from(staffUsage).where(eq(staffUsage.tenantId, t));
    expect(row).toMatchObject({ outcome: 'ok', route: '/client/builder#x', inputTokens: 1200 });
  });

  it('equipe: pedidos em paralelo não furam o limite por minuto, que conta por rota (#2620)', async () => {
    const t = await newTenant(0);
    const limit = COSMOS_LIMIT_DEFAULTS.taskUserPerMinute;
    const seen: CompletionRequest[] = [];
    const client = fakeClient('{"widgets":["standings"]}', seen);
    const ask = (route: string) =>
      runCosmosTask(db, input(t, { userId: 'staff-paralelo', staff: { route } }), { client, env, settings });
    const results = await Promise.all(Array.from({ length: limit + 4 }, () => ask('/client/builder#x')));
    expect(results.filter((r) => r.ok)).toHaveLength(limit);
    expect(results.filter((r) => !r.ok && r.error === 'rate_limited')).toHaveLength(4);
    // o recusado não chama o provedor nem deixa linha
    expect(seen).toHaveLength(limit);
    expect(await db.select().from(staffUsage).where(eq(staffUsage.tenantId, t))).toHaveLength(limit);
    expect(await ask('/client/lineup#y')).toMatchObject({ ok: true });
  });

  it('tarefa de várias chamadas: o uso de todas entra num só acerto, e a reserva cobre as rodadas', async () => {
    const t = await newTenant();
    const seen: CompletionRequest[] = [];
    const client = fakeClient('{"ok":true}', seen);
    const r = await runCosmosTask(
      db,
      input(t, {
        rounds: 3,
        execute: async (ask) => {
          const a = await ask({ system: 's1', message: 'm1', maxOutputTokens: 100 });
          const b = await ask({ system: 's2', message: 'm2', maxOutputTokens: 100 });
          return { usable: a.length > 0 && b.length > 0, value: ['duas'] };
        },
      }),
      { client, env, settings },
    );
    expect(r).toMatchObject({ ok: true, value: ['duas'] });
    expect(seen.map((x) => x.system)).toEqual(['s1', 's2']);
    const [u] = await usage(t);
    // duas chamadas de 1200 + 300 tokens no mesmo lançamento
    expect(u).toMatchObject({ tokensIn: 2400, tokensOut: 600 });
    expect((await getWallet(db, t))!.reserved).toBe(0);
  });

  it('não passa das rodadas que a reserva cobre e estica o prazo da reserva por rodada (#2083)', async () => {
    const t = await newTenant();
    const client = fakeClient('{"x":1}');
    let thrown: unknown = null;
    const r = await runCosmosTask(
      db,
      input(t, {
        rounds: 2,
        execute: async (ask) => {
          await ask({ system: 's', message: 'm', maxOutputTokens: 100 });
          await ask({ system: 's', message: 'm', maxOutputTokens: 100 });
          try {
            await ask({ system: 's', message: 'm', maxOutputTokens: 100 });
          } catch (err) {
            thrown = err;
            throw err;
          }
          return { usable: true, value: ['três'] };
        },
      }),
      { client, env, settings },
    );
    expect(thrown).toBeInstanceOf(TaskRoundsExceededError);
    // duas chamadas já cobradas: vira resposta que não serve, com o custo no extrato e a reserva fechada
    expect(r.ok).toBe(false);
    expect((await getWallet(db, t))!.reserved).toBe(0);
    expect(taskReservationTtlSeconds(1)).toBe(TASK_RESERVATION_TTL_SECONDS);
    expect(taskReservationTtlSeconds(5, 45_000)).toBe(5 * 45 + 60);
  });

  it('keepUnusable: a resposta que não serve volta para a tela, sem débito', async () => {
    const t = await newTenant();
    const before = (await getWallet(db, t))!.available;
    const r = await runCosmosTask(
      db,
      input(t, {
        keepUnusable: true,
        execute: async (ask) => {
          await ask({ system: 's', message: 'm', maxOutputTokens: 100 });
          return { usable: false, value: ['sem dado'] };
        },
      }),
      { client: fakeClient('{}'), env, settings },
    );
    expect(r).toEqual({ ok: true, value: ['sem dado'], usable: false, charged: 0 });
    expect((await getWallet(db, t))!.available).toBe(before);
  });

  it('provedor falha na segunda rodada: o gasto da primeira vai para o extrato sem débito', async () => {
    const t = await newTenant();
    const before = (await getWallet(db, t))!.available;
    let n = 0;
    const flaky: CompletionClient = {
      ...fakeClient('{}'),
      async complete(req) {
        if (n++ > 0) throw new Error('caiu');
        return fakeClient('{}').complete(req);
      },
    };
    const r = await runCosmosTask(
      db,
      input(t, {
        execute: async (ask) => {
          await ask({ system: 's', message: 'm', maxOutputTokens: 100 });
          await ask({ system: 's', message: 'm', maxOutputTokens: 100 });
          return { usable: true, value: [] };
        },
      }),
      { client: flaky, env, settings },
    );
    expect(r).toEqual({ ok: false, error: 'unreadable' });
    expect(await getWallet(db, t)).toMatchObject({ available: before, reserved: 0 });
    expect((await usage(t))[0]).toMatchObject({ tokensIn: 1200 });
  });
});
