// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { I18nProvider } from '@/lib/i18n/client';
import { LOCALES, type Locale } from '@/lib/i18n/config';
import { clientDictionary } from '@/lib/i18n/dictionary';
import type { TierUsageView } from '@/lib/client/tier-usage';

import { TierUsage } from './tier-usage';

afterEach(cleanup);

const view: TierUsageView = {
  month: '2026-12',
  rows: [
    {
      key: 'capacity.viewsPerMonth',
      module: null,
      metric: 'widget_views',
      used: 800,
      limit: 1000,
      level: 'warn',
      overage: 0,
      projected: 4800,
      projectedOverage: 3800,
    },
    {
      key: 'where_to_watch.markets',
      module: 'where_to_watch',
      metric: 'active_markets',
      used: 6,
      limit: 5,
      level: 'over',
      overage: 1,
      projected: 6,
      projectedOverage: 1,
    },
  ],
};

const show = (locale: Locale, v: TierUsageView | null = view) => {
  const t = clientDictionary(locale);
  return render(
    <I18nProvider locale={locale} messages={t}>
      <TierUsage view={v} locale={locale} t={t} />
    </I18nProvider>,
  );
};

describe('faixas do mês no painel do cliente (#1138)', () => {
  it('mostra uso, nível, projeção e excedente (real ou previsto)', () => {
    show('pt-BR');
    expect(screen.getByText('Faixas do mês')).toBeTruthy();
    expect(screen.getByText('Visualizações de widget')).toBeTruthy();
    expect(screen.getByText('Capacidade da organização (todas as marcas)')).toBeTruthy();
    expect(screen.getByText('Acima de 80%')).toBeTruthy();
    expect(screen.getByText('Acima da faixa')).toBeTruthy();
    expect(screen.getByText('4.800')).toBeTruthy();
    expect(screen.getByText('3.800 previsto')).toBeTruthy();
    expect(screen.getByText('Onde assistir')).toBeTruthy();
  });

  it.each(LOCALES)('%s: tem todos os textos', (locale) => {
    show(locale);
    expect(document.body.textContent).not.toMatch(/\{n\}|undefined/);
  });

  it('sem faixa a mostrar, nada aparece', () => {
    const { container } = show('pt-BR', null);
    expect(container.textContent).toBe('');
  });
});
