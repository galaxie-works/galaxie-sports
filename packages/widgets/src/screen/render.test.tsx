import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_THEMES, type GsEvent } from '../core/model.js';
import { GalaxieWidgetProvider } from '../core/react.js';
import { PREVIEW_IDS, createPreviewFetch } from '../fixtures.js';
import { parseScreen, type ScreenDocument } from './document.js';
import { ScreenView, blockConfig, screenEventContext } from './render.js';

afterEach(cleanup);

const doc = (blocks: unknown[]): ScreenDocument => {
  const r = parseScreen({ schema: 1, context: 'event', sport: null, locale: 'pt-BR', market: 'BR', blocks });
  if (!r.ok) throw new Error(r.code);
  return r.screen;
};

const finalScreen = () =>
  doc([
    { id: 'b1', type: 'widget', kind: 'match_card', options: { showGoals: true } },
    {
      id: 'g',
      type: 'tabs',
      tabs: [
        {
          id: 't1',
          label: { 'pt-BR': 'Minuto a minuto' },
          blocks: [{ id: 'b2', type: 'widget', kind: 'match_timeline' }],
        },
        {
          id: 't2',
          label: { 'pt-BR': 'Estatísticas' },
          blocks: [{ id: 'b3', type: 'widget', kind: 'match_stats' }],
        },
        { id: 't3', label: { 'pt-BR': 'Formação' }, blocks: [{ id: 'b4', type: 'widget', kind: 'lineups' }] },
      ],
    },
  ]);

/** Dados de exemplo, com rotas que respondem 404 (o jogo sem escalação, por exemplo). */
function fetchWith(missing: RegExp | null = null) {
  const preview = createPreviewFetch();
  return vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (missing?.test(url))
      return Promise.resolve(new Response(JSON.stringify({ title: 'Not found' }), { status: 404 }));
    return preview(input, init);
  });
}

function setup(ui: ReactNode, fetchImpl = fetchWith()) {
  const view = render(
    <GalaxieWidgetProvider
      baseUrl="https://api.exemplo.test/"
      publishableKey="pk_test_exemplo"
      theme={DEFAULT_THEMES.light}
      locale="pt-BR"
      market="BR"
      timeZone="America/Sao_Paulo"
      fetch={fetchImpl}
    >
      {ui}
    </GalaxieWidgetProvider>,
  );
  return { ...view, fetchImpl };
}

const event = (over: Partial<GsEvent> = {}) =>
  ({
    id: 'e1',
    sport: 'football',
    competition: { id: 'c1', slug: 'copa', name: 'Copa', logo: null },
    season: { year: 2025, label: '2025', current: false },
    participants: [
      { side: 'home', id: 'h1' },
      { side: 'away', id: 'a1' },
    ],
    ...over,
  }) as GsEvent;

describe('blockConfig', () => {
  const ctx = screenEventContext('e1', event());
  const screenDoc = { locale: 'pt-BR' as const, market: 'BR' };

  it('sem vínculo: o jogo e o campeonato dele; a tabela abre na temporada do jogo', () => {
    const [table] = doc([{ id: 'a', type: 'widget', kind: 'standings' }]).blocks;
    expect(blockConfig(table as never, ctx, screenDoc)).toMatchObject({
      kind: 'standings',
      defaults: { eventId: 'e1', competitionId: 'c1', sport: 'football' },
      options: { season: 2025 },
    });
  });

  it('temporada fixada no bloco vale mais que a do jogo', () => {
    const [table] = doc([{ id: 'a', type: 'widget', kind: 'standings', options: { season: 2023 } }]).blocks;
    expect(blockConfig(table as never, ctx, screenDoc)?.options).toEqual({ season: 2023 });
  });

  it('mandante, visitante e id fixo', () => {
    const blocks = doc([
      { id: 'h', type: 'widget', kind: 'team_squad', bind: { from: 'home' } },
      { id: 'v', type: 'widget', kind: 'team_squad', bind: { from: 'away' } },
      {
        id: 'f',
        type: 'widget',
        kind: 'player_profile',
        bind: { from: 'fixed', entity: 'person', id: '0192c7e2-6c1f-7a33-9a51-5b3e0f7c2d10' },
      },
    ]).blocks;
    const d = blocks.map((b) => blockConfig(b as never, ctx, screenDoc)?.defaults);
    expect(d[0]).toMatchObject({ teamId: 'h1' });
    expect(d[1]).toMatchObject({ teamId: 'a1' });
    expect(d[2]).toMatchObject({ personId: '0192c7e2-6c1f-7a33-9a51-5b3e0f7c2d10' });
    expect(d[0]?.eventId).toBeUndefined();
  });

  it('bloco que não vale para o esporte do jogo não é montado', () => {
    const [stakes] = doc([{ id: 's', type: 'widget', kind: 'race_result' }]).blocks;
    expect(blockConfig(stakes as never, ctx, screenDoc)).toBeNull();
  });

  it('referência a widget salvo usa o id dele e o tipo que a configuração pública entrega', () => {
    const w = '0192c7e2-6c1f-7a33-9a51-5b3e0f7c2d11';
    const [ref] = doc([{ id: 'r', type: 'widget_ref', widgetId: w }]).blocks;
    expect(blockConfig(ref as never, ctx, screenDoc)).toBeNull();
    expect(blockConfig(ref as never, ctx, screenDoc, { [w]: 'shop_the_game' })).toMatchObject({
      id: w,
      kind: 'shop_the_game',
    });
  });
});

describe('ScreenView', () => {
  it('desenha o placar e as abas; teclado troca de aba e avisa o site', async () => {
    const onTabChange = vi.fn();
    setup(<ScreenView screen={finalScreen()} eventId={PREVIEW_IDS.liveEvent} onTabChange={onTabChange} />);
    const tabs = await screen.findAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Minuto a minuto', 'Estatísticas', 'Formação']);
    expect(tabs[0]!.getAttribute('aria-selected')).toBe('true');

    fireEvent.keyDown(tabs[0]!, { key: 'ArrowRight' });
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Estatísticas' }).getAttribute('aria-selected')).toBe('true'),
    );
    expect(onTabChange).toHaveBeenCalledWith('t2');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Estatísticas' }), { key: 'End' });
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Formação' }).getAttribute('aria-selected')).toBe('true'),
    );
    // só um painel aberto por vez
    expect(screen.getAllByRole('tabpanel', { hidden: true }).filter((p) => !p.hidden)).toHaveLength(1);
  });

  it('aba sem dado no jogo some', async () => {
    setup(<ScreenView screen={finalScreen()} eventId={PREVIEW_IDS.liveEvent} />, fetchWith(/\/lineups/));
    await screen.findAllByRole('tab');
    await waitFor(() =>
      expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
        'Minuto a minuto',
        'Estatísticas',
      ]),
    );
  });

  it('um aviso só quando o jogo não existe, e o site fica sabendo', async () => {
    const onStatus = vi.fn();
    setup(
      <ScreenView screen={finalScreen()} eventId="nao-existe" onStatus={onStatus} />,
      fetchWith(/\/v1\/events\//),
    );
    await waitFor(() => expect(onStatus).toHaveBeenCalledWith('not_found'));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.queryByRole('tab')).toBeNull();
  });

  it('sem event-id: o mesmo aviso, sem chamar a API', async () => {
    const { fetchImpl } = setup(<ScreenView screen={finalScreen()} eventId={null} />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('Screen de campeonato e de time (#2545)', () => {
  const league = (over: Record<string, unknown> = {}) => {
    const r = parseScreen({
      schema: 1,
      context: 'competition',
      sport: null,
      locale: 'pt-BR',
      market: 'BR',
      eventScreenId: '01a16029-9283-77d0-b2e5-1d89336b2e01',
      blocks: [
        { id: 'f', type: 'widget', kind: 'competition_fixtures' },
        { id: 's', type: 'widget', kind: 'standings' },
        { id: 'm', type: 'widget', kind: 'match_card' },
      ],
      ...over,
    });
    if (!r.ok) throw new Error(r.code);
    return r.screen;
  };

  it('o contexto do campeonato liga tabela e jogos; bloco que exige jogo fica de fora', () => {
    const ctx = { ...screenEventContext('', null), kind: 'competition' as const, competitionId: 'c1' };
    const [fixtures, standings, card] = league().blocks as never[];
    expect(blockConfig(fixtures!, ctx, league())?.defaults).toMatchObject({ competitionId: 'c1' });
    expect(blockConfig(standings!, ctx, league())?.defaults).toMatchObject({ competitionId: 'c1' });
    expect(blockConfig(card!, ctx, league())).toBeNull();
  });

  it('a Screen de jogo não aponta para outra; a de campeonato guarda a de jogo', () => {
    expect(league().eventScreenId).toBe('01a16029-9283-77d0-b2e5-1d89336b2e01');
    expect(doc([{ id: 'b1', type: 'widget', kind: 'match_card' }]).eventScreenId).toBeUndefined();
  });

  it('tocar num jogo abre a Screen de jogo no lugar; Voltar retorna à mesma lista', async () => {
    const onNavigate = vi.fn();
    setup(
      <ScreenView
        screen={league()}
        competitionId={PREVIEW_IDS.competition}
        eventScreen={{ screen: finalScreen() }}
        onNavigate={onNavigate}
      />,
    );
    await waitFor(() => expect(document.querySelectorAll('.gs-row-button').length).toBeGreaterThan(0));
    const row = document.querySelector('.gs-row-button') as HTMLElement;
    const id = row.closest('[data-gs-event]')!.getAttribute('data-gs-event');
    fireEvent.click(row);
    expect(onNavigate).toHaveBeenCalledWith(id);
    await waitFor(() => expect(screen.getAllByRole('tab').length).toBeGreaterThan(0));
    expect(document.querySelector(`[data-gs-screen-event="${id}"]`)).not.toBeNull();
    // foco no "Voltar" ao abrir; de volta na linha do jogo ao voltar
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /Voltar/ }));
    fireEvent.click(screen.getByRole('button', { name: /Voltar/ }));
    expect(onNavigate).toHaveBeenLastCalledWith(null);
    await waitFor(() =>
      expect(document.activeElement?.closest('[data-gs-event]')?.getAttribute('data-gs-event')).toBe(id),
    );
    expect(document.querySelector('[data-gs-screen-event]')).toBeNull();
    expect(document.querySelector('.gs-row-button')).not.toBeNull();
  });

  it('sem Screen de jogo escolhida, o jogo não abre (a lista fica só para ler)', async () => {
    setup(
      <ScreenView screen={league({ eventScreenId: undefined })} competitionId={PREVIEW_IDS.competition} />,
    );
    await waitFor(() => expect(document.querySelectorAll('[data-gs-event]').length).toBeGreaterThan(0));
    expect(document.querySelector('.gs-row-button')).toBeNull();
  });

  it('Screen de time liga o time do snippet aos blocos de time', () => {
    const ctx = { ...screenEventContext('', null), kind: 'team' as const, teamId: 't9' };
    const r = parseScreen({
      schema: 1,
      context: 'team',
      sport: null,
      locale: 'pt-BR',
      market: 'BR',
      blocks: [{ id: 'c', type: 'widget', kind: 'team_card', bind: { from: 'team' } }],
    });
    if (!r.ok) throw new Error(r.code);
    expect(blockConfig(r.screen.blocks[0] as never, ctx, r.screen)?.defaults).toMatchObject({ teamId: 't9' });
  });
});
