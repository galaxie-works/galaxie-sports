import type { Database } from '@galaxie/db';
import { describe, expect, it } from 'vitest';
import { ChatHub, removedRoomKey, type ChatBatch } from './hub.js';
import { ChatVisibilityFeed } from './visibility-feed.js';

const T = '0190a1b2-0000-7000-8000-000000000001';
const R = '0190a1b2-0000-7000-8000-000000000002';
const F = '0190a1b2-0000-7000-8000-000000000003';
const M = '0190a1b2-0000-7000-8000-000000000004';
const notice = (hidden: boolean, at: number) => ({
  tenantId: T,
  roomId: R,
  fixtureId: F,
  messageId: M,
  hidden,
  at,
});

describe('ChatVisibilityFeed (#1705)', () => {
  it('tirada manda chat.removed às conexões da instância e tira a devolução da fila', async () => {
    const hub = new ChatHub();
    const removed: ChatBatch[] = [];
    const room: ChatBatch[] = [];
    hub.subscribe(removedRoomKey(T, F), (b) => removed.push(b));
    hub.subscribe(ChatHub.roomKey(T, F), (b) => room.push(b));
    const feed = new ChatVisibilityFeed({ db: {} as Database, hub, listen: false });
    await hub.enqueueReleased(ChatHub.roomKey(T, F), { id: M, body: 'x' }, 10);
    await feed.handle(notice(true, 20));
    expect(removed.map((b) => b.messages)).toEqual([[{ id: M }]]);
    await hub.tick();
    expect(room).toEqual([]);
  });

  it('tirada atrasada nesta instância, com devolução mais nova: não tira da tela nem da fila', async () => {
    const hub = new ChatHub();
    const removed: ChatBatch[] = [];
    const room: ChatBatch[] = [];
    hub.subscribe(removedRoomKey(T, F), (b) => removed.push(b));
    hub.subscribe(ChatHub.roomKey(T, F), (b) => room.push(b));
    const feed = new ChatVisibilityFeed({ db: {} as Database, hub, listen: false });
    await hub.enqueueReleased(ChatHub.roomKey(T, F), { id: M, body: 'x' }, 30);
    await feed.handle(notice(true, 20));
    expect(removed).toEqual([]);
    await hub.tick();
    expect(room[0]!.messages).toEqual([{ released: true, id: M, body: 'x' }]);
  });
});
