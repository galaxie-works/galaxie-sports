import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GET } from './route';

const SECRET = 'x'.repeat(32);
const get = () => GET(new NextRequest('http://demo.test/docs-logout'));

afterEach(() => vi.unstubAllEnvs());

describe('/docs-logout (#1699)', () => {
  it('com o login das docs configurado, segue para o logout das docs', () => {
    vi.stubEnv('DOCS_SSO_SECRET', SECRET);
    vi.stubEnv('DOCS_URL', 'https://docs.example.test/');
    const res = get();
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('https://docs.example.test/auth/logout');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('sem o login das docs, vai direto ao login do console', () => {
    vi.stubEnv('DOCS_SSO_SECRET', '');
    const res = get();
    expect(res.headers.get('location')).toBe('http://demo.test/login');
  });
});
