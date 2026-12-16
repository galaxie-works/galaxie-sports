import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { routePattern, TZ_FREE_ROUTES } from './edge.js';

/**
 * A lista `TZ_FREE_ROUTES` (#2177) contra o código da API: a borda só pode tirar o `tz` da chave de cache onde o
 * handler não o lê. Lê o código-fonte (o Worker não importa nada do monorepo), como o teste dos locales; o workflow
 * edge-cache.yml roda também quando apps/api/src muda.
 */
const API_SRC = fileURLToPath(new URL('../../../../apps/api/src/', import.meta.url));

/** Todos os .ts da API (fora testes), recursivo. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return f.endsWith('.ts') && !f.includes('.test.') ? [p] : [];
  });
}

/** Fecha o parêntese aberto em `open` (contagem simples; basta para o código das rotas). */
function closeParen(s: string, open: number): number {
  let depth = 0;
  for (let j = open; j < s.length; j++) {
    if (s[j] === '(') depth++;
    else if (s[j] === ')' && --depth === 0) return j;
  }
  return s.length;
}

/** Cada `app.get('<rota>', ...)` da API e se o handler (do `app.get(` ao parêntese que fecha) menciona o `tz`. */
function apiGetRoutes() {
  return sourceFiles(API_SRC).flatMap((file) => {
    const s = readFileSync(file, 'utf8');
    return [...s.matchAll(/app\.get(?:<[^>]*>)?\(\s*['`]([^'`]+)['`]/g)].map((m) => {
      const open = s.indexOf('(', m.index);
      const handler = s.slice(open, closeParen(s, open));
      const cached = handler.indexOf('sendCached(');
      return {
        path: m[1]!,
        where: `${relative(API_SRC, file)}:${s.slice(0, m.index).split('\n').length}`,
        readsTz: /\btz\b|time_?zone/i.test(handler),
        // texto do `vary` do `sendCached` (vazio sem cache): a origem só separa a cópia pelo que está nele
        vary: cached < 0 ? undefined : (/vary:\s*\[([^\]]*)\]/.exec(handler.slice(cached))?.[1] ?? ''),
      };
    });
  });
}

describe('rotas sem fuso da borda contra a API (#2177)', () => {
  const routes = apiGetRoutes();

  it('acha as rotas da API', () => {
    expect(routes.length).toBeGreaterThan(100);
  });

  it('cada rota da lista existe na API', () => {
    const paths = new Set(routes.map((r) => r.path));
    expect(TZ_FREE_ROUTES.filter((r) => !paths.has(r))).toEqual([]);
  });

  it('as rotas da lista com cache na origem não separam a cópia pelo fuso (o mesmo que a chave da API faz)', () => {
    const listed = routes.filter((r) => TZ_FREE_ROUTES.includes(r.path) && r.vary !== undefined);
    expect(listed.length).toBeGreaterThan(20);
    expect(listed.filter((r) => /\btz\b|time_?zone/i.test(r.vary!)).map((r) => r.where)).toEqual([]);
  });

  it('nenhuma rota da API que cai num padrão da lista lê o tz (nem uma rota fixa no lugar do :param)', () => {
    const patterns = TZ_FREE_ROUTES.map(routePattern);
    const wrong = routes.filter((r) => r.readsTz && patterns.some((re) => re.test(r.path)));
    expect(wrong.map((r) => `${r.where} ${r.path}`)).toEqual([]);
  });
});
