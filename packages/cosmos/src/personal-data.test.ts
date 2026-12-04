import { describe, expect, it } from 'vitest';

import { ASSISTANT_FUNCTION, ASSISTANT_STREAMERS } from './assistant.js';
import { BRANDBOOK_FUNCTION } from './brandbook.js';
import {
  COSMOS_FUNCTIONS_WITHOUT_PERSONAL_DATA,
  COSMOS_PROVIDERS,
  cosmosFunctionHasPersonalData,
  functionModelFor,
} from './models.js';
import { MODERATION_FUNCTION } from './moderation-engine.js';
import { IMAGE_MODERATION_FUNCTION } from './moderation-image.js';
import { activeFunction, providerHasCaller } from './wallet.js';

import type { Database } from '@galaxie/db/client';

/** Funções com dado pessoal (as do pacote e as da demo, pelo nome do catálogo). */
const PERSONAL = [
  ASSISTANT_FUNCTION,
  'assistant.data',
  'key.diagnose',
  MODERATION_FUNCTION,
  IMAGE_MODERATION_FUNCTION,
  'webhook.diagnose',
  'widget.compose',
  'widget.install',
];
const KEYS = { COSMOS_ANTHROPIC_API_KEY: 'a', COSMOS_OPENAI_API_KEY: 'o', COSMOS_DEEPSEEK_API_KEY: 'd' };

/** Banco de mentira: a consulta da função ativa devolve a linha dada. */
const dbWith = (row: { minCredits: string; provider: string | null; model: string | null }) =>
  ({ select: () => ({ from: () => ({ where: async () => [row] }) }) }) as unknown as Database;

describe('dado pessoal fora da DeepSeek (#1854)', () => {
  it('cada função do catálogo está classificada; as sem dado pessoal são só as da lista', () => {
    for (const name of PERSONAL) expect(cosmosFunctionHasPersonalData(name), name).toBe(true);
    for (const name of COSMOS_FUNCTIONS_WITHOUT_PERSONAL_DATA)
      expect(cosmosFunctionHasPersonalData(name), name).toBe(false);
    expect(cosmosFunctionHasPersonalData(BRANDBOOK_FUNCTION)).toBe(false);
    // função nova, fora das listas: na dúvida, com dado pessoal
    expect(cosmosFunctionHasPersonalData('nova.funcao')).toBe(true);
  });

  it('a DeepSeek não aparece nem salva nas funções com dado pessoal; nas outras segue valendo', () => {
    for (const name of [...PERSONAL, 'nova.funcao'])
      expect(providerHasCaller(name, 'deepseek'), name).toBe(false);
    expect(providerHasCaller('match.text', 'deepseek')).toBe(true);
    expect(providerHasCaller('usage.report', 'deepseek')).toBe(true);
    expect(providerHasCaller('widget.compose', 'deepseek')).toBe(false);
    expect(providerHasCaller(ASSISTANT_FUNCTION, 'anthropic')).toBe(true);
    // o assistente tem chamador da DeepSeek, mas a trava vem antes
    expect(ASSISTANT_STREAMERS.deepseek).toBeDefined();
  });

  it('gravada na DeepSeek, a função com dado pessoal cai na Anthropic, ou na OpenAI sem a chave da Anthropic', () => {
    for (const name of PERSONAL) {
      const r = functionModelFor({ name, provider: 'deepseek', model: 'deepseek-flash' }, KEYS);
      expect(r.provider, name).toBe('anthropic');
      expect(r.model.startsWith('claude-'), r.model).toBe(true);
      expect(r.replaced).toBe('deepseek');
    }
    const noAnthropic = { COSMOS_OPENAI_API_KEY: 'o', COSMOS_DEEPSEEK_API_KEY: 'd' };
    expect(
      functionModelFor({ name: ASSISTANT_FUNCTION, provider: 'deepseek', model: null }, noAnthropic),
    ).toMatchObject({
      provider: 'openai',
      replaced: 'deepseek',
    });
    // sem dado pessoal, a DeepSeek gravada vale
    expect(functionModelFor({ name: 'match.text', provider: 'deepseek', model: null }, KEYS)).toEqual({
      provider: 'deepseek',
      model: 'deepseek-flash',
    });
    // outro provedor gravado não muda
    expect(
      functionModelFor({ name: ASSISTANT_FUNCTION, provider: 'gemini', model: null }, KEYS).replaced,
    ).toBeUndefined();
  });

  it('a chamada nunca recebe a DeepSeek numa função com dado pessoal, em nenhum provedor gravado', async () => {
    for (const name of PERSONAL)
      for (const provider of [null, ...COSMOS_PROVIDERS]) {
        const fn = await activeFunction(dbWith({ minCredits: '1', provider, model: null }), name);
        expect(fn?.provider, `${name} ${provider}`).not.toBe('deepseek');
      }
    // a troca olha as chaves do ambiente de quem chama, não as do processo
    const onlyOpenAi = await activeFunction(
      dbWith({ minCredits: '1', provider: 'deepseek', model: null }),
      MODERATION_FUNCTION,
      { COSMOS_OPENAI_API_KEY: 'o' },
    );
    expect(onlyOpenAi?.provider).toBe('openai');
    const ok = await activeFunction(
      dbWith({ minCredits: '1', provider: 'deepseek', model: null }),
      'match.text',
    );
    expect(ok?.provider).toBe('deepseek');
  });
});
