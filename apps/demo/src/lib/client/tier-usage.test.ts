import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/builder/store', () => ({ builderDb: () => ({}) }));
vi.mock('@/lib/client/entitlements', () => ({ catalog: () => ({}) }));

import { showsCapacity } from './tier-usage';

/* A capacidade soma as marcas da organização (#1965): quem só alcança uma marca não vê o uso das outras. */
describe('showsCapacity', () => {
  const own = { tenantId: 't1' };
  const other = { tenantId: 't2' };

  it('esconde a soma de quem só alcança a marca quando há uso de outra', () => {
    expect(showsCapacity([own, other], 't1', false)).toBe(false);
  });
  it('mostra a soma a quem responde pela cobrança da organização', () => {
    expect(showsCapacity([own, other], 't1', true)).toBe(true);
  });
  it('mostra a todos quando só há uso da própria marca', () => {
    expect(showsCapacity([own], 't1', false)).toBe(true);
    expect(showsCapacity([], 't1', false)).toBe(true);
  });
});
