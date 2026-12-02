// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getDictionary } from '@/lib/i18n/dictionary';

const DEMO = { id: 't-demo', name: 'Demo', isGalaxie: true };
const OTHER = { id: 't-outro', name: 'Outra marca', isGalaxie: false };

const state = vi.hoisted(() => ({
  access: null as { tenantId: string; tenantName: string; modules: string[] } | null,
  role: null as string | null,
  focused: null as string | null,
}));

// fora de um pedido do Next o `connection()` lança; o slot chama ele antes de ler o relógio (#1647)
const calls = vi.hoisted(() => [] as string[]);
const connection = vi.hoisted(() => vi.fn(async () => void calls.push('connection')));
vi.mock('next/server', () => ({ connection }));
vi.mock('@/lib/galaxie/demo-modules', () => ({
  demoKeyAccess: async () => {
    calls.push('demoKeyAccess');
    return state.access;
  },
}));
vi.mock('@/lib/client/session', () => ({
  readClientContext: async () =>
    state.role
      ? {
          role: state.role,
          tenants: [DEMO, OTHER],
          tenant: [DEMO, OTHER].find((x) => x.id === state.focused) ?? null,
        }
      : null,
}));
vi.mock('@/lib/i18n/server', () => ({
  getI18n: async () => ({ locale: 'pt-BR', t: getDictionary('pt-BR') }),
}));
// o widget de verdade fala com a API: aqui só importa se ele monta
vi.mock('./event-live-chat', () => ({
  EventLiveChat: ({ eventId }: { eventId: string }) => <div data-testid="live-chat">{eventId}</div>,
}));
// o botão (cliente) tem teste próprio: aqui, para qual tenant ele aponta
vi.mock('./open-demo-plans', () => ({
  OpenDemoPlans: (p: { tenant: { id: string }; focused: boolean; label: string }) => (
    <button type="button" data-tenant={p.tenant.id} data-focused={String(p.focused)}>
      {p.label}
    </button>
  ),
}));

const { EventChatSlot } = await import('./event-chat-slot');

const T = getDictionary('pt-BR').event.chat.moduleOff;
const EVENT = '0190f000-0000-7000-8000-00000000f001';

async function view() {
  const node = await EventChatSlot({ eventId: EVENT, market: 'BR' });
  return render(<div data-testid="slot">{node}</div>);
}

beforeEach(() => {
  state.access = null;
  state.role = null;
  state.focused = null;
  calls.length = 0;
});
afterEach(cleanup);

describe('chat na página do jogo (#1389)', () => {
  it('a decisão é por pedido: connection() vem antes da leitura dos módulos, que olha o relógio (#1647)', async () => {
    await view();
    expect(calls).toEqual(['connection', 'demoKeyAccess']);
  });

  it('com o live_chat na chave da demo, o chat monta', async () => {
    state.access = { tenantId: DEMO.id, tenantName: 'Demo', modules: ['core_data', 'live_chat'] };
    await view();
    expect(screen.getByTestId('live-chat').textContent).toBe(EVENT);
  });

  it.each([null, 'client'])(
    'sem o módulo, sessão %s: o chat não monta e não há caixa de erro',
    async (role) => {
      state.access = { tenantId: DEMO.id, tenantName: 'Demo', modules: ['core_data', 'where_to_watch'] };
      state.role = role;
      await view();
      expect(screen.queryByTestId('live-chat')).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.queryByRole('status')).toBeNull();
      expect(screen.getByTestId('slot').innerHTML).toBe('');
    },
  );

  it.each(['admin', 'support'])(
    'sem o módulo, a equipe (%s) vê o aviso discreto apontando para Planos e módulos',
    async (role) => {
      state.access = { tenantId: DEMO.id, tenantName: 'Demo', modules: ['core_data'] };
      state.role = role;
      state.focused = DEMO.id;
      await view();
      expect(screen.queryByTestId('live-chat')).toBeNull();
      const notice = screen.getByRole('status');
      expect(notice.textContent).toContain(T.title);
      expect(notice.textContent).toContain('A chave da demo é da marca Demo');
      // nada do texto de integração do widget
      expect(notice.textContent).not.toContain('Esta chave não libera');
      const cta = screen.getByRole('button', { name: T.action });
      expect(cta.dataset.tenant).toBe(DEMO.id);
      expect(cta.dataset.focused).toBe('true');
    },
  );

  it('com outra marca em foco no painel, o botão aponta para o tenant da chave, não para a marca em foco', async () => {
    state.access = { tenantId: DEMO.id, tenantName: 'Demo', modules: ['core_data'] };
    state.role = 'admin';
    state.focused = OTHER.id;
    await view();
    const cta = screen.getByRole('button', { name: T.action });
    expect(cta.dataset.tenant).toBe(DEMO.id);
    expect(cta.dataset.focused).toBe('false');
  });

  it('tenant da chave fora da lista da equipe: o aviso fica, sem o botão', async () => {
    state.access = { tenantId: 't-sumiu', tenantName: 'Demo antiga', modules: ['core_data'] };
    state.role = 'admin';
    await view();
    expect(screen.getByRole('status').textContent).toContain('Demo antiga');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('sem resposta da API, nada aparece (nem para a equipe)', async () => {
    state.role = 'admin';
    await view();
    expect(screen.getByTestId('slot').innerHTML).toBe('');
  });
});
