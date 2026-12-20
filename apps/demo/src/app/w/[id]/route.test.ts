import { DEFAULT_THEMES, deliverWidgetAction, widgetAction } from '@galaxie/widgets';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getWidget = vi.fn();
vi.mock('@/lib/builder/store', () => ({
  builderDb: () => ({}),
  getWidget: (...a: unknown[]) => getWidget(...a),
}));

const { GET, BRIDGE_SCRIPT, resizeScript } = await import('./route');

const ID = '01a16029-9283-77d0-b2e5-1d89336b2dbc';

const widget = (over: Record<string, unknown> = {}) => ({
  id: ID,
  tenantId: '01a16029-0000-7000-8000-000000000001',
  kind: 'live_list',
  name: 'Jogos do dia',
  version: 2,
  config: { theme: DEFAULT_THEMES.dark, locale: 'pt-BR', market: 'BR', defaults: {} },
  createdBy: 'u1',
  createdAt: new Date(),
  updatedAt: new Date(),
  archivedAt: null,
  ...over,
});

const call = (id: string, query = '') =>
  GET(new Request(`http://localhost/w/${id}${query}`), { params: Promise.resolve({ id }) } as never);

describe('página hospedada /w/[id] (#696)', () => {
  beforeEach(() => getWidget.mockReset());

  it('página mínima com o embed e o widget, com os parâmetros da URL como atributos', async () => {
    getWidget.mockResolvedValue(widget());
    const res = await call(
      ID,
      '?key=chave-publica-demo&display=tv&transparent&page-size=4&navigation=app&event-id=ev-1&locale=es&outro=x',
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.headers.get('cache-control')).toBe(
      'public, max-age=60, s-maxage=60, stale-while-revalidate=300',
    );
    const html = await res.text();
    expect(html).toContain('<script src="/embed.js" async></script>');
    expect(html).toContain(
      `<galaxie-widget widget="${ID}" key="chave-publica-demo" locale="es" event-id="ev-1" navigation="app" display="tv" transparent page-size="4"></galaxie-widget>`,
    );
    expect(html).toContain('<html lang="es">');
    expect(html).not.toContain('outro');
    // TV: margem segura; transparente: sem fundo
    expect(html).toContain('padding:5vh 5vw');
    expect(html).toContain('background:transparent');
    expect(html).toContain(BRIDGE_SCRIPT);
  });

  it('sem parâmetros: o fundo do tema e sem margem', async () => {
    getWidget.mockResolvedValue(widget());
    const html = await (await call(ID)).text();
    expect(html).toContain(`background:${DEFAULT_THEMES.dark.background}`);
    expect(html).toContain('padding:0');
    expect(html).toContain('<html lang="pt-BR">');
  });

  it('escapa os valores: nada de HTML vindo da URL', async () => {
    getWidget.mockResolvedValue(widget());
    const html = await (await call(ID, `?key=${encodeURIComponent('"><script>alert(1)</script>')}`)).text();
    expect(html).not.toContain('<script>alert(1)');
    expect(html).toContain('key="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"');
  });

  it('fundo do tema que não é cor não entra no CSS', async () => {
    getWidget.mockResolvedValue(
      widget({ config: { ...widget().config, theme: { ...DEFAULT_THEMES.dark, background: 'red}body{x' } } }),
    );
    const html = await (await call(ID)).text();
    expect(html).toContain('background:transparent');
    expect(html).not.toContain('red}body');
  });

  it('widget arquivado, inexistente ou id fora do formato: 404', async () => {
    getWidget.mockResolvedValue(widget({ archivedAt: new Date() }));
    expect((await call(ID)).status).toBe(404);
    getWidget.mockResolvedValue(null);
    expect((await call(ID)).status).toBe(404);
    getWidget.mockClear();
    expect((await call('abc')).status).toBe(404);
    expect(getWidget).not.toHaveBeenCalled();
  });

  it('o script inline entrega as ações como deliverWidgetAction, na mesma ordem', () => {
    const action = widgetAction('game_selected', {
      event_id: 'ev-1',
      sport: 'football',
      starts_at: '2026-12-20T19:00:00Z',
      status: 'scheduled',
      competition: null,
      home: null,
      away: null,
    });
    const log: string[] = [];
    const bridges = () => {
      const win: Record<string, unknown> = {
        parent: { postMessage: (m: unknown) => log.push(`parent:${JSON.stringify(m)}`) },
        GalaxieBridge: { postMessage: (j: string) => log.push(`android:${j}`) },
        webkit: {
          messageHandlers: { galaxie: { postMessage: (m: unknown) => log.push(`ios:${JSON.stringify(m)}`) } },
        },
        ReactNativeWebView: { postMessage: (j: string) => log.push(`rn:${j}`) },
      };
      return win;
    };
    deliverWidgetAction(action, bridges());
    const expected = [...log];
    log.length = 0;
    let listener: ((e: { detail: unknown }) => void) | undefined;
    const doc = { addEventListener: (_: string, fn: typeof listener) => (listener = fn) };
    new Function('document', 'window', BRIDGE_SCRIPT)(doc, bridges());
    listener!({ detail: action });
    expect(log).toEqual(expected);
    expect(log).toHaveLength(4);
  });

  it('altura: avisa ao medir e só quando muda, com o id e o tipo do widget (#716, #717)', () => {
    let height = 0;
    let observed: unknown;
    let notify = () => {};
    const sent: unknown[] = [];
    const el = { getBoundingClientRect: () => ({ height }) };
    class FakeObserver {
      constructor(cb: () => void) {
        notify = cb;
      }
      observe(target: unknown) {
        observed = target;
      }
    }
    const doc = {
      querySelector: () => el,
      dispatchEvent: (e: CustomEvent) => sent.push(e.detail),
    };
    new Function('document', 'window', resizeScript(ID, 'live_list'))(doc, { ResizeObserver: FakeObserver });
    expect(observed).toBe(el);
    notify(); // ainda sem conteúdo
    height = 320.4;
    notify();
    notify();
    height = 500;
    notify();
    height = 0; // o widget se escondeu (contagem regressiva que acabou)
    notify();
    expect(sent).toEqual(
      [321, 500, 0].map((h) => widgetAction('resized', { height: h }, { id: ID, kind: 'live_list' })),
    );
    // navegador sem ResizeObserver: segue sem o aviso
    expect(() => new Function('document', 'window', resizeScript(ID, 'live_list'))(doc, {})).not.toThrow();
  });

  it('altura: a página manda o aviso no site e no celular, não na TV', async () => {
    getWidget.mockResolvedValue(widget());
    expect(await (await call(ID, '?display=mobile')).text()).toContain(resizeScript(ID, 'live_list'));
    expect(await (await call(ID, '?display=tv')).text()).not.toContain('ResizeObserver');
  });
});
