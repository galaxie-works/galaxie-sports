import { describe, expect, it } from 'vitest';
import { SETTINGS, validateSettingKey } from '@galaxie/runtime-config';

import { getDictionary } from '@/lib/i18n/dictionary';
import { validationMessage } from '@/lib/ops/validation-message';

import { AI_POLICY_KEYS, needsConfirmation } from './ai-policy';
import { aiStateText, displayValue, tokenUsage } from './format';

const pt = getDictionary('pt-BR').ops;

describe('estado literal da IA no painel', () => {
  it('desligado · sem limite · limitado com os tetos que existem', () => {
    expect(aiStateText(pt, 'pt-BR', { status: 'off', usdPerDay: 10 })).toBe('desligado');
    expect(aiStateText(pt, 'pt-BR', { status: 'on', usdPerDay: null, tokensPerDay: null })).toBe(
      'ligado · sem limite',
    );
    expect(aiStateText(pt, 'pt-BR', { status: 'on', usdPerDay: 10, tokensPerDay: 2_000_000 })).toBe(
      'ligado · limitado · US$ 10/dia · 2.000.000 tokens/dia',
    );
    expect(aiStateText(getDictionary('en').ops, 'en', { status: 'on', usdPerDay: 10 })).toBe(
      'on · limited · US$ 10/day',
    );
  });

  it('0 num teto: a mensagem diz como desligar', () => {
    const checked = validateSettingKey('AI_DAILY_USD_BUDGET', '0');
    expect(checked.ok).toBe(false);
    if (!checked.ok) expect(validationMessage(pt, checked.error)).toMatch(/use AI_STATUS=off/);
  });
});

describe('tokens do dia no painel', () => {
  it('o pool próprio do assets fica fora da soma contra o teto global e aparece à parte', () => {
    const byAgent = [
      { agent: 'wtw', inputTokens: 900_000, outputTokens: 100_000 },
      { agent: 'assets', inputTokens: 550_000, outputTokens: 50_000 },
    ];
    expect(tokenUsage(byAgent, 3_000_000)).toEqual({
      counted: 1_000_000,
      pools: [{ agent: 'assets', used: 600_000, limit: 600_000 }],
    });
    expect(tokenUsage(byAgent, null).pools[0]!.limit).toBeNull();
  });
});

describe('cartão Política de IA', () => {
  it('gravar e voltar ao padrão pedem confirmação: as três chaves são críticas (custo)', () => {
    expect(needsConfirmation(AI_POLICY_KEYS)).toBe(true);
    expect(needsConfirmation(['AI_DAILY_USD_BUDGET'])).toBe(true);
    expect(needsConfirmation(['AI_MAX_RETRIES'])).toBe(false);
  });
});

describe('valor de ajuste no painel (#2665)', () => {
  it('número pequeno não vira 0 no diálogo de confirmação', () => {
    const def = SETTINGS.find((d) => d.key === 'COSMOS_CREDIT_USD')!;
    const text = displayValue(pt, def, '0.000042', { locale: 'pt-BR' });
    expect(text).toContain('0.000042');
  });
});
