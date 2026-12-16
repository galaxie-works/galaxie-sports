import { describe, expect, it } from 'vitest';

import { docsRedirectTarget } from './docs-redirect';

const BASE = 'https://docs.galaxiesports.com';

describe('docsRedirectTarget (#1485)', () => {
  it('a mesma página no site de docs, no idioma do caminho', () => {
    expect(docsRedirectTarget('/pt-BR/docs/realtime', 'en', BASE)).toBe(`${BASE}/pt/realtime`);
    expect(docsRedirectTarget('/es/docs/authentication', 'en', BASE)).toBe(`${BASE}/es/authentication`);
    // o prefixo antigo do espanhol (#2207) ainda leva ao espanhol
    expect(docsRedirectTarget('/es-AR/docs/authentication', 'en', BASE)).toBe(`${BASE}/es/authentication`);
    expect(docsRedirectTarget('/en/docs/reference', 'pt-BR', BASE)).toBe(`${BASE}/reference`);
  });

  it('caminho sem idioma usa o idioma da pessoa', () => {
    expect(docsRedirectTarget('/docs/modules-and-plans', 'pt-BR', BASE)).toBe(`${BASE}/pt/modules-and-plans`);
    expect(docsRedirectTarget('/docs/concepts', 'en', BASE)).toBe(`${BASE}/concepts`);
  });

  it('página inicial e página que não existe lá caem no início do idioma', () => {
    expect(docsRedirectTarget('/docs', 'en', BASE)).toBe(`${BASE}/`);
    expect(docsRedirectTarget('/docs/', 'es', BASE)).toBe(`${BASE}/es`);
    expect(docsRedirectTarget('/pt-BR/docs/antiga', 'en', BASE)).toBe(`${BASE}/pt`);
  });

  it('fora das docs: null', () => {
    expect(docsRedirectTarget('/teams/1', 'en', BASE)).toBeNull();
    expect(docsRedirectTarget('/pt-BR/documentos', 'en', BASE)).toBeNull();
    expect(docsRedirectTarget('/docs-handoff', 'en', BASE)).toBeNull();
    expect(docsRedirectTarget('/client/docs', 'en', BASE)).toBeNull();
  });
});
