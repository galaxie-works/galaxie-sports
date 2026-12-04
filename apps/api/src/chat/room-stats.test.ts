import { describe, expect, it } from 'vitest';
import {
  MemoryChatRoomStats,
  MIN_CONTENT_RETENTION_MS,
  ROOM_LEASE_MS,
  reportMessagesComplete,
} from './room-stats.js';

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
      version: '3',
      tenantId: 't1',
      eventId: 'j1',
      peakConnections: 2,
      peakAt: new Date(1_000),
      overflowConnections: 2,
      firstOverflowAt: new Date(1_000),
    });
    // sem confirmar, a leitura volta (a instância caiu entre ler e gravar)
    expect((await s.drain()).map((r) => r.eventId).sort()).toEqual(['j1', 'j2']);
    await s.ack(rows);
    expect(await s.drain()).toEqual([]);
  });

  it('entrada depois da leitura mantém a sala para a próxima gravação', async () => {
    const s = new MemoryChatRoomStats(() => 0);
    await s.join('t1', 'j1', 'a', false);
    const read = await s.drain();
    await s.join('t1', 'j1', 'b', false);
    await s.ack(read);
    expect((await s.drain()).map((r) => r.peakConnections)).toEqual([2]);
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
    const read = await s.drain();
    expect(read).toHaveLength(1);
    await s.ack(read);
    now = 3 * 24 * 3_600_000;
    await s.drain();
    // o hash saiu: a sala que voltar ao conjunto por engano não tem leitura e sai de novo
    await s.ack([]);
    expect(await s.drain()).toEqual([]);
  });
});

describe('relatório de fim de jogo (#987 parte 2)', () => {
  it('conta as mensagens só enquanto o apagamento pelo prazo não pode ter chegado na sala', () => {
    const opensAt = 10_000;
    expect(reportMessagesComplete(opensAt, opensAt + 3 * 3_600_000)).toBe(true);
    expect(reportMessagesComplete(opensAt, opensAt + MIN_CONTENT_RETENTION_MS - 1)).toBe(true);
    // a mensagem mais velha pode ter saído: a contagem seria parcial
    expect(reportMessagesComplete(opensAt, opensAt + MIN_CONTENT_RETENTION_MS)).toBe(false);
  });
});
