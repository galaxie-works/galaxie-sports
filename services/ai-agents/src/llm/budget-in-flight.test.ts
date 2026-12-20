/** Chamadas simultâneas do mesmo processo contam umas às outras no orçamento (#2080). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BudgetedLlmClient,
  MemoryTokenBudgetStore,
  TokenBudget,
  estimateRequestTokens,
  type BudgetPolicy,
} from './budget.js';
import { BudgetExceededError } from './errors.js';
import type { LlmClient, LlmJsonRequest, LlmResult } from './types.js';

const req: LlmJsonRequest = {
  tier: 'standard',
  system: 'sistema',
  messages: [{ role: 'user', content: 'oi' }],
  schema: { type: 'object', additionalProperties: false, required: [], properties: {} },
  schemaName: 'resposta',
  purpose: 'context:scenario:1',
  maxOutputTokens: 1_000,
};
const ESTIMATE = estimateRequestTokens(req);

/** Provedor que só responde quando o teste manda. */
function gated(fail = false) {
  const open: (() => void)[] = [];
  const inner = {
    generateJson: vi.fn(
      () =>
        new Promise((resolve, reject) =>
          open.push(() =>
            fail
              ? reject(new Error('provedor fora'))
              : resolve({
                  data: {},
                  provider: 'fake',
                  model: 'fake',
                  usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 },
                } as unknown as LlmResult<unknown>),
          ),
        ),
    ),
  } as unknown as LlmClient;
  return { inner, open };
}

describe('orçamento com chamadas simultâneas', () => {
  beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}));
  afterEach(() => void vi.restoreAllMocks());

  const budgetFor = (calls: number) =>
    new TokenBudget(new MemoryTokenBudgetStore(), { dailyLimit: Math.floor(ESTIMATE * calls) });

  it('com saldo para uma, só uma das três chega ao provedor', async () => {
    const { inner, open } = gated();
    const client = new BudgetedLlmClient(inner, budgetFor(1.5));
    const calls = [1, 2, 3].map(() => client.generateJson(req));
    const settled = Promise.allSettled(calls);
    await vi.waitFor(() => expect(open).toHaveLength(1));
    open[0]!();
    const results = await settled;
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of results)
      if (r.status === 'rejected') expect(r.reason).toBeInstanceOf(BudgetExceededError);
    expect(inner.generateJson).toHaveBeenCalledTimes(1);
  });

  it('com saldo para as três, as três saem ao mesmo tempo', async () => {
    const { inner, open } = gated();
    const client = new BudgetedLlmClient(inner, budgetFor(3.5));
    const calls = Promise.all([1, 2, 3].map(() => client.generateJson(req)));
    await vi.waitFor(() => expect(open).toHaveLength(3));
    open.forEach((o) => o());
    await calls;
  });

  it.each([false, true])('a reserva é devolvida quando a chamada termina (erro: %s)', async (fail) => {
    const { inner, open } = gated(fail);
    const client = new BudgetedLlmClient(inner, budgetFor(1.5));
    const first = client.generateJson(req).catch(() => null);
    await vi.waitFor(() => expect(open).toHaveLength(1));
    await expect(client.hasRoom('context', undefined, { unit: 'tokens', requested: ESTIMATE })).resolves.toBe(
      false,
    );
    open[0]!();
    await first;
    await expect(client.hasRoom('context', undefined, { unit: 'tokens', requested: ESTIMATE })).resolves.toBe(
      true,
    );
  });

  describe('hold', () => {
    const T = (tokens: number, usd = 0) => ({ tokens, usd });

    it('as retentativas de três chamadas juntas não passam do teto', async () => {
      const budget = new TokenBudget(new MemoryTokenBudgetStore(), { dailyLimit: 3_500 });
      const holds = await Promise.all([1, 2, 3].map(() => budget.hold('context', 1_000)));
      let spent = 3_000;
      for (const h of holds) {
        try {
          h.next(T(1_000), 1_000, 0);
          spent += 1_000;
        } catch (err) {
          expect(err).toBeInstanceOf(BudgetExceededError);
          expect((err as BudgetExceededError).midCall).toBe(true);
        }
      }
      expect(spent).toBeLessThanOrEqual(3_500);
    });

    it('a retentativa aceita vale para a próxima chamada', async () => {
      const budget = new TokenBudget(new MemoryTokenBudgetStore(), { dailyLimit: 3_500 });
      const h = await budget.hold('context', 1_000);
      h.next(T(1_000), 1_000, 0);
      await expect(budget.hold('recap', 1_600)).rejects.toBeInstanceOf(BudgetExceededError);
      await expect(budget.hold('recap', 1_500)).resolves.toBeDefined();
    });

    it('a chamada que terminou conta pelo uso real, não pela estimativa', async () => {
      const budget = new TokenBudget(new MemoryTokenBudgetStore(), { dailyLimit: 3_500 });
      const [a, b, c] = await Promise.all([1, 2, 3].map(() => budget.hold('context', 1_000)));
      a!.release(T(10));
      b!.release(T(10));
      expect(() => c!.next(T(1_000), 1_000, 0)).not.toThrow();
      // e o que ela gastou a mais não some
      const d = await budget.hold('context', 100);
      d.release(T(1_450));
      expect(() => c!.next(T(2_000), 1_000, 0)).toThrow(BudgetExceededError);
    });

    it('a chamada inteira durante a leitura de outra conta', async () => {
      const store = new MemoryTokenBudgetStore();
      const budget = new TokenBudget(store, { dailyLimit: 1_500 });
      const read = store.usedTokens.bind(store);
      let go!: () => void;
      const wait = new Promise<void>((r) => (go = r));
      vi.spyOn(store, 'usedTokens').mockImplementationOnce(async (...args) => {
        const used = await read(...args);
        await wait;
        return used;
      });
      const slow = budget.hold('context', 1_000);
      (await budget.hold('recap', 1_000)).release(T(1_000));
      go();
      await expect(slow).rejects.toBeInstanceOf(BudgetExceededError);
    });

    it.each([
      ['global em US$', { dailyLimit: null, dailyUsdLimit: 1.5 }, 'recap', true],
      ['agente em US$', { dailyLimit: null, agentUsdLimits: { context: 1.5 } }, 'recap', false],
      ['agente em US$', { dailyLimit: null, agentUsdLimits: { context: 1.5 } }, 'context', true],
      ['agente em tokens', { dailyLimit: null, agentLimits: { context: 1_500 } }, 'context', true],
      ['agente em tokens', { dailyLimit: null, agentLimits: { context: 1_500 } }, 'recap', false],
      ['pool próprio', { dailyLimit: 1_500, tokenPools: { context: 1_500 } }, 'context', true],
      ['pool próprio', { dailyLimit: 1_500, tokenPools: { context: 1_500 } }, 'recap', false],
    ] as const)(
      'teto %s: %o, segunda chamada de %s recusada = %s',
      async (_name, policy, second, refused) => {
        const budget = new TokenBudget(new MemoryTokenBudgetStore(), policy);
        await budget.hold('context', 1_000, 1);
        const next = budget.hold(second, 1_000, 1);
        if (refused) await expect(next).rejects.toBeInstanceOf(BudgetExceededError);
        else await expect(next).resolves.toBeDefined();
      },
    );

    it('a faixa conta só as chamadas em voo dela', async () => {
      const budget = new TokenBudget(new MemoryTokenBudgetStore(), {
        dailyLimit: null,
        dailyUsdLimit: 100,
        bands: {
          shares: { p0: 60, reserve: 10, p1: 10, clients: 12, rest: 5, manual: 3 },
        } as unknown as NonNullable<BudgetPolicy['bands']>,
      });
      await budget.hold('context', 0, 4, 'rest'); // faixa de US$ 5
      // 7 cabe nos US$ 10 da p1, mas não se os 4 da rest contassem nela
      await expect(budget.hold('context', 0, 7, 'p1')).resolves.toBeDefined();
      await expect(budget.hold('context', 0, 4, 'rest')).rejects.toMatchObject({ agent: 'faixa:rest' });
    });

    it('recusa só por chamadas em voo não gasta o aviso de orçamento esgotado', async () => {
      const budget = new TokenBudget(new MemoryTokenBudgetStore(), { dailyLimit: null, dailyUsdLimit: 1.5 });
      await budget.hold('context', 0, 1);
      vi.mocked(console.warn).mockClear();
      await expect(budget.hold('context', 0, 1)).rejects.toBeInstanceOf(BudgetExceededError);
      expect(vi.mocked(console.warn).mock.calls.flat().join()).not.toContain('virada do dia');
    });
  });
});
