import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { FastifyRequest } from 'fastify';
import { describe, expect, it } from 'vitest';

import { cacheKeyFor } from './http.js';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROUTE_DIRS = ['routes', 'routes/v1'];

/** Fecha o parêntese aberto em `open` (contagem simples; basta para o código das rotas). */
function closeParen(s: string, open: number): number {
  let depth = 0;
  for (let j = open; j < s.length; j++) {
    if (s[j] === '(') depth++;
    else if (s[j] === ')' && --depth === 0) return j;
  }
  return s.length;
}

/** Texto do `vary: [...]` do `sendCached` em `at`, até `end`. */
function varyOf(s: string, at: number, end: number): string {
  const v = s.indexOf('vary:', at);
  if (v < 0 || v > end) return '';
  const open = s.indexOf('[', v);
  let depth = 0;
  for (let j = open; j < s.length; j++) {
    if (s[j] === '[') depth++;
    else if (s[j] === ']' && --depth === 0) return s.slice(open, j + 1);
  }
  return '';
}

/** Cada `sendCached` das rotas: o handler lê o fuso? o `vary` o leva? */
function cachedRoutes() {
  const files = ROUTE_DIRS.flatMap((d) =>
    readdirSync(join(SRC, d))
      .filter((f) => f.endsWith('.ts') && !f.includes('.test.'))
      .map((f) => join(SRC, d, f)),
  );
  return files.flatMap((file) => {
    const s = readFileSync(file, 'utf8');
    const routes = [...s.matchAll(/app\.(?:get|post|put|patch|delete)\(/g)].map((m) => m.index);
    return [...s.matchAll(/sendCached\(/g)].map((m) => {
      const at = m.index;
      const start = Math.max(-1, ...routes.filter((r) => r < at));
      const end = start < 0 ? s.length : closeParen(s, s.indexOf('(', start));
      const handler = s.slice(Math.max(0, start), end);
      return {
        where: `${relative(SRC, file)}:${s.slice(0, at).split('\n').length}`,
        readsTz: /\btz\b/.test(handler),
        varyTz: /\btz\b/.test(varyOf(s, at, end)),
      };
    });
  });
}

describe('o fuso na chave do cache (#2177)', () => {
  it('toda rota com cache que lê o tz o põe no vary (a chave não leva o tz da query)', () => {
    const all = cachedRoutes();
    expect(all.length).toBeGreaterThan(50);
    expect(all.filter((r) => r.readsTz && !r.varyTz).map((r) => r.where)).toEqual([]);
  });

  it('o tz da query não muda a chave; o vary sim', () => {
    const req = (query: Record<string, unknown>) =>
      ({ method: 'GET', url: '/v1/teams/t1/squad', query }) as unknown as FastifyRequest;
    const sp = req({ locale: 'pt-BR', tz: 'America/Sao_Paulo' });
    const tokyo = req({ locale: 'pt-BR', tz: 'Asia/Tokyo' });
    expect(cacheKeyFor(sp)).toBe(cacheKeyFor(tokyo));
    expect(cacheKeyFor(sp)).toBe(cacheKeyFor(req({ locale: 'pt-BR' })));
    expect(cacheKeyFor(sp, ['America/Sao_Paulo'])).not.toBe(cacheKeyFor(tokyo, ['Asia/Tokyo']));
    expect(cacheKeyFor(sp)).not.toBe(cacheKeyFor(req({ locale: 'es-AR', tz: 'America/Sao_Paulo' })));
  });
});
