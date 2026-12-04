// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { I18nProvider } from '@/lib/i18n/client';
import { clientDictionary } from '@/lib/i18n/dictionary';
import type { HealthPlace } from '@/lib/moderation/health-utils';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/client/moderation',
  useSearchParams: () => new URLSearchParams('tab=health'),
}));

import { HealthPanel } from './health-panel';

afterEach(cleanup);

const T = clientDictionary('pt-BR').moderation.health;
const row = (patch: Partial<HealthPlace> = {}): HealthPlace => ({
  key: 'chat:r1',
  kind: 'room',
  id: 'r1',
  name: 'Flamengo x Vasco',
  items: 600,
  hidden: 30,
  reports: 4,
  byCosmos: 5,
  byFilter: 3,
  byPeople: 2,
  responded: 2,
  responseSeconds: 1200,
  appeals: 2,
  appealsPending: 1,
  appealsOverdue: 1,
  appealsLate: 0,
  credits: 3.5,
  ...patch,
});

const show = (rows: HealthPlace[], showCredits = true) =>
  render(
    <I18nProvider locale="pt-BR" messages={clientDictionary('pt-BR')}>
      <HealthPanel
        rows={rows}
        from="2026-12-03T10:00:00.000Z"
        to="2026-12-03T12:00:00.000Z"
        period="24h"
        module={null}
        showCredits={showCredits}
      />
    </I18nProvider>,
  );

describe('painel de saúde da moderação (#958)', () => {
  it('mostra os cartões, uma linha por lugar e o CSV com os mesmos filtros', () => {
    show([
      row(),
      row({ key: 'community:c1', kind: 'community', id: 'c1', name: null, items: 60, hidden: 0 }),
    ]);
    expect(screen.getByText(T.tiles.volume)).toBeTruthy();
    expect(screen.getByText('660')).toBeTruthy();
    expect(screen.getByText('5,5 por minuto')).toBeTruthy();
    expect(screen.getByText('Flamengo x Vasco')).toBeTruthy();
    expect(screen.getByText(T.unnamed.community)).toBeTruthy();
    expect(screen.getAllByText('10 min')).toHaveLength(3);
    expect(screen.getByText(T.tiles.credits)).toBeTruthy();
    const link = screen.getByText(T.export).closest('a');
    expect(link?.getAttribute('href')).toBe('/api/client/moderation/health?period=24h');
  });

  it('sem cosmos.view, sem créditos; sem nada no período, explica', () => {
    show([], false);
    expect(screen.queryByText(T.tiles.credits)).toBeNull();
    expect(screen.getByText(T.empty)).toBeTruthy();
  });
});
