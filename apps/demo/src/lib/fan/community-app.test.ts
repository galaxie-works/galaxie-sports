import { describe, expect, it } from 'vitest';

import { safeAppReturn } from './community-app';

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
