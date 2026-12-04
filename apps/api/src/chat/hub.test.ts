import { describe, expect, it } from 'vitest';
import { selectCrowd, ChatHub, type ChatBatch } from './hub.js';

const msg = (id: string) => ({
  id,
  body: id,
  author: { profile_id: '0190f1c0-0000-7000-8000-0000000000b1', nickname: 'T', avatar_url: null },
  created_at: '2026-11-12T00:00:00.000Z',
});

describe('ChatHub em memória', () => {
  it('junta as mensagens da sala num lote por ciclo, numerado, só para a sala certa', async () => {
    const hub = new ChatHub({ historySize: 2 });
    const got: ChatBatch[] = [];
    const other: ChatBatch[] = [];
    hub.subscribe('t1:j1', (b) => got.push(b));
    hub.subscribe('t2:j1', (b) => other.push(b));
    await hub.enqueue('t1:j1', msg('a'));
    await hub.enqueue('t1:j1', msg('b'));
    await hub.tick();
    expect(got).toEqual([
      { room: 't1:j1', epoch: expect.any(String), id: 1, messages: [msg('a'), msg('b')] },
    ]);
    expect(other).toEqual([]);
    await hub.tick();
    expect(got).toHaveLength(1);
  });

  it('métricas (#980): salas com gente por tenant e a entrega de cada lote de sala do torcedor', async () => {
    const seen: Array<{ room: string; listeners: number; at: number }> = [];
    const hub = new ChatHub({
      now: () => 5_000,
      onDelivered: (b, listeners, at) => seen.push({ room: b.room, listeners, at }),
    });
    const offA = hub.subscribe('t1:j1', () => {});
    hub.subscribe('t1:j1', () => {});
    hub.subscribe('t2:j9', () => {});
    hub.subscribe('react:t1:j1', () => {});
    hub.subscribe('game:j1', () => {});
    // a mesma conexão ouve as salas auxiliares; elas não contam nem viram tenant
    hub.subscribe('removed:t1:j1', () => {});
    hub.subscribe('poll:t1:j1', () => {});
    hub.subscribe('highlight:t1:j1', () => {});
    expect([...hub.rooms()]).toEqual([
      { tenant: 't1', listeners: 2 },
      { tenant: 't2', listeners: 1 },
    ]);
    await hub.enqueue('t1:j1', msg('a'));
    await hub.enqueue('game:j1', msg('g'));
    await hub.enqueue('t3:j1', msg('ninguém ouve'));
    await hub.broadcast('react:t1:j1', { fire: 1 });
    await hub.broadcast('removed:t1:j1', { ids: ['a'] });
    await hub.broadcast('poll:t1:j1', { id: 'p' });
    hub.deliverLocal('highlight:t1:j1', { highlights: [] });
    await hub.tick();
    expect(seen).toEqual([{ room: 't1:j1', listeners: 2, at: 5_000 }]);
    offA();
    expect([...hub.rooms()][0]).toEqual({ tenant: 't1', listeners: 1 });
  });

  it('since devolve o que faltou e avisa quando saiu do histórico', async () => {
    const hub = new ChatHub({ historySize: 2 });
    for (const id of ['a', 'b', 'c']) {
      await hub.enqueue('r', msg(id));
      await hub.tick();
    }
    const latest = await hub.latest('r');
    expect(latest.id).toBe(3);
    const at = (id: number) => ({ epoch: latest.epoch, id });
    const ok = await hub.since('r', at(2));
    expect(ok).toMatchObject({ complete: true });
    expect(ok.batches.map((b) => b.id)).toEqual([3]);
    const lost = await hub.since('r', at(0));
    expect(lost.complete).toBe(false);
    expect(lost.batches.map((b) => b.id)).toEqual([2, 3]);
    expect((await hub.since('r', at(3))).complete).toBe(true);
    // época diferente ou cursor à frente da sala: não emenda
    expect((await hub.since('r', { epoch: '1', id: 2 })).complete).toBe(false);
    expect((await hub.since('r', at(9))).complete).toBe(false);
  });

  it('limita a fila da sala: saem as mais antigas', async () => {
    const hub = new ChatHub({ maxQueue: 2 });
    const got: ChatBatch[] = [];
    hub.subscribe('r', (b) => got.push(b));
    for (const id of ['a', 'b', 'c']) await hub.enqueue('r', msg(id));
    await hub.tick();
    expect((got[0]!.messages as { id: string }[]).map((m) => m.id)).toEqual(['b', 'c']);
  });

  it('limita o tamanho do lote', async () => {
    const hub = new ChatHub({ maxPerBatch: 2 });
    const got: ChatBatch[] = [];
    hub.subscribe('r', (b) => got.push(b));
    for (const id of ['a', 'b', 'c']) await hub.enqueue('r', msg(id));
    await hub.tick();
    await hub.tick();
    expect(got.map((b) => b.messages.length)).toEqual([2, 1]);
  });

  it('modo multidão (#979): fila cheia vira seleção, um por autor primeiro; desliga depois do tempo', async () => {
    let now = 0;
    const hub = new ChatHub({ crowdThreshold: 10, crowdHoldMs: 5_000, crowdMax: 4, now: () => now });
    const got: ChatBatch[] = [];
    hub.subscribe('r', (b) => got.push(b));
    // "a" fala muito; "b" uma vez; "c" duas
    const m = (id: string, author: string) => ({ id, body: 'x'.repeat(20), author: { profile_id: author } });
    for (let i = 0; i < 12; i++) await hub.enqueue('r', m(`m${i}`, i < 9 ? 'a' : i === 9 ? 'b' : 'c'));
    await hub.tick();
    const first = got[0]!;
    expect(first.crowd).toBe(true);
    expect(first.omitted).toBe(8);
    const ids = (first.messages as { id: string }[]).map((x) => x.id);
    // a mais nova de cada autor primeiro (c, b, a), depois a mais nova que sobrou; na ordem em que chegaram
    expect(ids).toEqual(['m8', 'm9', 'm10', 'm11']);
    // a fila inteira saiu: nada fica para o próximo lote
    await hub.tick();
    expect(got).toHaveLength(1);
    // ainda no modo (prazo), mesmo com pouca mensagem; depois do prazo volta ao lote inteiro
    await hub.enqueue('r', m('n1', 'a'));
    await hub.tick();
    expect(got[1]!.crowd).toBe(true);
    now = 6_000;
    await hub.enqueue('r', m('n2', 'a'));
    await hub.enqueue('r', m('n3', 'a'));
    await hub.tick();
    expect(got[2]!.crowd).toBeUndefined();
    expect(got[2]!.messages).toHaveLength(2);
  });

  it('modo multidão respeita os bytes e nunca vale para a sala do jogo', async () => {
    const big = (id: string, author: string) => ({
      id,
      body: 'x'.repeat(400),
      author: { profile_id: author },
    });
    expect(
      selectCrowd([big('1', 'a'), big('2', 'b'), big('3', 'c'), big('4', 'd')], 15, 1_024).map((x) => x.id),
    ).toEqual(['3', '4']);
    // uma só maior que o orçamento ainda sai
    expect(selectCrowd([{ id: 'g', body: 'x'.repeat(2_000) }], 15, 1_024)).toHaveLength(1);
    const hub = new ChatHub({ crowdThreshold: 2 });
    const got: ChatBatch[] = [];
    hub.subscribe('game:j1', (b) => got.push(b));
    for (const id of ['g1', 'g2', 'g3']) await hub.enqueue('game:j1', msg(id));
    await hub.tick();
    expect(got[0]!.crowd).toBeUndefined();
    expect(got[0]!.messages).toHaveLength(3);
  });

  it('liberada pela moderação (#1705): entra sempre no lote, mesmo no modo multidão', async () => {
    const hub = new ChatHub({ crowdThreshold: 3, crowdMax: 2 });
    const got: ChatBatch[] = [];
    hub.subscribe('r', (b) => got.push(b));
    const m = (id: string, author: string) => ({ id, body: 'x', author: { profile_id: author } });
    await hub.enqueueReleased('r', { ...m('velha', 'z'), released: false }, 1);
    for (let i = 0; i < 5; i++) await hub.enqueue('r', m(`m${i}`, `a${i}`));
    await hub.tick();
    const batch = got[0]!;
    expect(batch.crowd).toBe(true);
    const ids = (batch.messages as { id: string }[]).map((x) => x.id);
    // a liberada mais as 2 do teto; a liberada não gasta o teto
    expect(ids).toEqual(['velha', 'm3', 'm4']);
    expect(batch.omitted).toBe(3);
    // `released` vem primeiro no JSON (o script do Valkey reconhece pelo começo)
    expect(JSON.stringify(batch.messages[0]).startsWith('{"released":true,')).toBe(true);
    expect(
      selectCrowd([{ ...m('k', 'a'), released: true as const }, m('x', 'b')], 0, 0).map((x) => x.id),
    ).toEqual(['k']);
  });

  it('claim sem Valkey sempre deixa (uma instância só)', async () => {
    const hub = new ChatHub();
    expect(await hub.claim('x', 1_000)).toBe(true);
    expect(await hub.claim('x', 1_000)).toBe(true);
  });

  it('dropReleased tira da fila só a devolução da mensagem (#1705)', async () => {
    const hub = new ChatHub();
    const got: ChatBatch[] = [];
    hub.subscribe('r', (b) => got.push(b));
    await hub.enqueue('r', msg('a'));
    await hub.enqueueReleased('r', msg('b'), 10);
    await hub.enqueueReleased('r', msg('c'), 30);
    await hub.dropReleased('r', 'b', 20);
    await hub.dropReleased('r', 'a', 20);
    // tirada mais velha que a devolução (chegou atrasada noutra instância): a devolução fica
    await hub.dropReleased('r', 'c', 20);
    expect(await hub.lastReleasedAt('c')).toBe(30);
    expect(await hub.lastReleasedAt('a')).toBe(0);
    await hub.tick();
    expect((got[0]!.messages as { id: string }[]).map((m) => m.id)).toEqual(['a', 'c']);
  });
});
