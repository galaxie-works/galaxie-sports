import { describe, expect, it } from 'vitest';

import {
  APP_PAGES_SOURCE,
  CONTENT_SECURITY_POLICY,
  HOSTED_PAGE_CSP,
  HOSTED_PAGE_SOURCE,
  HTML_PAGES_CACHE,
  HTML_PAGES_SOURCE,
  hostedPageHeaders,
  securityHeaders,
} from './security-headers';

const asMap = (production: boolean) =>
  new Map(securityHeaders({ production }).map((h) => [h.key.toLowerCase(), h.value]));

describe('cabeçalhos de segurança', () => {
  it('sempre: só a própria demo em iframe, nosniff e Referrer-Policy', () => {
    for (const production of [true, false]) {
      const h = asMap(production);
      expect(h.get('content-security-policy')).toContain("frame-ancestors 'self'");
      expect(h.get('x-frame-options')).toBe('SAMEORIGIN');
      expect(h.get('x-content-type-options')).toBe('nosniff');
      expect(h.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    }
  });

  it('produção: HSTS e a CSP completa bloqueando; dev só com o frame-ancestors', () => {
    expect(asMap(true).get('strict-transport-security')).toMatch(/^max-age=\d+$/);
    expect(asMap(true).get('content-security-policy')).toBe(CONTENT_SECURITY_POLICY);
    expect(asMap(true).has('content-security-policy-report-only')).toBe(false);
    expect(asMap(false).has('strict-transport-security')).toBe(false);
    expect(asMap(false).get('content-security-policy')).toBe("frame-ancestors 'self'");
  });

  it('a CSP cobre o player do YouTube sem cookies e não abre plugins nem base externa', () => {
    const directives = new Map(
      CONTENT_SECURITY_POLICY.split('; ').map((d) => {
        const [name, ...values] = d.split(' ');
        return [name!, values];
      }),
    );
    expect(directives.get('frame-src')).toContain('https://www.youtube-nocookie.com');
    expect(directives.get('script-src')).toContain('https://www.youtube.com');
    expect(directives.get('script-src')).not.toContain("'unsafe-eval'");
    expect(directives.get('object-src')).toEqual(["'none'"]);
    expect(directives.get('base-uri')).toEqual(["'self'"]);
    expect(directives.get('frame-ancestors')).toEqual(["'self'"]);
  });

  it('libera o beacon do Cloudflare Web Analytics que a borda injeta (#2366)', () => {
    const directives = new Map(
      CONTENT_SECURITY_POLICY.split('; ').map((d) => {
        const [name, ...values] = d.split(' ');
        return [name!, values];
      }),
    );
    expect(directives.get('script-src')).toContain('https://static.cloudflareinsights.com');
    expect(directives.get('connect-src')).toEqual(["'self'", 'https://cloudflareinsights.com']);
  });
});

describe('cache das páginas HTML (#2293)', () => {
  const re = new RegExp(`^/${HTML_PAGES_SOURCE.slice('/:path('.length, -1)}$`);

  it('nenhum cache guarda a página, nem o do navegador (igual ao do Next nas páginas por pedido)', () => {
    expect(HTML_PAGES_CACHE).toEqual({
      key: 'Cache-Control',
      value: 'private, no-cache, no-store, max-age=0, must-revalidate',
    });
  });

  it('pega as páginas e deixa de fora o que tem cache próprio', () => {
    for (const p of ['/', '/login', '/en/settings', '/teams/1', '/events', '/w', '/apis'])
      expect(re.test(p), p).toBe(true);
    for (const p of [
      '/api/version',
      '/_next/static/a.js',
      '/embed.js',
      '/brand/x.svg',
      '/e/1',
      '/r/1',
      '/s/1',
      '/w/1',
    ])
      expect(re.test(p), p).toBe(false);
  });
});

describe('página hospedada dos widgets (#696)', () => {
  const hosted = (production: boolean) =>
    new Map(hostedPageHeaders({ production }).map((h) => [h.key.toLowerCase(), h.value]));

  it('abre em iframe e WebView de qualquer origem, sem X-Frame-Options', () => {
    for (const production of [true, false]) {
      const h = hosted(production);
      expect(h.has('x-frame-options')).toBe(false);
      // sem frame-ancestors: o `*` bloquearia file://, capacitor:// e origens null de WebView
      expect(h.get('content-security-policy') ?? '').not.toContain('frame-ancestors');
      expect(h.get('x-content-type-options')).toBe('nosniff');
      expect(h.get('referrer-policy')).toBe('no-referrer');
    }
    expect(hosted(true).get('content-security-policy')).toBe(HOSTED_PAGE_CSP);
  });

  it('o widget fala com a API por https, sem plugins nem formulários', () => {
    const d = new Map(
      HOSTED_PAGE_CSP.split('; ').map((x) => {
        const [name, ...values] = x.split(' ');
        return [name!, values];
      }),
    );
    expect(d.get('connect-src')).toEqual(["'self'", 'https:']);
    expect(d.get('object-src')).toEqual(["'none'"]);
    expect(d.get('form-action')).toEqual(["'none'"]);
    expect(d.get('script-src')).not.toContain("'unsafe-eval'");
  });

  it('os padrões do next.config separam /w do resto do app', () => {
    expect(HOSTED_PAGE_SOURCE).toBe('/w/:path*');
    const re = new RegExp(`^/${APP_PAGES_SOURCE.slice('/:path('.length, -1)}$`);
    expect(re.test('/w/abc')).toBe(false);
    for (const p of ['/', '/teams/1', '/wiki', '/w', '/settings']) expect(re.test(p), p).toBe(true);
  });
});
