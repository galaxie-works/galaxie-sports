import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { Linking } from 'react-native';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import {
  AiContext as WebAiContext,
  DEFAULT_THEMES,
  GalaxieWidgetProvider,
  PREVIEW_IDS,
  RelatedVideos as WebRelatedVideos,
  createPreviewFetch,
} from '@galaxie/widgets';

import { GalaxieNativeProvider } from '../provider.js';
import { AiContext } from './ai-context.js';
import { RelatedVideos } from './related-videos.js';

/* Contexto com IA e Vídeos relacionados em React Native (#722): o mesmo conteúdo do web, com os mesmos dados de
 * exemplo e a mesma lógica (`@galaxie/widgets/model`). */

function native(ui: ReactNode, fetchImpl: typeof fetch = createPreviewFetch()) {
  return render(
    <GalaxieNativeProvider
      baseUrl="https://api.exemplo.test"
      fetch={fetchImpl}
      market="BR"
      timeZone="America/Sao_Paulo"
    >
      {ui}
    </GalaxieNativeProvider>,
  );
}

function web(ui: ReactNode) {
  return render(
    <GalaxieWidgetProvider
      baseUrl="https://api.exemplo.test"
      fetch={createPreviewFetch()}
      market="BR"
      timeZone="America/Sao_Paulo"
      theme={DEFAULT_THEMES.dark}
      locale="pt-BR"
    >
      {ui}
    </GalaxieWidgetProvider>,
  );
}

const textOf = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Contexto com IA em React Native', () => {
  it('antes do jogo: o mesmo cenário, times e aviso de IA do web', async () => {
    // relógio parado: o "Escrito às" sai da hora atual, e o nativo e o web são desenhados em momentos diferentes (a
    // virada do minuto entre os dois fazia o teste falhar às vezes)
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-10T15:00:30Z'));
    onTestFinished(() => void vi.useRealTimers());
    const n = native(<AiContext eventId={PREVIEW_IDS.scheduledEvent} showGeneratedAt />);
    await waitFor(() => expect(n.queryByTestId('gs-context-text')).not.toBeNull());
    await waitFor(() => expect(textOf(n.container)).toMatch(/Serra x Litoral/));
    const nativeText = textOf(n.container);
    cleanup();
    const w = web(<WebAiContext eventId={PREVIEW_IDS.scheduledEvent} showGeneratedAt />);
    await waitFor(() => expect(w.container.querySelector('.gs-prose')).not.toBeNull());
    expect(nativeText).toContain(textOf(w.container.querySelector('.gs-prose')));
    expect(nativeText).toContain(textOf(w.container.querySelector('.gs-prose + .gs-muted')));
    expect(nativeText).toContain('Antes do jogo');
  });

  it('jogo encerrado: abre no resumo e o torcedor alterna para o cenário', async () => {
    const n = native(<AiContext eventId={PREVIEW_IDS.finishedEvent} />);
    await waitFor(() => expect(textOf(n.container)).toMatch(/está na final/));
    const scenario = n.getByRole('button', { name: 'Antes do jogo' });
    fireEvent.click(scenario);
    await waitFor(() => expect(textOf(n.getByTestId('gs-context-text'))).toMatch(/decidem a vaga na final/));
  });

  it('corrida: o nome do GP no lugar de casa x fora', async () => {
    const n = native(<AiContext eventId={PREVIEW_IDS.raceEvent} />);
    await waitFor(() => expect(textOf(n.container)).toMatch(/venceu o GP Exemplo de ponta a ponta/));
    expect(textOf(n.container)).toContain('Contexto da corrida');
    expect(textOf(n.container)).toContain('GP Exemplo');
  });

  it('sem texto gerado ainda: o vazio', async () => {
    const n = native(<AiContext eventId="0199a5c0-0000-7000-8000-00000000ffff" />);
    await waitFor(() => expect(textOf(n.container)).toMatch(/sai mais perto da partida/));
  });
});

describe('Vídeos relacionados em React Native', () => {
  it('os mesmos vídeos do web: título, tipo, duração e canal, pedindo o país do mercado', async () => {
    const fetchImpl = vi.fn(createPreviewFetch());
    const n = native(<RelatedVideos eventId={PREVIEW_IDS.finishedEvent} limit={4} />, fetchImpl);
    await waitFor(() => expect(n.queryAllByTestId('gs-video')).toHaveLength(4));
    const tiles = n.getAllByTestId('gs-video').map((v) => textOf(v));
    const url = new URL(String(fetchImpl.mock.calls[0]![0]));
    expect(url.pathname).toBe(`/v1/events/${PREVIEW_IDS.finishedEvent}/related`);
    expect(url.searchParams.get('country')).toBe('BR');
    expect(url.searchParams.get('limit')).toBe('4');
    cleanup();
    const w = web(<WebRelatedVideos eventId={PREVIEW_IDS.finishedEvent} limit={4} />);
    await waitFor(() => expect(w.container.querySelectorAll('.gs-video')).toHaveLength(4));
    const webTiles = [...w.container.querySelectorAll('.gs-video')].map((v) => textOf(v));
    tiles.forEach((tile, i) => expect(tile.replace(/\s/g, '')).toBe(webTiles[i]!.replace(/\s/g, '')));
  });

  it('o vídeo toca pela ação do parceiro, com o player oficial e o link', async () => {
    const onVideoPress = vi.fn();
    const n = native(<RelatedVideos eventId={PREVIEW_IDS.finishedEvent} onVideoPress={onVideoPress} />);
    await waitFor(() => expect(n.queryAllByTestId('gs-video').length).toBeGreaterThan(0));
    fireEvent.click(n.getAllByRole('button')[0]!);
    const [item, target] = onVideoPress.mock.calls[0]!;
    expect(item.id).toBeTruthy();
    expect(target.url).toMatch(/^https:\/\//);
    expect(target).toHaveProperty('embedUrl');
  });

  it('sem a ação do parceiro, abre o link do vídeo no aparelho', async () => {
    const open = vi.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const n = native(<RelatedVideos eventId={PREVIEW_IDS.finishedEvent} />);
    await waitFor(() => expect(n.queryAllByTestId('gs-video').length).toBeGreaterThan(0));
    fireEvent.click(n.getAllByRole('button')[0]!);
    expect(open).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\//));
  });
});
