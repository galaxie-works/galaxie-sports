import { describe, expect, it } from 'vitest';
import {
  AI_FUNCTIONS,
  COSMOS_FUNCTIONS_WITH_PERSONAL_DATA,
  COSMOS_FUNCTIONS_WITHOUT_PERSONAL_DATA,
  aiFunctionProblem,
  guardPersonalData,
  personalDataFallback,
  aiProvidersInUse,
  providersFor,
  resolveAiFunction,
} from './ai-catalog.js';
import { settingDef } from './registry.js';

describe('funções de IA com provedor e modelo próprios (#1439)', () => {
  it('cada função tem o par de chaves no registro, e a que pesquisa não oferece provedor sem busca', () => {
    for (const f of AI_FUNCTIONS) {
      const provider = settingDef(f.providerKey);
      const model = settingDef(f.modelKey);
      expect(provider, f.providerKey).toMatchObject({ type: 'enum', allowEmpty: true, services: ['agents'] });
      expect(model, f.modelKey).toMatchObject({ type: 'text', allowEmpty: true, default: null });
      expect(provider!.options).toEqual(providersFor(f));
      if (f.web) expect(provider!.options).not.toContain('deepseek');
      expect(provider!.default).toBe('defaultProvider' in f ? f.defaultProvider : null);
    }
  });

  it('ids e chaves únicos; fallback aponta para função existente', () => {
    const ids = AI_FUNCTIONS.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    const keys = AI_FUNCTIONS.flatMap((f) => [f.providerKey, f.modelKey]);
    expect(new Set(keys).size).toBe(keys.length);
    for (const f of AI_FUNCTIONS) if ('fallback' in f) expect(ids).toContain(f.fallback);
  });

  it('provedor: a chave da função, o padrão dela, a função de fallback e por fim o global', () => {
    const env = { AI_PROVIDER: 'anthropic' };
    expect(resolveAiFunction(env, 'context')).toEqual({
      provider: 'anthropic',
      model: undefined,
      source: 'global',
    });
    expect(resolveAiFunction(env, 'review')).toMatchObject({ provider: 'gemini', source: 'default' });
    expect(resolveAiFunction({ ...env, AI_REVIEW_PROVIDER: 'OpenAI ' }, 'review')).toMatchObject({
      provider: 'openai',
      source: 'setting',
    });
    // a grade segue a pesquisa de direitos (provedor e modelo), até ter escolha própria
    const rights = { ...env, AI_RIGHTS_PROVIDER: 'gemini', AI_RIGHTS_MODEL: 'gemini-4-argon' };
    expect(resolveAiFunction(rights, 'lineups')).toEqual({
      provider: 'gemini',
      model: 'gemini-4-argon',
      source: 'fallback',
    });
    expect(resolveAiFunction({ ...rights, AI_LINEUPS_PROVIDER: 'openai' }, 'lineups')).toMatchObject({
      provider: 'openai',
      model: undefined,
    });
    expect(resolveAiFunction({}, 'curator').provider).toBe('openai');
  });

  it('configuração impossível vira mensagem clara', () => {
    expect(aiFunctionProblem({ AI_PROVIDER: 'deepseek' }, 'context')).toBeNull();
    expect(aiFunctionProblem({ AI_PROVIDER: 'deepseek' }, 'curator')).toMatch(/não tem busca na web/);
    expect(aiFunctionProblem({ AI_F1_PROVIDER: 'mistral' }, 'f1')).toMatch(/provedor inválido/);
    expect(
      aiFunctionProblem({ AI_CONTEXT_PROVIDER: 'gemini', AI_CONTEXT_MODEL: 'gpt-6-luna' }, 'context'),
    ).toMatch(/outro provedor/);
  });

  it('provedores em uso: o global e os das funções (filtráveis)', () => {
    const env = { AI_PROVIDER: 'openai', AI_CONTEXT_PROVIDER: 'anthropic' };
    expect(aiProvidersInUse(env).sort()).toEqual(['anthropic', 'gemini', 'openai']);
    expect(aiProvidersInUse(env, ['curator'])).toEqual(['openai']);
  });
});

describe('dado pessoal fora da DeepSeek (#1854)', () => {
  it('função com dado pessoal não oferece a DeepSeek; as internas de hoje não mandam dado pessoal', () => {
    expect(providersFor({ web: false, personalData: true })).toEqual(['openai', 'anthropic', 'gemini']);
    expect(providersFor({ web: false, personalData: false })).toContain('deepseek');
    // texto esportivo, pesquisa de direitos, grade e canais: a DeepSeek segue disponível onde não pesquisa
    for (const f of AI_FUNCTIONS) expect(f.personalData, f.id).toBe(false);
  });

  it('as listas da Cosmos não se cruzam', () => {
    for (const name of COSMOS_FUNCTIONS_WITH_PERSONAL_DATA)
      expect(COSMOS_FUNCTIONS_WITHOUT_PERSONAL_DATA, name).not.toContain(name);
  });

  it('função com dado pessoal na DeepSeek troca de provedor pelos três caminhos, sem levar o modelo', () => {
    const personal = { personalData: true };
    const keys = { ANTHROPIC_API_KEY: 'a', OPENAI_API_KEY: 'o' };
    const cases = [
      // a própria chave
      {
        env: { ...keys, AI_CONTEXT_PROVIDER: 'deepseek', AI_CONTEXT_MODEL: 'deepseek-flash' },
        id: 'context',
      },
      // herdado de outra função (a grade segue a pesquisa de direitos)
      { env: { ...keys, AI_RIGHTS_PROVIDER: 'deepseek', AI_RIGHTS_MODEL: 'deepseek-v4-pro' }, id: 'lineups' },
      // o AI_PROVIDER global
      { env: { ...keys, AI_PROVIDER: 'deepseek' }, id: 'context' },
    ] as const;
    for (const { env, id } of cases) {
      const configured = resolveAiFunction(env, id);
      expect(configured.provider, id).toBe('deepseek');
      expect(guardPersonalData(personal, configured, env)).toEqual({
        provider: 'anthropic',
        model: undefined,
        source: configured.source,
        replaced: 'deepseek',
      });
      // sem a chave da Anthropic, a OpenAI
      expect(guardPersonalData(personal, configured, { OPENAI_API_KEY: 'o' }).provider).toBe('openai');
      // sem dado pessoal, nada muda
      expect(guardPersonalData({ personalData: false }, configured, env)).toEqual(configured);
    }
    expect(resolveAiFunction({ AI_PROVIDER: 'openai' }, 'context').replaced).toBeUndefined();
  });

  it('a troca vai para a Anthropic, depois a OpenAI, pela chave', () => {
    expect(personalDataFallback(() => true)).toBe('anthropic');
    expect(personalDataFallback((p) => p === 'openai')).toBe('openai');
    expect(personalDataFallback(() => false)).toBe('anthropic');
  });
});
