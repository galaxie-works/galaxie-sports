import { describe, expect, it } from 'vitest';

import {
  BodyTooLargeError,
  clientAddress,
  isLoopback,
  readBodyWithLimit,
  trustedProxiesFrom,
} from './request-guard';

describe('isLoopback / clientAddress', () => {
  it('só o próprio host', () => {
    expect(isLoopback('127.0.0.1')).toBe(true);
    expect(isLoopback('::1')).toBe(true);
    expect(isLoopback('::ffff:127.0.0.1')).toBe(true);
    expect(isLoopback('10.0.0.1')).toBe(false);
    expect(isLoopback('')).toBe(false);
    expect(isLoopback(null)).toBe(false);
  });

  it('a origem é o endereço mais à direita que não é proxy confiável (#2114)', () => {
    const xff = (v: string, raw = '') =>
      clientAddress(new Headers({ 'x-forwarded-for': v }), trustedProxiesFrom(raw));
    // o próprio host é sempre confiável
    expect(xff('203.0.113.9, 127.0.0.1')).toBe('203.0.113.9');
    // o que o cliente inventa fica à esquerda e não vale
    expect(xff('127.0.0.1, 198.51.100.4')).toBe('198.51.100.4');
    expect(xff('1.2.3.4, 198.51.100.4')).toBe('198.51.100.4');
    // atrás de um proxy confiável (ex.: Cloudflare), vale o endereço que ele acrescentou
    expect(xff('1.2.3.4, 198.51.100.4, 173.245.48.10', '173.245.48.0/20, 2400:cb00::/32')).toBe(
      '198.51.100.4',
    );
    expect(xff('2001:db8::1, 2400:cb00::5', '2400:cb00::/32')).toBe('2001:db8::1');
    // Worker de outra conta: sai pela Cloudflare e inventa o resto; só um salto da Cloudflare é pulado (#2231)
    expect(xff('6.6.6.6, 2a06:98c0:3600::103, 173.245.48.10', '173.245.48.0/20, 2a06:98c0::/29')).toBe(
      '2a06:98c0:3600::103',
    );
    // chamada local: tudo confiável, fica o primeiro
    expect(xff('::ffff:127.0.0.1')).toBe('::ffff:127.0.0.1');
    expect(clientAddress(new Headers())).toBeNull();
  });
});

describe('readBodyWithLimit', () => {
  it('lê o corpo dentro do teto', async () => {
    expect(await readBodyWithLimit(new Request('http://x', { method: 'POST', body: 'olá' }), 10)).toBe('olá');
  });

  it('recusa Content-Length acima do teto ou inválido', async () => {
    const req = (len: string) =>
      new Request('http://x', { method: 'POST', body: 'abc', headers: { 'content-length': len } });
    await expect(readBodyWithLimit(req('100'), 10)).rejects.toBeInstanceOf(BodyTooLargeError);
    await expect(readBodyWithLimit(req('-1'), 10)).rejects.toBeInstanceOf(BodyTooLargeError);
  });

  it('recusa corpo maior que o teto mesmo sem Content-Length', async () => {
    await expect(
      readBodyWithLimit(new Request('http://x', { method: 'POST', body: 'x'.repeat(11) }), 10),
    ).rejects.toBeInstanceOf(BodyTooLargeError);
  });
});
