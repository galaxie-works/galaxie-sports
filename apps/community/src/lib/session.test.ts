import { describe, expect, it } from 'vitest';

import { contrastOn } from './brand';
import { hereUrl, isSameOrigin, loginUrl, requestHost, safeReturnTo } from './session';

const h = (init: Record<string, string>) => new Headers(init);

describe('sessão e endereços', () => {
  it('só volta para caminhos do próprio app', () => {
    expect(safeReturnTo('/comunidades/x?y=1#z')).toBe('/comunidades/x?y=1#z');
    for (const bad of [
      '//evil.com',
      '/.//evil.com',
      '/%2e//evil.com',
      '/a/..//evil.com',
      '/\\evil.com',
      'https://evil.com',
      'evil',
      '',
      null,
      undefined,
      `/${'a'.repeat(600)}`,
    ])
      expect(safeReturnTo(bad)).toBe('/');
  });

  it('manda ao login do cliente com o caminho de volta', () => {
    const u = new URL(loginUrl('https://clube.example.org/login?x=1', '//evil'));
    expect(u.host).toBe('clube.example.org');
    expect(u.searchParams.get('x')).toBe('1');
    expect(u.searchParams.get('return_to')).toBe('/');
  });

  it('lê o host do pedido sem porta, e recusa o que não é host', () => {
    expect(requestHost(h({ host: 'Clube.Comunidade.Example.com:443' }))).toBe('clube.comunidade.example.com');
    expect(requestHost(h({ 'x-forwarded-host': 'a.example.com, b.example.com', host: 'interno:3100' }))).toBe(
      'a.example.com',
    );
    expect(requestHost(h({ host: 'a b' }))).toBeNull();
    expect(requestHost(h({}))).toBeNull();
  });

  it('confere a mesma origem pelo Sec-Fetch-Site ou pelo Origin', () => {
    const req = (init: Record<string, string>) => new Request('http://interno:3100/sair', { headers: init });
    expect(isSameOrigin(req({ 'sec-fetch-site': 'same-origin' }))).toBe(true);
    expect(isSameOrigin(req({ 'sec-fetch-site': 'cross-site' }))).toBe(false);
    expect(isSameOrigin(req({ origin: 'https://a.example.com', host: 'a.example.com' }))).toBe(true);
    expect(isSameOrigin(req({ origin: 'https://evil.example.com', host: 'a.example.com' }))).toBe(false);
    expect(isSameOrigin(req({ host: 'a.example.com' }))).toBe(false);
    expect(isSameOrigin(req({ origin: 'http://a.localhost:3100', host: 'a.localhost:3100' }))).toBe(true);
  });

  it('monta a URL no host do pedido, em https atrás do proxy', () => {
    const req = new Request('http://interno:3100/entrar', { headers: { host: 'a.example.com' } });
    expect(hereUrl(req, '/perfil').toString()).toBe('https://a.example.com/perfil');
    const dev = new Request('http://interno:3100/entrar', { headers: { host: 'clube.localhost:3100' } });
    expect(hereUrl(dev, '/perfil').toString()).toBe('http://clube.localhost:3100/perfil');
  });

  it('texto preto ou branco pelo contraste da cor do cliente', () => {
    expect(contrastOn('#0B5FFF')).toBe('#FFFFFF');
    expect(contrastOn('#FFD400')).toBe('#000000');
  });
});
