import { DEFAULT_THEMES } from '@galaxie/widgets';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getPublishedScreen = vi.fn();
const getWidget = vi.fn();
const getWidgetTheme = vi.fn();
vi.mock('@/lib/builder/store', () => ({
  builderDb: () => ({}),
  getPublishedScreen: (...a: unknown[]) => getPublishedScreen(...a),
  getWidget: (...a: unknown[]) => getWidget(...a),
  getWidgetTheme: (...a: unknown[]) => getWidgetTheme(...a),
}));

const { GET } = await import('./route');

const ID = '01a16029-9283-77d0-b2e5-1d89336b2e01';
const TENANT = '01a16029-0000-7000-8000-000000000001';
const SHOP = '01a16029-9283-77d0-b2e5-1d89336b2e10';
const OTHER = '01a16029-9283-77d0-b2e5-1d89336b2e11';
const BRAND = '01a16029-9283-77d0-b2e5-1d89336b2e20';

const document_ = (over: Record<string, unknown> = {}) => ({
  schema: 1,
  context: 'event',
  sport: null,
  locale: 'pt-BR',
  market: 'BR',
  blocks: [
    { id: 'b1', type: 'widget', kind: 'match_card' },
    { id: 'b2', type: 'widget_ref', widgetId: SHOP },
    { id: 'b3', type: 'widget_ref', widgetId: OTHER },
  ],
  ...over,
});

const published = (doc: unknown = document_()) => ({
  screen: {
    id: ID,
    tenantId: TENANT,
    name: 'Painel do jogo',
    draft: { rascunho: true },
    draftRevision: 7,
    publishedVersion: 2,
    createdBy: 'u1',
    archivedAt: null,
  },
  version: { screenId: ID, version: 2, document: doc, publishedBy: 'u1', publishedAt: new Date() },
});

const call = (param: string) =>
  GET(new Request(`http://localhost/s/${param}`), { params: Promise.resolve({ id: param }) } as never);

describe('rota pública /s/[id].json (Screen no embed HTML, #2533)', () => {
  beforeEach(() => {
    getPublishedScreen.mockReset();
    getWidget.mockReset();
    getWidgetTheme.mockReset();
  });

  it('devolve a versão publicada, o tipo dos widgets salvos do mesmo cliente e nada do rascunho', async () => {
    getPublishedScreen.mockResolvedValue(published());
    getWidget.mockImplementation(async (_db: unknown, id: string) =>
      id === SHOP
        ? { id: SHOP, tenantId: TENANT, kind: 'shop_the_game', archivedAt: null }
        : {
            id: OTHER,
            tenantId: '01a16029-0000-7000-8000-000000000999',
            kind: 'channel_guide',
            archivedAt: null,
          },
    );
    const res = await call(`${ID}.json`);
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('cache-control')).toContain('max-age=60');
    const body = await res.json();
    expect(body).toMatchObject({
      id: ID,
      version: 2,
      theme: DEFAULT_THEMES.light,
      refKinds: { [SHOP]: 'shop_the_game' },
    });
    expect(body.refKinds[OTHER]).toBeUndefined();
    expect(body.screen.blocks).toHaveLength(3);
    expect(body.apiBaseUrl).toMatch(/^https?:\/\//);
    expect(JSON.stringify(body)).not.toMatch(/tenant|createdBy|rascunho|u1/);
  });

  it('segue o tema da marca do mesmo cliente', async () => {
    getPublishedScreen.mockResolvedValue(published(document_({ brandThemeId: BRAND })));
    getWidget.mockResolvedValue(null);
    getWidgetTheme.mockResolvedValue({ id: BRAND, theme: DEFAULT_THEMES.dark });
    const body = await (await call(`${ID}.json`)).json();
    expect(getWidgetTheme).toHaveBeenCalledWith(expect.anything(), TENANT, BRAND);
    expect(body.theme).toEqual(DEFAULT_THEMES.dark);
  });

  it('inexistente, sem versão publicada, id inválido ou documento fora do formato = 404 sem cache', async () => {
    getPublishedScreen.mockResolvedValue(null);
    const res = await call(`${ID}.json`);
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect((await call('nada.json')).status).toBe(404);
    getPublishedScreen.mockResolvedValue(published({ schema: 99 }));
    expect((await call(`${ID}.json`)).status).toBe(404);
  });

  it('Screen de campeonato só aponta para Screen de jogo do mesmo cliente e no ar (#2545)', async () => {
    const GAME = '01a16029-9283-77d0-b2e5-1d89336b2e30';
    const league = document_({
      context: 'competition',
      eventScreenId: GAME,
      blocks: [{ id: 'f', type: 'widget', kind: 'competition_fixtures' }],
    });
    const game = (tenantId: string, context = 'event') => ({
      ...published(document_({ context })),
      screen: { ...published().screen, id: GAME, tenantId },
    });
    getPublishedScreen.mockImplementation(async (_db: unknown, id: string) =>
      id === ID ? published(league) : game(TENANT),
    );
    const first = await (await call(`${ID}.json`)).json();
    expect(first.screen.eventScreenId).toBe(GAME);
    getPublishedScreen.mockImplementation(async (_db: unknown, id: string) =>
      id === ID ? published(league) : game('01a16029-0000-7000-8000-0000000000ff'),
    );
    expect((await (await call(`${ID}.json`)).json()).screen.eventScreenId).toBeUndefined();
    getPublishedScreen.mockImplementation(async (_db: unknown, id: string) =>
      id === ID ? published(league) : null,
    );
    expect((await (await call(`${ID}.json`)).json()).screen.eventScreenId).toBeUndefined();
  });
});
