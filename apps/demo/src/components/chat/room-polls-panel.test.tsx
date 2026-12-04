// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { I18nProvider } from '@/lib/i18n/client';
import { clientDictionary } from '@/lib/i18n/dictionary';
import type { RoomPollsData } from '@/lib/chat/room-polls';

type PollResult = { ok: boolean; error?: string };

const actions = vi.hoisted(() => ({
  roomPollsAction: vi.fn(async () => null),
  launchRoomPollAction: vi.fn(async (): Promise<PollResult> => ({ ok: true })),
  closeRoomPollAction: vi.fn(async (): Promise<PollResult> => ({ ok: true })),
}));
vi.mock('@/lib/chat/room-polls', () => actions);
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { RoomPollsPanel } = await import('./room-polls-panel');

const FIXTURE = '01a238c5-e4d2-7669-bb0e-13c733c722e4';
const data: RoomPollsData = {
  templates: [
    {
      id: 'referee',
      question: 'Que nota você dá para o juiz?',
      options: ['Ótima', 'Boa', 'Regular', 'Ruim'],
    },
  ],
  polls: [
    {
      id: 'p1',
      question: 'Quem marca primeiro?',
      open: true,
      closesAt: '2026-12-02T23:00:00.000Z',
      totalVotes: 4,
      createdAt: '2026-12-02T22:00:00.000Z',
      byCosmos: true,
      options: [
        { id: 'o1', label: 'Time X', votes: 3 },
        { id: 'o2', label: 'Time Y', votes: 1 },
      ],
    },
  ],
};

const view = (canLaunch: boolean) =>
  render(
    <I18nProvider locale="pt-BR" messages={clientDictionary('pt-BR')}>
      <RoomPollsPanel fixtureId={FIXTURE} initial={data} canLaunch={canLaunch} timeZone="America/Sao_Paulo" />
    </I18nProvider>,
  );

beforeEach(() => {
  for (const fn of Object.values(actions)) fn.mockClear();
});
afterEach(cleanup);

describe('RoomPollsPanel (#984)', () => {
  it('mostra o resultado com a parcela de cada opção e fecha a votação', async () => {
    view(true);
    expect(screen.getByText('Quem marca primeiro?')).toBeTruthy();
    // a enquete da Cosmos anfitriã leva o selo (#1828)
    expect(screen.getByText('Cosmos')).toBeTruthy();
    expect(screen.getByText('75% · 3')).toBeTruthy();
    expect(screen.getByText('4 votos')).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Fechar votação' })));
    expect(actions.closeRoomPollAction).toHaveBeenCalledWith({ fixtureId: FIXTURE, pollId: 'p1' });
  });

  it('lança a enquete escrita pelo moderador com o prazo escolhido', async () => {
    view(true);
    fireEvent.change(screen.getByLabelText('Pergunta'), { target: { value: 'Quem vence?' } });
    fireEvent.change(screen.getByLabelText('Opção 1'), { target: { value: 'Time X' } });
    fireEvent.change(screen.getByLabelText('Opção 2'), { target: { value: 'Time Y' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Lançar enquete' })));
    expect(actions.launchRoomPollAction).toHaveBeenCalledWith({
      fixtureId: FIXTURE,
      question: 'Quem vence?',
      options: ['Time X', 'Time Y'],
      duration: 10,
    });
  });

  it('os seletores mostram o nome, não o valor; fechada já fechada vira aviso', async () => {
    view(true);
    expect(screen.getByRole('combobox', { name: 'Modelo' }).textContent).toContain('Escrever do zero');
    expect(screen.getByRole('combobox', { name: 'Votação aberta por' }).textContent).toContain('10 min');
    actions.closeRoomPollAction.mockResolvedValueOnce({
      ok: false,
      error: 'Esta votação já estava fechada.',
    });
    const { toast } = await import('sonner');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Fechar votação' })));
    expect(toast.error).toHaveBeenCalledWith('Esta votação já estava fechada.');
    // a tela relê as enquetes, sem os modelos
    expect(actions.roomPollsAction).toHaveBeenCalledWith(FIXTURE, false);
  });

  it('sem o cargo da sala: só o resultado, sem lançar nem fechar', () => {
    view(false);
    expect(screen.queryByRole('button', { name: 'Lançar enquete' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Fechar votação' })).toBeNull();
  });
});
