import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { CardArtVariants } from '@galaxie/db';
import { InMemoryObjectStore } from '../assets/object-store.js';
import { importCardArt, matchCardFiles } from './card-art-import.js';

const png = (w = 768, h = 1024) =>
  sharp({ create: { width: w, height: h, channels: 3, background: { r: 10, g: 120, b: 200 } } })
    .png()
    .toBuffer();

describe('matchCardFiles', () => {
  it('pela chave da Carta e, na falta, pelo id da criação (só quando um arquivo tem o id)', () => {
    const files = [
      'common.a.1.png',
      'Magnific_iGx5l573uK_1k.png',
      'x_dup1_a.png',
      'x_dup1_b.png',
      'notes.txt',
    ];
    const m = matchCardFiles(
      [
        { key: 'common.a.1', creation: 'zzz' },
        { key: 'common.b.1', creation: 'iGx5l573uK' },
        { key: 'common.c.1', creation: 'dup1' },
      ],
      files,
    );
    expect(Object.fromEntries(m)).toEqual({
      'common.a.1': 'common.a.1.png',
      'common.b.1': 'Magnific_iGx5l573uK_1k.png',
    });

    // key.png e key.jpg juntos, ou o mesmo id da criação para duas Cartas: ambíguo, nenhuma leva arquivo
    const amb = matchCardFiles(
      [
        { key: 'common.a.1' },
        { key: 'common.b.1', creation: 'same' },
        { key: 'common.c.1', creation: 'same' },
      ],
      ['common.a.1.png', 'common.a.1.jpg', 'x_same_1k.png'],
    );
    expect(amb.size).toBe(0);
  });
});

describe('importCardArt (#1838)', () => {
  it('sobe os 4 arquivos, liga a arte e pula na segunda vez; recusa Carta fora do Catálogo ou de outra raridade', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cartas-'));
    writeFileSync(join(dir, 'Magnific_abc123_1k.png'), await png());
    writeFileSync(join(dir, 'common.b.1.png'), await png());
    const objects = new InMemoryObjectStore();
    const saved = new Map<string, CardArtVariants>();
    const deps = {
      objects,
      catalog: async () =>
        new Map([
          ['common.a.1', { rarity: 'common', artSha256: saved.get('common.a.1')?.png.sha256 ?? null }],
          ['common.b.1', { rarity: 'rare', artSha256: null }],
        ]),
      save: async (k: string, art: CardArtVariants) => saved.set(k, art),
    };
    const entries = [
      { key: 'common.a.1', rarity: 'common', creation: 'abc123' },
      { key: 'common.b.1', rarity: 'common' },
      { key: 'common.c.1', rarity: 'common' },
    ];
    const first = await importCardArt(dir, entries, deps);
    expect(first.map((o) => o.status)).toEqual(['saved', 'rarity_mismatch', 'not_in_catalog']);
    expect(objects.objects.size).toBe(4);
    expect(saved.get('common.a.1')!.webp['120']).toMatchObject({ width: 120, height: 160 });
    const again = await importCardArt(dir, entries.slice(0, 1), deps);
    expect(again.map((o) => o.status)).toEqual(['unchanged']);
    const plan = await importCardArt(
      dir,
      [{ key: 'common.b.1' }],
      { ...deps, catalog: async () => new Map([['common.b.1', { rarity: 'rare', artSha256: null }]]) },
      { plan: true },
    );
    expect(plan.map((o) => o.status)).toEqual(['planned']);
    expect(objects.objects.size).toBe(4);
  });
});
