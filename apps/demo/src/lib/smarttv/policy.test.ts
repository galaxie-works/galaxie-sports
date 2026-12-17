import { describe, expect, it } from 'vitest';

import { clientIp, isTvProxyPathAllowed } from './policy';

describe('proxy do app de smart TV (#710)', () => {
  it('deixa passar só as leituras de jogo, campeonato e canal', () => {
    expect(isTvProxyPathAllowed(['v1', 'events'])).toBe(true);
    expect(isTvProxyPathAllowed(['v1', 'events', 'abc', 'where-to-watch'])).toBe(true);
    expect(isTvProxyPathAllowed(['v1', 'competitions', 'liga', 'seasons', 'current', 'standings'])).toBe(
      true,
    );
    expect(isTvProxyPathAllowed(['v1', 'search'])).toBe(false);
    expect(isTvProxyPathAllowed(['v1', 'chat', 'rooms'])).toBe(false);
    expect(isTvProxyPathAllowed(['v1', 'account'])).toBe(false);
    expect(isTvProxyPathAllowed(['v1', 'events', 'abc', 'related'])).toBe(false);
    expect(isTvProxyPathAllowed(['v1', 'events', '..'])).toBe(false);
    expect(isTvProxyPathAllowed(['v2', 'events'])).toBe(false);
  });

  it('sem endereço de quem pede, um balde só', () => {
    expect(clientIp(new Headers())).toBe('sem-ip');
  });
});
