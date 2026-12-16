import { describe, expect, it } from 'vitest';
import { forEachLimit } from './concurrency.js';

describe('forEachLimit (#2080)', () => {
  it('roda todos, nunca mais que o limite ao mesmo tempo', async () => {
    let running = 0;
    let peak = 0;
    const done: number[] = [];
    await forEachLimit([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5 * (8 - n)));
      done.push(n);
      running--;
    });
    expect(peak).toBe(3);
    expect([...done].sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('lista vazia e limite 1 funcionam como o for sequencial', async () => {
    await forEachLimit([], 3, async () => {
      throw new Error('não deveria rodar');
    });
    const order: number[] = [];
    await forEachLimit([1, 2, 3], 1, async (n) => {
      await new Promise((r) => setTimeout(r, 4 - n));
      order.push(n);
    });
    expect(order).toEqual([1, 2, 3]);
  });
});
