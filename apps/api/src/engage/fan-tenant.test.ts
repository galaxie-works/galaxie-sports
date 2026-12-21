import { describe, expect, it, vi } from 'vitest';
import type { ApiModule, Database } from '@galaxie/db';
import { FanTenantAccess } from './fan-tenant.js';

interface Row {
  slug: string;
  state: string;
  trialEndsAt: Date | null;
  modules: ApiModule[];
  sports?: string[];
}

/** Banco de mentira: só a leitura do tenant que o acesso faz, contando as idas. */
function fakeDb(row: Row | undefined) {
  const calls = { n: 0 };
  const db = {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => {
            calls.n++;
            return row ? [row] : [];
          },
        }),
      }),
    }),
  } as unknown as Database;
  return { db, calls };
}

const base: Row = { slug: 'clube', state: 'active', trialEndsAt: null, modules: ['core_data', 'live_chat'] };

describe('FanTenantAccess (#2005, #2014)', () => {
  it('módulo das colunas quando não há direitos; guarda em memória (uma ida ao banco)', async () => {
    const { db, calls } = fakeDb(base);
    const access = new FanTenantAccess(db);
    expect(await access.hasModule('t', 'live_chat')).toBe(true);
    expect(await access.hasModule('t', 'gamification')).toBe(false);
    expect(await access.stateProblem('t')).toBeNull();
    expect(calls.n).toBe(1);
  });

  it('os direitos do acordo vencem as colunas (módulo retirado e concedido)', async () => {
    const { db } = fakeDb(base);
    const access = new FanTenantAccess(db, {
      rights: async () => ({ modules: ['core_data', 'gamification'], features: [] }),
    });
    expect(await access.hasModule('t', 'live_chat')).toBe(false);
    expect(await access.hasModule('t', 'gamification')).toBe(true);
  });

  it('direitos indisponíveis: segue com as colunas', async () => {
    const { db } = fakeDb(base);
    const access = new FanTenantAccess(db, {
      rights: async () => {
        throw new Error('valkey fora');
      },
    });
    expect(await access.hasModule('t', 'live_chat')).toBe(true);
  });

  it('módulo fechado não passa para o torcedor, mesmo ligado', async () => {
    const { db } = fakeDb({ ...base, modules: ['core_data', 'related_content'] });
    expect(await new FanTenantAccess(db).hasModule('t', 'related_content')).toBe(false);
  });

  it('tenant suspenso, cancelado ou com trial vencido: recusa o estado e nenhum módulo', async () => {
    const now = () => new Date('2026-12-06T00:00:00Z');
    for (const [row, code] of [
      [{ ...base, state: 'suspended' }, 'SUBSCRIPTION_SUSPENDED'],
      [{ ...base, state: 'cancelled' }, 'TENANT_CANCELLED'],
      [{ ...base, state: 'trial', trialEndsAt: new Date('2026-12-01T00:00:00Z') }, 'TRIAL_EXPIRED'],
    ] as const) {
      const access = new FanTenantAccess(fakeDb(row).db, { now });
      expect((await access.stateProblem('t'))?.code).toBe(code);
      expect(await access.hasModule('t', 'live_chat')).toBe(false);
    }
  });

  it('tenant inexistente: recusado', async () => {
    const access = new FanTenantAccess(fakeDb(undefined).db);
    expect(await access.stateProblem('t')).not.toBeNull();
    expect(await access.hasModule('t', 'live_chat')).toBe(false);
  });

  it('forget e o prazo da memória fazem ler de novo', async () => {
    const { db, calls } = fakeDb(base);
    const access = new FanTenantAccess(db, { memoMs: 0 });
    await access.hasModule('t', 'live_chat');
    await access.hasModule('t', 'live_chat');
    expect(calls.n).toBeGreaterThanOrEqual(2);
    const cached = fakeDb(base);
    const a2 = new FanTenantAccess(cached.db);
    await a2.hasModule('t', 'live_chat');
    a2.forget('t');
    await a2.hasModule('t', 'live_chat');
    expect(cached.calls.n).toBe(2);
  });

  it('com os direitos fora, as colunas ficam guardadas só pelo prazo curto', async () => {
    const { db, calls } = fakeDb(base);
    let t = 1_000_000;
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => t);
    try {
      const access = new FanTenantAccess(db, {
        rights: async () => {
          throw new Error('valkey fora');
        },
      });
      await access.hasModule('t', 'live_chat');
      await Promise.resolve();
      t += 6_000; // passou do prazo curto (5 s), ainda dentro dos 30 s
      await access.hasModule('t', 'live_chat');
      expect(calls.n).toBe(2);
    } finally {
      spy.mockRestore();
    }
  });

  it("esportes do plano para o Palpite e o pick'em (#2499): lista vazia libera todos", async () => {
    const todos = new FanTenantAccess(fakeDb({ ...base, sports: [] }).db);
    expect(await todos.sportAllowed('t', 'american-football')).toBe(true);
    const nfl = new FanTenantAccess(fakeDb({ ...base, sports: ['american-football'] }).db);
    expect(await nfl.sportAllowed('t', 'american-football')).toBe(true);
    expect(await nfl.sportAllowed('t', 'football')).toBe(false);
    expect(await new FanTenantAccess(fakeDb(undefined).db).sportAllowed('t', 'football')).toBe(false);
  });
});
