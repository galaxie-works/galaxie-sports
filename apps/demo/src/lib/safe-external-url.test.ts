import { describe, expect, it } from 'vitest';

import { safeExternalUrl } from './safe-external-url';

describe('safeExternalUrl (#2165)', () => {
  it('aceita http e https', () => {
    expect(safeExternalUrl('https://fei.org/rules')).toBe('https://fei.org/rules');
    expect(safeExternalUrl(' http://example.com/a?b=1 ')).toBe('http://example.com/a?b=1');
  });

  it.each([
    'javascript:alert(1)',
    'JAVASCRIPT:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'intent://scan/#Intent;scheme=zxing;end',
    '//example.com/sem-esquema',
    '/rota/relativa',
    'não é url',
    '',
  ])('recusa %s', (raw) => {
    expect(safeExternalUrl(raw)).toBeUndefined();
  });

  it('recusa vazio e nulo', () => {
    expect(safeExternalUrl(null)).toBeUndefined();
    expect(safeExternalUrl(undefined)).toBeUndefined();
  });
});
