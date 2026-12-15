import { describe, expect, it, vi } from 'vitest';

// sessão válida que passa pelo estado da conta e pelo acesso: o teste mira só o teto do corpo (#2136)
vi.mock('@/lib/client/session', () => ({
  readClientContext: vi.fn(async () => ({ tenant: { id: 't1' }, role: 'owner', userId: 'u1' })),
}));
vi.mock('@/lib/client/staff', () => ({ stateBlocksWrite: () => false }));
vi.mock('@/lib/cosmos/assistant-server', async (orig) => ({
  ...(await orig<typeof import('@/lib/cosmos/assistant-server')>()),
  assistantAccessError: () => null,
}));
vi.mock('@/lib/i18n/server', () => ({ getRequestLocale: vi.fn(async () => 'pt-BR') }));
vi.mock('@/lib/builder/store', () => ({ builderDb: vi.fn() }));

const { POST } = await import('./route');
const { REQUEST_MAX_BYTES } = await import('@/lib/cosmos/assistant-server');

const headers = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };

/** Corpo em fluxo, sem content-length (chunked), com `total` bytes. */
function chunked(total: number) {
  const chunk = new Uint8Array(64 * 1024).fill(0x20);
  let sent = 0;
  return new ReadableStream<Uint8Array>({
    pull(c) {
      if (sent >= total) return c.close();
      const n = Math.min(chunk.byteLength, total - sent);
      sent += n;
      c.enqueue(chunk.subarray(0, n));
    },
  });
}

const post = (body: BodyInit, extra: Record<string, string> = {}) =>
  POST(
    new Request('https://platform.example.com/api/client/cosmos/assistant', {
      method: 'POST',
      headers: { ...headers, ...extra },
      body,
      // @ts-expect-error duplex é exigido pelo undici para corpo em fluxo
      duplex: 'half',
    }),
  );

describe('assistente da Cosmos: teto do corpo (#2136)', () => {
  it('sem content-length, corpo acima do teto leva 413 sem ler tudo', async () => {
    const res = await post(chunked(REQUEST_MAX_BYTES + 1));
    expect(res.status).toBe(413);
    expect(await res.text()).toContain('"code":"attachment"');
  });

  it('content-length declarado acima do teto leva 413', async () => {
    const res = await post('{}', { 'content-length': String(REQUEST_MAX_BYTES + 1) });
    expect(res.status).toBe(413);
  });

  it('JSON inválido dentro do teto leva 400', async () => {
    const res = await post('{nao é json');
    expect(res.status).toBe(400);
  });
});
