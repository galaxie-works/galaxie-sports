import type { Redis } from 'ioredis';
import { describe, expect, it, vi } from 'vitest';
import { RedisResponseCache } from './store.js';

/** Valkey falso com o que o purge usa: o SSCAN pagina o conjunto (e repete um membro, como o real pode fazer). */
function fakeRedis(members: string[]) {
  const purgedKeys: string[] = [];
  const calls: string[] = [];
  const redis = {
    defineCommand: vi.fn(),
    galaxieCacheSet: vi.fn(),
    galaxieCachePurge: vi.fn(async (_n: number, ...keys: string[]) => {
      purgedKeys.push(...keys);
      return keys.length;
    }),
    incr: vi.fn(async () => 1),
    multi: () => ({ set: vi.fn(), exec: vi.fn(async () => []) }),
    sscan: vi.fn(async (_key: string, cursor: string, _count: string, n: number) => {
      calls.push(`sscan:${cursor}`);
      const start = Number(cursor);
      const page = members.slice(start, start + n);
      const next = start + n >= members.length ? '0' : String(start + n);
      // repete o último membro da página anterior, como o SSCAN pode devolver
      return [next, start > 0 ? [members[start - 1]!, ...page] : page];
    }),
    smembers: vi.fn(async () => members),
    unlink: vi.fn(async (key: string) => {
      calls.push(`unlink:${key}`);
      return 1;
    }),
    del: vi.fn(async () => 1),
  };
  return { redis: redis as unknown as Redis, raw: redis, purgedKeys, calls };
}

describe('RedisResponseCache.purgeTags (#2203)', () => {
  it('lê a tag larga aos poucos (SSCAN) e apaga o conjunto com UNLINK, sem SMEMBERS nem DEL', async () => {
    const members = Array.from({ length: 1_234 }, (_, i) => `gs:cache:k${i}`);
    const { redis, raw, purgedKeys, calls } = fakeRedis(members);
    const cache = new RedisResponseCache(redis);
    expect(await cache.purgeTags(['competition:1'])).toBe(1_234);
    expect(new Set(purgedKeys).size).toBe(1_234);
    expect(purgedKeys).toHaveLength(1_234); // membro repetido entre páginas não vai duas vezes
    expect(raw.sscan).toHaveBeenCalledTimes(3);
    expect(Math.max(...raw.galaxieCachePurge.mock.calls.map((c) => c.length - 1))).toBeLessThanOrEqual(50);
    expect(raw.smembers).not.toHaveBeenCalled();
    expect(raw.del).not.toHaveBeenCalled();
    expect(calls.at(-1)).toBe('unlink:gs:tag:competition:1');
  });

  it('tag vazia: um SSCAN e o UNLINK', async () => {
    const { redis, raw } = fakeRedis([]);
    expect(await new RedisResponseCache(redis).purgeTags(['x'])).toBe(0);
    expect(raw.sscan).toHaveBeenCalledTimes(1);
    expect(raw.galaxieCachePurge).not.toHaveBeenCalled();
    expect(raw.unlink).toHaveBeenCalledWith('gs:tag:x');
  });
});
