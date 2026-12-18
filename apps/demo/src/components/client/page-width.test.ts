import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

/** Páginas do painel do cliente: a largura é a da área disponível; quem limita é o componente (#2672). */
const ROOT = join(__dirname, '../../app/[locale]/(app)/client');

const pages = readdirSync(ROOT, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx'));

describe('largura das telas do painel do cliente', () => {
  it('encontra as páginas', () => {
    expect(pages.length).toBeGreaterThan(20);
  });

  it.each(pages)('%s não prende o conteúdo numa coluna estreita', (file) => {
    const source = readFileSync(join(ROOT, file), 'utf8');
    const narrow = (source.match(/(["'`])[^"'`\n]*\1/g) ?? []).filter(
      (s) =>
        (/\bmx-auto\b/.test(s) && /\bmax-w-/.test(s)) ||
        (/\bw-full\b/.test(s) && /\bmax-w-[3-7]xl\b/.test(s)),
    );
    expect(narrow).toEqual([]);
  });
});
