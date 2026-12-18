/** Chamadas simultâneas do mesmo processo contam umas às outras no orçamento (#2080). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BudgetedLlmClient, MemoryTokenBudgetStore, TokenBudget, estimateRequestTokens } from './budget.js';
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
});
