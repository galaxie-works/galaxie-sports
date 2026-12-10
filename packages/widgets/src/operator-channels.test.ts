import { describe, expect, it } from 'vitest';

import { operatorChannels, type GsWatchOption, type GsWhereToWatch } from './core/model.js';

/* Canal da operadora por emissora (#702): o `operator_channel` que a API escolheu para cada opção (mesmo feed). */

const option = (id: string, provider: string, channel: string, op: GsWatchOption['operator_channel']) =>
  ({
    id,
    provider,
    provider_id: provider,
    channel,
    medium: 'pay_tv',
    access_model: 'subscription',
    region: null,
    watch_url: null,
    logo: null,
    logo_dark: null,
    ...(op === undefined ? {} : { operator_channel: op }),
  }) as GsWatchOption;

const data = (options: GsWatchOption[]): GsWhereToWatch => ({
  event_id: 'e1',
  country: 'BR',
  status: 'resolved',
  message: null,
  options,
  to_confirm: [],
});

describe('operatorChannels', () => {
  it('uma opção por emissora: o canal dela', () => {
    expect(
      operatorChannels(data([option('o1', 'globo', 'Globo', { id: 'globo.br', number: '5' })])).get('globo'),
    ).toEqual({ id: 'globo.br', number: '5' });
  });

  it('opções da mesma emissora em feeds diferentes: fica de fora (o logo solto não diz o feed)', () => {
    const map = operatorChannels(
      data([
        option('o1', 'espn', 'ESPN 2', { id: 'espn2', number: '72' }),
        option('o2', 'espn', 'ESPN 3', { id: 'espn3', number: '73' }),
        option('o3', 'sportv', 'SporTV', { id: 'sportv', number: '39' }),
        option('o4', 'sportv', 'SporTV', { id: 'sportv', number: '39' }),
      ]),
    );
    expect(map.has('espn')).toBe(false);
    expect(map.get('sportv')).toEqual({ id: 'sportv', number: '39' });
  });

  it('sem lista confirmada (sem operator_channel) ou sem canal do feed (null): nada', () => {
    const map = operatorChannels(
      data([option('o1', 'globo', 'Globo', undefined), option('o2', 'sportv', 'SporTV 2', null)]),
    );
    expect(map.size).toBe(0);
  });
});
