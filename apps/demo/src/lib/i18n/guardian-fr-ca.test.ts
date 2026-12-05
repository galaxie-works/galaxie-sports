import { describe, expect, it } from 'vitest';

import guardian from './messages/guardian';
import guardianFrCA from './messages/guardian-fr-ca';

function leaves(obj: object, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'string') out.set(prefix + k, v);
    else if (v && typeof v === 'object') for (const [kk, vv] of leaves(v, `${prefix}${k}.`)) out.set(kk, vv);
  }
  return out;
}
const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('página do responsável em fr-CA (#1113)', () => {
  const base = leaves(guardian['pt-BR']);
  const fr = leaves(guardianFrCA);

  it('tem as mesmas chaves do pt-BR, sem texto vazio', () => {
    expect([...fr.keys()].sort()).toEqual([...base.keys()].sort());
    expect([...fr].filter(([, v]) => !v.trim())).toEqual([]);
  });

  it('usa as mesmas variáveis de cada texto', () => {
    const diff = [...base]
      .filter(([k, v]) => vars(v).join() !== vars(fr.get(k) ?? '').join())
      .map(([k]) => k);
    expect(diff).toEqual([]);
  });
});
