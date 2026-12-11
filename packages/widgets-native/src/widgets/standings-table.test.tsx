import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_THEMES,
  GalaxieWidgetProvider,
  PREVIEW_IDS,
  StandingsTable as WebStandingsTable,
  createPreviewFetch,
} from '@galaxie/widgets';

import { GalaxieNativeProvider } from '../provider.js';
import { StandingsTable } from './standings-table.js';

/* Tabela em React Native (#721): as mesmas linhas, colunas, valores e legenda do web, com os mesmos dados de exemplo. */

const NOW = new Date('2026-05-10T19:30:00Z');
const preview = () => createPreviewFetch({ now: NOW });

function native(props: Parameters<typeof StandingsTable>[0], preset: 'phone' | 'tv' = 'phone') {
  return render(
    <GalaxieNativeProvider
      baseUrl="https://api.exemplo.test"
      fetch={preview()}
      timeZone="America/Sao_Paulo"
      preset={preset}
    >
      <StandingsTable {...props} />
    </GalaxieNativeProvider>,
  );
}

function web(props: Parameters<typeof WebStandingsTable>[0]) {
  return render(
    <GalaxieWidgetProvider
      baseUrl="https://api.exemplo.test"
      fetch={preview()}
      timeZone="America/Sao_Paulo"
      theme={DEFAULT_THEMES.dark}
      locale="pt-BR"
    >
      <WebStandingsTable {...props} />
    </GalaxieWidgetProvider>,
  );
}

const textOf = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

afterEach(() => cleanup());

describe('tabela em React Native', () => {
  it.each([
    { competitionId: PREVIEW_IDS.competition },
    {
      competitionId: PREVIEW_IDS.competition,
      showGoalsFor: true,
      showGoalsAgainst: true,
      showForm: true,
      showPercentage: true,
      limit: 6,
    },
    { competitionId: PREVIEW_IDS.raceCompetition },
  ])('mostra as mesmas linhas e os mesmos valores do web (%o)', async (opts) => {
    const w = web(opts);
    await waitFor(() => expect(w.container.querySelector('.gs-table')).not.toBeNull());
    const heads = [...w.container.querySelectorAll('.gs-table')[0]!.querySelectorAll('th')]
      .map((t) => textOf(t))
      .slice(2);
    const rows = [...w.container.querySelectorAll('.gs-table tbody tr')].map((tr) =>
      [...tr.querySelectorAll('td')].map((td) => textOf(td)),
    );
    const legend = [...w.container.querySelectorAll('.gs-legend li')].map((l) => textOf(l));
    const season = textOf(w.container.querySelector('.gs-header'));
    cleanup();
    const n = native(opts);
    await waitFor(() => expect(n.queryAllByTestId('gs-standing-cells').length).toBeGreaterThan(0));
    const cells = n.getAllByTestId('gs-standing-cells').map((r) => textOf(r));
    expect(cells).toHaveLength(rows.length);
    const text = textOf(n.container);
    expect(text).toContain(season.replace(/\s+/g, ' '));
    for (const h of heads) expect(text).toContain(h);
    rows.forEach((cols, i) => {
      // # e o time na parte fixa; os números na parte que rola, na mesma ordem
      expect(text).toContain(cols[1]!);
      expect(cells[i]).toBe(cols.slice(2).join(''));
    });
    for (const l of legend) expect(text).toContain(l);
  });

  it('destaca o time e, com onTeamPress, a linha vira botão do controle remoto', async () => {
    const onTeamPress = vi.fn();
    const n = native(
      {
        competitionId: PREVIEW_IDS.competition,
        highlightTeamId: PREVIEW_IDS.team,
        onTeamPress,
        autoFocus: true,
      },
      'tv',
    );
    await waitFor(() => expect(n.queryAllByRole('button').length).toBeGreaterThan(0));
    fireEvent.click(n.getByTestId(`gs-standing-${PREVIEW_IDS.team}`));
    expect(onTeamPress).toHaveBeenCalledTimes(1);
    expect(onTeamPress.mock.calls[0]![0].participant.id).toBe(PREVIEW_IDS.team);
  });

  it('time destacado abaixo do corte do limit vem depois das reticências, como no web (#2427)', async () => {
    const vale = '0199a5c0-0000-7000-8000-0000000000a6';
    const n = native({ competitionId: PREVIEW_IDS.competition, limit: 3, highlightTeamId: vale });
    await waitFor(() => expect(n.queryAllByTestId('gs-standing-cells').length).toBeGreaterThan(0));
    expect(n.getAllByTestId('gs-standing-cells')).toHaveLength(4); // 3 do topo + o destacado
    expect(n.getByTestId('gs-standing-gap').getAttribute('aria-label')).toBe('Posições omitidas');
    expect(n.getByTestId(`gs-standing-${vale}`)).toBeTruthy();
    cleanup();
    // destacado dentro do corte: nada de reticências
    const top = native({
      competitionId: PREVIEW_IDS.competition,
      limit: 3,
      highlightTeamId: PREVIEW_IDS.team,
    });
    await waitFor(() => expect(top.queryAllByTestId('gs-standing-cells').length).toBeGreaterThan(0));
    expect(top.getAllByTestId('gs-standing-cells')).toHaveLength(3);
    expect(top.queryByTestId('gs-standing-gap')).toBeNull();
  });

  it('líder e jogos decisivos só com showDecisive, como no web', async () => {
    const n = native({ competitionId: PREVIEW_IDS.competition, showDecisive: true });
    await waitFor(() => expect(n.queryByTestId('gs-decisive')).not.toBeNull());
    cleanup();
    const plain = native({ competitionId: PREVIEW_IDS.competition });
    await waitFor(() => expect(plain.queryAllByTestId('gs-standing-cells').length).toBeGreaterThan(0));
    expect(plain.queryByTestId('gs-decisive')).toBeNull();
  });

  it('mostra o erro com o status da API', async () => {
    const failing = (async () => new Response('{}', { status: 404 })) as typeof fetch;
    const n = render(
      <GalaxieNativeProvider baseUrl="https://api.exemplo.test" fetch={failing}>
        <StandingsTable competitionId="nada" />
      </GalaxieNativeProvider>,
    );
    await waitFor(() => expect(n.queryByTestId('gs-error-404')).not.toBeNull());
  });
});
