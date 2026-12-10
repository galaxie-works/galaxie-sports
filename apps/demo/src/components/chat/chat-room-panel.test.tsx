// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { I18nProvider } from '@/lib/i18n/client';
import { clientDictionary } from '@/lib/i18n/dictionary';
import type { PanelMessage } from '@/lib/chat/panel-data';

const actions = vi.hoisted(() => ({
  authorAction: vi.fn(async () => ({ ok: true })),
  roomAction: vi.fn(async () => ({ ok: true })),
  pinMessageAction: vi.fn(async () => ({ ok: true })),
  roomMessagesAction: vi.fn(async () => null),
  setMessageHiddenAction: vi.fn(async () => ({ ok: true })),
}));
vi.mock('@/lib/chat/panel-actions', () => actions);
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { ChatRoomPanel } = await import('./chat-room-panel');

const FIXTURE = '01a238c5-e4d2-7669-bb0e-13c733c722e4';
const message: PanelMessage = {
  id: 'm1',
  body: 'Que jogo!',
  profileId: '01a238c5-e4d2-7669-bb0e-13c733c722e5',
  nickname: 'Torcedor',
  visibility: 'public',
  flags: [],
  pinned: false,
  createdAt: '2026-12-05T22:00:00.000Z',
};

afterEach(cleanup);

describe('ChatRoomPanel: menu de punições (#1994)', () => {
  it('abre com os grupos de silêncio, silêncio oculto e suspensão, e pune com o prazo escolhido', async () => {
    render(
      <I18nProvider locale="pt-BR" messages={clientDictionary('pt-BR')}>
        <ChatRoomPanel
          fixtureId={FIXTURE}
          title="Sala"
          state="open"
          slowModeSeconds={null}
          initial={[message]}
          can={{
            hide: true,
            pin: true,
            file: false,
            room: false,
            muteMinutes: [5, 60],
            shadowMinutes: [5],
            suspendDays: [1, 7],
            ban: true,
          }}
          timeZone="America/Sao_Paulo"
        />
      </I18nProvider>,
    );
    const trigger = screen.getByRole('button', { name: /Torcedor/ });
    // o rótulo do grupo fora de um grupo derrubava o menu ao abrir ("MenuGroupContext is missing")
    await act(async () => fireEvent.click(trigger));
    expect((await screen.findAllByRole('group')).length).toBe(3);
    await act(async () => fireEvent.click(screen.getByRole('menuitem', { name: '7 dias' })));
    expect(actions.authorAction).toHaveBeenCalledWith({
      fixtureId: FIXTURE,
      profileId: message.profileId,
      action: 'suspend',
      amount: 7,
    });
  });
});
