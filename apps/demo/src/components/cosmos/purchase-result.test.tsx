// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { I18nProvider } from '@/lib/i18n/client';
import { clientDictionary } from '@/lib/i18n/dictionary';

const status = vi.fn();
vi.mock('@/lib/cosmos/actions', () => ({ cosmosPurchaseStatus: (id: string) => status(id) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/client/cosmos',
}));

import { POLL_LIMIT, PurchaseResult } from './purchase-result';

const T = clientDictionary('pt-BR').cosmos.purchase;

const view = () =>
  render(
    <I18nProvider locale="pt-BR" messages={clientDictionary('pt-BR')}>
      <PurchaseResult purchaseId="p1" returned="success" onRetry={vi.fn()} />
    </I18nProvider>,
  );

/** Roda as consultas pendentes, uma a uma (cada uma marca a próxima depois de responder). */
async function drain(times: number) {
  for (let i = 0; i < times; i++)
    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });
}

beforeEach(() => {
  vi.useFakeTimers();
  status.mockReset().mockResolvedValue({ ok: true, status: 'pending' });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('PurchaseResult: prazo da confirmação (#2127)', () => {
  it('sem confirmação no prazo, sai de "processando" e diz que ainda não confirmou', async () => {
    view();
    expect(screen.getByText(T.processingTitle)).toBeTruthy();
    await drain(POLL_LIMIT);
    expect(status).toHaveBeenCalledTimes(POLL_LIMIT);
    expect(screen.getByText(T.timeoutTitle)).toBeTruthy();
    expect(screen.queryByText(T.processingTitle)).toBeNull();
  });

  it('"Conferir de novo" volta a consultar e mostra o resultado quando confirma', async () => {
    view();
    await drain(POLL_LIMIT);
    status.mockResolvedValue({ ok: true, status: 'paid', credits: 50 });
    fireEvent.click(screen.getByRole('button', { name: T.recheck }));
    expect(screen.getByText(T.processingTitle)).toBeTruthy();
    await drain(1);
    expect(screen.getByText(T.successTitle)).toBeTruthy();
  });
});
