import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PREVIEW_IDS, createPreviewFetch } from '@galaxie/widgets';

import { GalaxieNativeProvider } from './provider.js';
import { GalaxieScreen, blockEntities, type GalaxieScreenData } from './screen.js';

/* Screen do Builder no app (#2540): a versão publicada da API desenhada com os widgets nativos. */

const SCREEN_ID = '01a17410-0000-7000-8000-00000000c001';
const REF = '01a17410-0000-7000-8000-00000000c0f1';
const NEXT = '01a17410-0000-7000-8000-00000000c002';

const data = (over: Partial<GalaxieScreenData['screen']> = {}): GalaxieScreenData => ({
  id: SCREEN_ID,
  version: 3,
  theme: null,
  ref_kinds: { [REF]: 'standings' },
  screen: {
    schema: 1,
    context: 'event',
    sport: 'football',
    locale: 'pt-BR',
    market: 'BR',
    eventScreenId: NEXT,
    blocks: [
      { id: 'b1', type: 'widget', kind: 'match_card' },
      { id: 'b2', type: 'widget', kind: 'live_chat' },
      {
        id: 'b3',
        type: 'tabs',
        tabs: [
          {
            id: 't1',
            label: { 'pt-BR': 'Tabela', en: 'Table' },
            blocks: [{ id: 'b4', type: 'widget_ref', widgetId: REF }],
          },
          {
            id: 't2',
            label: { en: 'Head to head' },
            blocks: [{ id: 'b5', type: 'widget', kind: 'head_to_head' }],
          },
        ],
      },
    ],
    ...over,
  },
});

function screen(body: GalaxieScreenData, ui: ReactNode) {
  const preview = createPreviewFetch();
  const seen: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    seen.push(new URL(url).pathname);
    if (new URL(url).pathname.startsWith('/v1/screens/'))
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    return preview(input, init);
  };
  const r = render(
    <GalaxieNativeProvider
      baseUrl="https://api.exemplo.test"
      fetch={fetchImpl}
      market="BR"
      timeZone="America/Sao_Paulo"
    >
      {ui}
    </GalaxieNativeProvider>,
  );
  return { ...r, seen };
}

afterEach(() => cleanup());

describe('GalaxieScreen', () => {
  it('desenha os blocos nativos com o jogo, pula o que não tem versão nativa e troca de aba', async () => {
    const fallback = vi.fn(() => null);
    const s = screen(
      data(),
      <GalaxieScreen screenId={SCREEN_ID} eventId={PREVIEW_IDS.scheduledEvent} renderFallback={fallback} />,
    );
    await waitFor(() => expect(s.getByTestId(`gs-screen-${SCREEN_ID}`)).toBeTruthy());
    expect(s.seen).toContain(`/v1/screens/${SCREEN_ID}`);
    await waitFor(() => expect(s.getByTestId('gs-screen-block-b1')).toBeTruthy());
    // chat ao vivo não tem versão nativa: vai para a queda do app, e o bloco não aparece
    expect(fallback).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'b2',
        kind: 'live_chat',
        widgetId: null,
        eventId: PREVIEW_IDS.scheduledEvent,
      }),
    );
    expect(s.queryByTestId('gs-screen-block-b2')).toBeNull();
    // aba 1: o widget salvo (tabela) com o campeonato do jogo
    await waitFor(() => expect(s.getByTestId('gs-screen-block-b4')).toBeTruthy());
    expect(s.queryByTestId('gs-screen-block-b5')).toBeNull();
    // aba sem rótulo em pt-BR usa o que houver
    const tab2 = s.getByTestId('gs-screen-tab-t2');
    expect(tab2.textContent).toContain('Head to head');
    fireEvent.click(tab2);
    await waitFor(() => expect(s.getByTestId('gs-screen-block-b5')).toBeTruthy());
    expect(s.queryByTestId('gs-screen-block-b4')).toBeNull();
  });

  it('Screen de campeonato: bloco de jogo sem jogo não é montado', async () => {
    const s = screen(
      data({
        context: 'competition',
        blocks: [
          { id: 'c1', type: 'widget', kind: 'match_card' },
          { id: 'c2', type: 'widget', kind: 'standings' },
        ],
      }),
      <GalaxieScreen screenId={SCREEN_ID} competitionId={PREVIEW_IDS.competition} />,
    );
    await waitFor(() => expect(s.getByTestId('gs-screen-block-c2')).toBeTruthy());
    expect(s.queryByTestId('gs-screen-block-c1')).toBeNull();
  });

  it('vínculos do bloco: o mesmo do web (docs/17 §5)', () => {
    const ctx = { eventId: 'e', competitionId: 'c', teamId: null, homeId: 'h', awayId: 'a' };
    expect(blockEntities(undefined, ctx)).toEqual({ eventId: 'e', competitionId: 'c' });
    expect(blockEntities({ from: 'home' }, ctx)).toEqual({ teamId: 'h' });
    expect(blockEntities({ from: 'away' }, ctx)).toEqual({ teamId: 'a' });
    expect(blockEntities({ from: 'fixed', entity: 'team', id: 't9' }, ctx)).toEqual({ teamId: 't9' });
    expect(blockEntities({ from: 'event' }, { ...ctx, eventId: null })).toEqual({});
  });

  it('aba sem bloco que apareça some; sem queda, o bloco sem versão nativa também', async () => {
    const s = screen(
      data({
        blocks: [
          {
            id: 'tb',
            type: 'tabs',
            tabs: [
              {
                id: 'só-chat',
                label: { 'pt-BR': 'Chat' },
                blocks: [{ id: 'x1', type: 'widget', kind: 'live_chat' }],
              },
              {
                id: 'placar',
                label: { 'pt-BR': 'Placar' },
                blocks: [{ id: 'x2', type: 'widget', kind: 'match_card' }],
              },
            ],
          },
        ],
      }),
      <GalaxieScreen screenId={SCREEN_ID} eventId={PREVIEW_IDS.scheduledEvent} />,
    );
    await waitFor(() => expect(s.getByTestId('gs-screen-block-x2')).toBeTruthy());
    expect(s.queryByTestId('gs-screen-tab-só-chat')).toBeNull();
    expect(s.getByTestId('gs-screen-tab-placar')).toBeTruthy();
  });
});
