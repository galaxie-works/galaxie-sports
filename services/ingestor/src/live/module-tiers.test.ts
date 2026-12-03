import { SPORTS } from '@galaxie/contracts/sports';
import { formatModules, moduleDef, modulesKey } from '@galaxie/runtime-config';
import { describe, expect, it } from 'vitest';
import { liveTiers } from './module-tiers.js';

const env = (vars: Record<string, string>) => (key: string) => vars[key];

describe('liveTiers: o módulo `live` do esporte processado (#1453)', () => {
  it('futebol: padrão com os 3 tiers; desligar o tier 3 no painel tira o tier 3', () => {
    expect(liveTiers(env({}), 'football')).toEqual([1, 2, 3]);
    const off3 = formatModules('football', new Map([['live', [true, true, false]]]));
    expect(liveTiers(env({ [modulesKey('football')]: off3 }), 'football')).toEqual([1, 2]);
  });

  it.each(SPORTS.filter((s) => s !== 'football'))(
    '%s: não lê o módulo do futebol; sem `live` no catálogo, nenhum tier',
    (sport) => {
      // mesmo com o ao vivo do futebol todo ligado, o outro esporte segue o próprio catálogo
      const vars = {
        [modulesKey('football')]: formatModules('football', new Map([['live', [true, true, true]]])),
      };
      if (moduleDef(sport, 'live')) {
        const off = formatModules(sport, new Map([['live', [false, false, false]]]));
        expect(liveTiers(env({ ...vars, [modulesKey(sport)]: off }), sport)).toEqual([]);
      } else {
        expect(liveTiers(env(vars), sport)).toEqual([]);
      }
    },
  );

  it('esporte fora do catálogo: nenhum tier', () => {
    expect(liveTiers(env({}), 'cricket')).toEqual([]);
  });
});
