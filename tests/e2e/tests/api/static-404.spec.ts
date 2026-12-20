/**
 * Arquivo estático inexistente responde 404 com `no-store` (#2842). Com cache longo, a Cloudflare guardava o 404 de um
 * script novo durante a troca de versão, e a página ficava sem responder a clique até a purga.
 */
import { expect, test } from '@playwright/test';

import { DEMO_URL } from '../../src/env.ts';

const MISSING = [
  '/_next/static/nao-existe.js',
  '/_next/static/chunks/nao-existe.js',
  '/_next/static/media/nao-existe.woff2',
  '/brand/nao-existe.svg',
  '/crests/nao-existe.png',
  '/demo-seed/nao-existe.png',
  '/example/img/nao-existe.png',
  '/flags/nao-existe.svg',
  '/showcase/nao-existe.png',
  '/smarttv/nao-existe.jpg',
];

for (const path of MISSING) {
  test(`404 sem cache: ${path}`, async ({ request }) => {
    const res = await request.get(`${DEMO_URL}${path}`, { maxRedirects: 0 });
    expect(res.status()).toBe(404);
    expect(res.headers()['cache-control']).toBe('no-store');
  });
}

test('arquivo que existe segue com o cache longo', async ({ request }) => {
  const html = await (await request.get(`${DEMO_URL}/login`)).text();
  const script = html.match(/\/_next\/static\/[\w./~-]+\.js/)?.[0];
  expect(script).toBeTruthy();
  const res = await request.get(`${DEMO_URL}${script}`);
  expect(res.status()).toBe(200);
  expect(res.headers()['cache-control']).toBe('public, max-age=31536000, immutable');
});
