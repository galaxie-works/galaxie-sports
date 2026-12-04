import { randomBytes, randomUUID } from 'node:crypto';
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

// do tamanho de uma mensagem real: ids UUID, apelido, avatar no CDN, texto de 60 caracteres (~350 bytes)
const authorIds = Array.from({ length: 40 }, () => randomUUID());
const msg = (n: number, author: number) => ({
  id: randomUUID(),
  seq: n,
  room_id: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
  body: `Mensagem número ${n} da torcida, `.padEnd(60, 'é'),
  author: {
    profile_id: authorIds[author]!,
    nickname: `Torcedor ${author}`,
    avatar_url: `https://cdn.galaxiesports.com/avatars/${authorIds[author]}.webp`,
  },
  created_at: '2026-12-03T00:00:00.000Z',
});

describe('Chat ao vivo: modo multidão no Valkey (#979)', () => {
  it('200 mensagens num segundo: cada tela recebe um lote de até 15, variado, com a conta do que ficou de fora; o jogo sai inteiro', async () => {
    const hub = new ChatHub({ redis, keyPrefix });
    await hub.start();
    const got: ChatBatch[] = [];
    const game: ChatBatch[] = [];
    hub.subscribe('t1:j1', (b) => got.push(b));
    hub.subscribe('game:j1', (b) => game.push(b));
    try {
      // 200 mensagens de 40 autores (5 cada), mais 3 lances do jogo
      for (let i = 0; i < 200; i++) await hub.enqueue('t1:j1', msg(i, i % 40));
      for (const id of ['g1', 'g2', 'g3']) await hub.enqueue('game:j1', { id, kind: 'goal' });
      await hub.tick();
      for (let i = 0; i < 40 && (!got.length || !game.length); i++)
        await new Promise((r) => setTimeout(r, 25));
      const batch = got[0]!;
      expect(batch.crowd).toBe(true);
      // com mensagem de tamanho real o lote enche pelo número (15), não pelos bytes
      expect(batch.messages.length).toBeGreaterThanOrEqual(14);
      expect(batch.messages.length).toBeLessThanOrEqual(15);
      expect(Buffer.byteLength(JSON.stringify(batch.messages))).toBeLessThanOrEqual(6_200);
      expect(batch.omitted).toBe(200 - batch.messages.length);
      const authors = (batch.messages as ReturnType<typeof msg>[]).map((m) => m.author.profile_id);
      expect(new Set(authors).size).toBe(authors.length);
      // as mais novas, na ordem em que chegaram
      const ids = (batch.messages as ReturnType<typeof msg>[]).map((m) => m.seq);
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

  it('liberada pela moderação (#1705): entra no lote do Valkey mesmo no modo multidão, sem gastar o teto; claim só uma vez', async () => {
    const hub = new ChatHub({ redis, keyPrefix });
    await hub.start();
    const got: ChatBatch[] = [];
    hub.subscribe('t1:j2', (b) => got.push(b));
    try {
      const old = { ...msg(-1, 39), created_at: '2026-12-02T00:00:00.000Z' };
      expect(await hub.claim(`released:${old.id}:1`, 5_000)).toBe(true);
      expect(await hub.claim(`released:${old.id}:1`, 5_000)).toBe(false);
      await hub.enqueueReleased('t1:j2', old, 300);
      // tirada mais velha que a devolução (chegou atrasada noutra instância): a devolução fica
      await hub.dropReleased('t1:j2', old.id, 200);
      expect(await hub.lastReleasedAt(old.id)).toBe(300);
      // tirada de novo depois de devolvida, antes do lote: some da fila; a outra devolvida fica
      const again = msg(-2, 38);
      await hub.enqueueReleased('t1:j2', again, 100);
      await hub.dropReleased('t1:j2', again.id, 150);
      for (let i = 0; i < 200; i++) await hub.enqueue('t1:j2', msg(i, i % 39));
      await hub.tick();
      for (let i = 0; i < 40 && !got.length; i++) await new Promise((r) => setTimeout(r, 25));
      const batch = got[0]!;
      expect(batch.crowd).toBe(true);
      const list = batch.messages as Array<ReturnType<typeof msg> & { released?: boolean }>;
      expect(list[0]).toMatchObject({ id: old.id, released: true });
      // a liberada mais a seleção normal (até 15)
      expect(list.filter((m) => !m.released).length).toBeGreaterThanOrEqual(14);
      expect(list.filter((m) => !m.released).length).toBeLessThanOrEqual(15);
      expect(batch.omitted).toBe(201 - list.length);
    } finally {
      await hub.stop();
    }
  });
});
