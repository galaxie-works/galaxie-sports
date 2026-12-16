import { describe, expect, it } from 'vitest';
import {
  EDGE_EVENT_MICRO_SEC,
  EDGE_LIVE_MICRO_SEC,
  EDGE_MAX_TTL_SEC,
  edgeTtl,
  guardEdgeTtl,
  isEdgeEligible,
  type EdgeResponse,
} from './edge.js';
import { cacheControl } from './policy.js';

const ok: EdgeResponse = {
  method: 'GET',
  url: '/v1/competitions/1?locale=es-AR',
  status: 200,
  cacheControl: cacheControl(3600),
};

describe('isEdgeEligible', () => {
  it('GET 200 público de /v1 vai à borda', () => {
    expect(isEdgeEligible(ok)).toBe(true);
  });

  it.each([
    ['POST', { method: 'POST' }],
    ['HEAD', { method: 'HEAD' }],
    ['304', { status: 304 }],
    ['401', { status: 401 }],
    ['403', { status: 403 }],
    ['404', { status: 404 }],
    ['429', { status: 429 }],
    ['500', { status: 500 }],
    ['503', { status: 503 }],
    ['no-store', { cacheControl: 'no-store' }],
    ['no-cache', { cacheControl: 'no-cache' }],
    ['private', { cacheControl: 'private, max-age=60' }],
    ['público com no-store', { cacheControl: 'public, no-store' }],
    ['sem Cache-Control', { cacheControl: undefined }],
    ['token do torcedor', { hasAuthorization: true }],
    ['rota do torcedor', { route: { fan: true } }],
    ['rota administrativa', { route: { admin: true } }],
    ['SSE com chave na query', { route: { allowQueryKey: true } }],
    ['presença ao vivo', { url: '/v1/events/1/presence' }],
    ['/internal', { url: '/internal/where-to-watch/review' }],
    ['admin', { url: '/internal/admin/tenants' }],
    ['espelho', { url: '/mirror/football-v3/fixtures?id=1' }],
    ['SSE de dados', { url: '/v1/stream?token=x' }],
    ['SSE do chat', { url: '/v1/chat/rooms/123/stream' }],
    ['sala do chat', { url: '/v1/chat/rooms/123' }],
    ['feed do chat com sufixo', { url: '/v1/chat/rooms/123/feed/x' }],
    ['ao vivo com sufixo', { url: '/v1/events/live/x' }],
    ['onde assistir', { url: '/v1/events/9/where-to-watch' }],
    ['guia de canais', { url: '/v1/widgets/abc/channel-guide' }],
    ['lista de canais', { url: '/v1/channel-list' }],
    ['transmissões (IDs do cliente)', { url: '/v1/broadcasts/gsb_x' }],
    ['grade das plataformas', { url: '/v1/platforms/3/lineup' }],
    ['agenda do dia do multiesporte', { url: '/v1/multisport/games/paris-2024/today/BRA' }],
    ['conta', { url: '/v1/account/usage' }],
    ['torcedor', { url: '/v1/fans/me' }],
    ['loja', { url: '/v1/shop/offers' }],
  ] as Array<[string, Partial<EdgeResponse>]>)('%s nunca vai à borda', (_name, change) => {
    expect(isEdgeEligible({ ...ok, ...change })).toBe(false);
  });
});

describe('feed do chat (#978)', () => {
  it('é a exceção ao vivo que pode ir à borda', () => {
    expect(isEdgeEligible({ ...ok, url: '/v1/chat/rooms/123/feed?tenant=t1' })).toBe(true);
    expect(guardEdgeTtl({ ...ok, url: '/v1/chat/rooms/123/feed?tenant=t1', value: '2' })).toBe(2);
    expect(isEdgeEligible({ ...ok, url: '/v1/chat/rooms/123/feed', hasAuthorization: true })).toBe(false);
  });
});

describe('micro-cache da lista ao vivo (#1832)', () => {
  const live = { ...ok, url: '/v1/events/live?locale=pt-BR&tz=UTC', cacheControl: cacheControl(10) };

  it('vai à borda só pelo micro-cache, por 1 s', () => {
    expect(EDGE_LIVE_MICRO_SEC).toBe(1);
    expect(edgeTtl({ ...live, resourceTtl: 10, remainingTtl: 10 })).toBeUndefined();
    expect(edgeTtl({ ...live, resourceTtl: 10, remainingTtl: 10, microSec: EDGE_LIVE_MICRO_SEC })).toBe(1);
    // mesmo pedindo mais, ou com TTL longo, nunca passa de 1 s
    expect(edgeTtl({ ...live, resourceTtl: 10, remainingTtl: 10, microSec: 30 })).toBe(1);
    expect(edgeTtl({ ...live, resourceTtl: 86400, remainingTtl: 86400 })).toBe(1);
    expect(guardEdgeTtl({ ...live, value: '900' })).toBe(1);
  });

  it('STALE, sem TTL restante, com token do torcedor ou erro: fica fora', () => {
    const base = { ...live, resourceTtl: 10, microSec: 1 };
    expect(edgeTtl({ ...base, remainingTtl: 0, cacheControl: cacheControl(0) })).toBeUndefined();
    expect(edgeTtl({ ...base, remainingTtl: 10, hasAuthorization: true })).toBeUndefined();
    expect(edgeTtl({ ...base, remainingTtl: 10, status: 403 })).toBeUndefined();
  });

  it('outra rota não usa o micro-cache sem estar liberada', () => {
    expect(
      edgeTtl({ ...ok, url: '/v1/teams/1/schedule', resourceTtl: 10, remainingTtl: 10, microSec: 1 }),
    ).toBeUndefined();
    expect(
      edgeTtl({ ...ok, url: '/v1/events/1/where-to-watch', resourceTtl: 10, remainingTtl: 10, microSec: 1 }),
    ).toBeUndefined();
  });
});

describe('micro-cache da agenda e do jogo (#2176)', () => {
  const at = (url: string) => ({ ...ok, url, cacheControl: cacheControl(10), resourceTtl: 10 });

  it('agenda, jogo, lance a lance, escalações e estatísticas vão à borda por até 5 s', () => {
    expect(EDGE_EVENT_MICRO_SEC).toBe(5);
    for (const url of [
      '/v1/events?date=2026-12-16&tz=America/Sao_Paulo',
      '/v1/events/e1?locale=pt-BR',
      '/v1/events/e1/timeline',
      '/v1/events/e1/lineups',
      '/v1/events/e1/stats',
    ]) {
      expect(edgeTtl({ ...at(url), remainingTtl: 10 })).toBeUndefined();
      expect(edgeTtl({ ...at(url), remainingTtl: 10, microSec: EDGE_EVENT_MICRO_SEC })).toBe(5);
    }
  });

  it('nunca passa do que resta do TTL da origem nem vale em rota fora da lista', () => {
    expect(edgeTtl({ ...at('/v1/events/e1'), remainingTtl: 3, microSec: EDGE_EVENT_MICRO_SEC })).toBe(3);
    expect(
      edgeTtl({ ...at('/v1/events/e1'), remainingTtl: 0, microSec: EDGE_EVENT_MICRO_SEC }),
    ).toBeUndefined();
    expect(
      edgeTtl({ ...at('/v1/events/e1/h2h'), remainingTtl: 10, microSec: EDGE_EVENT_MICRO_SEC }),
    ).toBeUndefined();
    expect(
      edgeTtl({ ...at('/v1/events/e1/where-to-watch'), remainingTtl: 10, microSec: EDGE_EVENT_MICRO_SEC }),
    ).toBeUndefined();
    // a lista ao vivo segue presa a 1 s
    expect(edgeTtl({ ...at('/v1/events/live'), remainingTtl: 10, microSec: EDGE_EVENT_MICRO_SEC })).toBe(1);
  });

  it('jogo encerrado (TTL de 1 h) segue a regra normal, não o micro-cache', () => {
    expect(
      edgeTtl({
        ...ok,
        url: '/v1/events/e1',
        resourceTtl: 3600,
        remainingTtl: 3600,
        microSec: EDGE_EVENT_MICRO_SEC,
      }),
    ).toBe(EDGE_MAX_TTL_SEC);
  });

  it('com token do torcedor ou STALE fica fora', () => {
    const base = { ...at('/v1/events/e1'), remainingTtl: 10, microSec: EDGE_EVENT_MICRO_SEC };
    expect(edgeTtl({ ...base, hasAuthorization: true })).toBeUndefined();
    expect(edgeTtl({ ...base, cacheControl: 'no-cache' })).toBeUndefined();
  });
});

describe('edgeTtl', () => {
  it('limita ao teto de 15 min mesmo com s-maxage de 24 h', () => {
    expect(edgeTtl({ ...ok, resourceTtl: 24 * 3600, remainingTtl: 24 * 3600 })).toBe(EDGE_MAX_TTL_SEC);
  });

  it('nunca passa do que resta do TTL da entrada', () => {
    expect(edgeTtl({ ...ok, resourceTtl: 3600, remainingTtl: 120 })).toBe(120);
  });

  it('recurso com TTL < 1 h (agenda, ao vivo, onde assistir) não vai à borda', () => {
    expect(edgeTtl({ ...ok, resourceTtl: 300, remainingTtl: 300 })).toBeUndefined();
    expect(edgeTtl({ ...ok, resourceTtl: 10, remainingTtl: 10 })).toBeUndefined();
    expect(edgeTtl({ ...ok, resourceTtl: 60, remainingTtl: 60 })).toBeUndefined();
  });

  it('entrada antiga sem TTL, vencida ou recusada pelo purge não vai à borda', () => {
    expect(edgeTtl({ ...ok, resourceTtl: undefined, remainingTtl: 10 })).toBeUndefined();
    expect(
      edgeTtl({ ...ok, resourceTtl: 3600, remainingTtl: 0, cacheControl: cacheControl(0) }),
    ).toBeUndefined();
  });

  it('erro não vai à borda, com qualquer TTL', () => {
    expect(edgeTtl({ ...ok, status: 403, resourceTtl: 86400, remainingTtl: 86400 })).toBeUndefined();
  });
});

describe('guardEdgeTtl', () => {
  it('mantém a marca válida e aplica o teto', () => {
    expect(guardEdgeTtl({ ...ok, value: '600' })).toBe(600);
    expect(guardEdgeTtl({ ...ok, value: '86400' })).toBe(EDGE_MAX_TTL_SEC);
  });

  it('tira a marca fora da regra ou com valor inválido', () => {
    expect(guardEdgeTtl({ ...ok, status: 429, value: '600' })).toBeUndefined();
    expect(guardEdgeTtl({ ...ok, cacheControl: 'no-store', value: '600' })).toBeUndefined();
    expect(guardEdgeTtl({ ...ok, value: 'abc' })).toBeUndefined();
    expect(guardEdgeTtl({ ...ok, value: '0' })).toBeUndefined();
    expect(guardEdgeTtl({ ...ok, value: '1.5' })).toBeUndefined();
    expect(guardEdgeTtl({ ...ok, value: undefined })).toBeUndefined();
  });
});
