import { describe, expect, it } from 'vitest';
import { MemoryChatRoomStats, ROOM_LEASE_MS } from './room-stats.js';

describe('pico da sala (#987)', () => {
  it('guarda o maior número de pessoas na sala, o estouro e o total do cliente', async () => {
    let now = 1_000;
    const s = new MemoryChatRoomStats(() => now);
    expect(await s.join('t1', 'j1', 'c1', false)).toEqual({ room: 1, tenant: 1 });
    expect(await s.join('t1', 'j2', 'c2', false)).toEqual({ room: 1, tenant: 2 });
    expect(await s.join('t1', 'j1', 'c3', true)).toEqual({ room: 2, tenant: 3 });
    await s.leave('t1', 'j1', 'c1');
    now = 2_000;
    expect(await s.join('t1', 'j1', 'c4', true)).toEqual({ room: 2, tenant: 3 });
    const rows = await s.drain();
    const j1 = rows.find((r) => r.eventId === 'j1')!;
    expect(j1).toEqual({
      tenantId: 't1',
      eventId: 'j1',
      peakConnections: 2,
      peakAt: new Date(1_000),
      overflowConnections: 2,
      firstOverflowAt: new Date(1_000),
    });
    expect(await s.drain()).toEqual([]);
    await s.requeue([j1]);
    expect((await s.drain()).map((r) => r.eventId)).toEqual(['j1']);
  });

  it('conexão sem heartbeat sai da conta quando o lease vence; renovada fica', async () => {
    let now = 0;
    const s = new MemoryChatRoomStats(() => now);
    await s.join('t1', 'j1', 'a', false);
    await s.join('t1', 'j1', 'b', false);
    now = ROOM_LEASE_MS - 1;
    await s.renew('t1', 'j1', 'b');
    now = ROOM_LEASE_MS + 1;
    expect(await s.join('t1', 'j1', 'c', false)).toEqual({ room: 2, tenant: 2 });
  });

  it('conexão que perdeu o lease volta a contar no heartbeat seguinte', async () => {
    let now = 0;
    const s = new MemoryChatRoomStats(() => now);
    await s.join('t1', 'j1', 'a', false);
    now = ROOM_LEASE_MS + 1;
    expect(await s.join('t1', 'j1', 'b', false)).toEqual({ room: 1, tenant: 1 });
    await s.renew('t1', 'j1', 'a');
    expect(await s.join('t1', 'j1', 'c', false)).toEqual({ room: 3, tenant: 3 });
  });

  it('sala parada há 2 dias sai da memória', async () => {
    let now = 0;
    const s = new MemoryChatRoomStats(() => now);
    await s.join('t1', 'j1', 'a', false);
    await s.leave('t1', 'j1', 'a');
    expect(await s.drain()).toHaveLength(1);
    now = 3 * 24 * 3_600_000;
    await s.drain();
    await s.requeue([{ tenantId: 't1', eventId: 'j1' }]);
    expect(await s.drain()).toEqual([]);
  });
});
