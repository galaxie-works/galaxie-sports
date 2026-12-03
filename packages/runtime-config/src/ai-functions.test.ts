import { describe, expect, it } from 'vitest';
import {
  AI_FUNCTIONS,
  aiFunctionProblem,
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
