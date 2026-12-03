import { randomBytes } from 'node:crypto';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ChatHub, type ChatBatch } from '../src/chat/hub.js';

const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
const keyPrefix = `gs-test-${randomBytes(4).toString('hex')}:`;
let redis: Redis;

beforeAll(() => {
  redis = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
});

afterAll(async () => {
  const keys = await redis.keys(`${keyPrefix}*`);
  if (keys.length) await redis.del(...keys);
  redis.disconnect();
});

const msg = (id: string, author: string, body = 'x'.repeat(30)) => ({
  id,
  body,
  author: { profile_id: author, nickname: 'T', avatar_url: null },
  created_at: '2026-12-03T00:00:00.000Z',
});

describe('Chat ao vivo: modo multidão no Valkey (#979)', () => {
  it('200 mensagens num segundo: cada tela recebe um lote de até ~1 KB, variado; o jogo sai inteiro', async () => {
    const hub = new ChatHub({ redis, keyPrefix });
    await hub.start();
    const got: ChatBatch[] = [];
    const game: ChatBatch[] = [];
    hub.subscribe('t1:j1', (b) => got.push(b));
    hub.subscribe('game:j1', (b) => game.push(b));
    try {
      // 200 mensagens de 40 autores (5 cada), mais 3 lances do jogo
      for (let i = 0; i < 200; i++) await hub.enqueue('t1:j1', msg(`m${i}`, `a${i % 40}`));
      for (const id of ['g1', 'g2', 'g3']) await hub.enqueue('game:j1', { id, kind: 'goal' });
      await hub.tick();
      for (let i = 0; i < 40 && (!got.length || !game.length); i++)
        await new Promise((r) => setTimeout(r, 25));
      const batch = got[0]!;
      expect(batch.crowd).toBe(true);
      expect(batch.messages.length).toBeGreaterThan(1);
      expect(batch.messages.length).toBeLessThanOrEqual(15);
      expect(Buffer.byteLength(JSON.stringify(batch.messages))).toBeLessThanOrEqual(1_100);
      const authors = (batch.messages as ReturnType<typeof msg>[]).map((m) => m.author.profile_id);
      expect(new Set(authors).size).toBe(authors.length);
      // as mais novas, na ordem em que chegaram
      const ids = (batch.messages as ReturnType<typeof msg>[]).map((m) => Number(m.id.slice(1)));
      expect(ids).toEqual([...ids].sort((a, b) => a - b));
      expect(ids.at(-1)).toBe(199);
      // a fila saiu inteira: o próximo ciclo não manda resto
      await hub.tick();
      await new Promise((r) => setTimeout(r, 50));
      expect(got).toHaveLength(1);
      // o jogo nunca entra na seleção
      expect(game[0]!.crowd).toBeUndefined();
      expect(game[0]!.messages).toHaveLength(3);
      // a reconexão recebe o mesmo lote, marcado
      const { batches } = await hub.since('t1:j1', { epoch: batch.epoch, id: 0 });
      expect(batches[0]).toMatchObject({ crowd: true, id: batch.id });
    } finally {
      await hub.stop();
    }
  });
});
