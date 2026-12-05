// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { clientDictionary } from '@/lib/i18n/dictionary';

import { LegalExportPending, legalExportFileHref } from './legal-export-pending';

const T = clientDictionary('pt-BR').chatPanel.legalExport;
const TENANT = '0190f0a0-0000-7000-8000-000000000001';
const PROFILE = '0190f0a0-0000-7000-8000-0000000000aa';

afterEach(cleanup);

describe('LegalExportPending (#975)', () => {
  it('identifica o torcedor e leva à ficha no tenant do pedido', () => {
    render(
      <LegalExportPending
        texts={T}
        items={[
          {
            id: 'x1',
            tenantId: TENANT,
            tenantName: 'Clube A',
            profileId: PROFILE,
            fan: 'torcedor10',
            caseRef: '0001234-56',
            requested: '02/12/2026 10:00',
          },
        ]}
      />,
    );
    expect(screen.getByText(/Clube A · 0001234-56 · torcedor10 · pedido em 02\/12\/2026 10:00/)).toBeTruthy();
    const link = screen.getByRole('link', { name: T.openFile });
    expect(link.getAttribute('href')).toBe(`/client/chat/users/${PROFILE}?tenant=${TENANT}`);
    expect(legalExportFileHref({ tenantId: TENANT, profileId: PROFILE })).toBe(link.getAttribute('href'));
  });

  it('sem pedidos, mostra o vazio', () => {
    render(<LegalExportPending texts={T} items={[]} />);
    expect(screen.getByText(T.pendingEmpty)).toBeTruthy();
  });
});
