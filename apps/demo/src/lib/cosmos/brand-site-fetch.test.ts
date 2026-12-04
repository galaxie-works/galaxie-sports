import { describe, expect, it } from 'vitest';
import { guardedFetch } from '@galaxie/net-guard';

import { fetchBrandSite } from './brand-site-fetch';

const page = `<html><head><title>Marca</title><link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="http://10.0.0.5/b.css"></head><body></body></html>`;

function fakeFetch(routes: Record<string, { status?: number; type?: string; body: string }>) {
  const calls: string[] = [];
  const fetch = async (url: string | URL) => {
    const key = url.toString();
    calls.push(key);
    if (key.startsWith('http://10.'))
      throw Object.assign(new TypeError('URL não permitida'), { code: 'EADDRNOTPUBLIC' });
    const r = routes[key];
    if (!r) return new Response('não achei', { status: 404 });
    const res = new Response(r.body, {
      status: r.status ?? 200,
      headers: { 'content-type': r.type ?? 'text/html' },
    });
    Object.defineProperty(res, 'url', { value: key });
    return res;
  };
  return { fetch, calls };
}

describe('busca do site da marca com o net-guard (#1377)', () => {
  it('lê a página e as folhas de estilo públicas; a interna fica de fora', async () => {
    const { fetch, calls } = fakeFetch({
      'https://marca.com/': { body: page },
      'https://marca.com/a.css': { type: 'text/css', body: ':root{--brand:#123456}' },
    });
    const r = await fetchBrandSite('https://marca.com/', { fetch });
    expect(r.ok && r.digest.text).toContain('--brand: #123456');
    expect(calls).toContain('http://10.0.0.5/b.css');
  });

  it('recusa endereço interno ou privado antes de conectar', async () => {
    const { fetch, calls } = fakeFetch({});
    for (const url of [
      'http://localhost/',
      'http://127.0.0.1/',
      'http://169.254.169.254/latest/meta-data/',
      'http://192.168.0.1/',
      'http://[::1]/',
      'http://intranet/',
      'https://servidor.internal/',
    ])
      expect(await fetchBrandSite(url, { fetch }), url).toEqual({ ok: false, error: 'site_blocked' });
    expect(calls).toEqual([]);
  });

  it('nome público que resolve para endereço privado é recusado na conexão (DNS conferido)', async () => {
    const fetch = guardedFetch({ resolve: async () => [{ address: '10.1.2.3', family: 4 }] });
    expect(await fetchBrandSite('https://parece-publico.com/', { fetch })).toEqual({
      ok: false,
      error: 'site_blocked',
    });
  });

  it('página fora do ar ou que não é HTML', async () => {
    const { fetch } = fakeFetch({
      'https://marca.com/': { status: 500, body: 'erro' },
      'https://marca.com/logo.png': { type: 'image/png', body: 'x' },
    });
    expect(await fetchBrandSite('https://marca.com/', { fetch })).toEqual({
      ok: false,
      error: 'site_unreachable',
    });
    expect(await fetchBrandSite('https://marca.com/logo.png', { fetch })).toEqual({
      ok: false,
      error: 'site_not_html',
    });
  });
});
