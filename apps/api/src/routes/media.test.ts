import { sealMediaRef } from '@galaxie/apisports-client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildServer } from '../server.js';
import { assetUrl, configureMediaProxy } from '../util.js';
import { mediaProxyFromEnv } from './media.js';

const SECRET = 'segredo-de-teste-media';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

const png = () => new Response(PNG, { headers: { 'content-type': 'image/png', 'content-length': '4' } });

function server(fetchImpl: typeof fetch) {
  return buildServer({
    mediaProxy: {
      publicUrl: 'https://api.example.test',
      secret: SECRET,
      storageBase: 'http://s3:9000/bucket',
      fetch: fetchImpl,
    },
  });
}

afterEach(() => configureMediaProxy(null));

describe('/media: imagens do fornecedor por URL neutra (#1844)', () => {
  it('objeto do bucket: busca na rede interna e devolve só a imagem, com cache longo', async () => {
    const f = vi.fn(async (_url: string, _init?: RequestInit) => png());
    const token = sealMediaRef(SECRET, { kind: 'stored', key: 'api-sports/football/teams/121.png' });
    const res = await server(f as never).inject({ method: 'GET', url: `/media/${token}.png` });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['cache-control']).toContain('immutable');
    expect(res.rawPayload).toEqual(PNG);
    // vai em <img> de sites de terceiros; SVG aberto direto não roda script
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(res.headers['content-security-policy']).toContain('sandbox');
    expect(f).toHaveBeenCalledWith(
      'http://s3:9000/bucket/api-sports/football/teams/121.png',
      expect.anything(),
    );
  });

  it('sem espelho: busca na CDN do fornecedor sem expor a URL dela', async () => {
    const f = vi.fn(async (_url: string, _init?: RequestInit) => png());
    const token = sealMediaRef(SECRET, { kind: 'provider', path: 'football/players/276.png' });
    const res = await server(f as never).inject({ method: 'GET', url: `/media/${token}.png` });
    expect(res.statusCode).toBe(200);
    expect(f.mock.calls[0]![0]).toMatch(/^https:\/\/media\.api-sports\.io\/football\/players\/276\.png$/);
    expect(JSON.stringify(res.headers)).not.toMatch(/api-sports/);
  });

  it('token forjado, origem sem imagem ou fora do ar: sem conteúdo', async () => {
    const f = vi.fn(async () => new Response('<html>', { headers: { 'content-type': 'text/html' } }));
    const app = server(f as never);
    expect((await app.inject({ method: 'GET', url: '/media/abc.png' })).statusCode).toBe(404);
    const token = sealMediaRef(SECRET, { kind: 'provider', path: 'x/1.png' });
    expect((await app.inject({ method: 'GET', url: `/media/${token}.png` })).statusCode).toBe(404);
    const down = server((async () => {
      throw new Error('fora');
    }) as never);
    expect((await down.inject({ method: 'GET', url: `/media/${token}.png` })).statusCode).toBe(502);
  });

  it('uma URL só por imagem: query string e extensão trocada não buscam nada; erro da origem não fica em cache', async () => {
    const f = vi.fn(async (_url: string, _init?: RequestInit) => png());
    const app = server(f as never);
    const token = sealMediaRef(SECRET, { kind: 'provider', path: 'football/teams/1.png' });
    expect((await app.inject({ method: 'GET', url: `/media/${token}.png?x=1` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/media/${token}.svg` })).statusCode).toBe(404);
    expect(f).not.toHaveBeenCalled();
    const bad = server((async () => new Response('', { status: 503 })) as never);
    const res = await bad.inject({ method: 'GET', url: `/media/${token}.png` });
    expect(res.statusCode).toBe(502);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('caminho longo: o token passa dos 100 caracteres do roteador e a imagem sai mesmo assim', async () => {
    const f = vi.fn(async (_url: string, _init?: RequestInit) => png());
    const key = 'api-sports/american-football/players/123456789.png';
    const token = sealMediaRef(SECRET, { kind: 'stored', key });
    expect(`${token}.png`.length).toBeGreaterThan(100);
    const res = await server(f as never).inject({ method: 'GET', url: `/media/${token}.png` });
    expect(res.statusCode).toBe(200);
    expect(f.mock.calls[0]![0]).toBe(`http://s3:9000/bucket/${key}`);
  });

  it('sem content-length, o teto de 5 MB vale na leitura e a origem é cancelada', async () => {
    let pulled = 0;
    let cancelled = false;
    const chunk = new Uint8Array(1024 * 1024);
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled++;
        c.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });
    const f = vi.fn(async () => new Response(body, { headers: { 'content-type': 'image/png' } }));
    const token = sealMediaRef(SECRET, { kind: 'stored', key: 'api-sports/football/teams/9.png' });
    const res = await server(f as never).inject({ method: 'GET', url: `/media/${token}.png` });
    expect(res.statusCode).toBe(404);
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThan(10);
  });

  it('com a rota ligada, o assetUrl troca o prefixo do fornecedor e a CDN dele pela URL neutra', () => {
    server(vi.fn() as never);
    const stored = assetUrl('https://assets.example.test/b', 'api-sports/football/teams/121.png', null);
    const provider = assetUrl(undefined, null, 'https://media.api-sports.io/football/players/276.png');
    for (const url of [stored, provider])
      expect(url).toMatch(/^https:\/\/api\.example\.test\/media\/[\w-]+\.png$/);
    expect(assetUrl('https://assets.example.test/b', 'acervo/x/1.svg', null)).toBe(
      'https://assets.example.test/b/acervo/x/1.svg',
    );
    configureMediaProxy(null);
    expect(assetUrl(undefined, null, 'https://media.api-sports.io/a.png')).toBe(
      'https://media.api-sports.io/a.png',
    );
  });

  it('pelo ambiente: liga com a URL pública e um segredo; sem eles, desligada', () => {
    expect(
      mediaProxyFromEnv({
        API_PUBLIC_URL: 'https://api.example.test',
        S3_SECRET_KEY: 'x'.repeat(32),
        S3_ENDPOINT: 'http://s3:9000/',
        S3_BUCKET: 'b',
      }),
    ).toEqual({
      publicUrl: 'https://api.example.test',
      secret: 'x'.repeat(32),
      storageBase: 'http://s3:9000/b',
    });
    expect(
      mediaProxyFromEnv({ S3_SECRET_KEY: 'x'.repeat(32), S3_ENDPOINT: 'e', S3_BUCKET: 'b' }),
    ).toBeUndefined();
  });
});
