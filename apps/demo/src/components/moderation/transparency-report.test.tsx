// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { getDictionary } from '@/lib/i18n/dictionary';
import type { TransparencyReport } from '@/lib/moderation/transparency';

import { monthLabel, TransparencyReportView } from './transparency-report';

afterEach(cleanup);

const report: TransparencyReport = {
  month: '2026-11',
  cases: [
    { module: 'chat', source: 'filter', count: 12 },
    { module: 'chat', source: 'report', count: 3 },
  ],
  reasons: [
    { reason: 'hate', count: 7 },
    { reason: 'spam', count: 5 },
  ],
  outcomes: [
    { status: 'resolved', count: 9, medianSeconds: 600 },
    { status: 'dismissed', count: 4, medianSeconds: 1200 },
  ],
  decisionMedianSeconds: 900,
  openAtEnd: 2,
  sanctions: [{ level: 'mute', count: 4 }],
  reports: [{ reason: 'harassment', count: 3 }],
  appeals: {
    filed: 3,
    decided: [
      { status: 'upheld', count: 2 },
      { status: 'overturned', count: 1 },
    ],
    onTime: 2,
    late: 1,
    medianSeconds: 3 * 86_400,
    overdue: 1,
  },
};

describe('relatório de transparência (#975)', () => {
  it('mostra os números do mês com os rótulos traduzidos e marca o mês escolhido', async () => {
    const t = (await getDictionary('pt-BR')).moderation;
    render(
      <TransparencyReportView
        report={report}
        months={['2026-12', '2026-11', '2026-10']}
        current="2026-12"
        locale="pt-BR"
        t={t}
      />,
    );
    expect(screen.getByText('15 casos no mês')).toBeTruthy();
    expect(screen.getByText(t.history.categories.hate)).toBeTruthy();
    expect(screen.getByText(t.transparency.sanctions.levels.mute)).toBeTruthy();
    expect(screen.getByText('Tempo mediano até a decisão: 15 min')).toBeTruthy();
    expect(screen.getByText('Punição revertida: 1')).toBeTruthy();
    expect(screen.getByText('Tempo mediano até a decisão: 3 dias')).toBeTruthy();
    const selected = screen.getByRole('link', { current: 'page' });
    expect(selected.textContent).toBe(monthLabel('2026-11', 'pt-BR'));
    expect(selected.getAttribute('href')).toBe('?tab=transparency&month=2026-11');
    // o mês corrente avisa que é parcial
    expect(screen.getByText(`${monthLabel('2026-12', 'pt-BR')} (até agora)`)).toBeTruthy();
  });

  it('mês vazio: avisa em vez de tabela vazia', async () => {
    const t = (await getDictionary('pt-BR')).moderation;
    const empty: TransparencyReport = {
      ...report,
      cases: [],
      reasons: [],
      sanctions: [],
      reports: [],
      outcomes: [
        { status: 'resolved', count: 0, medianSeconds: null },
        { status: 'dismissed', count: 0, medianSeconds: null },
      ],
      decisionMedianSeconds: null,
    };
    render(
      <TransparencyReportView report={empty} months={['2026-11']} current="2026-12" locale="pt-BR" t={t} />,
    );
    expect(screen.getAllByText(t.transparency.cases.empty).length).toBeGreaterThan(0);
    expect(screen.getByText(t.transparency.sanctions.empty)).toBeTruthy();
    expect(screen.getAllByText(t.transparency.outcomes.noMedian).length).toBeGreaterThan(0);
  });
});
