import { describe, expect, it } from 'vitest';

import { focusModuleOf } from './plans-focus';

describe('focusModuleOf', () => {
  it('aceita o nome de módulo que a API põe no upgrade_url', () => {
    expect(focusModuleOf('live_chat')).toBe('live_chat');
    expect(focusModuleOf(['communities', 'odds'])).toBe('communities');
  });

  it('ignora vazio, maiúsculas, caracteres fora do nome e texto longo', () => {
    expect(focusModuleOf(undefined)).toBeUndefined();
    expect(focusModuleOf('')).toBeUndefined();
    expect(focusModuleOf('Live_Chat')).toBeUndefined();
    expect(focusModuleOf('odds"><script>')).toBeUndefined();
    expect(focusModuleOf('a'.repeat(65))).toBeUndefined();
  });
});
