import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_THEMES,
  TEAM_SPORTS,
  liveClockText,
  periodCodeOf,
  periodLabel,
  sportProfile,
  standingPercentage,
  textsFor,
} from './core/model.js';
import { GalaxieWidgetProvider } from './core/react.js';
import { PREVIEW_IDS, createPreviewFetch, createPreviewFixtures } from './fixtures.js';
import { SAMPLE_TEXTS } from './fixtures-locale.js';
import { HeadToHead } from './widgets/head-to-head.js';
import { MatchCard } from './widgets/match-card.js';
import { StandingsTable } from './widgets/standings-table.js';

afterEach(cleanup);

function setup(ui: ReactNode, sport: string) {
  return render(
    <GalaxieWidgetProvider
      baseUrl="https://api.exemplo.test/"
      publishableKey="pk_test_exemplo"
      theme={DEFAULT_THEMES.dark}
      locale="pt-BR"
      market="BR"
      timeZone="America/Sao_Paulo"
      fetch={createPreviewFetch({ sport })}
    >
      {ui}
    </GalaxieWidgetProvider>,
  );
}

const headers = (container: HTMLElement) =>
  [...container.querySelectorAll('.gs-group thead th')].map((th) => th.textContent);

describe('perfil de cada esporte', () => {
  const pt = textsFor('pt-BR');

  it('futebol é o padrão (esporte ausente ou desconhecido)', () => {
    expect(sportProfile(undefined).sport).toBe('football');
    expect(sportProfile('curling').draws).toBe(true);
    expect(TEAM_SPORTS).toContain('volleyball');
  });

  it('código da parcial a partir do relógio do fornecedor, e o rótulo curto', () => {
    expect(['Q3', 'S2', '1H', 'P1', 'IN7', 'OT', 'OT2', 'PT', 'HT', 'first_half'].map(periodCodeOf)).toEqual([
      'q3',
      's2',
      'h1',
      'p1',
      'i7',
      'ot',
      'ot2',
      'so',
      null,
      null,
    ]);
    expect(['q2', 's3', 'h1', 'p1', 'i7', 'ot', 'so'].map((c) => periodLabel(c, pt))).toEqual([
      '2Q',
      '3S',
      '1T',
      '1P',
      '7',
      'Prorr.',
      'Pên.',
    ]);
    expect(periodLabel('q2', textsFor('en'))).toBe('Q2');
  });

  it('relógio ao vivo: minuto no futebol, parcial nos outros', () => {
    expect(liveClockText({ sport: 'football', clock: { minute: 67, extra: null, period: '2H' } }, pt)).toBe(
      "67'",
    );
    expect(
      liveClockText({ sport: 'basketball', clock: { minute: null, extra: null, period: 'Q3' } }, pt),
    ).toBe('3Q');
    expect(liveClockText({ sport: 'hockey', clock: { minute: 12, extra: null, period: 'P2' } }, pt)).toBe(
      "2P 12'",
    );
  });

  it('aproveitamento: pontos no futebol, vitórias no basquete (empate vale meia), pró ÷ contra na AFL', () => {
    const row = { points: 20, played: 10, won: 6, drawn: 2, lost: 2, goals_for: 900, goals_against: 800 };
    expect(standingPercentage(row, sportProfile('football'))).toBe('67');
    expect(standingPercentage(row, sportProfile('american-football'))).toBe('70');
    expect(standingPercentage(row, sportProfile('afl'))).toBe('112.5');
    expect(standingPercentage({ ...row, played: 0 }, sportProfile('nba'))).toBeNull();
  });
});

describe('tabela nos outros esportes', () => {
  it('basquete: sem pontos nem empate, com % de vitórias e saldo de pontos', async () => {
    const { container } = setup(<StandingsTable competitionId={PREVIEW_IDS.competition} />, 'basketball');
    await screen.findByText('Aurora');
    expect(headers(container)).toEqual(['#', 'Time', 'J', 'V', 'D', 'SP', '%V']);
  });

  it('hóquei: pontos e derrotas na prorrogação (DP), sem empate', async () => {
    const { container } = setup(<StandingsTable competitionId={PREVIEW_IDS.competition} />, 'hockey');
    await screen.findByText('Aurora');
    expect(headers(container)).toEqual(['#', 'Time', 'P', 'J', 'V', 'D', 'DP', 'SG']);
  });

  it('rúgbi: pontos bônus (PB) depois do saldo (#786)', async () => {
    const { container } = setup(<StandingsTable competitionId={PREVIEW_IDS.competition} />, 'rugby');
    await screen.findByText('Aurora');
    expect(headers(container)).toContain('PB');
    expect(headers(container).indexOf('PB')).toBe(headers(container).indexOf('SP') + 1);
  });

  it('vôlei: saldo de sets; AFL: o percentual pró ÷ contra', async () => {
    const v = setup(<StandingsTable competitionId={PREVIEW_IDS.competition} />, 'volleyball');
    await screen.findByText('Aurora');
    expect(headers(v.container)).toEqual(['#', 'Time', 'P', 'J', 'V', 'D', 'SS']);
    cleanup();
    const a = setup(<StandingsTable competitionId={PREVIEW_IDS.competition} />, 'afl');
    await screen.findByText('Aurora');
    expect(headers(a.container)).toEqual(['#', 'Time', 'P', 'J', 'V', 'E', 'D', 'SP', '%']);
  });

  it('beisebol: jogos atrás do líder', async () => {
    const { container } = setup(<StandingsTable competitionId={PREVIEW_IDS.competition} />, 'baseball');
    await screen.findByText('Aurora');
    expect(headers(container)).toEqual(['#', 'Time', 'J', 'V', 'D', 'SC', '%V', 'JA']);
    const gb = [...container.querySelectorAll('.gs-group tbody tr')].map(
      (tr) => tr.lastElementChild!.textContent,
    );
    expect(gb[0]).toBe('–');
    expect(gb[gb.length - 1]).toBe('7');
  });

  it('todos os esportes coletivos têm tabela de exemplo coerente (jogos = V + E + D)', () => {
    for (const sport of TEAM_SPORTS) {
      const rows = createPreviewFixtures(new Date(), sport).standings.groups[0]!.rows;
      for (const r of rows) expect(r.played).toBe(r.won + r.drawn + r.lost);
      if (!sportProfile(sport).draws) expect(rows.every((r) => r.drawn === 0)).toBe(true);
    }
  });

  it('fora do futebol, o que está em jogo e o contexto de IA não falam em rebaixamento, G-4 nem pênaltis (#1790)', () => {
    const football = /rebaix|Z-4|G-4|pênalti|empate/i;
    for (const sport of TEAM_SPORTS.filter((s) => s !== 'football')) {
      const f = createPreviewFixtures(new Date(), sport);
      const later = f.events.find((e) => e.id === PREVIEW_IDS.scheduledEvent)!;
      const texts = [
        ...(later.stakes ?? []).map((s) => s.text['pt-BR']),
        ...later.participants.flatMap((p) => (p.fan_tags ?? []).map((t) => t.text['pt-BR'])),
        ...Object.values(f.contexts).flatMap((c) => c.data.map((d) => d.text)),
      ];
      for (const t of texts) expect(t, `${sport}: ${t}`).not.toMatch(football);
      // e todos têm tradução: senão a prévia em en/es sai em português
      for (const t of texts) expect(SAMPLE_TEXTS[t ?? ''], `sem tradução: ${t}`).toBeDefined();
    }
    // o futebol e os esportes sem placar de exemplo (F1, MMA) seguem com o roteiro original
    for (const sport of ['football', 'formula-1', 'mma']) {
      const later = createPreviewFixtures(new Date(), sport).events.find(
        (e) => e.id === PREVIEW_IDS.scheduledEvent,
      )!;
      expect((later.stakes ?? []).some((s) => /Z-4/.test(s.text['pt-BR'] ?? ''))).toBe(true);
    }
  });
});

describe('detalhe do jogo nos outros esportes (#1874)', () => {
  it('sem estatística nem lance a lance de futebol: o mesmo vazio que a API devolve', async () => {
    for (const sport of TEAM_SPORTS.filter((s) => s !== 'football')) {
      const fetchImpl = createPreviewFetch({ sport });
      const id = PREVIEW_IDS.finishedEvent;
      const stats = await (await fetchImpl(`https://api.exemplo/v1/events/${id}/stats`)).json();
      expect(stats, sport).toMatchObject({ available: false, teams: [] });
      const timeline = await (await fetchImpl(`https://api.exemplo/v1/events/${id}/timeline`)).json();
      expect(timeline.incidents, sport).toEqual([]);
      const lineups = await (await fetchImpl(`https://api.exemplo/v1/events/${id}/lineups`)).json();
      expect(lineups, sport).toMatchObject({ available: false, lineups: [] });
    }
    // o futebol segue com o detalhe de exemplo
    const football = createPreviewFetch();
    const stats = await (
      await football(`https://api.exemplo/v1/events/${PREVIEW_IDS.finishedEvent}/stats`)
    ).json();
    expect(stats.available).toBe(true);
  });
});

describe('placar nos outros esportes', () => {
  it('vôlei: sets no placar e os pontos de cada set na tabela de parciais', async () => {
    const { container } = setup(<MatchCard eventId={PREVIEW_IDS.finishedEvent} />, 'volleyball');
    await screen.findByText('3 – 1');
    const table = container.querySelector('[data-gs-periods]')!;
    expect([...table.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual([
      'Time',
      '1S',
      '2S',
      '3S',
      '4S',
      'Total',
    ]);
  });

  it('basquete ao vivo: o quarto em andamento no selo, sem minuto de futebol', async () => {
    const { container } = setup(<MatchCard eventId={PREVIEW_IDS.liveEvent} />, 'basketball');
    await screen.findByText('Estrela', { selector: '.gs-team span' });
    expect(container.querySelector('.gs-badge')!.textContent).toBe('3Q Ao vivo');
    expect(screen.queryByText("67'")).toBeNull();
  });

  it('AFL: gols e behinds embaixo do placar', async () => {
    setup(<MatchCard eventId={PREVIEW_IDS.finishedEvent} />, 'afl');
    expect(await screen.findByText(/^\d+\.\d+ – \d+\.\d+$/)).toBeTruthy();
  });

  it('beisebol: entradas e o R/H/E', async () => {
    const { container } = setup(<MatchCard eventId={PREVIEW_IDS.finishedEvent} />, 'baseball');
    await screen.findByText('Planalto', { selector: '.gs-team span' });
    const head = [...container.querySelectorAll('[data-gs-periods] thead th')].map((th) => th.textContent);
    expect(head.slice(1)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', 'H', 'E']);
  });

  it('as parciais podem ser desligadas', async () => {
    const { container } = setup(
      <MatchCard eventId={PREVIEW_IDS.finishedEvent} showPeriods={false} />,
      'basketball',
    );
    await screen.findByText('Planalto');
    expect(container.querySelector('[data-gs-periods]')).toBeNull();
  });
});

describe('confronto nos outros esportes', () => {
  it('basquete: sem a coluna de empates', async () => {
    setup(<HeadToHead eventId={PREVIEW_IDS.scheduledEvent} />, 'basketball');
    await screen.findByText('Atlético Serra');
    // o retrospecto de exemplo tem 1 empate no futebol; no basquete ele vira vitória
    expect(screen.queryByText('Empates')).toBeNull();
  });
});
