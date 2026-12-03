import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { POST, allow } from './route';

const call = (action: string, body = '{"token":"x"}', ip = '203.0.113.9') =>
  POST(
    new NextRequest(`http://localhost/api/guardian/${action}`, {
      method: 'POST',
      body,
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    }),
    { params: Promise.resolve({ action }) },
  );

describe('proxy da página do responsável (#1108)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('limita 20 por minuto por IP e reabre na janela seguinte', () => {
    const t = 1_000_000;
    for (let i = 0; i < 20; i++) expect(allow('198.51.100.1', t)).toBe(true);
    expect(allow('198.51.100.1', t)).toBe(false);
    expect(allow('198.51.100.2', t)).toBe(true);
    expect(allow('198.51.100.1', t + 60_001)).toBe(true);
  });

  it('só repassa view e decide', async () => {
    const res = await call('grant');
    expect(res.status).toBe(404);
  });

  it('recusa corpo grande antes de chamar a API', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const res = await call('view', JSON.stringify({ token: 'x'.repeat(5000) }), '203.0.113.10');
    expect(res.status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('repassa o corpo e a resposta da API sem cache', async () => {
    const fetchMock = vi.fn(async () => Response.json({ data: { decision: 'denied' } }, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const res = await call('decide', '{"token":"abc"}', '203.0.113.11');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ data: { decision: 'denied' } });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/v1\/guardian-consent\/decide$/);
    expect(init.body).toBe('{"token":"abc"}');
  });

  it('API fora do ar vira 503', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new Error('down'))),
    );
    const res = await call('view', '{"token":"abc"}', '203.0.113.12');
    expect(res.status).toBe(503);
  });
});
