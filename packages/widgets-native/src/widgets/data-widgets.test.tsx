import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import {
  DEFAULT_THEMES,
  GalaxieWidgetProvider,
  HeadToHead as WebHeadToHead,
  MatchStakes as WebMatchStakes,
  PREVIEW_IDS,
  TeamSchedule as WebTeamSchedule,
  createPreviewFetch,
  createPreviewFixtures,
} from '@galaxie/widgets';

import { GalaxieNativeProvider } from '../provider.js';
import { HeadToHead } from './head-to-head.js';
import { MatchStakes } from './match-stakes.js';
import { TeamSchedule } from './team-schedule.js';

/* Confronto, Agenda do time e O que está em jogo em React Native (#722): o mesmo conteúdo do web, com os mesmos
 * dados de exemplo e a mesma lógica (`@galaxie/widgets/model`). */

function native(
  ui: ReactNode,
  { fetchImpl = createPreviewFetch(), preset = 'phone' as 'phone' | 'tv' } = {},
) {
  return render(
    <GalaxieNativeProvider
      baseUrl="https://api.exemplo.test"
      fetch={fetchImpl}
      market="BR"
      timeZone="America/Sao_Paulo"
      preset={preset}
    >
      {ui}
    </GalaxieNativeProvider>,
  );
}

function web(ui: ReactNode) {
  return render(
    <GalaxieWidgetProvider
      baseUrl="https://api.exemplo.test"
      fetch={createPreviewFetch()}
      market="BR"
      timeZone="America/Sao_Paulo"
      theme={DEFAULT_THEMES.dark}
      locale="pt-BR"
    >
      {ui}
    </GalaxieWidgetProvider>,
  );
}

const textOf = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

afterEach(() => cleanup());

describe('Confronto em React Native', () => {
  it('as mesmas vitórias, empates, legenda e confrontos do web', async () => {
    const n = native(<HeadToHead eventId={PREVIEW_IDS.scheduledEvent} limit={3} showMeetingCompetition />);
    await waitFor(() => expect(textOf(n.container)).toContain('Histórico geral: 214 jogos'));
    const stats = ['a', 'draws', 'b'].map((k) => textOf(n.getByTestId(`gs-h2h-${k}`)));
    const meetings = n.getAllByTestId('gs-meeting').map((m) => textOf(m));
    const nativeText = textOf(n.container);
    expect(n.getByTestId('gs-h2h-bar')).toBeTruthy();
    cleanup();
    const w = web(<WebHeadToHead eventId={PREVIEW_IDS.scheduledEvent} limit={3} showMeetingCompetition />);
    await waitFor(() => expect(w.container.querySelector('.gs-h2h')).not.toBeNull());
    const webStats = [...w.container.querySelectorAll('.gs-stat strong')].map((s) => textOf(s));
    expect(webStats).toEqual(['88', '61', '65']);
    stats.forEach((s, i) => expect(s).toContain(webStats[i]!));
    const webMeetings = [...w.container.querySelectorAll('.gs-fixture')].map((f) => textOf(f));
    expect(meetings).toHaveLength(webMeetings.length);
    meetings.forEach((m, i) => expect(m.replace(/\s/g, '')).toBe(webMeetings[i]!.replace(/\s/g, '')));
    expect(nativeText).toContain('Clássico da Serra');
  });

  it('confronto sem placar (MMA): sem 0 – 0 inventado', async () => {
    const base = createPreviewFixtures().h2h;
    const [first] = base.events;
    const bout = {
      ...first!,
      score: { ...first!.score, home: null, away: null },
      participants: first!.participants.map((p, i) => ({ ...p, winner: i === 0 })),
    };
    const preview = createPreviewFetch();
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes('/h2h')
        ? json({ ...base, events: [bout] })
        : preview(input, init)) as typeof fetch;
    const n = native(<HeadToHead eventId={PREVIEW_IDS.scheduledEvent} />, { fetchImpl });
    await waitFor(() => expect(n.queryByTestId('gs-meeting')).not.toBeNull());
    expect(textOf(n.getByTestId('gs-meeting'))).not.toContain('0 – 0');
  });

  it('com onEventPress cada confronto vira botão do controle remoto', async () => {
    const onEventPress = vi.fn();
    const n = native(
      <HeadToHead eventId={PREVIEW_IDS.scheduledEvent} onEventPress={onEventPress} autoFocus />,
      {
        preset: 'tv',
      },
    );
    await waitFor(() => expect(n.queryAllByRole('button').length).toBeGreaterThan(0));
    fireEvent.click(n.getAllByRole('button')[0]!);
    expect(onEventPress).toHaveBeenCalledWith(expect.objectContaining({ id: expect.any(String) }));
  });
});

describe('Agenda do time em React Native', () => {
  it('os mesmos próximos jogos e resultados (V/E/D) do web, com posição e forma', async () => {
    // os dois lados montam os jogos de exemplo a partir do relógio: com o relógio solto, uma virada de minuto entre
    // o nativo e o web dava "23:16" contra "23:15". Só o Date fica parado; os timers do waitFor seguem reais.
    vi.useFakeTimers({ now: new Date('2026-12-18T15:00:00Z'), toFake: ['Date'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const n = native(<TeamSchedule teamId={PREVIEW_IDS.team} showStanding showRound showVenue />);
    await waitFor(() => expect(n.queryByTestId('gs-schedule-next')).not.toBeNull());
    await waitFor(() => expect(n.queryByTestId('gs-team-standing')).not.toBeNull());
    const fixtures = n.getAllByTestId('gs-fixture').map((f) => textOf(f));
    const standing = textOf(n.getByTestId('gs-team-standing'));
    const results = [
      ...n.getByTestId('gs-schedule-recent').querySelectorAll('[data-testid^="gs-result-"]'),
    ].map((r) => textOf(r));
    expect(results).toEqual(['V', 'E', 'D']);
    expect(textOf(n.container)).toContain('Clube Aurora');
    cleanup();
    const w = web(<WebTeamSchedule teamId={PREVIEW_IDS.team} showStanding showRound showVenue />);
    await waitFor(() => expect(w.container.querySelector('.gs-form')).not.toBeNull());
    const webFixtures = [...w.container.querySelectorAll('.gs-fixture')].map((f) => textOf(f));
    expect(fixtures).toHaveLength(webFixtures.length);
    // o selo ao vivo do nativo mostra só o minuto (o "Ao vivo" vai no rótulo de acessibilidade), como no placar
    fixtures.forEach((f, i) => expect(webFixtures[i]!.replace(/\s/g, '')).toContain(f.replace(/\s/g, '')));
    expect(standing.replace(/\s/g, '')).toBe(
      textOf(w.container.querySelector('.gs-header > .gs-line')).replace(/\s/g, ''),
    );
  });

  it('calendário só com onAddToCalendar, que recebe o jogo e o .ics do web', async () => {
    const plain = native(<TeamSchedule teamId={PREVIEW_IDS.team} showCalendar />);
    await waitFor(() => expect(plain.queryByTestId('gs-schedule-next')).not.toBeNull());
    expect(plain.queryByTestId('gs-calendar')).toBeNull();
    cleanup();
    const onAddToCalendar = vi.fn();
    const n = native(
      <TeamSchedule teamId={PREVIEW_IDS.team} showCalendar onAddToCalendar={onAddToCalendar} />,
    );
    await waitFor(() => expect(n.queryAllByTestId('gs-calendar').length).toBeGreaterThan(0));
    fireEvent.click(n.getAllByLabelText('Adicionar ao calendário')[0]!);
    const [event, ics] = onAddToCalendar.mock.calls[0]!;
    expect(event.status).toBe('scheduled');
    expect(ics).toMatch(/^BEGIN:VCALENDAR/);
    expect(ics).toContain(`UID:${event.id}`);
  });

  it('com onEventPress os jogos viram botões e avisam o app', async () => {
    const onEventPress = vi.fn();
    const n = native(<TeamSchedule teamId={PREVIEW_IDS.team} onEventPress={onEventPress} autoFocus />, {
      preset: 'tv',
    });
    await waitFor(() => expect(n.queryAllByRole('button').length).toBeGreaterThan(0));
    fireEvent.click(n.getAllByRole('button')[0]!);
    expect(onEventPress).toHaveBeenCalledTimes(1);
  });
});

describe('O que está em jogo em React Native', () => {
  it('o mesmo conteúdo de cada torcida que o web: tags, o que está em jogo e o grito', async () => {
    const n = native(<MatchStakes eventId={PREVIEW_IDS.scheduledEvent} showDerbyIntensity />);
    await waitFor(() => expect(n.queryByTestId('gs-side-home')).not.toBeNull());
    const home = textOf(n.getByTestId('gs-side-home'));
    const away = textOf(n.getByTestId('gs-side-away'));
    expect(textOf(n.container)).toMatch(/Clássico · Clássico da Serra/);
    expect(textOf(n.container)).toMatch(/●/);
    cleanup();
    const w = web(<WebMatchStakes eventId={PREVIEW_IDS.scheduledEvent} showDerbyIntensity />);
    await waitFor(() => expect(w.container.querySelector('[data-gs-side=home]')).not.toBeNull());
    for (const side of ['home', 'away'] as const) {
      const el = w.container.querySelector(`[data-gs-side=${side}]`)!;
      const parts = [...el.querySelectorAll('.gs-tag, li, .gs-cheer, .gs-side-head')].map((x) => textOf(x));
      expect(parts.length).toBeGreaterThan(1);
      for (const part of parts) expect(side === 'home' ? home : away).toContain(part);
    }
  });

  it('sem stakes, tags nem grito: o vazio', async () => {
    const n = native(<MatchStakes eventId={PREVIEW_IDS.liveEvent} />);
    await waitFor(() => expect(textOf(n.container)).toContain('Nada decisivo em jogo nesta partida.'));
  });
});
