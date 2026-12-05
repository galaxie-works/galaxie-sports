import { describe, expect, it } from 'vitest';
import { CLUBS, COMPETITIONS, FACE_GRIDS, POLLS, TRIVIA } from './data.js';
import { rng, sample, seedId } from './ids.js';

describe('seedId', () => {
  const at = new Date('2026-12-01T10:00:00Z');

  it('repete o mesmo id para a mesma chave e data (seed idempotente)', () => {
    expect(seedId('post:1', at)).toBe(seedId('post:1', at));
    expect(seedId('post:1', at)).not.toBe(seedId('post:2', at));
  });

  it('é um UUID v7 que ordena pela data', () => {
    const id = seedId('x', at);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const later = seedId('a', new Date(at.getTime() + 1000));
    expect(id < later).toBe(true);
    expect(parseInt(id.replace(/-/g, '').slice(0, 12), 16)).toBe(at.getTime());
  });
});

describe('rng e sample', () => {
  it('dão as mesmas escolhas com a mesma semente', () => {
    expect(sample(rng('s'), [1, 2, 3, 4, 5], 3)).toEqual(sample(rng('s'), [1, 2, 3, 4, 5], 3));
    expect(new Set(sample(rng('s'), [1, 2, 3, 4, 5], 5)).size).toBe(5);
  });
});

describe('dados do seed', () => {
  it('não repete clube, campeonato nem grade de rosto', () => {
    expect(new Set(CLUBS.map((c) => c.apiId)).size).toBe(CLUBS.length);
    expect(new Set(COMPETITIONS.map((c) => c.apiId)).size).toBe(COMPETITIONS.length);
    const grids = Object.values(FACE_GRIDS).flat();
    expect(new Set(grids).size).toBe(grids.length);
  });

  it('respeita os limites do banco nas enquetes e na trivia', () => {
    for (const lang of ['pt', 'es'] as const) {
      for (const p of POLLS[lang]) expect(p.options.length).toBeGreaterThanOrEqual(2);
      for (const q of TRIVIA[lang]) {
        expect(q.options.length).toBeGreaterThanOrEqual(2);
        expect(q.options.length).toBeLessThanOrEqual(4);
        expect(q.correct).toBeLessThan(q.options.length);
      }
    }
  });
});
