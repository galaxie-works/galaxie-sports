import { describe, expect, it } from 'vitest';
import { defaultAiPolicyFile, loadAiPolicy } from '@galaxie/ai-ledger';
import { COSMOS_CALL_DEFAULTS, cosmosCall, reservationTtlSeconds, type CosmosCallStep } from './policy.js';

describe('limites da Cosmos na política de IA (#2071)', () => {
  it('o ai-policy.yaml traz cada etapa da Cosmos com os mesmos valores dos padrões do código', () => {
    const policy = loadAiPolicy(defaultAiPolicyFile());
    for (const step of Object.keys(COSMOS_CALL_DEFAULTS) as CosmosCallStep[]) {
      const o = policy.calls[step];
      expect(o, step).toBeDefined();
      expect(o!.maxOutputTokens, step).toBe(COSMOS_CALL_DEFAULTS[step].maxOutputTokens);
      if (o!.timeoutMs !== undefined) expect(o!.timeoutMs, step).toBe(COSMOS_CALL_DEFAULTS[step].timeoutMs);
    }
  });

  it('sem o arquivo, valem os padrões do código', () => {
    const before = process.env.AI_POLICY_FILE;
    process.env.AI_POLICY_FILE = 'nao-existe/ai-policy.yaml';
    try {
      expect(cosmosCall('cosmos.task')).toEqual(COSMOS_CALL_DEFAULTS['cosmos.task']);
    } finally {
      if (before === undefined) delete process.env.AI_POLICY_FILE;
      else process.env.AI_POLICY_FILE = before;
    }
  });

  it('o prazo da reserva nunca fica abaixo do tempo máximo da chamada + 60 s', () => {
    expect(reservationTtlSeconds(180, 45_000)).toBe(180);
    expect(reservationTtlSeconds(180, 300_000)).toBe(360);
  });
});
