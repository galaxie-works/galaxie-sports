import { describe, expect, it } from 'vitest';

import { isAppUrl, safeAppReturn } from './community-app';

describe('safeAppReturn', () => {
  it('aceita só caminhos do app', () => {
    expect(safeAppReturn('/c/abc?tab=1')).toBe('/c/abc?tab=1');
    expect(safeAppReturn('/')).toBe('/');
    for (const bad of [
      null,
      '',
      '//evil.test',
      '/\\evil.test',
      'https://evil.test',
      '/a b',
      'c/abc',
      '/.//evil.test',
      '/%2e//evil.test',
      '/a/..//evil.test',
      '/%2F%2Fevil.test',
    ])
      expect(safeAppReturn(bad), String(bad)).toBeUndefined();
    expect(safeAppReturn(`/${'a'.repeat(500)}`)).toBeUndefined();
  });
});

describe('isAppUrl', () => {
  it('https, ou http só no localhost do dev', () => {
    expect(isAppUrl('https://clube.community.galaxiesports.com/entrar?code=x')).toBe(true);
    expect(isAppUrl('http://clube.localhost:3100/entrar?code=x')).toBe(true);
    for (const bad of [
      'http://clube.example.com/entrar',
      'http://localhost.evil.test/',
      'javascript:alert(1)',
      'nada',
    ])
      expect(isAppUrl(bad), bad).toBe(false);
  });
});
