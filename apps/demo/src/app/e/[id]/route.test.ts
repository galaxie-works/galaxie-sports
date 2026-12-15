import { DEFAULT_THEMES } from '@galaxie/widgets';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getWidget = vi.fn();
vi.mock('@/lib/builder/store', () => ({
  builderDb: () => ({}),
  getWidget: (...a: unknown[]) => getWidget(...a),
}));

const { GET } = await import('./route');

const ID = '01a16029-9283-77d0-b2e5-1d89336b2dbc';
const COMPETITION = '01a163b8-7ca2-71e8-a92e-8dc201d5d83a';

const widget = (over: Record<string, unknown> = {}) => ({
  id: ID,
  tenantId: '01a16029-0000-7000-8000-000000000001',
  kind: 'standings',
  name: 'Tabela brasileirão',
  version: 4,
  config: {
    theme: DEFAULT_THEMES.dark,
    locale: 'pt-BR',
    market: 'BR',
    defaults: { competitionId: COMPETITION },
  },
  createdBy: 'u1',
  createdAt: new Date(),
  updatedAt: new Date(),
  archivedAt: null,
  ...over,
});

const call = (param: string) =>
  GET(new Request(`http://localhost/e/${param}`), { params: Promise.resolve({ id: param }) } as never);

describe('rota pública /e/[id].json (embed HTML)', () => {
  beforeEach(() => getWidget.mockReset());

  it('devolve só a configuração pública do widget, aberta a qualquer origem', async () => {
    getWidget.mockResolvedValue(widget());
    const res = await call(`${ID}.json`);
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    const body = await res.json();
    expect(body).toMatchObject({
      id: ID,
      kind: 'standings',
      version: 4,
      locale: 'pt-BR',
      market: 'BR',
      defaults: { competitionId: COMPETITION },
      theme: DEFAULT_THEMES.dark,
    });
    expect(body.apiBaseUrl).toMatch(/^https:\/\//);
    // nada do tenant nem de quem criou
    expect(JSON.stringify(body)).not.toMatch(/tenant|createdBy|u1|gs_pk_/);
  });

  it('Ficha do jogador: leva o jogador salvo (personId) e as opções do tipo', async () => {
    const PERSON = '0199a5c0-0000-7000-8000-00000000f001';
    getWidget.mockResolvedValue(
      widget({
        kind: 'player_profile',
        config: {
          theme: DEFAULT_THEMES.dark,
          locale: 'pt-BR',
          market: 'BR',
          defaults: { personId: PERSON },
          options: { showTransfers: false, limit: 0 },
        },
      }),
    );
    const res = await call(`${ID}.json`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      kind: 'player_profile',
      defaults: { personId: PERSON },
      options: { showTransfers: false, limit: 0 },
    });
  });

  it('grade nos canais: as opções saem, os canais escolhidos da lista do cliente não', async () => {
    getWidget.mockResolvedValue(
      widget({
        kind: 'channel_guide',
        config: {
          ...widget().config,
          defaults: { sport: 'football' },
          options: { groupBy: 'channel', channels: 'Globo SP HD\nSporTV HD' },
        },
      }),
    );
    const body = await (await call(`${ID}.json`)).json();
    expect(body).toMatchObject({
      kind: 'channel_guide',
      defaults: { sport: 'football' },
      options: { groupBy: 'channel' },
    });
    expect(body.options).not.toHaveProperty('channels');
    expect(JSON.stringify(body)).not.toMatch(/SporTV|Globo/);
  });

  it('locale salvo fora da lista vai ao idioma base ou ao inglês, sem 404 (#2485)', async () => {
    for (const [saved, sent] of [
      ['de', 'en'],
      ['es-AR', 'es'],
      ['pt-PT', 'pt-BR'],
      [undefined, 'en'],
    ] as const) {
      getWidget.mockResolvedValue(widget({ config: { ...widget().config, locale: saved } }));
      const res = await call(`${ID}.json`);
      expect(res.status, String(saved)).toBe(200);
      expect((await res.json()).locale, String(saved)).toBe(sent);
    }
  });

  it('widget arquivado, inexistente ou id fora do formato: 404', async () => {
    getWidget.mockResolvedValue(widget({ archivedAt: new Date() }));
    expect((await call(`${ID}.json`)).status).toBe(404);
    getWidget.mockResolvedValue(null);
    expect((await call(`${ID}.json`)).status).toBe(404);
    getWidget.mockClear();
    for (const param of ['abc.json', ID, `${ID}.js`]) expect((await call(param)).status).toBe(404);
    expect(getWidget).not.toHaveBeenCalled();
  });
});
