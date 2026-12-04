import type { ChatHighlight } from '@galaxie/contracts';
import type { Database } from '@galaxie/db';
import { describe, expect, it } from 'vitest';
import { ChatHighlightFeed, highlightRoomKey } from './highlight-feed.js';
import { ChatHub, type ChatBatch } from './hub.js';

const T = '0190a1b2-0000-7000-8000-000000000001';
const F = '0190a1b2-0000-7000-8000-000000000003';
const H = '0190a1b2-0000-7000-8000-000000000005';
const notice = { tenantId: T, fixtureId: F, highlightId: H, removed: true };
const one: ChatHighlight = {
  id: H,
  body: 'Bem-vindos',
  host_label: 'Clube',
  minute: null,
  created_at: '2026-12-04T16:00:00.000Z',
};
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 5));
};

describe('ChatHighlightFeed (#968)', () => {
  it('leitura que falhou tenta de novo e entrega quando o banco volta', async () => {
    const hub = new ChatHub();
    const got: ChatBatch[] = [];
    hub.subscribe(highlightRoomKey(T, F), (b) => got.push(b));
    let calls = 0;
    const feed = new ChatHighlightFeed({
      db: {} as Database,
      hub,
      listen: false,
      retryMs: 1,
      read: async () => {
        calls += 1;
        if (calls < 3) throw new Error('banco fora');
        return [];
      },
    });
    await feed.handle(notice);
    await until(() => got.length > 0);
    expect(calls).toBe(3);
    expect(got.map((b) => b.messages)).toEqual([[{ highlights: [] }]]);
    await feed.stop();
  });

  it('desiste depois das tentativas e para de tentar no stop', async () => {
    let calls = 0;
    const feed = new ChatHighlightFeed({
      db: {} as Database,
      hub: new ChatHub(),
      listen: false,
      retryMs: 1,
      read: async () => {
        calls += 1;
        throw new Error('banco fora');
      },
    });
    await feed.handle(notice);
    await until(() => calls >= 5);
    await new Promise((r) => setTimeout(r, 30));
    expect(calls).toBe(5);
    await feed.stop();
  });

  it('o aviso troca o retrato curto pela lista relida', async () => {
    let list: ChatHighlight[] = [one];
    const feed = new ChatHighlightFeed({
      db: {} as Database,
      hub: new ChatHub(),
      listen: false,
      read: async () => list,
    });
    expect(await feed.snapshot(T, F)).toEqual([one]);
    list = [];
    // dentro do 1 s do retrato, sem aviso, ainda é o de antes
    expect(await feed.snapshot(T, F)).toEqual([one]);
    await feed.handle(notice);
    expect(await feed.snapshot(T, F)).toEqual([]);
    await feed.stop();
  });

  it('na reconexão do canal, relê e entrega de novo só as salas com torcedor nesta instância', async () => {
    const hub = new ChatHub();
    const got: ChatBatch[] = [];
    hub.subscribe(highlightRoomKey(T, F), (b) => got.push(b));
    hub.subscribe(ChatHub.roomKey(T, F), () => {});
    const reads: string[] = [];
    const feed = new ChatHighlightFeed({
      db: {} as Database,
      hub,
      listen: false,
      read: async (tenantId, fixtureId) => {
        reads.push(`${tenantId}:${fixtureId}`);
        return [one];
      },
    });
    await feed.resync();
    expect(reads).toEqual([`${T}:${F}`]);
    expect(got.map((b) => b.messages)).toEqual([[{ highlights: [one] }]]);
    await feed.stop();
  });
});
