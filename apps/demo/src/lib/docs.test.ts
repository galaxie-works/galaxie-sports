import { buildOpenApiDocument } from '@galaxie/contracts';
import { describe, expect, it } from 'vitest';

import { docGuides, DOCS_NAV, docSections } from './docs';
import { operationAnchor } from './galaxie/request';
import { apiReferenceTags, scalarUrl, tagId } from './openapi-reference';
import { LOCALES } from './i18n/config';
import { getDictionary } from './i18n/dictionary';

type Parameter = { name: string; in: string };
const spec = buildOpenApiDocument() as unknown as {
  paths: Record<string, Record<string, { parameters?: Parameter[] }>>;
};

describe('navegação', () => {
  it('cada guia tem um caminho e um id únicos em /docs', () => {
    const hrefs = DOCS_NAV.map((d) => d.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(new Set(DOCS_NAV.map((d) => d.id)).size).toBe(DOCS_NAV.length);
    for (const h of hrefs) expect(h.startsWith('/docs')).toBe(true);
  });

  it('todo guia tem rótulo e descrição nos três idiomas', () => {
    for (const locale of LOCALES) {
      const nav = getDictionary(locale).code.docsNav;
      expect(Object.keys(nav).sort()).toEqual(DOCS_NAV.map((d) => d.id).sort());
    }
  });

  it('âncora da referência é estável', () => {
    expect(operationAnchor('GET', '/v1/teams/{id}/overview')).toBe('get-v1-teams-id-overview');
  });
});

describe('seções dos guias', () => {
  it('os títulos saem do dicionário de cada idioma', () => {
    for (const locale of LOCALES) {
      const t = getDictionary(locale);
      for (const guide of docGuides(t)) {
        expect(guide.label).toBe(t.code.docsNav[guide.id].label);
        for (const s of guide.sections) expect(s.title, `${locale} ${guide.href}#${s.id}`).not.toBe(s.id);
      }
    }
    expect(docSections('concepts', getDictionary('en')).map((s) => s.id)).toContain('cache');
  });
});

describe('referência (OpenAPI → árvore e busca)', () => {
  it('vídeos relacionados ficam fora do documento publicado até decisão do dono', () => {
    const published = JSON.stringify(buildOpenApiDocument());
    expect(published).not.toMatch(/related|relacionad/i);
  });

  const tags = apiReferenceTags(getDictionary('pt-BR'));

  it('cobre todas as operações do documento, cada uma com âncora única', () => {
    const total = Object.values(spec.paths).reduce((n, item) => n + Object.keys(item).length, 0);
    const anchors = tags.flatMap((t) => t.operations.map((o) => o.anchor));
    expect(anchors).toHaveLength(total);
    expect(new Set(anchors).size).toBe(anchors.length);
    expect(tags[0]?.name).toBe('Catálogo');
    expect(tagId('Teams and people')).toBe('tag-teams-and-people');
  });

  it('curl com os parâmetros obrigatórios e link do Scalar por operação', () => {
    const ops = tags.flatMap((t) => t.operations);
    const search = ops.find((o) => o.route === '/v1/search');
    expect(search?.tag).toBe('Busca');
    expect(search?.curl).toContain('/v1/search?q=verdao');
    expect(search?.curl).toContain('x-galaxie-key: SUA_CHAVE');
    expect(scalarUrl('Teams and people', 'get', '/v1/teams')).toMatch(
      /\/docs#tag\/teams-and-people\/GET\/v1\/teams$/,
    );
    expect(ops.find((o) => o.route === '/v1/account/keys/rotate')?.curl.startsWith('curl -X POST ')).toBe(
      true,
    );
  });
});
