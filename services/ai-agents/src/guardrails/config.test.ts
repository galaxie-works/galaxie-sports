import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  FORBIDDEN_CATEGORIES,
  guardrails,
  guardrailsPath,
  loadGuardrails,
  parseGuardrails,
  SURFACES,
} from './config.js';
import { maxLength } from './length.js';
import { guardrailSystemRules } from './prompt.js';
import { termsFor } from './terms.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- documento solto para estragar de propósito
type Doc = Record<string, any>;
const raw = () => parse(readFileSync(guardrailsPath({}), 'utf8')) as Doc;

describe('guardas dos agentes em config/guardrails.yaml (#1444)', () => {
  it('o arquivo do repositório é válido e traz os números e listas de antes', () => {
    const g = loadGuardrails(guardrailsPath({}));
    expect(g.surfaces).toEqual({
      tv: { total: 320, sentence: 160, sentences: 3 },
      mobile: { total: 600, sentence: 240, sentences: 4 },
      web: { total: 1200, sentence: 320, sentences: 8 },
    });
    expect(maxLength('tv')).toEqual(g.surfaces.tv);
    expect(g.terms.pt.insult).toContain('idiota*');
    expect(g.terms.en.rivalry).toContain('bottle job');
    expect(termsFor('es-AR').insult).toEqual(expect.arrayContaining(['boludo*', 'la concha']));
    expect(g.rules.factual).toHaveLength(3);
    expect(g.rules.safeLanguage).toHaveLength(4);
    expect(guardrailSystemRules()).toContain('Use SOMENTE os fatos fornecidos em JSON');
    expect(guardrails()).toEqual(g);
  });

  it('nenhuma lista de termos nem limite de superfície nos .ts das guardas', () => {
    for (const f of ['terms.ts', 'length.ts', 'prompt.ts']) {
      const src = readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
      expect(src, f).not.toMatch(/'idiota\*'|'bottle job'|total: 320|Use SOMENTE/);
    }
  });

  it('recusa o que o código não sabe tratar', () => {
    const bad = (mutate: (d: Doc) => void) => {
      const d = raw();
      mutate(d);
      return () => parseGuardrails(d);
    };
    expect(bad((d) => d.categories.push('politics'))).toThrow(/categories/);
    expect(bad((d) => (d.terms.pt.politics = ['x']))).toThrow(/terms\.pt\.politics desconhecido/);
    expect(bad((d) => delete d.terms.en.tragedy)).toThrow(/terms\.en\.tragedy faltando/);
    expect(bad((d) => d.terms.pt.insult.push('Ladrão'))).toThrow(/minúsculas e sem acento/);
    expect(bad((d) => (d.regional['fr-FR'] = { insult: ['x'] }))).toThrow(/regional\.fr-FR desconhecido/);
    expect(bad((d) => delete d.surfaces.tv)).toThrow(/surfaces\.tv faltando/);
    expect(bad((d) => (d.surfaces.web.sentence = 5000))).toThrow(/sentence maior que total/);
    expect(bad((d) => (d.rules.safe_language = []))).toThrow(/rules\.safe_language está vazia/);
    expect(() => loadGuardrails('/nao/existe.yaml')).toThrow(/não encontrado/);
    expect(FORBIDDEN_CATEGORIES).toHaveLength(5);
    expect(SURFACES).toEqual(['tv', 'mobile', 'web']);
  });

  it('AI_GUARDRAILS_FILE troca o arquivo (imagem)', () => {
    expect(guardrailsPath({ AI_GUARDRAILS_FILE: '/srv/config/guardrails.yaml' })).toBe(
      '/srv/config/guardrails.yaml',
    );
  });
});
