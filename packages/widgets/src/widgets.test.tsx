import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_THEMES,
  PUBLISHABLE_KEY_HEADER,
  eventRefreshMs,
  lineupsRefreshMs,
  type GsEventStatus,
  type WidgetLocale,
} from './core/model.js';
import { GalaxieWidgetProvider, needsPublishableKey } from './core/react.js';
import { PREVIEW_IDS, createPreviewFetch, createPreviewFixtures } from './fixtures.js';
import { AiContext } from './widgets/ai-context.js';
import { HeadToHead } from './widgets/head-to-head.js';
import { LiveList } from './widgets/live-list.js';
import { MatchCard } from './widgets/match-card.js';
import { MatchStakes } from './widgets/match-stakes.js';
import { RelatedVideos } from './widgets/related-videos.js';
import { StandingsTable } from './widgets/standings-table.js';
import { TeamSchedule } from './widgets/team-schedule.js';
import { WhereToWatch } from './widgets/where-to-watch.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function setup(
  ui: ReactNode,
  {
    fetchImpl = vi.fn(createPreviewFetch()),
    locale = 'pt-BR',
    publishableKey = 'pk_test_exemplo',
  }: { fetchImpl?: typeof fetch; locale?: WidgetLocale; publishableKey?: string } = {},
) {
  const view = render(
    <GalaxieWidgetProvider
      baseUrl="https://api.exemplo.test/"
      publishableKey={publishableKey}
      theme={DEFAULT_THEMES.dark}
      locale={locale}
      market="BR"
      timeZone="America/Sao_Paulo"
      fetch={fetchImpl}
    >
      {ui}
    </GalaxieWidgetProvider>,
  );
  return { ...view, fetchImpl };
}

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('MatchCard', () => {
  it('escudo da competição não repete o nome que já está no cabeçalho (#2194)', async () => {
    setup(<MatchCard eventId={PREVIEW_IDS.liveEvent} />);
    await screen.findByText('2 – 1');
    expect(screen.queryByRole('img', { name: 'Liga Exemplo' })).toBeNull();
    expect(screen.getByText(/Liga Exemplo/)).toBeTruthy();
    // sem a competição no texto, o escudo volta a dizer o nome
    cleanup();
    setup(<MatchCard eventId={PREVIEW_IDS.liveEvent} showCompetition={false} />);
    await screen.findByText('2 – 1');
    expect(screen.getByRole('img', { name: 'Liga Exemplo' })).toBeTruthy();
  });

  it('mostra escudos, placar, minuto ao vivo e competição, com a chave publicável no header', async () => {
    const { fetchImpl } = setup(<MatchCard eventId={PREVIEW_IDS.liveEvent} />);
    expect(screen.getByRole('status')).toBeTruthy(); // carregando
    expect(await screen.findByText('2 – 1')).toBeTruthy();
    expect(screen.getByText('Aurora')).toBeTruthy();
    expect(screen.getByText('Estrela')).toBeTruthy();
    expect(screen.getByText("67'")).toBeTruthy();
    expect(screen.getByText(/Liga Exemplo · Rodada 12/)).toBeTruthy();

    const [url, init] = vi.mocked(fetchImpl).mock.calls[0]!;
    expect(String(url)).toMatch(
      new RegExp(
        `^https://api\\.exemplo\\.test/v1/events/${PREVIEW_IDS.liveEvent}\\?locale=pt-BR&tz=America%2FSao_Paulo$`,
      ),
    );
    expect((init?.headers as Record<string, string>)[PUBLISHABLE_KEY_HEADER]).toBe('pk_test_exemplo');
  });

  it('placar com um lado faltando mostra traço nos dois; intervalo e agregado incompletos somem (#2182)', async () => {
    const base = createPreviewFetch();
    const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const res = await base(url, init);
      if (!String(url).includes(`/v1/events/${PREVIEW_IDS.liveEvent}?`)) return res;
      const body = (await res.json()) as { score: Record<string, unknown> };
      body.score = {
        ...body.score,
        home: 1,
        away: null,
        halftime: { home: 1, away: null },
        aggregate: { home: 3, away: null },
        penalty: { home: 4, away: null },
      };
      return jsonResponse(body);
    }) as unknown as typeof fetch;
    const { container } = setup(<MatchCard eventId={PREVIEW_IDS.liveEvent} showHalftime showAggregate />, {
      fetchImpl,
    });
    expect(await screen.findByText('- – -')).toBeTruthy();
    const score = container.querySelector('.gs-score')!;
    expect(score.textContent).not.toMatch(/\d/);
  });

  it('faz polling leve enquanto o jogo está ao vivo', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { fetchImpl } = setup(<MatchCard eventId={PREVIEW_IDS.liveEvent} />);
    await screen.findByText('2 – 1');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('não faz polling num jogo encerrado e mostra os pênaltis', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { fetchImpl } = setup(<MatchCard eventId={PREVIEW_IDS.finishedEvent} />);
    expect(await screen.findByText('Encerrado')).toBeTruthy();
    expect(screen.getByText(/4 – 3 pên\./)).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * 60_000);
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('polling por status: suspenso e adiado continuam conferindo, fim de jogo para (#2180)', () => {
    const now = Date.parse('2026-10-25T12:00:00Z');
    const starts_at = new Date(now - 60 * 60_000).toISOString();
    const expected: Record<GsEventStatus, number | null> = {
      scheduled: 60_000,
      starting: 30_000,
      live: 30_000,
      break: 30_000,
      suspended: 3 * 60_000,
      postponed: 30 * 60_000,
      finished: null,
      cancelled: null,
      abandoned: null,
    };
    for (const [status, ms] of Object.entries(expected)) {
      expect([status, eventRefreshMs({ status: status as GsEventStatus, starts_at }, now)]).toEqual([
        status,
        ms,
      ]);
    }

    // suspenso há mais de 6 h do início confere devagar; com id, o intervalo tem a antecipação do jogo
    const old = new Date(now - 8 * 60 * 60_000).toISOString();
    expect(eventRefreshMs({ status: 'suspended', starts_at: old }, now)).toBe(30 * 60_000);
    const spread = ['e1', 'e2', 'e3'].map((id) =>
      eventRefreshMs({ status: 'postponed', starts_at, id }, now)!,
    );
    for (const w of spread) expect(w).toBeGreaterThan(28 * 60_000);
    expect(new Set(spread).size).toBeGreaterThan(1);
  });

  it('jogo agendado longe: acorda na janela de 30 min do início em vez de parar', async () => {
    const now = Date.parse('2026-10-25T12:00:00Z');
    const at = (min: number) => ({
      status: 'scheduled' as const,
      starts_at: new Date(now + min * 60_000).toISOString(),
    });
    expect(eventRefreshMs(at(10), now)).toBe(60_000);
    expect(eventRefreshMs(at(150), now)).toBe(120 * 60_000);
    expect(eventRefreshMs(at(30), now)).toBe(60_000);
    expect(eventRefreshMs(at(3 * 24 * 60), now)).toBe(6 * 60 * 60_000); // teto de 6 h
    expect(eventRefreshMs({ status: 'scheduled', starts_at: 'sem data' }, now)).toBeNull();
    // com id: até 2 min antes, sempre o mesmo para o mesmo jogo, diferente entre jogos da rodada
    const wakes = ['e1', 'e2', 'e3', 'e4'].map((id) => eventRefreshMs({ ...at(150), id }, now)!);
    for (const w of wakes) expect(w).toBeGreaterThan(118 * 60_000);
    for (const w of wakes) expect(w).toBeLessThanOrEqual(120 * 60_000);
    expect(new Set(wakes).size).toBeGreaterThan(1);
    expect(eventRefreshMs({ ...at(150), id: 'e1' }, now)).toBe(wakes[0]);

    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { fetchImpl } = setup(<MatchCard eventId={PREVIEW_IDS.scheduledEvent} />); // começa em 150 min
    await screen.findByText('Serra');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(117 * 60_000);
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4 * 60_000);
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('escalações: 5 min perto do jogo até saírem as duas, acorda 90 min antes e para depois do fim', () => {
    const now = Date.parse('2026-10-25T12:00:00Z');
    const at = (min: number, status: GsEventStatus = 'scheduled', id?: string) => ({
      status,
      starts_at: new Date(now + min * 60_000).toISOString(),
      ...(id ? { id } : {}),
    });
    expect(lineupsRefreshMs(at(60), false, now)).toBe(5 * 60_000);
    expect(lineupsRefreshMs(at(60), true, now)).toBeNull(); // já saíram: não busca de novo
    expect(lineupsRefreshMs(at(-10, 'live'), false, now)).toBe(5 * 60_000);
    expect(lineupsRefreshMs(at(5, 'starting'), false, now)).toBe(5 * 60_000);
    expect(lineupsRefreshMs(at(-120, 'finished'), false, now)).toBeNull();
    expect(lineupsRefreshMs(at(0, 'postponed'), false, now)).toBeNull();
    expect(lineupsRefreshMs({ status: 'scheduled', starts_at: 'sem data' }, false, now)).toBeNull();
    // longe: acorda na janela de 90 min, com o teto de 6 h e antecipação por jogo
    expect(lineupsRefreshMs(at(150), false, now)).toBe(60 * 60_000);
    expect(lineupsRefreshMs(at(3 * 24 * 60), false, now)).toBe(6 * 60 * 60_000);
    expect(lineupsRefreshMs(at(91), false, now)).toBe(60_000); // nunca menos de 1 min
    const wakes = ['e1', 'e2', 'e3'].map((id) => lineupsRefreshMs(at(150, 'scheduled', id), false, now)!);
    for (const w of wakes) expect(w).toBeGreaterThan(58 * 60_000);
    for (const w of wakes) expect(w).toBeLessThanOrEqual(60 * 60_000);
  });

  it('entidade some das props: limpa o placar antigo', async () => {
    const fetchImpl = vi.fn(createPreviewFetch());
    const props = {
      baseUrl: 'https://api.exemplo.test',
      publishableKey: 'pk_test_exemplo',
      theme: DEFAULT_THEMES.dark,
      locale: 'pt-BR' as const,
      fetch: fetchImpl,
    };
    const { rerender } = render(
      <GalaxieWidgetProvider {...props}>
        <MatchCard eventId={PREVIEW_IDS.liveEvent} />
      </GalaxieWidgetProvider>,
    );
    expect(await screen.findByText('2 – 1')).toBeTruthy();
    rerender(
      <GalaxieWidgetProvider {...props}>
        <MatchCard eventId="" />
      </GalaxieWidgetProvider>,
    );
    expect(screen.queryByText('2 – 1')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('mostra o erro e tenta de novo', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ title: 'falhou' }, 500))
      .mockImplementation(createPreviewFetch());
    setup(<MatchCard eventId={PREVIEW_IDS.liveEvent} />, { fetchImpl });
    expect((await screen.findByRole('alert')).textContent).toMatch(/Não foi possível carregar/);
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByText('2 – 1')).toBeTruthy();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('avisa quando falta a chave publicável, sem chamar a API', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    render(
      <GalaxieWidgetProvider
        baseUrl="https://api.exemplo.test"
        publishableKey=""
        theme={DEFAULT_THEMES.light}
        locale="en"
      >
        <MatchCard eventId={PREVIEW_IDS.liveEvent} />
      </GalaxieWidgetProvider>,
    );
    expect((await screen.findByRole('alert')).textContent).toMatch(/publishable key/);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe('proxy no backend da operadora (sem chave)', () => {
  it('base na mesma origem ou relativa dispensa a chave; outra origem exige', () => {
    const https = { href: 'https://app.exemplo.com/jogos', origin: 'https://app.exemplo.com' };
    const http = { href: 'http://app.exemplo.com/jogos', origin: 'http://app.exemplo.com' };
    expect(needsPublishableKey('/api/galaxie', https)).toBe(false);
    expect(needsPublishableKey('api/galaxie', https)).toBe(false);
    expect(needsPublishableKey('https://app.exemplo.com/api/galaxie', https)).toBe(false);
    expect(needsPublishableKey('https://api.galaxie.sports', https)).toBe(true);
    expect(needsPublishableKey('//api.galaxie.sports', https)).toBe(true);
    // formatos que o fetch resolve para outra origem
    expect(needsPublishableKey(' https://api.galaxie.sports', https)).toBe(true);
    expect(needsPublishableKey('\\\\api.galaxie.sports', https)).toBe(true);
    expect(needsPublishableKey('https:api.galaxie.sports', http)).toBe(true);
    // ...e para a mesma origem
    expect(needsPublishableKey('\\api', https)).toBe(false);
    expect(needsPublishableKey('https:api', https)).toBe(false);
    // proxy num subdomínio é outra origem: continua exigindo a chave
    expect(needsPublishableKey('https://api.exemplo.com/galaxie', https)).toBe(true);
    expect(needsPublishableKey('/api/galaxie', null)).toBe(true); // fora do navegador
  });

  it('chama o proxy sem o header da chave publicável', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(createPreviewFetch());
    render(
      <GalaxieWidgetProvider baseUrl="/api/galaxie" theme={DEFAULT_THEMES.light} locale="pt-BR">
        <MatchCard eventId={PREVIEW_IDS.liveEvent} />
      </GalaxieWidgetProvider>,
    );
    expect(await screen.findByText('2 – 1')).toBeTruthy();
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(String(url)).toMatch(new RegExp(`^/api/galaxie/v1/events/${PREVIEW_IDS.liveEvent}\\?`));
    expect(init?.headers).toEqual({ accept: 'application/json' });
    fetchSpy.mockRestore();
  });
});

describe('LiveList', () => {
  it('lista os jogos do dia agrupados por competição', async () => {
    const { container, fetchImpl } = setup(<LiveList sport="football" />);
    expect(await screen.findByText('Clube Aurora')).toBeTruthy();
    expect(screen.getByText('Jogos do dia')).toBeTruthy();
    expect(screen.getByText('Liga Exemplo')).toBeTruthy();
    expect(container.querySelectorAll('[data-gs-event]')).toHaveLength(3);
    expect(String(vi.mocked(fetchImpl).mock.calls[0]![0])).toMatch(
      /\/v1\/events\?.*sport=football&market=BR&date=\d{4}-\d{2}-\d{2}&limit=30/,
    );
  });

  it('com date="live" mostra só os jogos ao vivo', async () => {
    const { container, fetchImpl } = setup(<LiveList date="live" />, { locale: 'es' });
    expect(await screen.findByText('En vivo ahora')).toBeTruthy();
    await screen.findByText('Clube Aurora');
    expect(container.querySelectorAll('[data-gs-event]')).toHaveLength(1);
    expect(String(vi.mocked(fetchImpl).mock.calls[0]![0])).toMatch(/\/v1\/events\/live\?locale=es-AR/);
  });

  it('liga rodada, estádio e cidade; a rodada comum do grupo sobe para o cabeçalho', async () => {
    const { container } = setup(<LiveList sport="football" showRound showVenue showCity />);
    await screen.findByText('Clube Aurora');
    expect(screen.getByText('Liga Exemplo · Rodada 12')).toBeTruthy();
    expect(container.querySelectorAll('[data-gs-meta="round"]')).toHaveLength(0);
    const places = container.querySelectorAll('[data-gs-meta="venue"]');
    expect(places).toHaveLength(3);
    expect(places[0]!.textContent).toBe('Arena Exemplo, São Paulo');
  });

  it('só o estádio, sem a cidade; padrão continua sem dados extras', async () => {
    const venue = setup(<LiveList sport="football" showVenue />);
    await screen.findByText('Clube Aurora');
    expect(venue.container.querySelector('[data-gs-meta="venue"]')!.textContent).toBe('Arena Exemplo');
    cleanup();
    const plain = setup(<LiveList sport="football" />);
    await screen.findByText('Clube Aurora');
    expect(plain.container.querySelector('.gs-row-meta')).toBeNull();
  });

  it('sem agrupar, cada linha leva o campeonato e a rodada', async () => {
    const { container } = setup(<LiveList sport="football" groupByCompetition={false} showRound />);
    await screen.findByText('Clube Aurora');
    expect(container.querySelector('.gs-group-title')).toBeNull();
    expect(container.querySelectorAll('[data-gs-meta="competition"]')).toHaveLength(3);
    expect(container.querySelectorAll('[data-gs-meta="round"]')).toHaveLength(3);
  });

  it('um campeonato só mostra o cabeçalho com o logo; sem o logo, some', async () => {
    const one = setup(<LiveList competitionId={PREVIEW_IDS.competition} />);
    await screen.findByText('Clube Aurora');
    expect(one.container.querySelector('.gs-group-title')).toBeTruthy();
    cleanup();
    const none = setup(<LiveList competitionId={PREVIEW_IDS.competition} showCompetitionLogo={false} />);
    await screen.findByText('Clube Aurora');
    expect(none.container.querySelector('.gs-group-title')).toBeNull();
  });

  it('um campeonato só e sem agrupar: o logo segue no cabeçalho', async () => {
    const { container } = setup(
      <LiveList competitionId={PREVIEW_IDS.competition} groupByCompetition={false} />,
    );
    await screen.findByText('Clube Aurora');
    expect(container.querySelector('.gs-group-title')!.textContent).toBe('LELiga Exemplo');
    expect(container.querySelector('[data-gs-meta="competition"]')).toBeNull();
  });

  it('liveOnly busca só os ao vivo e limit corta a lista', async () => {
    const live = setup(<LiveList liveOnly />);
    await screen.findByText('Ao vivo agora');
    expect(String(vi.mocked(live.fetchImpl).mock.calls[0]![0])).toMatch(/\/v1\/events\/live\?/);
    cleanup();
    const short = setup(<LiveList sport="football" limit={2} />);
    await screen.findByText('Clube Aurora');
    expect(short.container.querySelectorAll('[data-gs-event]')).toHaveLength(2);
    expect(String(vi.mocked(short.fetchImpl).mock.calls[0]![0])).toMatch(/limit=2/);
  });

  it('dia, modo, ordem por relevância e país vão para a consulta; o título acompanha', async () => {
    const tomorrow = setup(
      <LiveList sport="football" day="tomorrow" order="relevance" minRelevance={50} country="ar" />,
    );
    expect(await screen.findByText('Jogos de amanhã')).toBeTruthy();
    const url = String(vi.mocked(tomorrow.fetchImpl).mock.calls[0]![0]);
    expect(url).toMatch(/country=ar/);
    expect(url).toMatch(/order=relevance&relevance_min=50/);
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    expect(url).not.toContain(`date=${today}`);
    cleanup();
    const results = setup(<LiveList sport="football" day="yesterday" mode="finished" />);
    expect(await screen.findByText('Resultados de ontem')).toBeTruthy();
    expect(String(vi.mocked(results.fetchImpl).mock.calls[0]![0])).toMatch(/status=finished/);
    cleanup();
    const upcoming = setup(<LiveList sport="football" mode="upcoming" teamId="time-1" />);
    expect(await screen.findByText('Próximos jogos')).toBeTruthy();
    expect(String(vi.mocked(upcoming.fetchImpl).mock.calls[0]![0])).toMatch(
      /team=time-1.*status=scheduled%2Cstarting/,
    );
  });

  it('selo de clássico, o que está em jogo, árbitro, pênaltis e nome curto', async () => {
    const { container } = setup(
      <LiveList sport="football" showDerby showStakes showReferee teamName="short" />,
    );
    await screen.findByText('Clássico da Serra');
    expect(container.querySelector('[data-tag="derby"]')!.textContent).toBe('Clássico da Serra');
    const tags = [...container.querySelectorAll('[data-tag="stake"]')].map((t) => t.textContent);
    expect(tags).toHaveLength(2);
    expect(tags[0]).toContain('Na briga pelo título');
    expect(container.querySelector('.gs-line-pen')!.textContent).toBe('(4)');
    expect(screen.queryByText('Clube Aurora')).toBeNull();
  });

  it('canais do jogo pedem include=broadcasts; só os direitos viram "a confirmar"', async () => {
    const { container, fetchImpl } = setup(<LiveList sport="football" showChannels />);
    await screen.findByText('TV Exemplo');
    expect(String(vi.mocked(fetchImpl).mock.calls[0]![0])).toMatch(/include=broadcasts/);
    const rows = [...container.querySelectorAll('.gs-row-channels')];
    expect(rows.map((r) => r.getAttribute('data-status'))).toEqual(['confirmed', 'to_confirm']);
    expect(rows[1]!.textContent).toContain('Canal a confirmar');
    expect(rows[0]!.textContent).not.toContain('Canal a confirmar');
  });

  it('sem a opção, a lista não pede nem mostra canais', async () => {
    const { container, fetchImpl } = setup(<LiveList sport="football" />);
    await screen.findByText('Clube Aurora');
    expect(String(vi.mocked(fetchImpl).mock.calls[0]![0])).not.toMatch(/include=/);
    expect(container.querySelector('.gs-row-channels')).toBeNull();
  });

  it('plano sem onde assistir: a lista segue sem os canais', async () => {
    const preview = createPreviewFetch();
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes('include=broadcasts')
        ? jsonResponse({ title: 'Plan does not include the where_to_watch module' }, 403)
        : preview(input, init),
    ) as unknown as typeof fetch;
    const { container } = setup(<LiveList sport="football" showChannels />, { fetchImpl });
    await screen.findByText('Clube Aurora');
    expect(vi.mocked(fetchImpl).mock.calls).toHaveLength(2);
    expect(container.querySelector('.gs-row-channels')).toBeNull();
  });

  it('trocar a chave pede os canais de novo, sem herdar a recusa da chave anterior', async () => {
    const preview = createPreviewFetch();
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const key = new Headers(init?.headers).get(PUBLISHABLE_KEY_HEADER);
      return String(input).includes('include=broadcasts') && key === 'pk_sem_modulo'
        ? jsonResponse({ title: 'Plan does not include the where_to_watch module' }, 403)
        : preview(input, init);
    }) as unknown as typeof fetch;
    const tree = (key: string) => (
      <GalaxieWidgetProvider
        baseUrl="https://api.exemplo.test/"
        publishableKey={key}
        theme={DEFAULT_THEMES.dark}
        locale="pt-BR"
        market="BR"
        timeZone="America/Sao_Paulo"
        fetch={fetchImpl}
      >
        <LiveList sport="football" showChannels />
      </GalaxieWidgetProvider>
    );
    const view = render(tree('pk_sem_modulo'));
    await screen.findByText('Clube Aurora');
    expect(view.container.querySelector('.gs-row-channels')).toBeNull();
    view.rerender(tree('pk_com_modulo'));
    expect(await screen.findByText('TV Exemplo')).toBeTruthy();
  });

  it('trocar para uma chave sem onde assistir derruba os canais da chave anterior', async () => {
    const preview = createPreviewFetch();
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const key = new Headers(init?.headers).get(PUBLISHABLE_KEY_HEADER);
      return String(input).includes('include=broadcasts') && key === 'pk_sem_modulo'
        ? jsonResponse({ title: 'Plan does not include the where_to_watch module' }, 403)
        : preview(input, init);
    }) as unknown as typeof fetch;
    const tree = (key: string) => (
      <GalaxieWidgetProvider
        baseUrl="https://api.exemplo.test/"
        publishableKey={key}
        theme={DEFAULT_THEMES.dark}
        locale="pt-BR"
        market="BR"
        timeZone="America/Sao_Paulo"
        fetch={fetchImpl}
      >
        <LiveList sport="football" showChannels />
      </GalaxieWidgetProvider>
    );
    const view = render(tree('pk_com_modulo'));
    expect(await screen.findByText('TV Exemplo')).toBeTruthy();
    view.rerender(tree('pk_sem_modulo'));
    await waitFor(() => expect(screen.queryByText('TV Exemplo')).toBeNull());
    expect(await screen.findByText('Clube Aurora')).toBeTruthy();
    expect(String(vi.mocked(fetchImpl).mock.calls.at(-1)![0])).not.toMatch(/include=/);
  });

  it('pênaltis podem ser desligados', async () => {
    const { container } = setup(<LiveList sport="football" showPenalties={false} />);
    await screen.findByText('Clube Aurora');
    expect(container.querySelector('.gs-line-pen')).toBeNull();
  });

  it('cada jogo vira link com o modelo https; modelo inválido é ignorado', async () => {
    const linked = setup(
      <LiveList sport="football" eventLink="https://portal.exemplo/jogo/{eventId}" eventLinkNewTab />,
    );
    await screen.findByText('Clube Aurora');
    const a = linked.container.querySelector<HTMLAnchorElement>('a.gs-row-link')!;
    expect(a.getAttribute('href')).toBe(`https://portal.exemplo/jogo/${PREVIEW_IDS.liveEvent}`);
    expect(a.getAttribute('target')).toBe('_blank');
    cleanup();
    const bad = setup(<LiveList sport="football" eventLink="javascript:alert({eventId})" />);
    await screen.findByText('Clube Aurora');
    expect(bad.container.querySelector('a')).toBeNull();
  });

  it('ao vivo filtra por time e relevância no próprio widget', async () => {
    const { container } = setup(<LiveList mode="live" minRelevance={99} />);
    expect(await screen.findByText('Nenhum jogo ao vivo agora.')).toBeTruthy();
    expect(container.querySelectorAll('[data-gs-event]')).toHaveLength(0);
  });

  it('data explícita fora de ontem/amanhã tem título neutro', async () => {
    setup(<LiveList sport="football" date="2020-01-15" />);
    expect(await screen.findByText('Jogos')).toBeTruthy();
    cleanup();
    setup(<LiveList sport="football" date="2020-01-15" mode="finished" />);
    expect(await screen.findByText('Resultados')).toBeTruthy();
  });

  it('ao vivo com time consulta /v1/events já recortado pelo time', async () => {
    const { fetchImpl } = setup(<LiveList mode="live" teamId="time-1" />);
    await screen.findByText('Ao vivo agora');
    const url = String(vi.mocked(fetchImpl).mock.calls[0]![0]);
    expect(url).toMatch(/\/v1\/events\?.*team=time-1/);
    expect(url).toMatch(/status=starting%2Clive%2Cbreak/);
    expect(url).toMatch(/from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}/);
  });

  it('mostra o vazio quando não há jogo', async () => {
    setup(<LiveList date="live" />, {
      fetchImpl: vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ data: [] })),
    });
    expect(await screen.findByText('Nenhum jogo ao vivo agora.')).toBeTruthy();
  });
});

describe('StandingsTable', () => {
  it('com só a sigla na linha, o escudo segue dizendo o nome completo (#2194)', async () => {
    setup(<StandingsTable competitionId={PREVIEW_IDS.competition} />);
    await screen.findByText('Aurora');
    expect(screen.getByRole('img', { name: 'Clube Aurora' })).toBeTruthy();
  });

  it('time destacado abaixo do corte do limit aparece depois das reticências (#2202)', async () => {
    const vale = '0199a5c0-0000-7000-8000-0000000000a6';
    const { container } = setup(
      <StandingsTable competitionId={PREVIEW_IDS.competition} limit={3} highlightTeamId={vale} />,
    );
    await screen.findByText('Aurora');
    const rows = [...container.querySelectorAll('tbody tr')];
    expect(rows).toHaveLength(5); // 3 do topo + reticências + o destacado
    expect(rows[3]!.classList.contains('gs-gap')).toBe(true);
    const gap = rows[3]!.querySelector('td')!;
    expect(gap.querySelector('.gs-sr-only')!.textContent).toBe('Posições omitidas');
    // ocupa a largura real da tabela (uma célula por coluna do cabeçalho)
    expect(gap.colSpan).toBe(container.querySelectorAll('thead th').length);
    expect(rows[4]!.classList.contains('gs-highlight')).toBe(true);
    expect(within(rows[4] as HTMLElement).getByText('6')).toBeTruthy();
    // destacado dentro do corte: nada de reticências
    cleanup();
    const top = setup(
      <StandingsTable competitionId={PREVIEW_IDS.competition} limit={3} highlightTeamId={PREVIEW_IDS.team} />,
    );
    await screen.findByText('Aurora');
    expect(top.container.querySelectorAll('tbody tr')).toHaveLength(3);
    expect(top.container.querySelector('.gs-gap')).toBeNull();
  });

  it('siglas do cabeçalho têm o nome por extenso (#2202)', async () => {
    setup(<StandingsTable competitionId={PREVIEW_IDS.competition} />);
    await screen.findByText('Aurora');
    expect(screen.getByRole('columnheader', { name: 'Posição' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Pontos' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Jogos' })).toBeTruthy();
    expect(screen.getByTitle('Vitórias').textContent).toBe('V');
  });

  it('pró, contra, saldo e aproveitamento também têm o nome por extenso, na unidade do esporte (#2427)', async () => {
    setup(<StandingsTable competitionId={PREVIEW_IDS.competition} showGoalsFor showGoalsAgainst />);
    await screen.findByText('Aurora');
    expect(screen.getByRole('columnheader', { name: 'Gols pró' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Gols contra' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Saldo de gols' })).toBeTruthy();
  });

  it('desenha a classificação com a zona marcada', async () => {
    const { container, fetchImpl } = setup(<StandingsTable competitionId={PREVIEW_IDS.competition} />);
    expect(await screen.findByText('Aurora')).toBeTruthy();
    const rows = container.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(6);
    expect(within(rows[0] as HTMLElement).getByText('26')).toBeTruthy(); // 8V 2E = 26 pontos
    expect(container.querySelectorAll('[data-zone]')).toHaveLength(4);
    expect(String(vi.mocked(fetchImpl).mock.calls[0]![0])).toContain(
      `/v1/competitions/${PREVIEW_IDS.competition}/seasons/current/standings`,
    );
  });

  it('pinta cada zona na sua cor e lista a legenda', async () => {
    const { container } = setup(
      <StandingsTable competitionId={PREVIEW_IDS.competition} zoneColors={{ relegation: '#123456' }} />,
    );
    await screen.findByText('Aurora');
    const zones = [...container.querySelectorAll<HTMLElement>('[data-zone]')];
    expect(zones.map((z) => z.style.getPropertyValue('--gs-zone'))).toEqual([
      'var(--gs-primary)',
      '#38bdf8',
      '#f97316',
      '#123456',
    ]);
    expect(zones[3]!.title).toBe('Rebaixamento');
    const legend = container.querySelector('.gs-legend')!;
    expect([...legend.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'Libertadores',
      'Libertadores (pré-Libertadores)',
      'Sul-Americana',
      'Rebaixamento',
    ]);
  });

  it('texto livre do fornecedor: cor pela faixa, nome com o destino (sem virar Libertadores)', async () => {
    const fx = createPreviewFixtures().standings;
    const rows = fx.groups[0]!.rows.map((r, i) => ({
      ...r,
      description: i === 0 ? 'Promotion - Paulista (Play Offs: Quarter-finals)' : null,
    }));
    const { container } = setup(<StandingsTable competitionId="x" />, {
      fetchImpl: vi
        .fn<typeof fetch>()
        .mockResolvedValue(jsonResponse({ ...fx, groups: [{ ...fx.groups[0]!, rows }] })),
    });
    await screen.findByText('Aurora');
    const zone = container.querySelector<HTMLElement>('[data-zone]')!;
    expect(zone.title).toBe('Paulista (Playoffs · Quartas de final)');
    expect(zone.style.getPropertyValue('--gs-zone')).toBe('var(--gs-primary)');
    expect(container.querySelector('.gs-legend')!.textContent).toBe('Paulista (Playoffs · Quartas de final)');
  });

  it('esconde a legenda com showLegend={false}', async () => {
    const { container } = setup(
      <StandingsTable competitionId={PREVIEW_IDS.competition} showLegend={false} />,
    );
    await screen.findByText('Aurora');
    expect(container.querySelector('.gs-legend')).toBeNull();
    expect(container.querySelectorAll('[data-zone]')).toHaveLength(4);
  });

  it('mostra o vazio sem linhas', async () => {
    const empty = {
      competition_id: 'x',
      season: { year: 2026, label: '2026' },
      groups: [],
      updated_at: null,
    };
    setup(<StandingsTable competitionId="x" season={2026} />, {
      fetchImpl: vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(empty)),
    });
    expect(await screen.findByText('A tabela ainda não está disponível.')).toBeTruthy();
  });

  it('título de cada tabela pelo nome exibido da API, não pela chave do fornecedor', async () => {
    const row = createPreviewFixtures().standings.groups[0]!.rows[0]!;
    const body = {
      competition_id: 'arg',
      season: { year: 2026, label: '2026' },
      groups: [
        { name: 'Apertura - Group A', display_name: 'Apertura · Zona A', rows: [row] },
        { name: 'annual', display_name: 'Tabela anual', rows: [row] },
        { name: 'Liga X', display_name: null, rows: [row] },
      ],
      updated_at: null,
    };
    const { container } = setup(<StandingsTable competitionId="arg" />, {
      fetchImpl: vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(body)),
    });
    await screen.findByText('Apertura · Zona A');
    const titles = [...container.querySelectorAll('.gs-group-title')].map((e) => e.textContent);
    expect(titles).toEqual(['Apertura · Zona A', 'Tabela anual', 'Liga X']);
  });

  it('tabela única sem nome exibido não repete o nome da liga', async () => {
    const row = createPreviewFixtures().standings.groups[0]!.rows[0]!;
    const body = {
      competition_id: 'x',
      season: { year: 2026, label: '2026' },
      groups: [{ name: 'Serie A', display_name: null, rows: [row] }],
      updated_at: null,
    };
    const { container } = setup(<StandingsTable competitionId="x" />, {
      fetchImpl: vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(body)),
    });
    expect(await screen.findByText('Aurora')).toBeTruthy();
    expect(container.querySelector('.gs-group-title')).toBeNull();
  });
});

describe('WhereToWatch', () => {
  const wtwWith = (patch: object) => {
    const base = createPreviewFixtures().whereToWatch;
    return vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ ...base, ...patch }));
  };

  it('agrupa em TV aberta, canais pagos e cartões por plataforma com o plano', async () => {
    const { container, fetchImpl } = setup(<WhereToWatch eventId={PREVIEW_IDS.liveEvent} market="br" />);
    expect(await screen.findByText('Disponível também em')).toBeTruthy();
    expect(screen.getByText('TV aberta')).toBeTruthy();
    expect(screen.getByText('Canais pagos')).toBeTruthy();
    expect(container.querySelector('[data-gs-group="free_tv"]')!.textContent).toContain('TV Exemplo');
    const cards = container.querySelectorAll('.gs-platform');
    expect(cards).toHaveLength(3);
    const operator = within(cards[0] as HTMLElement);
    expect(operator.getByText('Operadora Exemplo')).toBeTruthy();
    expect(operator.getByText('Operadora de TV paga')).toBeTruthy();
    expect(operator.getByText('Plano Completo')).toBeTruthy();
    expect(operator.getByText('Incluso')).toBeTruthy();
    expect(operator.getByText('Adicional')).toBeTruthy();
    // canais do plano e streamings inclusos
    expect(operator.getAllByText('Esporte Exemplo 2')).toHaveLength(2);
    expect(operator.getByText('Streamings inclusos')).toBeTruthy();
    // o streaming da opção publicada virou cartão (com o link de assistir), sem repetir solto
    const play = within(cards[2] as HTMLElement);
    expect(play.getByText('Streaming')).toBeTruthy();
    const link = play.getByRole('link', { name: 'Assistir' });
    expect(link.getAttribute('href')).toBe('https://example.com/assistir');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(container.querySelector('.gs-tiles [data-gs-group]')).toBeNull();
    expect(container.querySelectorAll('[data-gs-medium]')).toHaveLength(0);
    expect(String(vi.mocked(fetchImpl).mock.calls[0]![0])).toMatch(/where-to-watch\?.*country=BR/);
  });

  it('resposta sem o bloco availability: as opções por mídia, com o link de assistir', async () => {
    const { container } = setup(<WhereToWatch eventId={PREVIEW_IDS.liveEvent} market="BR" />, {
      fetchImpl: wtwWith({ availability: undefined }),
    });
    expect(await screen.findByText('Operadora Exemplo Play')).toBeTruthy();
    expect(screen.getByText('TV por assinatura')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Assistir' }).getAttribute('href')).toBe(
      'https://example.com/assistir',
    );
    expect(container.querySelectorAll('[data-gs-medium]')).toHaveLength(3);
    expect(container.querySelector('.gs-platform')).toBeNull();
  });

  it('canal do jogo: "Passa em" antes; encerrado "Transmitido por" ou "Não confirmamos", sem "sai mais perto"', async () => {
    const base = createPreviewFixtures().whereToWatch;
    const pre = setup(<WhereToWatch eventId={PREVIEW_IDS.liveEvent} market="BR" />);
    expect(await screen.findByText('Passa em Exemplo Play')).toBeTruthy();
    expect(pre.container.querySelector('[data-gs-match-channel="confirmed"]')).toBeTruthy();
    pre.unmount();

    const post = setup(<WhereToWatch eventId={PREVIEW_IDS.liveEvent} market="BR" />, {
      fetchImpl: wtwWith({
        availability: {
          ...base.availability!,
          match_channel: {
            ...base.availability!.match_channel!,
            phase: 'post',
            channels: [
              {
                ...base.availability!.match_channel!.channels[0]!,
                source: { publisher: 'exemplo.test', url: 'https://exemplo.test/escala', kind: 'official' },
              },
            ],
          },
        },
      }),
    });
    expect(await screen.findByText('Transmitido por Exemplo Play')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Fonte: exemplo.test' }).getAttribute('href')).toBe(
      'https://exemplo.test/escala',
    );
    post.unmount();

    const none = setup(<WhereToWatch eventId={PREVIEW_IDS.liveEvent} market="BR" />, {
      fetchImpl: wtwWith({
        status: 'unknown',
        options: [],
        availability: {
          ...base.availability!,
          channel_status: 'to_confirm',
          match_channel: { phase: 'post', state: 'not_confirmed', headline: '', hint: null, channels: [] },
        },
      }),
    });
    expect(await screen.findByText('Não confirmamos o canal deste jogo')).toBeTruthy();
    expect(none.container.textContent).not.toContain('sai mais perto da partida');
  });

  it('canal a confirmar: aviso e os cartões das plataformas dos detentores, sem link', async () => {
    const base = createPreviewFixtures().whereToWatch;
    const { container } = setup(<WhereToWatch eventId={PREVIEW_IDS.liveEvent} market="BR" />, {
      fetchImpl: wtwWith({
        status: 'unknown',
        options: [],
        to_confirm: [
          {
            provider: 'Canal Esporte Exemplo',
            provider_id: 'esporte_exemplo',
            medium: 'pay_tv',
            access_model: 'subscription',
            logo: null,
            logo_dark: null,
            sources: [],
          },
        ],
        availability: {
          ...base.availability!,
          free_tv: [],
          platforms: base.availability!.platforms.slice(0, 2),
          channel_status: 'to_confirm',
          match_channel: { phase: 'pre', state: 'to_confirm', headline: '', hint: null, channels: [] },
        },
      }),
    });
    expect(await screen.findByText('Canal deste jogo a confirmar')).toBeTruthy();
    expect(container.querySelector('[data-gs-to-confirm]')).toBeTruthy();
    expect(container.querySelector('[data-gs-group="pay_tv"] [data-to-confirm]')).toBeTruthy();
    expect(container.querySelectorAll('.gs-platform')).toHaveLength(2);
    expect(screen.queryByRole('link', { name: 'Assistir' })).toBeNull();
  });

  it('operadora do tenant: selo, e o aviso quando o jogo não está na grade dela', async () => {
    const base = createPreviewFixtures().whereToWatch;
    const mine = base.availability!.platforms[0]!;
    const { container } = setup(<WhereToWatch eventId={PREVIEW_IDS.liveEvent} market="BR" />, {
      fetchImpl: wtwWith({
        availability: {
          ...base.availability!,
          platforms: base.availability!.platforms.slice(1),
          your_operator: { ...mine, plans: [] },
        },
      }),
    });
    expect(await screen.findByText('Sua operadora')).toBeTruthy();
    expect(container.querySelector('.gs-platform[data-mine]')!.textContent).toContain(
      'Este jogo não está na grade da sua operadora.',
    );
  });

  it('crédito do logo da plataforma: visível quando a licença exige', async () => {
    const base = createPreviewFixtures().whereToWatch;
    const [first, ...rest] = base.availability!.platforms;
    const credit = {
      text: 'Logo: Fulano / Wikimedia Commons · CC BY-SA 4.0',
      page_url: 'https://commons.wikimedia.org/wiki/File:Exemplo.svg',
      attribution_required: true,
    };
    setup(<WhereToWatch eventId={PREVIEW_IDS.liveEvent} market="BR" />, {
      fetchImpl: wtwWith({
        availability: {
          ...base.availability!,
          platforms: [{ ...first!, platform: { ...first!.platform, logo_credit: credit } }, ...rest],
        },
      }),
    });
    const link = await screen.findByRole('link', { name: credit.text });
    expect(link.getAttribute('href')).toBe(credit.page_url);
  });

  it('crédito com endereço fora de http(s) fica só no texto (#2183)', async () => {
    const base = createPreviewFixtures().whereToWatch;
    const [first, ...rest] = base.availability!.platforms;
    const credit = {
      text: 'Logo: Fulano · CC BY-SA 4.0',
      page_url: 'javascript:alert(1)',
      attribution_required: true,
    };
    const { container } = setup(<WhereToWatch eventId={PREVIEW_IDS.liveEvent} market="BR" />, {
      fetchImpl: wtwWith({
        availability: {
          ...base.availability!,
          platforms: [{ ...first!, platform: { ...first!.platform, logo_credit: credit } }, ...rest],
        },
      }),
    });
    expect(await screen.findByText(credit.text)).toBeTruthy();
    expect(screen.queryByRole('link', { name: credit.text })).toBeNull();
    expect(container.innerHTML).not.toContain('javascript:');
  });

  it.each([
    ['en', 'Also available on', 'Pay TV operator'],
    ['es', 'Disponible también en', 'Operadora de TV paga'],
  ] as const)('%s', async (locale, alsoOn, kind) => {
    setup(<WhereToWatch eventId={PREVIEW_IDS.liveEvent} market="BR" />, { locale });
    expect(await screen.findByText(alsoOn)).toBeTruthy();
    expect(screen.getByText(kind)).toBeTruthy();
  });

  it('explica o 403 (chave sem o módulo) e não oferece tentar de novo', async () => {
    const forbidden = { title: 'Módulo fora do plano', status: 403, code: 'MODULE_NOT_IN_PLAN' };
    setup(<WhereToWatch eventId={PREVIEW_IDS.liveEvent} market="BR" />, {
      fetchImpl: vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(forbidden, 403)),
    });
    expect((await screen.findByRole('alert')).textContent).toMatch(/não libera este conteúdo/);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('mostra a mensagem quando a transmissão não está confirmada', async () => {
    const unknown = {
      event_id: PREVIEW_IDS.liveEvent,
      country: 'BR',
      status: 'unknown',
      message: null,
      options: [],
      to_confirm: [],
      updated_at: null,
    };
    setup(<WhereToWatch eventId={PREVIEW_IDS.liveEvent} market="BR" />, {
      fetchImpl: vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(unknown)),
    });
    expect(await screen.findByText('Transmissão ainda não confirmada.')).toBeTruthy();
  });
});

/** fetch dos dados de exemplo com uma rota trocada (`path` termina a URL). */
const overriding =
  (suffix: string, body: unknown, status = 200): typeof fetch =>
  async (input, init) => {
    const url = new URL(String(input));
    return url.pathname.endsWith(suffix) ? jsonResponse(body, status) : createPreviewFetch()(input, init);
  };

describe('AiContext', () => {
  it('antes do jogo: o cenário, com os times e o aviso de texto feito com IA', async () => {
    const { fetchImpl } = setup(<AiContext eventId={PREVIEW_IDS.scheduledEvent} />);
    expect(await screen.findByText(/assume a liderança se vencer o clássico/)).toBeTruthy();
    expect(screen.getByText('Antes do jogo')).toBeTruthy();
    expect(await screen.findByText(/Serra x Litoral/)).toBeTruthy();
    expect(screen.getByText(/gerado com IA/)).toBeTruthy();
    const urls = vi.mocked(fetchImpl).mock.calls.map(([u]) => new URL(String(u)).pathname);
    expect(urls).toContain(`/v1/events/${PREVIEW_IDS.scheduledEvent}/context`);
  });

  it('jogo encerrado: abre no resumo e o torcedor alterna para o cenário', async () => {
    setup(<AiContext eventId={PREVIEW_IDS.finishedEvent} />);
    expect(await screen.findByText(/está na final/)).toBeTruthy();
    const scenario = screen.getByRole('button', { name: 'Antes do jogo' });
    expect(screen.getByRole('button', { name: 'Depois do jogo' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(scenario);
    expect(screen.getByText(/decidem a vaga na final/)).toBeTruthy();
    expect(scenario.getAttribute('aria-pressed')).toBe('true');
  });

  it('sem texto gerado ainda: o vazio; sem o módulo: o aviso de 403', async () => {
    setup(<AiContext eventId="0199a5c0-0000-7000-8000-00000000ffff" />);
    expect(await screen.findByText(/sai mais perto da partida/)).toBeTruthy();
    cleanup();
    const forbidden = { title: 'Módulo fora do plano', status: 403, code: 'MODULE_NOT_IN_PLAN' };
    setup(<AiContext eventId={PREVIEW_IDS.liveEvent} />, {
      fetchImpl: vi.fn(overriding('/context', forbidden, 403)),
    });
    expect((await screen.findByRole('alert')).textContent).toMatch(/não libera este conteúdo/);
  });
});

describe('AiContext na F1 e no MMA (#1493)', () => {
  it('corrida: o nome do GP no lugar de casa x fora e as palavras da corrida', async () => {
    const { container } = setup(<AiContext eventId={PREVIEW_IDS.raceEvent} />);
    expect(await screen.findByText(/venceu o GP Exemplo de ponta a ponta/)).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Depois da corrida' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Antes da corrida' })).toBeTruthy();
    expect(screen.getByText('Contexto da corrida')).toBeTruthy();
    expect(container.querySelector('.gs-line')?.textContent).toContain('GP Exemplo');
    expect(container.textContent).not.toMatch(/ x /);
    expect(screen.getByText(/dados da corrida/)).toBeTruthy();
  });

  it('luta: os dois lutadores e as palavras da luta, em inglês também', async () => {
    const { container } = setup(<AiContext eventId={PREVIEW_IDS.fightEvent} />, { locale: 'en' });
    expect(await screen.findByText(/beat Diego Navarro by TKO/)).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'After the fight' })).toBeTruthy();
    expect(screen.getByText('Fight context')).toBeTruthy();
    expect(container.querySelector('.gs-line')?.textContent).toMatch(/Caio Ribeiro .* Diego Navarro/);
  });
});

describe('MatchStakes', () => {
  it('por time: as tags do torcedor, o que está em jogo e o grito da torcida, com o clássico no topo', async () => {
    const { container } = setup(<MatchStakes eventId={PREVIEW_IDS.scheduledEvent} />);
    expect(await screen.findByText('Na briga pelo título')).toBeTruthy();
    expect(screen.getByText(/Clássico · Clássico da Serra/)).toBeTruthy();
    const home = container.querySelector('[data-gs-side=home]')!;
    const away = container.querySelector('[data-gs-side=away]')!;
    expect(home.textContent).toContain('Com vitória, assume a liderança');
    expect(home.textContent).toContain('Vamos, Serra!');
    expect(away.textContent).toContain('Precisa pontuar para sair do Z-4');
    expect(away.textContent).toContain('Contra o rebaixamento');
    // stake dos dois lados aparece nos dois
    expect(home.textContent).toContain('melhor campanha no clássico');
    expect(away.textContent).toContain('melhor campanha no clássico');
  });

  it('sem stakes, tags nem grito: o vazio', async () => {
    setup(<MatchStakes eventId={PREVIEW_IDS.liveEvent} />);
    expect(await screen.findByText('Nada decisivo em jogo nesta partida.')).toBeTruthy();
  });
});

describe('RelatedVideos', () => {
  it('miniaturas com o tipo, a duração e o canal, pedindo o país do mercado', async () => {
    const { fetchImpl, container } = setup(<RelatedVideos eventId={PREVIEW_IDS.finishedEvent} limit={4} />);
    expect(await screen.findByText(/melhores momentos$/)).toBeTruthy();
    expect(container.querySelectorAll('.gs-video')).toHaveLength(4);
    expect(screen.getByText('8:32')).toBeTruthy();
    expect(screen.getByText('Pênaltis')).toBeTruthy();
    const url = new URL(String(vi.mocked(fetchImpl).mock.calls[0]![0]));
    expect(url.pathname).toBe(`/v1/events/${PREVIEW_IDS.finishedEvent}/related`);
    expect(url.searchParams.get('country')).toBe('BR');
    expect(url.searchParams.get('limit')).toBe('4');
  });

  it('toca no player oficial (só YouTube https) e fecha; outro endereço vira link externo', async () => {
    const base = createPreviewFixtures().related;
    const [a, b] = base.data;
    const body = {
      ...base,
      data: [
        { ...a!, embed_url: 'https://www.youtube.com/embed/abc' },
        { ...b!, embed_url: 'https://evil.example/embed/x', url: 'https://www.youtube.com/watch?v=x' },
      ],
    };
    const { container } = setup(<RelatedVideos eventId={PREVIEW_IDS.finishedEvent} />, {
      fetchImpl: vi.fn(overriding('/related', body)),
    });
    fireEvent.click(await screen.findByRole('button', { name: `Assistir: ${a!.title}` }));
    const iframe = container.querySelector('iframe')!;
    expect(iframe.getAttribute('src')).toBe('https://www.youtube.com/embed/abc?autoplay=1&rel=0');
    const sandbox = iframe.getAttribute('sandbox')!.split(' ');
    expect(sandbox).toEqual(
      expect.arrayContaining(['allow-scripts', 'allow-same-origin', 'allow-presentation']),
    );
    expect(sandbox).not.toContain('allow-top-navigation');
    expect(iframe.getAttribute('referrerpolicy')).toBe('strict-origin-when-cross-origin');
    const link = screen.getByRole('link', { name: `Assistir: ${b!.title}` });
    expect(link.getAttribute('href')).toBe('https://www.youtube.com/watch?v=x');
    expect(link.getAttribute('rel')).toContain('noopener');
    fireEvent.click(screen.getByRole('button', { name: 'Fechar vídeo' }));
    expect(container.querySelector('iframe')).toBeNull();
  });

  it('o player some quando o vídeo sai da lista ou o evento muda', async () => {
    const base = createPreviewFixtures().related;
    const [a, b] = base.data;
    const body = { ...base, data: [{ ...a!, embed_url: 'https://www.youtube.com/embed/abc' }, b!] };
    const fetchImpl = vi.fn(overriding('/related', body));
    const props = {
      baseUrl: 'https://api.exemplo.test',
      publishableKey: 'pk_test_exemplo',
      theme: DEFAULT_THEMES.dark,
      locale: 'pt-BR' as const,
      fetch: fetchImpl,
    };
    const { container, rerender } = render(
      <GalaxieWidgetProvider {...props}>
        <RelatedVideos eventId={PREVIEW_IDS.finishedEvent} />
      </GalaxieWidgetProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: `Assistir: ${a!.title}` }));
    expect(container.querySelector('iframe')).toBeTruthy();
    rerender(
      <GalaxieWidgetProvider {...props}>
        <RelatedVideos eventId={PREVIEW_IDS.liveEvent} />
      </GalaxieWidgetProvider>,
    );
    await screen.findByRole('button', { name: `Assistir: ${a!.title}` });
    expect(container.querySelector('iframe')).toBeNull();
  });

  it('sem vídeos: o vazio', async () => {
    setup(<RelatedVideos eventId={PREVIEW_IDS.liveEvent} />, {
      fetchImpl: vi.fn(overriding('/related', { event_id: 'x', data: [], counts: {}, updated_at: null })),
    });
    expect(await screen.findByText(/aparecem aqui assim que saírem/)).toBeTruthy();
  });
});

describe('HeadToHead', () => {
  it('histórico geral do clássico quando há, e os últimos confrontos', async () => {
    const { container } = setup(<HeadToHead eventId={PREVIEW_IDS.scheduledEvent} limit={3} />);
    expect(await screen.findByText('Histórico geral: 214 jogos')).toBeTruthy();
    const stats = [...container.querySelectorAll('.gs-stat strong')].map((n) => n.textContent);
    expect(stats).toEqual(['88', '61', '65']);
    expect(screen.getByText('Clássico da Serra')).toBeTruthy();
    expect(container.querySelectorAll('.gs-fixture')).toHaveLength(3);
    expect(container.querySelector('.gs-fixture')!.textContent).toContain('1 – 2');
    // escudo ao lado do nome escrito não repete o nome no leitor de tela (#2194); com sigla, segue anunciado
    const announced = (root: ParentNode) =>
      [...root.querySelectorAll('img[alt]:not([alt=""]), [role="img"][aria-label]')].map(
        (n) => n.getAttribute('alt') ?? n.getAttribute('aria-label'),
      );
    expect(announced(container.querySelector('.gs-stat')!.parentElement!)).toEqual([]);
    const h2h = createPreviewFixtures().h2h;
    const abbreviated = h2h.events
      .slice(0, 3)
      .flatMap((e) => e.participants)
      .filter((p) => p.short_name != null && p.short_name !== p.name)
      .map((p) => p.name);
    const meetings = [...container.querySelectorAll('.gs-meeting')].flatMap((m) => announced(m));
    expect(meetings.sort()).toEqual(abbreviated.sort());
  });

  it('confronto sem placar (MMA): sem 0 – 0, o vencedor no nome', async () => {
    const base = createPreviewFixtures().h2h;
    const [first] = base.events;
    const bout = {
      ...first!,
      score: { ...first!.score, home: null, away: null },
      participants: first!.participants.map((p, i) => ({ ...p, winner: i === 0 })),
    };
    const { container } = setup(<HeadToHead eventId={PREVIEW_IDS.scheduledEvent} />, {
      fetchImpl: vi.fn(overriding('/h2h', { ...base, events: [bout] })),
    });
    await screen.findByText('Últimos confrontos');
    const row = container.querySelector('.gs-fixture')!;
    expect(row.textContent).not.toContain('0 – 0');
    expect(row.querySelectorAll('[data-lost]')).toHaveLength(1);
  });

  it('sem histórico curado: o recorte da base, desde o ano do primeiro jogo', async () => {
    const base = createPreviewFixtures().h2h;
    setup(<HeadToHead eventId={PREVIEW_IDS.scheduledEvent} />, {
      fetchImpl: vi.fn(overriding('/h2h', { ...base, all_time: null })),
    });
    expect(await screen.findByText(`5 jogos desde ${base.summary.since}`)).toBeTruthy();
  });

  it('times que nunca se enfrentaram: o vazio', async () => {
    const base = createPreviewFixtures().h2h;
    setup(<HeadToHead eventId={PREVIEW_IDS.scheduledEvent} />, {
      fetchImpl: vi.fn(
        overriding('/h2h', {
          ...base,
          all_time: null,
          summary: { ...base.summary, since: null, played: 0, draws: 0, teams: [] },
          events: [],
        }),
      ),
    });
    expect(await screen.findByText('Os times ainda não se enfrentaram.')).toBeTruthy();
  });
});

describe('TeamSchedule', () => {
  it('próximos jogos (o ao vivo primeiro) e os últimos resultados com V/E/D, do mais recente', async () => {
    const { fetchImpl, container } = setup(<TeamSchedule teamId={PREVIEW_IDS.team} />);
    expect(await screen.findByText('Próximos jogos')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Clube Aurora' })).toBeTruthy();
    const [next, recent] = container.querySelectorAll('.gs-group');
    const nextRows = next!.querySelectorAll('.gs-fixture');
    expect(nextRows).toHaveLength(3);
    expect(nextRows[0]!.textContent).toContain('Estrela');
    expect(nextRows[0]!.textContent).toContain('2 – 1');
    expect(nextRows[1]!.textContent).toContain('Planalto');
    const results = [...recent!.querySelectorAll('.gs-result')].map((n) => n.textContent);
    expect(results).toEqual(['V', 'E', 'D']);
    const url = new URL(String(vi.mocked(fetchImpl).mock.calls[0]![0]));
    expect(url.pathname).toBe(`/v1/teams/${PREVIEW_IDS.team}/events`);
    expect(url.searchParams.get('from')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(url.searchParams.get('to')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('com jogo ao vivo atualiza a cada 30 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // meio-dia em São Paulo: perto da meia-noite local, os 30 s viram o dia, a janela `from`/`to` muda e a
    // consulta é refeita por isso (3 chamadas em vez de 2)
    const noon = new Date();
    noon.setUTCHours(15, 0, 0, 0);
    vi.setSystemTime(noon);
    const { fetchImpl } = setup(<TeamSchedule teamId={PREVIEW_IDS.team} />);
    await screen.findByText('Próximos jogos');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    await waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));
  });

  it.each([
    ['en', 'Upcoming matches', ['W', 'D', 'L']],
    ['es', 'Próximos partidos', ['G', 'E', 'P']],
  ] as const)('%s', async (locale, title, letters) => {
    const { container } = setup(<TeamSchedule teamId={PREVIEW_IDS.team} />, { locale });
    expect(await screen.findByText(title)).toBeTruthy();
    expect([...container.querySelectorAll('.gs-result')].map((n) => n.textContent)).toEqual(letters);
  });
});

describe('opções de conteúdo (Builder)', () => {
  it('Placar: esconde estádio e rodada, mostra gols, estatísticas, formação e o botão de calendário', async () => {
    const { container, fetchImpl } = setup(
      <MatchCard
        eventId={PREVIEW_IDS.liveEvent}
        showRound={false}
        showVenue={false}
        showGoals
        showStats
        showFormation
      />,
    );
    expect(await screen.findByText('2 – 1')).toBeTruthy();
    expect(screen.queryByText(/Rodada 12/)).toBeNull();
    expect(screen.getByText('Liga Exemplo')).toBeTruthy();
    expect(screen.queryByText(/Arena Exemplo/)).toBeNull();
    expect(screen.getByText('São Paulo')).toBeTruthy();
    await waitFor(() => expect(container.querySelectorAll('.gs-incidents li')).toHaveLength(3));
    expect(container.querySelectorAll('.gs-incidents [data-side=home]')).toHaveLength(2);
    expect(await screen.findByText('Posse')).toBeTruthy();
    expect(screen.getByText('54%')).toBeTruthy();
    expect(await screen.findByText('4-3-3')).toBeTruthy();
    const paths = vi.mocked(fetchImpl).mock.calls.map(([u]) => new URL(String(u)).pathname);
    expect(paths).toEqual(
      expect.arrayContaining([
        `/v1/events/${PREVIEW_IDS.liveEvent}/timeline`,
        `/v1/events/${PREVIEW_IDS.liveEvent}/stats`,
        `/v1/events/${PREVIEW_IDS.liveEvent}/lineups`,
      ]),
    );
  });

  it('Placar: sem as opções, nenhuma chamada a mais', async () => {
    const { fetchImpl } = setup(<MatchCard eventId={PREVIEW_IDS.liveEvent} />);
    expect(await screen.findByText('2 – 1')).toBeTruthy();
    expect(vi.mocked(fetchImpl).mock.calls).toHaveLength(1);
  });

  it('Placar: calendário só antes do jogo', async () => {
    setup(<MatchCard eventId={PREVIEW_IDS.scheduledEvent} showCalendar />);
    expect(await screen.findByRole('button', { name: 'Adicionar ao calendário' })).toBeTruthy();
  });

  it('Tabela: colunas extras, só as N primeiras, time destacado e o líder embaixo', async () => {
    const f = createPreviewFixtures();
    const top = f.standings.groups[0]!.rows[0]!;
    const { container } = setup(
      <StandingsTable
        competitionId={PREVIEW_IDS.competition}
        limit={3}
        showGoalsFor
        showGoalsAgainst
        showGoalDiff={false}
        showForm
        showPercentage
        highlightTeamId={top.participant.id}
        showDecisive
      />,
    );
    await waitFor(() => expect(container.querySelectorAll('tbody tr')).toHaveLength(3));
    expect(container.querySelectorAll('tbody tr')).toHaveLength(3);
    const head = [...container.querySelectorAll('thead th')].map((th) => th.textContent);
    expect(head).toEqual(expect.arrayContaining(['GP', 'GC', '%', 'Forma']));
    expect(head).not.toContain('SG');
    expect(container.querySelector('tbody tr')!.className).toBe('gs-highlight');
    expect(container.querySelectorAll('tbody tr:first-child .gs-form .gs-result')).toHaveLength(5);
    expect(await screen.findByText('Líder')).toBeTruthy();
  });

  it('O que está em jogo: sem tags e sem grito, com a intensidade do clássico', async () => {
    const { container } = setup(
      <MatchStakes
        eventId={PREVIEW_IDS.scheduledEvent}
        showFanTags={false}
        showCheer={false}
        showDerbyIntensity
      />,
    );
    expect(await screen.findByText(/Com vitória, assume a liderança/)).toBeTruthy();
    expect(screen.queryByText('Na briga pelo título')).toBeNull();
    expect(screen.queryByText('Vamos, Serra!')).toBeNull();
    expect(container.querySelector('[data-gs-intensity="4"]')).toBeTruthy();
  });

  it('Agenda: quantidades, rodada e estádio por jogo, posição e forma no cabeçalho', async () => {
    const { container, fetchImpl } = setup(
      <TeamSchedule teamId={PREVIEW_IDS.team} next={1} recent={2} showRound showVenue showStanding />,
    );
    await waitFor(() => expect(container.querySelectorAll('.gs-fixture')).toHaveLength(3));
    expect(container.textContent).toContain('Rodada 12 · Arena Exemplo');
    await waitFor(() => expect(container.querySelector('.gs-header .gs-form')).toBeTruthy());
    expect(
      vi
        .mocked(fetchImpl)
        .mock.calls.some(([u]) => String(u).includes(`/v1/teams/${PREVIEW_IDS.team}/overview`)),
    ).toBe(true);
  });

  it('Confronto: sem a barra e com o campeonato de cada jogo', async () => {
    const { container } = setup(
      <HeadToHead eventId={PREVIEW_IDS.scheduledEvent} showBar={false} showMeetingCompetition />,
    );
    await waitFor(() => expect(container.querySelector('[data-gs-meta=competition]')).toBeTruthy());
    expect(container.querySelector('.gs-bar')).toBeNull();
  });
});
