import { DEFAULT_THEMES } from '@galaxie/widgets';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getWidget = vi.fn();
const getPublishedScreen = vi.fn();
vi.mock('@/lib/builder/store', () => ({
  builderDb: () => ({}),
  getWidget: (...a: unknown[]) => getWidget(...a),
  getPublishedScreen: (...a: unknown[]) => getPublishedScreen(...a),
}));

const { GET } = await import('./route');

const ID = '01a16029-9283-77d0-b2e5-1d89336b2dbc';
const EVENT = '01a163b8-7ca2-71e8-a92e-8dc201d5d83a';

const widget = (over: Record<string, unknown> = {}) => ({
  id: ID,
  tenantId: '01a16029-0000-7000-8000-000000000001',
  kind: 'match_card',
  name: 'Placar Operadora Exemplo',
  version: 3,
  config: { theme: DEFAULT_THEMES.sunset, locale: 'pt-BR', market: 'BR', defaults: { eventId: EVENT } },
  createdBy: 'u1',
  createdAt: new Date(),
  updatedAt: new Date(),
  archivedAt: null,
  ...over,
});

const call = (param: string) =>
  GET(new Request(`http://localhost/r/${param}`), { params: Promise.resolve({ id: param }) } as never);

describe('rota pública /r/[id].json', () => {
  beforeEach(() => {
    getWidget.mockReset();
    getPublishedScreen.mockReset();
  });

  it('devolve o registry-item do widget com o tema dele, sem chave nenhuma', async () => {
    getWidget.mockResolvedValue(widget());
    const res = await call(`${ID}.json`);
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    const body = await res.text();
    const item = JSON.parse(body);
    expect(item.$schema).toContain('registry-item');
    // nome neutro: o nome dado no Builder (com a marca do cliente) não sai na rota pública (#2155)
    expect(item.name).toBe('galaxie-match-card-336b2dbc');
    expect(body).not.toContain('Operadora Exemplo');
    expect(body).toContain(DEFAULT_THEMES.sunset.primary);
    expect(body).toContain(EVENT);
    expect(body).not.toMatch(/gs_pk_live_[A-Za-z0-9_-]{8}/);
    expect(body).not.toContain('x-galaxie-key');
    expect(getWidget).toHaveBeenCalledWith(expect.anything(), ID);
  });

  it('widget arquivado ou inexistente: 404', async () => {
    getWidget.mockResolvedValue(widget({ archivedAt: new Date() }));
    expect((await call(`${ID}.json`)).status).toBe(404);
    getWidget.mockResolvedValue(null);
    expect((await call(`${ID}.json`)).status).toBe(404);
  });

  it('id fora do formato nem chega ao banco', async () => {
    for (const param of ['abc.json', ID, `${ID}.js`]) expect((await call(param)).status).toBe(404);
    expect(getWidget).not.toHaveBeenCalled();
  });

  it('configuração que o gerador recusa não vira item quebrado', async () => {
    getWidget.mockResolvedValue(widget({ config: { ...widget().config, market: 'BRA' } }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await call(`${ID}.json`)).status).toBe(422);
  });

  it('id de Screen publicada: item da Screen com nome neutro e o embed; não publicada = 404 (#2540)', async () => {
    getWidget.mockResolvedValue(null);
    getPublishedScreen.mockResolvedValue({
      screen: { id: ID, tenantId: 't', name: 'Painel Operadora Exemplo', archivedAt: null },
      version: { version: 2, document: { schema: 1, context: 'competition', locale: 'pt-BR', blocks: [] } },
    });
    const res = await call(`${ID}.json`);
    expect(res.status).toBe(200);
    const item = await res.json();
    expect(item.name).toBe(`galaxie-screen-${ID.slice(-8)}`);
    expect(item.meta.galaxie).toEqual({ screen: ID, context: 'competition' });
    expect(item.files[0].content).toContain("'competition-id': competitionId");
    expect(item.docs).toContain('Use: import');
    // nada do cliente: nem o nome dado no Builder
    expect(JSON.stringify(item)).not.toContain('Operadora');

    getPublishedScreen.mockResolvedValue(null);
    expect((await call(`${ID}.json`)).status).toBe(404);
    // documento sem contexto válido também não vira item
    getPublishedScreen.mockResolvedValue({
      screen: { id: ID, tenantId: 't', name: 'x', archivedAt: null },
      version: { version: 1, document: { schema: 1, context: 'league', blocks: [] } },
    });
    expect((await call(`${ID}.json`)).status).toBe(404);
    // widget arquivado com o mesmo id: 404, sem cair na Screen
    getWidget.mockResolvedValue(widget({ archivedAt: new Date() }));
    expect((await call(`${ID}.json`)).status).toBe(404);
  });
});
