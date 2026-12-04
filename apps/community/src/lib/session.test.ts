import { describe, expect, it } from 'vitest';

import { contrastOn } from './brand';
import {
  appLoginPath,
  hereUrl,
  isSameOrigin,
  loginUrl,
  packPending,
  readCookie,
  takeLoginNonce,
  withLoginNonce,
  requestHost,
  safeReturnTo,
  unpackPending,
} from './session';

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

  it('entrada pelo /login do app, com o caminho de volta seguro', () => {
    expect(appLoginPath('/comunidades?x=1')).toBe('/login?return_to=%2Fcomunidades%3Fx%3D1');
    expect(appLoginPath('//evil.com')).toBe('/login?return_to=%2F');
  });

  it('lê um cookie do pedido pelo nome exato', () => {
    const r = new Request('http://x/', { headers: { cookie: 'a_gca_login=1; gca_login=abc%20d; b=2' } });
    expect(readCookie(r, 'gca_login')).toBe('abc d');
    expect(readCookie(r, 'gca_pending')).toBeNull();
    expect(readCookie(new Request('http://x/'), 'gca_login')).toBeNull();
  });

  it('sessão pendente guarda o vencimento junto e recusa valor estranho', () => {
    const v = packPending('gcs_a.b', '2027-01-01T00:00:00Z');
    expect(unpackPending(v)).toEqual({ session: 'gcs_a.b', expires: new Date('2027-01-01T00:00:00Z') });
    expect(unpackPending('gcs_x')).toBeNull();
    expect(unpackPending(null)).toBeNull();
  });

  it('marca do /login no return_to: vai e volta, e o caminho volta limpo', () => {
    const rt = withLoginNonce('/c/1?tab=feed#x', 'abc');
    expect(rt).toBe('/c/1?tab=feed&gca_login=abc#x');
    expect(takeLoginNonce(rt)).toEqual({ path: '/c/1?tab=feed#x', nonce: 'abc' });
    expect(takeLoginNonce('/c/1')).toEqual({ path: '/c/1', nonce: null });
    expect(withLoginNonce(`/${'a'.repeat(495)}`, 'abc')).toBe('/?gca_login=abc');
  });
});
