import { isSameOriginRead } from '@/lib/security/same-origin';
import { describe, expect, it } from 'vitest';

import {
  clientIp,
  createBoundedLimiter,
  createMicroCache,
  ipv6Prefix64,
  isTvOwnPagesOnly,
  isTvProxyPathAllowed,
  isTvViewSignal,
} from './policy';

const p = (path: string) => isTvProxyPathAllowed(path.split('/'));

describe('proxy do app de smart TV (#710)', () => {
  it('deixa passar só as rotas exatas dos widgets da TV', () => {
    expect(p('v1/events')).toBe(true);
    expect(p('v1/events/live')).toBe(true);
    expect(p('v1/events/abc-123')).toBe(true);
    for (const part of [
      'timeline',
      'stats',
      'lineups',
      'where-to-watch',
      'h2h',
      'context',
      'predictions',
      'sidelined',
      'related',
    ])
      expect(p(`v1/events/abc/${part}`)).toBe(true);
    expect(p('v1/competitions/liga/context')).toBe(true);
    expect(p('v1/competitions/liga/champions')).toBe(true);
    expect(p('v1/navigation')).toBe(true);
    expect(p('v1/competitions')).toBe(true);
    expect(p('v1/countries/GB-ENG/competitions')).toBe(true);
    for (const part of ['standings', 'leaders', 'bracket'])
      expect(p(`v1/competitions/liga/seasons/current/${part}`)).toBe(true);
  });

  it('recusa o resto da API', () => {
    for (const path of [
      'v1/events/abc/odds',
      'v1/teams/abc/squad',
      'v1/competitions/liga/transfers',
      'v1/competitions/liga',
      'v1/countries/BR',
      'v1/navigation/x',
      'v1/search',
      'v1/chat/rooms',
      'v1/account',
      'v1/broadcasters',
      'v1/events/..',
      'v2/events',
    ])
      expect(p(path), path).toBe(false);
  });

  it('vídeos: só para páginas do próprio site', () => {
    expect(isTvOwnPagesOnly(['v1', 'events', 'abc', 'related'])).toBe(true);
    expect(isTvOwnPagesOnly(['v1', 'events', 'abc', 'context'])).toBe(false);
    const ask = (headers: Record<string, string>) =>
      isSameOriginRead(new Request('https://tv.exemplo/api/tv/v1/events/abc/related', { headers }));
    expect(ask({ 'sec-fetch-site': 'same-origin' })).toBe(true);
    expect(ask({ referer: 'https://tv.exemplo/tv' })).toBe(true);
    expect(ask({ 'sec-fetch-site': 'cross-site', referer: 'https://tv.exemplo/tv' })).toBe(false);
    expect(ask({ referer: 'https://outro.exemplo/' })).toBe(false);
    expect(ask({})).toBe(false);
  });

  it('sem endereço de quem pede, um balde só', () => {
    expect(clientIp(new Headers())).toBe('sem-ip');
  });

  it('IPv6 conta pelo /64', () => {
    expect(ipv6Prefix64('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
    expect(ipv6Prefix64('2001:0db8::1')).toBe('2001:db8:0:0::/64');
  });

  it('teto por chave, com limite de chaves na memória', () => {
    const take = createBoundedLimiter(2, 2);
    expect(take('a', 0)).toBe(0);
    expect(take('a', 1)).toBe(0);
    expect(take('a', 2)).toBeGreaterThan(0);
    expect(take('b', 3)).toBe(0);
    expect(take('c', 4)).toBeGreaterThan(0); // memória cheia: chave nova espera
    expect(take('c', 61_000)).toBe(0); // as janelas vencidas saem
  });

  it('cache curto por URL', () => {
    const cache = createMicroCache<string>(1_000, 2);
    cache.set('a', 'A', 0);
    expect(cache.get('a', 500)).toBe('A');
    expect(cache.get('a', 1_000)).toBeUndefined();
    cache.set('a', 'A', 0);
    cache.set('b', 'B', 0);
    cache.set('c', 'C', 0);
    expect(cache.get('a', 1)).toBeUndefined();
    expect(cache.get('c', 1)).toBe('C');
  });
});

describe('sinal de visualização na TV', () => {
  it('reconhece só /v1/widgets/views', () => {
    expect(isTvViewSignal(['v1', 'widgets', 'views'])).toBe(true);
    expect(isTvViewSignal(['v1', 'widgets'])).toBe(false);
    expect(isTvViewSignal(['v1', 'widgets', 'views', 'x'])).toBe(false);
    expect(isTvProxyPathAllowed(['v1', 'widgets', 'views'])).toBe(false);
  });
});
