import type { EventTimeline } from '@galaxie/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { timelineKey } from '@/lib/galaxie/live';
import { I18nProvider } from '@/lib/i18n/client';
import { clientDictionary } from '@/lib/i18n/dictionary';

import { LiveScore, LiveStatusBadge, liveState } from './live-scoreboard';
import { subscribeStream } from './use-live-refresh';

const EVENT = '0199a5c0-0000-7000-8000-0000000000e2';
const server = { status: 'scheduled' as const, clock: null, score: { home: null, away: null } };

const timeline = (over: Partial<EventTimeline>): EventTimeline =>
  ({
    event_id: EVENT,
    status: 'live',
    live: true,
    clock: { period: 'second_half', minute: 67, extra_minute: null, display: "67'" },
    score: { home: 2, away: 1 },
    incidents: [],
    generated_at: '2026-12-15T18:00:00Z',
    ...over,
  }) as unknown as EventTimeline;

function render(client: QueryClient, node: React.ReactNode) {
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <I18nProvider locale="pt-BR" messages={clientDictionary('pt-BR')}>
        {node}
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe('liveState (#2146)', () => {
  it('sem linha do tempo, fica o estado do servidor', () => {
    expect(liveState(server, undefined)).toBe(server);
  });

  it('com linha do tempo, placar, estado e minuto vêm dela; placar nulo nela cai no do servidor', () => {
    const s = liveState(
      { status: 'live', clock: null, score: { home: 1, away: 0 } },
      timeline({ score: { home: null, away: 1 } }),
    );
    expect(s).toEqual({
      status: 'live',
      clock: { minute: 67, extra: null, period: 'second_half' },
      score: { home: 1, away: 1 },
    });
  });
});

describe('luta encerrada (#2146)', () => {
  it('o selo mantém o resultado da luta e diz encerrado, não aguardando resultado', () => {
    const client = new QueryClient();
    const fightServer = {
      status: 'finished' as const,
      clock: null,
      score: { home: null, away: null },
      fight: { result: { method: 'ko' } },
    };
    const initial = timeline({
      status: 'finished',
      live: false,
      clock: null,
      score: { home: null, away: null },
    });
    expect(liveState(fightServer, initial).fight).toEqual({ result: { method: 'ko' } });
    const html = render(
      client,
      <LiveStatusBadge eventId={EVENT} initial={initial} content="pt-BR" server={fightServer} />,
    );
    expect(html).toContain(clientDictionary('pt-BR').sport.status.finished);
    expect(html).not.toContain(clientDictionary('pt-BR').sport.awaitingResult);
  });
});

describe('LiveScore e LiveStatusBadge (#2146)', () => {
  it('antes do apito, sem linha do tempo, mostra o horário do servidor', () => {
    const html = render(
      new QueryClient(),
      <LiveScore eventId={EVENT} initial={null} content="pt-BR" server={server}>
        <span>16:00</span>
      </LiveScore>,
    );
    expect(html).toBe('<span>16:00</span>');
  });

  it('o topo segue a consulta da linha do tempo: o SSE muda o placar, o topo muda junto', () => {
    const client = new QueryClient();
    const initial = timeline({ score: { home: 0, away: 0 } });
    // o SSE da linha do tempo já trouxe o 2 a 1 para o cache que as duas leem
    client.setQueryData(timelineKey(EVENT, 'pt-BR'), timeline({}));
    const html = render(
      client,
      <>
        <LiveScore eventId={EVENT} initial={initial} content="pt-BR" server={server}>
          <span>16:00</span>
        </LiveScore>
        <LiveStatusBadge eventId={EVENT} initial={initial} content="pt-BR" server={server} />
      </>,
    );
    expect(html).not.toContain('16:00');
    expect(html).toMatch(/>2<span[^>]*>–<\/span>1</);
    expect(html).toContain('67&#x27;');
  });
});

describe('subscribeStream (#2146)', () => {
  const instances: { url: string; closed: boolean }[] = [];
  class FakeEventSource {
    static OPEN = 1;
    readyState = 0;
    onopen: (() => void) | null = null;
    onerror: (() => void) | null = null;
    record: { url: string; closed: boolean };
    constructor(url: string) {
      this.record = { url, closed: false };
      instances.push(this.record);
    }
    addEventListener() {}
    close() {
      this.record.closed = true;
    }
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    instances.length = 0;
  });

  it('placar do topo e linha do tempo dividem uma conexão, que fecha quando os dois saem', () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    const listener = { change: () => {}, open: () => {} };
    const offTop = subscribeStream(EVENT, listener);
    const offTimeline = subscribeStream(EVENT, { ...listener });
    expect(instances).toHaveLength(1);
    expect(instances[0]!.url).toContain(`events=${EVENT}`);
    offTop();
    expect(instances[0]!.closed).toBe(false);
    offTimeline();
    expect(instances[0]!.closed).toBe(true);
    // depois de fechada, uma assinatura nova abre outra conexão
    subscribeStream(EVENT, listener)();
    expect(instances).toHaveLength(2);
  });
});
