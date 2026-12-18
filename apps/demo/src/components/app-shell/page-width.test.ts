import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '../..');

/**
 * Telas do console: a largura é a da área disponível; quem limita é o componente, como um parágrafo ou um diálogo
 * (#2672). As molduras comuns de Ajustes moram em components/admin.
 */
const pages = [
  ...readdirSync(join(SRC, 'app/[locale]/(app)'), { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('page.tsx'))
    .map((f) => join('app/[locale]/(app)', f)),
  'components/admin/ops-view-page.tsx',
  'components/admin/soon-page.tsx',
];

describe('largura das telas do console', () => {
  it('encontra as páginas', () => {
    expect(pages.length).toBeGreaterThan(80);
  });

  it.each(pages)('%s não prende o conteúdo numa coluna estreita', (file) => {
    const source = readFileSync(join(SRC, file), 'utf8');
    const narrow = (source.match(/(["'`])[^"'`\n]*\1/g) ?? []).filter(
      (s) =>
        (/\bmx-auto\b/.test(s) && /\bmax-w-/.test(s)) ||
        (/\bw-full\b/.test(s) && /\bmax-w-[3-7]xl\b/.test(s)),
    );
    expect(narrow).toEqual([]);
  });

  it('nenhuma moldura (Frame) das telas tem largura máxima de página', () => {
    const panels = ['components/admin', 'components/client'].flatMap((dir) =>
      readdirSync(join(SRC, dir), { recursive: true, encoding: 'utf8' })
        .filter((f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx'))
        .map((f) => join(dir, f)),
    );
    const narrow = [...pages, ...panels].filter((file) =>
      /<Frame(Panel)?\b[^>]*\bmax-w-[3-7]xl\b/.test(readFileSync(join(SRC, file), 'utf8')),
    );
    expect(narrow).toEqual([]);
  });
});
