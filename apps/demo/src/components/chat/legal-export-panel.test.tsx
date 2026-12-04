// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { I18nProvider } from '@/lib/i18n/client';
import { clientDictionary } from '@/lib/i18n/dictionary';

const actions = vi.hoisted(() => ({
  requestLegalExportAction: vi.fn(),
  generateLegalExportAction: vi.fn(),
  decideLegalExportAction: vi.fn(),
}));
vi.mock('@/lib/chat/legal-export-actions', () => actions);
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { LegalExportPanel } = await import('./legal-export-panel');
type Item = Parameters<typeof LegalExportPanel>[0]['requests'][number];

const T = clientDictionary('pt-BR').chatPanel.legalExport;
const PENDING: Item = {
  id: 'x1',
  caseRef: '0001234-56',
  authority: '1ª Vara',
  status: 'pending',
  requested: '02/12/2026 10:00',
  from: '01/11/2026',
  to: '30/11/2026',
  holdUntil: '02/12/2027',
  holdActive: true,
  exportedRows: null,
  decisionNote: null,
};

function view(p: { canRequest: boolean; galaxie: boolean; requests?: Item[] }) {
  return render(
    <I18nProvider locale="pt-BR" messages={clientDictionary('pt-BR')}>
      <LegalExportPanel
        profileId="p1"
        holdDays={365}
        today="2026-12-03"
        requests={p.requests ?? [PENDING]}
        canRequest={p.canRequest}
        galaxie={p.galaxie}
      />
    </I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('exportação judicial na ficha (#975)', () => {
  it('o Dono vê o formulário e o pedido, sem os botões da equipe', () => {
    view({ canRequest: true, galaxie: false });
    expect(screen.getByLabelText(T.caseRef)).toBeTruthy();
    expect(screen.getByText('0001234-56')).toBeTruthy();
    expect(screen.queryByRole('button', { name: T.galaxie.generate })).toBeNull();
  });

  it('a equipe Galaxie não pede, mas gera, entrega e recusa; recusar exige motivo', () => {
    view({ canRequest: false, galaxie: true });
    expect(screen.queryByLabelText(T.caseRef)).toBeNull();
    expect(screen.getByRole('button', { name: T.galaxie.generate })).toBeTruthy();
    const reject = screen.getByRole('button', { name: T.galaxie.reject }) as HTMLButtonElement;
    expect(reject.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(T.galaxie.reasonLabel), { target: { value: 'fora do escopo' } });
    expect(reject.disabled).toBe(false);
  });

  it('pedido recusado: a equipe não vê ações', () => {
    view({
      canRequest: false,
      galaxie: true,
      requests: [{ ...PENDING, status: 'rejected', holdActive: false }],
    });
    expect(screen.queryByRole('button', { name: T.galaxie.generate })).toBeNull();
  });

  it('erro de validação marca o campo e mostra o texto', async () => {
    actions.requestLegalExportAction.mockResolvedValue({ ok: false, error: 'x', issues: ['period'] });
    view({ canRequest: true, galaxie: false, requests: [] });
    fireEvent.change(screen.getByLabelText(T.caseRef), { target: { value: 'proc' } });
    fireEvent.change(screen.getByLabelText(T.authority), { target: { value: 'vara' } });
    fireEvent.change(screen.getByLabelText(T.from), { target: { value: '2026-11-01' } });
    fireEvent.click(screen.getByRole('button', { name: T.submit }));
    await waitFor(() => expect(screen.getByText(T.issues.period)).toBeTruthy());
    expect(actions.requestLegalExportAction).toHaveBeenCalledWith({
      profileId: 'p1',
      caseRef: 'proc',
      authority: 'vara',
      from: '2026-11-01',
      to: '2026-12-03',
      note: '',
    });
    expect(screen.getByLabelText(T.from).getAttribute('aria-invalid')).toBe('true');
  });
});
