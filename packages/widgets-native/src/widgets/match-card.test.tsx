import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_THEMES,
  GalaxieWidgetProvider,
  MatchCard as WebMatchCard,
  PREVIEW_IDS,
  createPreviewFetch,
} from '@galaxie/widgets';

import { GalaxieNativeProvider } from '../provider.js';
import { MatchCard } from './match-card.js';

/* Placar em React Native (#721): o mesmo conteúdo do placar do web, com os mesmos dados de exemplo. */

const NOW = new Date('2026-05-10T19:30:00Z');
const preview = () => createPreviewFetch({ now: NOW });

function native(props: Parameters<typeof MatchCard>[0], preset: 'phone' | 'tv' = 'phone') {
  return render(
    <GalaxieNativeProvider
      baseUrl="https://api.exemplo.test"
      fetch={preview()}
      timeZone="America/Sao_Paulo"
      preset={preset}
    >
      <MatchCard {...props} />
    </GalaxieNativeProvider>,
  );
}

function web(props: Parameters<typeof WebMatchCard>[0]) {
  return render(
    <GalaxieWidgetProvider
      baseUrl="https://api.exemplo.test"
      fetch={preview()}
      timeZone="America/Sao_Paulo"
      theme={DEFAULT_THEMES.dark}
      locale="pt-BR"
    >
      <WebMatchCard {...props} />
    </GalaxieWidgetProvider>,
  );
}

const textOf = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

afterEach(() => cleanup());

describe('placar em React Native', () => {
  it('mostra o mesmo placar, os mesmos times, o estado e o rodapé do web', async () => {
    const opts = { eventId: PREVIEW_IDS.liveEvent, showHalftime: true, showReferee: true };
    const n = native(opts);
    await waitFor(() => expect(n.queryByTestId('gs-score')).not.toBeNull());
    const nativeText = textOf(n.container);
    cleanup();
    const w = web(opts);
    await waitFor(() => expect(w.container.querySelector('.gs-score')).not.toBeNull());
    const score = textOf(w.container.querySelector('.gs-score'));
    const teams = [...w.container.querySelectorAll('.gs-team')].map((t) => textOf(t));
    const header = textOf(w.container.querySelector('.gs-header'));
    const footer = [...w.container.querySelectorAll('.gs-footer > *')].map((t) => textOf(t));
    expect(nativeText).toContain(score.replace(/\s/g, ' '));
    for (const t of [...teams, ...footer]) expect(nativeText).toContain(t);
    // cabeçalho: campeonato e rodada; o minuto ao vivo do selo
    for (const part of header.split(' · ')) expect(nativeText).toContain(part.trim().split(' ')[0]!);
  });

  it('gols, cartões e estatísticas só com as opções ligadas, como no web', async () => {
    const n = native({ eventId: PREVIEW_IDS.liveEvent, showGoals: true, showStats: true });
    await waitFor(() => expect(n.queryByTestId('gs-incidents')).not.toBeNull());
    await waitFor(() => expect(textOf(n.container)).toMatch(/Posse/));
    cleanup();
    const plain = native({ eventId: PREVIEW_IDS.liveEvent });
    await waitFor(() => expect(plain.queryByTestId('gs-score')).not.toBeNull());
    expect(plain.queryByTestId('gs-incidents')).toBeNull();
    expect(textOf(plain.container)).not.toMatch(/Posse/);
  });

  it('com onEventPress o placar vira botão do controle remoto e avisa o app', async () => {
    const onEventPress = vi.fn();
    const n = native({ eventId: PREVIEW_IDS.liveEvent, onEventPress, autoFocus: true }, 'tv');
    await waitFor(() => expect(n.queryByTestId('gs-score')).not.toBeNull());
    const button = n.getByRole('button');
    fireEvent.click(button);
    expect(onEventPress).toHaveBeenCalledWith(expect.objectContaining({ id: PREVIEW_IDS.liveEvent }));
  });

  it('jogo inexistente mostra o erro com o botão de tentar de novo', async () => {
    const n = native({ eventId: 'nao-existe' });
    await waitFor(() => expect(n.queryByTestId(/gs-error-/)).not.toBeNull());
    expect(textOf(n.container)).toMatch(/Tentar de novo|Tentar novamente/);
  });
});
