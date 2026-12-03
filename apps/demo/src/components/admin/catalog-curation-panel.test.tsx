// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { I18nProvider } from '@/lib/i18n/client';
import { clientDictionary } from '@/lib/i18n/dictionary';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
const setActive = vi.fn(async () => ({ ok: true, updatedAt: '2026-12-03T00:00:01.000Z' }));
vi.mock('@/app/[locale]/(app)/settings/gamification/actions', () => ({
  saveCatalogTextAction: vi.fn(),
  saveStepThresholdAction: vi.fn(),
  setCatalogActiveAction: setActive,
}));

const { CatalogCurationPanel } = await import('./catalog-curation-panel');
type Item = Parameters<typeof CatalogCurationPanel>[0]['items'][number];

afterEach(cleanup);

const T = clientDictionary('pt-BR').catalogCuration;
const step = (n: number, threshold: number, granted = 0) => ({
  step: n,
  threshold,
  bonusPoints: 10 * n,
  cardKey: null,
  granted,
  curatedAt: null,
});
const base: Omit<Item, 'id' | 'name'> = {
  sport: null,
  category: 'predictions',
  family: 'predictions',
  stepped: true,
  seasonal: false,
  active: true,
  inactiveReason: null,
  inactiveSource: null,
  description: {},
  curatedAt: null,
  updatedAt: '2026-12-03T00:00:00.000Z',
  steps: [step(1, 3, 2), step(2, 10)],
};
const ITEMS: Item[] = [
  {
    ...base,
    id: 'predictions.correct',
    name: { pt: 'Palpiteiro', es: 'Pronosticador', en: 'Predictor' },
    // só o limite de um Degrau passou pela curadoria
    steps: [step(1, 3, 2), { ...step(2, 10), curatedAt: '2026-12-03T00:00:00.000Z' }],
  },
  {
    ...base,
    id: 'consumption.recap',
    name: { pt: 'Assistiu o resumo', es: 'Vio el resumen', en: 'Watched the recap' },
    active: false,
    inactiveSource: 'data',
    inactiveReason: 'falta o dado',
  },
  {
    ...base,
    id: 'football.goal',
    sport: 'football',
    name: { pt: 'Artilheiro', es: 'Goleador', en: 'Scorer' },
    active: false,
    inactiveSource: 'curation',
    inactiveReason: 'fora nesta temporada',
  },
];

function renderPanel() {
  render(
    <I18nProvider locale="pt-BR" messages={clientDictionary('pt-BR')}>
      <CatalogCurationPanel items={ITEMS} log={[]} timeZone="America/Sao_Paulo" />
    </I18nProvider>,
  );
}

const rowNames = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((r) => within(r).queryAllByRole('cell')[0]?.querySelector('.font-medium')?.textContent)
    .filter(Boolean);

describe('curadoria do Catálogo em Ajustes (#910)', () => {
  it('lista em ordem alfabética e busca por nome em qualquer idioma', () => {
    renderPanel();
    expect(rowNames()).toEqual(['Artilheiro', 'Assistiu o resumo', 'Palpiteiro']);
    fireEvent.change(screen.getByLabelText(T.list.search), { target: { value: 'goleador' } });
    expect(rowNames()).toEqual(['Artilheiro']);
  });

  it('só liga pela tela a desligada pela curadoria', async () => {
    renderPanel();
    act(() => screen.getByRole('button', { name: 'Editar Assistiu o resumo' }).click());
    act(() => screen.getByRole('tab', { name: T.edit.tabState }).click());
    expect(screen.queryByRole('button', { name: T.edit.turnOn })).toBeNull();
    expect(screen.getByText(/só liga pelo importador/)).toBeTruthy();
    cleanup();

    renderPanel();
    act(() => screen.getByRole('button', { name: 'Editar Artilheiro' }).click());
    act(() => screen.getByRole('tab', { name: T.edit.tabState }).click());
    fireEvent.change(screen.getByLabelText(T.edit.reason), { target: { value: 'voltou' } });
    await act(async () => screen.getByRole('button', { name: T.edit.turnOn }).click());
    expect(setActive).toHaveBeenCalledWith({
      achievementId: 'football.goal',
      expectedUpdatedAt: base.updatedAt,
      active: true,
      reason: 'voltou',
    });
  });

  it('conta como curada a Conquista em que só um Degrau mudou', () => {
    renderPanel();
    const row = screen.getAllByRole('row').find((r) => r.textContent?.includes('Palpiteiro'))!;
    expect(within(row).getByText(T.list.curated)).toBeTruthy();
    const other = screen.getAllByRole('row').find((r) => r.textContent?.includes('Artilheiro'))!;
    expect(within(other).queryByText(T.list.curated)).toBeNull();
  });

  it('o limite de um Degrau que já tem Perfil fica travado', () => {
    renderPanel();
    act(() => screen.getByRole('button', { name: 'Editar Palpiteiro' }).click());
    act(() => screen.getByRole('tab', { name: T.edit.tabSteps }).click());
    expect((screen.getByLabelText(`${T.edit.threshold} 1`) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText(`${T.edit.threshold} 2`) as HTMLInputElement).disabled).toBe(false);
  });
});
