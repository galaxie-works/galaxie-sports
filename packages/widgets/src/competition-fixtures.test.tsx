import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { WIDGET_CATALOG } from './catalog.js';
import {
  DEFAULT_THEMES,
  currentRoundIndex,
  fixtureRounds,
  type GsEvent,
  type GsEventStatus,
} from './core/model.js';
import { GalaxieWidgetProvider } from './core/react.js';
import { createPreviewFetch } from './fixtures.js';
import { parseWidgetOptions } from './options.js';
import { CompetitionFixtures } from './widgets/competition-fixtures.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const DAY = 24 * 60 * 60_000;
const NOW = Date.parse('2026-10-14T15:00:00Z');

function event(
  id: string,
  round: number | null,
  startsAt: number,
  status: GsEventStatus,
  score?: [number, number],
) {
  const side = (s: 'home' | 'away', name: string) => ({
    side: s,
    id: `${id}-${s}`,
    name,
    short_name: name.slice(0, 3).toUpperCase(),
    logo: null,
    nickname: null,
    winner: null,
    fan_tags: [],
  });
  return {
    id,
    sport: 'football',
    competition: { id: 'c1', slug: 'liga', name: 'Liga Teste', nickname: null, logo: null },
    stage: round === null ? null : { kind: 'regular_season', leg: null, name: `Rodada ${round}` },
    starts_at: new Date(startsAt).toISOString(),
    status,
    participants: [side('home', `Casa ${id}`), side('away', `Fora ${id}`)],
    score: { home: score?.[0] ?? null, away: score?.[1] ?? null, penalty: null },
  } as unknown as GsEvent;
}

/** 20 rodadas semanais; a 10ª é a desta semana (um jogo já jogado, dois por jogar). */
function season(): GsEvent[] {
  const out: GsEvent[] = [];
  for (let r = 1; r <= 20; r++) {
    const base = NOW + (r - 10) * 7 * DAY;
    for (let g = 0; g < 3; g++) {
      const at = base + (g - 1) * DAY;
      const done = at < NOW;
      out.push(event(`r${r}g${g}`, r, at, done ? 'finished' : 'scheduled', done ? [g, 1] : undefined));
    }
  }
  return out;
}

/** API de teste: `/v1/events` respeita from/to da janela; o resto vem da prévia. */
function api(events: GsEvent[]) {
  const preview = createPreviewFetch();
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/v1/events')) {
      const from = url.searchParams.get('from')!;
      const to = url.searchParams.get('to')!;
      const data = events.filter((e) => e.starts_at.slice(0, 10) >= from && e.starts_at.slice(0, 10) <= to);
      return new Response(JSON.stringify({ data, next_cursor: null }), {
        headers: { 'content-type': 'application/json' },
      });
    }
    return preview(input, init);
  });
}

function setup(ui: ReactNode, fetchImpl: typeof fetch) {
  return render(
    <GalaxieWidgetProvider
      baseUrl="https://api.exemplo.test/"
      publishableKey="pk_test_exemplo"
      theme={DEFAULT_THEMES.dark}
      locale="pt-BR"
      market="BR"
      timeZone="America/Sao_Paulo"
      fetch={fetchImpl}
    >
      {ui}
    </GalaxieWidgetProvider>,
  );
}

const shownRound = () => screen.getByRole('navigation').textContent ?? '';

describe('jogos do campeonato (#2552)', () => {
  it('agrupa por rodada na ordem dos jogos e acha a rodada da data corrente', () => {
    const rounds = fixtureRounds(season(), 'America/Sao_Paulo');
    expect(rounds).toHaveLength(20);
    expect(rounds[0]!.label).toBe('Rodada 1');
    expect(rounds[9]!.events.map((e) => e.status)).toEqual(['finished', 'scheduled', 'scheduled']);
    expect(currentRoundIndex(rounds, NOW)).toBe(9);
  });

  it('a rodada com jogo ao vivo é a atual; adiado numa rodada velha não a prende; tudo encerrado fica na última', () => {
    const live = season().map((e) =>
      e.id === 'r9g1'
        ? ({ ...e, status: 'live' } as GsEvent)
        : e.id === 'r3g0'
          ? ({ ...e, status: 'postponed' } as GsEvent)
          : e,
    );
    expect(fixtureRounds(live, 'UTC')[currentRoundIndex(fixtureRounds(live, 'UTC'))]!.label).toBe('Rodada 9');
    const done = season().map((e) => ({ ...e, status: 'finished' }) as GsEvent);
    expect(currentRoundIndex(fixtureRounds(done, 'UTC'), NOW)).toBe(19);
    expect(currentRoundIndex([])).toBe(-1);
  });

  it('jogo remarcado de rodada antiga não prende a rodada; "rodada" de semanas cai para dia (#2683)', () => {
    const moved = season().map((e) =>
      e.id === 'r8g2'
        ? ({ ...e, status: 'scheduled', starts_at: new Date(NOW + 5 * DAY).toISOString() } as GsEvent)
        : e,
    );
    expect(fixtureRounds(moved, 'UTC')[currentRoundIndex(fixtureRounds(moved, 'UTC'), NOW)]!.label).toBe(
      'Rodada 10',
    );
    const regular = season().map(
      (e) => ({ ...e, stage: { kind: 'regular_season', leg: null, name: 'Fase regular' } }) as GsEvent,
    );
    expect(fixtureRounds(regular, 'UTC').every((r) => r.label === null)).toBe(true);
  });

  it('sem rodada (ou agrupado por dia) junta os jogos por dia no fuso do torcedor; cancelado sai', () => {
    const events = [
      event('a', null, Date.parse('2026-10-14T23:30:00Z'), 'scheduled'),
      event('b', null, Date.parse('2026-10-15T01:00:00Z'), 'scheduled'),
      event('c', null, Date.parse('2026-10-15T20:00:00Z'), 'cancelled'),
    ];
    const byDay = fixtureRounds(events, 'America/Sao_Paulo');
    expect(byDay.map((r) => [r.day, r.events.map((e) => e.id)])).toEqual([['2026-10-14', ['a', 'b']]]);
    expect(fixtureRounds(season(), 'UTC', true).every((r) => r.label === null)).toBe(true);
  });

  it('abre na rodada da data corrente e anda para a anterior e a próxima', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    setup(<CompetitionFixtures competitionId="liga" />, api(season()));
    await waitFor(() => expect(shownRound()).toContain('Rodada 10'));
    expect(shownRound()).toContain('Agora');
    expect(screen.getAllByRole('listitem')).toHaveLength(3);

    fireEvent.click(screen.getByRole('button', { name: 'Rodada anterior' }));
    await waitFor(() => expect(shownRound()).toContain('Rodada 9'));
    expect(shownRound()).not.toContain('Agora');
    // rodada encerrada mostra o placar
    const first = screen.getAllByRole('listitem')[0]!;
    expect(within(first).getByText('Casa r9g0')).toBeTruthy();
    expect(first.querySelector('.gs-line-score')?.textContent).toBe('0');

    fireEvent.click(screen.getByRole('button', { name: 'Próxima rodada' }));
    fireEvent.click(screen.getByRole('button', { name: 'Próxima rodada' }));
    await waitFor(() => expect(shownRound()).toContain('Rodada 11'));
  });

  it('passando da borda da janela pede a janela seguinte e continua na rodada vizinha', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    const fetch = api(season());
    setup(<CompetitionFixtures competitionId="liga" />, fetch);
    await waitFor(() => expect(shownRound()).toContain('Rodada 10'));
    const windows = () =>
      fetch.mock.calls
        .map(([u]) => new URL(String(u)))
        .filter((u) => u.pathname.endsWith('/v1/events'))
        .map((u) => u.searchParams.get('from'));
    const before = new Set(windows()).size;
    for (let r = 9; r >= 5; r--) {
      fireEvent.click(screen.getByRole('button', { name: 'Rodada anterior' }));
      await waitFor(() => expect(shownRound()).toContain(`Rodada ${r}`));
    }
    expect(new Set(windows()).size).toBeGreaterThan(before);
  });

  it('link do jogo pelo modelo do cliente; link fora de http(s) é ignorado', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    const { unmount } = setup(
      <CompetitionFixtures
        competitionId="liga"
        eventLink="https://portal.test/jogo/{event}"
        eventLinkNewTab
      />,
      api(season()),
    );
    await waitFor(() => expect(shownRound()).toContain('Rodada 10'));
    const a = screen.getAllByRole('link')[0]!;
    expect(a.getAttribute('href')).toBe('https://portal.test/jogo/r10g0');
    expect(a.getAttribute('target')).toBe('_blank');
    unmount();
    setup(<CompetitionFixtures competitionId="liga" eventLink="javascript:alert({event})" />, api(season()));
    await waitFor(() => expect(shownRound()).toContain('Rodada 10'));
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });

  it('está no catálogo e as opções do Builder passam pela validação', () => {
    expect(WIDGET_CATALOG.competition_fixtures.requiredProps).toEqual(['competitionId']);
    expect(
      parseWidgetOptions('competition_fixtures', {
        groupBy: 'day',
        shortNames: true,
        eventLink: 'https://portal.test/jogo/{event}',
        eventLinkNewTab: true,
      }),
    ).toEqual({
      groupBy: 'day',
      shortNames: true,
      eventLink: 'https://portal.test/jogo/{event}',
      eventLinkNewTab: true,
    });
  });
});
