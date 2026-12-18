import { describe, expect, it } from 'vitest';
import { MemoryModuleUsageMeter } from './module-usage.js';
import { parseViewSignal } from '../routes/v1/widget-views.js';
import { meterableCountry } from '../usage/meter.js';

describe('medição dos módulos de dados (F6, #1138)', () => {
  it('visualizações de widget, jogos enriquecidos distintos, países distintos e pico', async () => {
    const m = new MemoryModuleUsageMeter();
    const at = new Date('2026-11-12T12:00:00Z');
    await m.add('t', 'core_data', 'widget_views', 3, at);
    await m.add('t', 'core_data', 'widget_views', 2, at);
    // o mesmo jogo lido várias vezes conta uma
    for (const g of ['e1', 'e2', 'e1']) await m.distinct('t', 'live_intelligence', 'enriched_games', g, at);
    for (const c of ['BR', 'AR', 'BR']) await m.distinct('t', 'where_to_watch', 'active_markets', c, at);
    await m.peak('t', 'core_data', 'peak_connections', 7, at);
    await m.peak('t', 'core_data', 'peak_connections', 4, at);
    const r = await m.read('2026-11');
    const v = (module: string, metric: string) =>
      r.find((x) => x.module === module && x.metric === metric)?.value;
    expect(v('core_data', 'widget_views')).toBe(5);
    expect(v('live_intelligence', 'enriched_games')).toBe(2);
    expect(v('where_to_watch', 'active_markets')).toBe(2);
    expect(v('core_data', 'peak_connections')).toBe(7);
  });

  it('o sinal do widget soma por widget, com tetos e sem lixo', () => {
    expect([...parseViewSignal('match_card:2,standings:1,match_card:1')]).toEqual([
      ['match_card', 3],
      ['standings', 1],
    ]);
    expect([...parseViewSignal('match_card')]).toEqual([['match_card', 1]]);
    // a Screen aberta conta como uma visualização (#2534)
    expect([...parseViewSignal('screen:1,match_card:1')]).toEqual([
      ['screen', 1],
      ['match_card', 1],
    ]);
    expect(parseViewSignal('match_card:999').get('match_card')).toBe(10);
    // repetir o nome não fura o teto por widget
    expect(parseViewSignal('match_card:10,match_card:10').get('match_card')).toBe(10);
    // só widgets que existem
    expect(parseViewSignal('Bad-Kind:2,x:1,:3,not_a_widget:5,match_card:-4,match_card:abc').size).toBe(0);
    const many = ['match_card', 'standings', 'live_list', 'team_card', 'lineups']
      .map((k) => `${k}:10`)
      .join(',');
    expect([...parseViewSignal(many).values()].reduce((a, b) => a + b, 0)).toBe(30);
    expect(parseViewSignal(undefined).size).toBe(0);
    expect(parseViewSignal(['match_card:1']).size).toBe(0);
  });

  it('só país que existe conta para a faixa de mercados', () => {
    expect(meterableCountry('br')).toBe('BR');
    expect(meterableCountry('AR')).toBe('AR');
    for (const bad of ['ZZ', 'AA', 'XX', 'EU', 'UN', 'B', 'BRA', '', null, undefined])
      expect(meterableCountry(bad)).toBeNull();
  });
});
