import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_THEMES,
  chatFeedStep,
  replaceChatPolls,
  chatRetryMs,
  chatSponsorColor,
  currentChatPoll,
  fillText,
  isStaleChatPoll,
  maxReactionTotals,
  mergeChatMessages,
  mergeChatPolls,
  mergeGameMessages,
  parseSse,
  safeImageUrl,
  textsFor,
  type GsChatFeed,
  type GsChatGameMessage,
  type GsChatPoll,
  type GsChatRoom,
  type GsChatSponsor,
} from './core/model.js';
import { GalaxieWidgetProvider } from './core/react.js';
import { LiveChat, STREAM_HIDDEN_CLOSE_MS, chatJoinUrl } from './widgets/live-chat.js';

afterEach(() => {
  cleanup();
  try {
    localStorage.clear();
  } catch {
    // sem armazenamento no ambiente
  }
});

const T = textsFor('pt-BR').liveChat;
const FIXTURE = '0190f000-0000-7000-8000-00000000f001';
const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const TOKEN = `gft_${b64({ v: 1, t: 'site', p: 'p1', exp: Math.floor(Date.now() / 1000) + 900 })}.sig`;

const msg = (id: string, body: string, at: string, nickname = 'Tricolor_77') => ({
  id,
  body,
  author: { profile_id: `p-${id}`, nickname, avatar_url: null },
  created_at: at,
});

const room = (patch: Partial<GsChatRoom> = {}): GsChatRoom => ({
  room_id: 'r1',
  fixture_id: FIXTURE,
  state: 'open',
  opens_at: '2026-11-18T18:00:00Z',
  closes_at: '2026-11-18T21:30:00Z',
  settings: { slow_mode_seconds: 0, strictness: 'standard', max_chars: 280 },
  messages: [msg('00000000-0000-7000-8000-000000000001', 'Vamos, time!', '2026-11-18T19:00:00Z')],
  pinned: null,
  reactions: { fire: 3 },
  game_messages: [],
  ...patch,
});

/** Enquete da sala como o stream manda (my_option_id sempre null). */
const poll = (patch: Partial<GsChatPoll> = {}): GsChatPoll => ({
  id: '0190f000-0000-7000-8000-0000000000f1',
  kind: 'free',
  question: 'Quem marca primeiro?',
  open: true,
  closes_at: null,
  total_votes: 3,
  my_option_id: null,
  options: [
    { id: 'o1', label: 'São Paulo', person: null, team: null, votes: 2, share: 2 / 3 },
    { id: 'o2', label: 'Palmeiras', person: null, team: null, votes: 1, share: 1 / 3 },
  ],
  created_at: '2026-11-18T19:00:00Z',
  ...patch,
});

/** SSE de mentira: devolve os blocos e fecha (o widget reconecta depois de 1 s; o teste acaba antes). */
const sse = (text: string) =>
  new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(text));
        c.close();
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  );

function api(
  opts: {
    band?: '18plus' | '13_17';
    stream?: string;
    room?: GsChatRoom;
    guidelines?: boolean;
    feed?: () => GsChatFeed;
    /** Patrocínio para quem não entrou e para o torcedor (#985). */
    sponsor?: { anon: GsChatSponsor | null; fan: GsChatSponsor | null };
    /** Recusa do voto (409 com o código em errors[path=refusal]). */
    refusal?: string;
    /** Voto que o GET da enquete devolve (quem já votou). */
    mine?: string;
  } = {},
) {
  const calls: { url: string; init?: RequestInit | undefined }[] = [];
  // sem o aceite das Diretrizes (#957), a primeira mensagem volta 409 até o aceite
  let accepted = !opts.guidelines;
  const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const u = String(url);
    calls.push({ url: u, init });
    if (u.endsWith('/v1/fans/me'))
      return new Response(
        JSON.stringify({
          data: {
            profile_id: 'p1',
            nickname: 'Eu',
            avatar_url: null,
            age_band: opts.band ?? '18plus',
            country: 'BR',
            locale: 'pt-BR',
            capabilities: opts.band === '13_17' ? ['read', 'predict'] : ['read', 'predict', 'write'],
          },
        }),
        { status: 200 },
      );
    if (u.includes('/stream')) return sse(opts.stream ?? '');
    if (u.includes('/feed?') && opts.feed)
      return new Response(JSON.stringify({ data: opts.feed() }), { status: 200 });
    if (u.endsWith('/v1/chat/guidelines'))
      return new Response(
        JSON.stringify({
          data: {
            version: 1,
            accepted_version: null,
            title: 'Como funciona o chat',
            intro: 'O chat é para torcer junto.',
            not_allowed_title: 'Aqui não pode:',
            not_allowed: ['ofender', 'ameaçar'],
            who_writes: 'Só maiores de 18 anos escrevem.',
            consequences: 'Você sempre vê o motivo.',
            report: 'Viu algo errado? Denuncie.',
            accept: 'Li e aceito',
          },
        }),
        { status: 200 },
      );
    if (u.endsWith('/v1/chat/guidelines/accept') && init?.method === 'POST') {
      accepted = true;
      return new Response(null, { status: 204 });
    }
    if (u.endsWith('/messages') && init?.method === 'POST' && !accepted)
      return new Response(
        JSON.stringify({ detail: 'Aceite as regras.', errors: [{ path: 'refusal', message: 'guidelines' }] }),
        { status: 409 },
      );
    if (u.endsWith('/messages') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { body: string };
      return new Response(
        JSON.stringify({
          data: {
            ...msg('00000000-0000-7000-8000-0000000000aa', body.body, '2026-11-18T19:05:00Z', 'Eu'),
            status: 'held',
          },
        }),
        { status: 201 },
      );
    }
    if (u.endsWith('/v1/moderation/reports') && init?.method === 'POST')
      return new Response(JSON.stringify({ data: { case_id: 'c1', hidden: false, duplicate: false } }), {
        status: 201,
      });
    if (/\/sponsor\/me(\?|$)/.test(u))
      return new Response(JSON.stringify({ data: opts.sponsor?.fan ?? null }), { status: 200 });
    if (/\/sponsor(\?|$)/.test(u))
      return new Response(JSON.stringify({ data: opts.sponsor?.anon ?? null }), { status: 200 });
    if (u.endsWith('/reactions'))
      return new Response(JSON.stringify({ data: { accepted: true } }), { status: 202 });
    if (u.endsWith('/votes') && init?.method === 'POST' && opts.refusal)
      return new Response(
        JSON.stringify({ detail: 'recusa', errors: [{ path: 'refusal', message: opts.refusal }] }),
        { status: 409 },
      );
    if (u.endsWith('/votes') && init?.method === 'POST') {
      const { option_id } = JSON.parse(String(init.body)) as { option_id: string };
      const voted = poll({ total_votes: 4, my_option_id: option_id });
      voted.options = voted.options.map((o) =>
        o.id === option_id
          ? { ...o, votes: o.votes + 1, share: (o.votes + 1) / 4 }
          : { ...o, share: o.votes / 4 },
      );
      return new Response(JSON.stringify({ data: voted }), { status: 201 });
    }
    if (u.includes('/v1/polls/'))
      return new Response(JSON.stringify({ data: poll({ my_option_id: opts.mine ?? null }) }), {
        status: 200,
      });
    if (u.includes(`/v1/chat/rooms/${FIXTURE}`))
      return new Response(JSON.stringify({ data: opts.room ?? room() }), { status: 200 });
    return new Response('{}', { status: 404 });
  });
  return { fetchImpl, calls };
}

function setup(
  fetchImpl: typeof fetch,
  props: {
    readOnly?: boolean;
    token?: string | null;
    showSponsor?: boolean;
    showPolls?: boolean;
    tv?: boolean;
    joinUrl?: string;
  } = {},
) {
  render(
    <GalaxieWidgetProvider
      baseUrl="https://api.exemplo.test"
      publishableKey="gs_pk_test_site"
      theme={DEFAULT_THEMES.light}
      locale="pt-BR"
      fetch={fetchImpl}
      fanToken={props.token === undefined ? TOKEN : props.token}
    >
      <LiveChat
        eventId={FIXTURE}
        readOnly={props.readOnly}
        showSponsor={props.showSponsor}
        showPolls={props.showPolls}
        tv={props.tv}
        joinUrl={props.joinUrl}
      />
    </GalaxieWidgetProvider>,
  );
}

describe('chat ao vivo: utilitários', () => {
  it('lê o SSE em pedaços, com o resto incompleto para o próximo', () => {
    const a = parseSse('event: chat.batch\nid: 1-1\ndata: {"messages":[]}\n\nevent: chat.st');
    expect(a.events).toEqual([{ event: 'chat.batch', data: '{"messages":[]}', id: '1-1' }]);
    const b = parseSse(`${a.rest}ate\ndata: {"state":"frozen"}\n\n: comentário\n\n`);
    expect(b.events).toEqual([{ event: 'chat.state', data: '{"state":"frozen"}', id: null }]);
    expect(b.rest).toBe('');
  });

  it('junta mensagens sem repetir e guarda as últimas', () => {
    const a = [{ id: '1' }, { id: '2' }];
    expect(mergeChatMessages(a, [{ id: '2' }, { id: '3' }]).map((m) => m.id)).toEqual(['1', '2', '3']);
    expect(mergeChatMessages(a, [{ id: '3' }], 2).map((m) => m.id)).toEqual(['2', '3']);
  });

  it('gol anulado troca a mensagem pelo id; reações ficam com o maior total', () => {
    const goal = { id: 'g', created_at: '2026-11-18T19:10:00Z', cancelled: false } as GsChatGameMessage;
    const merged = mergeGameMessages([goal], [{ ...goal, cancelled: true }]);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.cancelled).toBe(true);
    expect(maxReactionTotals({ fire: 5, clap: 2 }, { fire: 4, clap: 3 })).toEqual({ fire: 5, clap: 3 });
  });
});

const sponsorOf = (name: string, patch: Partial<GsChatSponsor> = {}): GsChatSponsor => ({
  scope: 'room',
  sponsor: {
    id: '0190f000-0000-7000-8000-0000000000e1',
    name,
    link_url: 'https://marca.exemplo.test',
    logo_light_url: null,
    logo_dark_url: null,
  },
  pinned_text: null,
  brand_color: null,
  ...patch,
});

describe('chat ao vivo: patrocínio da sala (#985)', () => {
  it('sem login: pede o patrocínio da sala e mostra a faixa com link patrocinado', async () => {
    const { fetchImpl, calls } = api({ sponsor: { anon: sponsorOf('Loja'), fan: null } });
    setup(fetchImpl, { token: null });
    const link = await screen.findByRole('link', { name: 'Loja' });
    expect(link.getAttribute('rel')).toContain('sponsored');
    expect(link.getAttribute('href')).toBe('https://marca.exemplo.test/');
    expect(screen.getByText(T.sponsoredBy)).toBeTruthy();
    expect(calls.some((c) => c.url.includes('/sponsor/me'))).toBe(false);
  });

  it('com login: usa o patrocínio do torcedor, com mensagem fixada e cor da marca', async () => {
    const { fetchImpl, calls } = api({
      sponsor: {
        anon: null,
        fan: sponsorOf('Cerveja', { pinned_text: 'Brinde com moderação', brand_color: '#aa0011' }),
      },
    });
    setup(fetchImpl);
    expect(await screen.findByRole('link', { name: 'Cerveja' })).toBeTruthy();
    const msg = screen.getByText('Brinde com moderação');
    expect(screen.getByText(T.sponsorMessage)).toBeTruthy();
    const box = msg.closest('.gs-chat-sponsor-msg') as HTMLElement;
    expect(box.style.getPropertyValue('--gs-chat-brand')).toBe('#aa0011');
    const me = calls.find((c) => c.url.includes('/sponsor/me'));
    expect(new Headers(me?.init?.headers).get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(calls.some((c) => /\/sponsor(\?|$)/.test(c.url))).toBe(false);
  });

  it('cor fora do formato e link que não é http não passam; showSponsor={false} não pede nada', async () => {
    expect(chatSponsorColor('red; background:url(x)')).toBeNull();
    expect(chatSponsorColor('#A1b2C3')).toBe('#A1b2C3');
    const { fetchImpl } = api({
      sponsor: {
        anon: sponsorOf('Marca', {
          sponsor: { ...sponsorOf('Marca').sponsor, link_url: 'javascript:alert(1)' },
        }),
        fan: null,
      },
    });
    setup(fetchImpl, { token: null });
    expect(await screen.findByText('Marca')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Marca' })).toBeNull();
    cleanup();
    const second = api({ sponsor: { anon: sponsorOf('Outra'), fan: null } });
    setup(second.fetchImpl, { token: null, showSponsor: false });
    await screen.findByRole('log');
    expect(second.calls.some((c) => c.url.includes('/sponsor'))).toBe(false);
    expect(screen.queryByText('Outra')).toBeNull();
  });
});

describe('chat ao vivo: enquete (#984)', () => {
  it('leitura mais velha não volta a tela; a abertura troca a lista; a aberta vem primeiro', () => {
    const a = poll({ total_votes: 10 });
    expect(isStaleChatPoll(a, poll({ total_votes: 9 }))).toBe(true);
    expect(isStaleChatPoll(poll({ open: false }), poll({ open: true, total_votes: 50 }))).toBe(true);
    expect(mergeChatPolls([a], [poll({ total_votes: 9 })])[0]!.total_votes).toBe(10);
    expect(mergeChatPolls([a], [poll({ total_votes: 11 })])[0]!.total_votes).toBe(11);
    const old = poll({ id: 'x', open: false, created_at: '2026-11-18T18:00:00Z' });
    expect(mergeChatPolls([a], [old], true).map((p) => p.id)).toEqual(['x']);
    const closedNewer = poll({ id: 'y', open: false, created_at: '2026-11-18T20:00:00Z' });
    expect(currentChatPoll(mergeChatPolls([], [a, closedNewer]))!.id).toBe(a.id);
    expect(currentChatPoll([])).toBeNull();
  });

  it('13_17 vota na enquete da sala e vê o resultado com o próprio voto', async () => {
    const stream = `event: chat.polls\ndata: ${JSON.stringify({ polls: [poll()], snapshot: true })}\n\n`;
    const { fetchImpl, calls } = api({ band: '13_17', stream });
    setup(fetchImpl);
    const option = await screen.findByRole('button', {
      name: fillText(T.poll.voteFor, { option: 'Palmeiras' }),
    });
    await act(async () => {
      fireEvent.click(option);
    });
    const post = calls.find((c) => c.url.endsWith('/votes'));
    expect(JSON.parse(String(post?.init?.body))).toEqual({ option_id: 'o2' });
    expect(new Headers(post?.init?.headers).get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(await screen.findByText(`Palmeiras · ${T.poll.yourVote}`)).toBeTruthy();
    expect(screen.getByText(fillText(T.poll.votes, { n: '4' }))).toBeTruthy();
  });

  it('sem login: vê o resultado e o convite para entrar, sem botão de votar', async () => {
    const stream = `event: chat.polls\ndata: ${JSON.stringify({ polls: [poll()], snapshot: true })}\n\n`;
    const { fetchImpl } = api({ stream });
    setup(fetchImpl, { token: null });
    expect(await screen.findByText('Quem marca primeiro?')).toBeTruthy();
    expect(screen.getByText(fillText(T.poll.result, { option: 'São Paulo', share: '67%' }))).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: fillText(T.poll.voteFor, { option: 'São Paulo' }) }),
    ).toBeNull();
  });
});

describe('chat ao vivo: destaque do anfitrião (#968)', () => {
  const highlight = (id: string, body: string, minute: number | null = 63) => ({
    id,
    body,
    host_label: 'Clube X',
    minute,
    created_at: '2026-06-14T20:03:12.000Z',
  });

  it('o mais novo fica no topo, com o selo, o nome da marca e o minuto do jogo', async () => {
    const stream = `event: chat.highlights\ndata: ${JSON.stringify({ highlights: [highlight('h2', 'Gol! Quem foi o melhor?'), highlight('h1', 'Bem-vindos')], snapshot: true })}\n\n`;
    const { fetchImpl } = api({ stream });
    setup(fetchImpl, { token: null });
    expect(await screen.findByText('Gol! Quem foi o melhor?')).toBeTruthy();
    expect(screen.getByText(`${T.host} · Clube X · 63'`)).toBeTruthy();
    expect(screen.queryByText('Bem-vindos')).toBeNull();
  });
});

describe('chat ao vivo: enquete, recusas e voto anterior (#984)', () => {
  const opened = `event: chat.polls\ndata: ${JSON.stringify({ polls: [poll()], snapshot: true })}\n\n`;
  const clickVote = async (option: string) => {
    const btn = await screen.findByRole('button', { name: fillText(T.poll.voteFor, { option }) });
    await act(async () => {
      fireEvent.click(btn);
    });
  };

  it('quem já votou em outra aba entra direto no resultado com o próprio voto', async () => {
    const { fetchImpl } = api({ stream: opened, mine: 'o1' });
    setup(fetchImpl);
    expect(await screen.findByText(`São Paulo · ${T.poll.yourVote}`)).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: fillText(T.poll.voteFor, { option: 'São Paulo' }) }),
    ).toBeNull();
  });

  it('already_voted: avisa e busca o voto, saindo dos botões', async () => {
    const { fetchImpl, calls } = api({ stream: opened, refusal: 'already_voted' });
    // o primeiro GET (entrada) ainda não acha voto; depois da recusa, acha
    let gets = 0;
    const wrapped = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).includes('/v1/polls/') && !String(url).endsWith('/votes')) {
        gets += 1;
        if (gets > 1)
          return new Response(JSON.stringify({ data: poll({ my_option_id: 'o2' }) }), { status: 200 });
      }
      return fetchImpl(url, init);
    });
    setup(wrapped);
    await clickVote('Palmeiras');
    expect(await screen.findByText(`Palmeiras · ${T.poll.yourVote}`)).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe(T.poll.alreadyVoted);
    expect(calls.some((c) => c.url.endsWith('/votes'))).toBe(true);
  });

  it('closed: fecha a enquete na tela e mostra o texto no idioma do widget', async () => {
    const { fetchImpl } = api({ stream: opened, refusal: 'closed' });
    setup(fetchImpl);
    await clickVote('Palmeiras');
    expect(await screen.findByText(T.poll.closedNow)).toBeTruthy();
    expect(screen.getByText(`${T.poll.label} · ${T.poll.closed}`)).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: fillText(T.poll.voteFor, { option: 'Palmeiras' }) }),
    ).toBeNull();
  });

  it('prazo vencido fecha os botões mesmo sem aviso do stream', async () => {
    const past = `event: chat.polls\ndata: ${JSON.stringify({
      polls: [poll({ closes_at: '2020-01-01T00:00:00Z' })],
      snapshot: true,
    })}\n\n`;
    const { fetchImpl } = api({ stream: past });
    setup(fetchImpl);
    expect(await screen.findByText(`${T.poll.label} · ${T.poll.closed}`)).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: fillText(T.poll.voteFor, { option: 'Palmeiras' }) }),
    ).toBeNull();
  });

  it('showPolls={false} não mostra a enquete', async () => {
    const { fetchImpl } = api({ stream: opened });
    setup(fetchImpl, { showPolls: false });
    await screen.findByRole('log');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(screen.queryByText('Quem marca primeiro?')).toBeNull();
  });
});

describe('chat ao vivo: casos de borda', () => {
  it('\\r\\n partido entre dois pedaços não vira linha em branco falsa', () => {
    const a = parseSse('event: chat.state\r');
    expect(a.events).toEqual([]);
    const b = parseSse(`${a.rest}\ndata: {"state":"open"}\r\n\r\n`);
    expect(b.events).toEqual([{ event: 'chat.state', data: '{"state":"open"}', id: null }]);
  });

  it('ordena pelo horário antes de cortar (sem buraco no meio)', () => {
    const at = (m: number) => `2026-11-18T19:${String(m).padStart(2, '0')}:00Z`;
    const cur = [{ id: 'c', created_at: at(30) }];
    const merged = mergeChatMessages(
      cur,
      [
        { id: 'a', created_at: at(10) },
        { id: 'b', created_at: at(20) },
      ],
      2,
    );
    expect(merged.map((m) => m.id)).toEqual(['b', 'c']);
  });

  it('reconecta respeitando o Retry-After, com acréscimo aleatório e teto', () => {
    expect(chatRetryMs(1, '5', () => 0)).toBe(5_000);
    expect(chatRetryMs(1, null, () => 0)).toBe(1_000);
    expect(chatRetryMs(3, null, () => 0.5)).toBe(6_000);
    expect(chatRetryMs(20, null, () => 0)).toBe(30_000);
  });

  it('avatar só por https', () => {
    expect(safeImageUrl('https://cdn.exemplo.test/a.png')).toBe('https://cdn.exemplo.test/a.png');
    expect(safeImageUrl('http://cdn.exemplo.test/a.png')).toBeNull();
    expect(safeImageUrl('javascript:alert(1)')).toBeNull();
    expect(safeImageUrl(null)).toBeNull();
  });
});

describe('chat ao vivo: widget', () => {
  it('mostra a sala, junta o lote do stream e o jogo dentro do chat', async () => {
    const goal = {
      id: '00000000-0000-7000-8000-0000000000g1',
      kind: 'goal',
      minute: 23,
      extra: null,
      team: null,
      player: 'Calleri',
      score: { home: 1, away: 0 },
      cancelled: false,
      text: { 'pt-BR': 'Gol do São Paulo!', es: '¡Gol!', en: 'Goal!' },
      created_at: '2026-11-18T19:02:00Z',
      updated_at: '2026-11-18T19:02:00Z',
    };
    const stream =
      `event: chat.game\ndata: ${JSON.stringify({ messages: [goal], snapshot: true })}\n\n` +
      `event: chat.batch\nid: 1-2\ndata: ${JSON.stringify({
        batch_id: 2,
        messages: [msg('00000000-0000-7000-8000-000000000002', 'Que golaço', '2026-11-18T19:03:00Z')],
      })}\n\n`;
    const { fetchImpl } = api({ stream });
    setup(fetchImpl);
    expect(await screen.findByText('Vamos, time!')).toBeTruthy();
    expect(await screen.findByText('Que golaço')).toBeTruthy();
    expect(await screen.findByText('Gol do São Paulo!')).toBeTruthy();
    // a chave publicável vai no header do stream, nunca na URL
    const streamCall = fetchImpl.mock.calls.find(([u]) => String(u).includes('/stream'));
    expect(String(streamCall?.[0])).not.toContain('gs_pk');
    expect(new Headers(streamCall?.[1]?.headers).get('x-galaxie-publishable-key')).toBe('gs_pk_test_site');
  });

  it('modo multidão (#979): lote com seleção avisa que mostra uma seleção', async () => {
    const stream = `event: chat.batch\nid: 1-2\ndata: ${JSON.stringify({
      batch_id: 2,
      crowd: true,
      messages: [msg('00000000-0000-7000-8000-000000000002', 'Que jogo', '2026-11-18T19:03:00Z')],
    })}\n\n`;
    const { fetchImpl } = api({ stream });
    setup(fetchImpl);
    expect(await screen.findByText('Que jogo')).toBeTruthy();
    expect(screen.getByText(T.crowd).getAttribute('role')).toBe('status');
  });

  it('modo multidão (#979): o aviso sai com o chat.reset', async () => {
    const stream =
      `event: chat.batch\nid: 1-2\ndata: ${JSON.stringify({
        batch_id: 2,
        crowd: true,
        omitted: 40,
        messages: [msg('00000000-0000-7000-8000-000000000002', 'Que jogo', '2026-11-18T19:03:00Z')],
      })}\n\n` + `event: chat.reset\ndata: {}\n\n`;
    const { fetchImpl } = api({ stream });
    setup(fetchImpl);
    expect(await screen.findByText('Que jogo')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(T.crowd)).toBeNull());
  });

  it('18plus escreve; a mensagem retida fica só para o autor, marcada', async () => {
    const { fetchImpl, calls } = api();
    setup(fetchImpl);
    const box = await screen.findByLabelText(T.placeholder);
    fireEvent.change(box, { target: { value: 'Bora!' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: T.send }));
    });
    const post = calls.find((c) => c.url.endsWith('/messages'));
    expect(new Headers(post?.init?.headers).get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(await screen.findByText('Bora!')).toBeTruthy();
    expect(screen.getByText(new RegExp(T.onlyYou))).toBeTruthy();
  });

  it('Diretrizes (#957): a primeira mensagem mostra as regras; depois do aceite, envia', async () => {
    const { fetchImpl, calls } = api({ guidelines: true });
    setup(fetchImpl);
    const box = await screen.findByLabelText(T.placeholder);
    fireEvent.change(box, { target: { value: 'Bora!' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: T.send }));
    });
    expect(await screen.findByText('Como funciona o chat')).toBeTruthy();
    expect(screen.getByText('ameaçar')).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Li e aceito' }));
    });
    const accept = calls.find((c) => c.url.endsWith('/v1/chat/guidelines/accept'));
    expect(JSON.parse(String(accept?.init?.body))).toEqual({ version: 1 });
    expect(screen.queryByText('Como funciona o chat')).toBeNull();
    // o rascunho ficou: o torcedor manda de novo
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: T.send }));
    });
    expect(await screen.findByText('Bora!')).toBeTruthy();
  });

  it('denuncia a mensagem de outro torcedor com o motivo (#971)', async () => {
    const { fetchImpl, calls } = api();
    setup(fetchImpl);
    const button = await screen.findByRole('button', { name: /Denunciar a mensagem de Tricolor_77/ });
    fireEvent.click(button);
    fireEvent.change(screen.getByLabelText(T.reportReason), { target: { value: 'threat' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: T.reportSend }));
    });
    const report = calls.find((c) => c.url.endsWith('/v1/moderation/reports'));
    expect(JSON.parse(String(report?.init?.body))).toMatchObject({
      targetType: 'message',
      module: 'chat',
      reason: 'threat',
    });
    expect(await screen.findByText(T.reportSent)).toBeTruthy();
  });

  it('13_17 lê e reage, mas não tem campo de escrever', async () => {
    const { fetchImpl, calls } = api({ band: '13_17' });
    setup(fetchImpl);
    expect(await screen.findByText('Vamos, time!')).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: new RegExp(`^${T.reactions.fire}, `) })).toHaveProperty(
        'disabled',
        false,
      ),
    );
    expect(screen.queryByLabelText(T.placeholder)).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${T.reactions.fire}, `) }));
    });
    expect(calls.some((c) => c.url.endsWith('/reactions'))).toBe(true);
  });

  it('sala congelada avisa e não abre o campo; sem login, só leitura', async () => {
    const { fetchImpl } = api({ room: room({ state: 'frozen' }) });
    setup(fetchImpl, { token: null });
    expect(await screen.findByText(T.states.frozen)).toBeTruthy();
    expect(screen.queryByLabelText(T.placeholder)).toBeNull();
    expect(screen.getByRole('button', { name: new RegExp(`^${T.reactions.fire}, `) })).toHaveProperty(
      'disabled',
      true,
    );
  });

  it('o torcedor esconde o chat, e a escolha fica', async () => {
    const { fetchImpl } = api();
    setup(fetchImpl);
    await screen.findByText('Vamos, time!');
    fireEvent.click(screen.getByRole('button', { name: T.hide }));
    expect(screen.getByText(T.hidden)).toBeTruthy();
    expect(screen.queryByText('Vamos, time!')).toBeNull();
    cleanup();
    setup(api().fetchImpl);
    expect(await screen.findByText(T.hidden)).toBeTruthy();
  });
});

describe('chat ao vivo: feed cacheável (#978)', () => {
  const b = (id: string, ...messages: ReturnType<typeof msg>[]) => ({ id, messages });
  const m2 = msg('00000000-0000-7000-8000-000000000002', 'pelo cache', '2026-11-18T19:01:00Z');

  it('chatFeedStep: aplica só o que é novo, pede releitura com buraco ou época nova', () => {
    const first = chatFeedStep(null, [b('9-3'), b('9-2')]);
    expect(first.apply.map((x) => x.id)).toEqual(['9-2', '9-3']);
    expect(first.last).toEqual({ epoch: '9', id: 3 });
    expect(chatFeedStep(first.last, [b('9-2'), b('9-3')])).toMatchObject({ apply: [], reread: false });
    expect(chatFeedStep(first.last, [b('9-3'), b('9-4')])).toMatchObject({
      apply: [{ id: '9-4' }],
      reread: false,
      last: { epoch: '9', id: 4 },
    });
    // ficou para trás mais que a janela do feed
    expect(chatFeedStep(first.last, [b('9-6'), b('9-7')])).toMatchObject({ reread: true, last: { id: 7 } });
    // numeração recomeçou
    expect(chatFeedStep(first.last, [b('12-1')])).toMatchObject({
      reread: true,
      last: { epoch: '12', id: 1 },
    });
    // cópia mais velha do cache (outra região): não volta o cursor
    expect(chatFeedStep(first.last, [b('9-2')])).toMatchObject({ apply: [], last: { epoch: '9', id: 3 } });
    expect(chatFeedStep(first.last, [])).toMatchObject({ apply: [], last: first.last });
  });

  it('sem login, lê pelo feed (com a chave publicável) e não abre o stream', async () => {
    const feed = (): GsChatFeed => ({
      fixture_id: FIXTURE,
      state: 'open',
      batches: [b('5-1', m2)],
      reactions: { fire: 7 },
      game_messages: [],
    });
    const { fetchImpl, calls } = api({
      room: room({ feed_url: `/v1/chat/rooms/${FIXTURE}/feed?tenant=t1` }),
      feed,
    });
    setup(fetchImpl as unknown as typeof fetch, { token: null });
    await screen.findByText('pelo cache');
    const feedCall = calls.find((c) => c.url.includes('/feed?tenant=t1'))!;
    expect(feedCall.url).toBe(`https://api.exemplo.test/v1/chat/rooms/${FIXTURE}/feed?tenant=t1`);
    expect((feedCall.init?.headers as Record<string, string>)['x-galaxie-publishable-key']).toBe(
      'gs_pk_test_site',
    );
    expect(calls.some((c) => c.url.includes('/stream'))).toBe(false);
  });

  it('o feed traz as enquetes da sala e tira da tela a mensagem que a moderação tirou do ar', async () => {
    let reads = 0;
    const feed = (): GsChatFeed => {
      reads += 1;
      return reads === 1
        ? {
            fixture_id: FIXTURE,
            state: 'open',
            batches: [b('5-1', m2)],
            removed: [],
            polls: [poll()],
            reactions: {},
            game_messages: [],
          }
        : {
            fixture_id: FIXTURE,
            state: 'open',
            batches: [b('5-1')],
            removed: [m2.id],
            polls: [poll({ open: false, total_votes: 4 })],
            reactions: {},
            game_messages: [],
          };
    };
    const { fetchImpl } = api({ room: room({ feed_url: `/v1/chat/rooms/${FIXTURE}/feed?tenant=t1` }), feed });
    setup(fetchImpl as unknown as typeof fetch, { token: null });
    await screen.findByText('pelo cache');
    expect(await screen.findByText('Quem marca primeiro?')).toBeTruthy();
    // a próxima leitura (2 s): a mensagem sai e a enquete troca pela cópia nova
    await waitFor(() => expect(screen.queryByText('pelo cache')).toBeNull(), { timeout: 4_000 });
    expect(reads).toBeGreaterThan(1);
    expect(screen.getByText('Quem marca primeiro?')).toBeTruthy();
  });

  it('replaceChatPolls: a lista troca, mas a cópia mais nova de cada enquete fica', () => {
    const newer = poll({ total_votes: 9 });
    const gone = poll({ id: '0190f000-0000-7000-8000-0000000000f2' });
    expect(replaceChatPolls([newer, gone], [poll({ total_votes: 3 })])).toEqual([newer]);
    expect(replaceChatPolls([gone], [])).toEqual([]);
  });

  it('com a sessão do torcedor, fica no stream mesmo com o feed na sala', async () => {
    const { fetchImpl, calls } = api({
      room: room({ feed_url: `/v1/chat/rooms/${FIXTURE}/feed?tenant=t1` }),
      feed: () => ({ fixture_id: FIXTURE, state: 'open', batches: [], reactions: {}, game_messages: [] }),
      stream: 'event: chat.batch\nid: 5-1\ndata: {"batch_id":1,"messages":[]}\n\n',
    });
    setup(fetchImpl as unknown as typeof fetch);
    await waitFor(() => expect(calls.some((c) => c.url.includes('/stream'))).toBe(true));
    expect(calls.some((c) => c.url.includes('/feed?'))).toBe(false);
  });

  it('o torcedor que entra passa para o stream emendando do último lote do feed', async () => {
    const { fetchImpl, calls } = api({
      room: room({ feed_url: `/v1/chat/rooms/${FIXTURE}/feed?tenant=t1` }),
      feed: () => ({
        fixture_id: FIXTURE,
        state: 'open',
        batches: [b('5-1', m2)],
        reactions: {},
        game_messages: [],
      }),
    });
    const tree = (token: string | null) => (
      <GalaxieWidgetProvider
        baseUrl="https://api.exemplo.test"
        publishableKey="gs_pk_test_site"
        theme={DEFAULT_THEMES.light}
        locale="pt-BR"
        fetch={fetchImpl as unknown as typeof fetch}
        fanToken={token}
      >
        <LiveChat eventId={FIXTURE} />
      </GalaxieWidgetProvider>
    );
    const { rerender } = render(tree(null));
    await screen.findByText('pelo cache');
    rerender(tree(TOKEN));
    await waitFor(() => expect(calls.some((c) => c.url.includes('/stream'))).toBe(true));
    const stream = calls.find((c) => c.url.includes('/stream'))!;
    expect((stream.init?.headers as Record<string, string>)['last-event-id']).toBe('5-1');
  });

  it('TV em só leitura usa o feed mesmo com sessão', async () => {
    const { fetchImpl, calls } = api({
      room: room({ feed_url: `/v1/chat/rooms/${FIXTURE}/feed?tenant=t1` }),
      feed: () => ({
        fixture_id: FIXTURE,
        state: 'open',
        batches: [b('5-1', m2)],
        reactions: {},
        game_messages: [],
      }),
    });
    setup(fetchImpl as unknown as typeof fetch, { readOnly: true });
    await screen.findByText('pelo cache');
    expect(calls.some((c) => c.url.includes('/stream'))).toBe(false);
  });
});

describe('chat ao vivo: aba escondida (#2179)', () => {
  const setVisibility = (state: 'hidden' | 'visible') => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => state === 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  afterEach(() => {
    vi.useRealTimers();
    setVisibility('visible');
    // volta às propriedades do jsdom
    delete (document as unknown as Record<string, unknown>).visibilityState;
    delete (document as unknown as Record<string, unknown>).hidden;
  });

  /** Stream que manda um lote e fica aberto até a conexão ser cortada. */
  function longStream() {
    const { fetchImpl: base, calls } = api();
    const signals: AbortSignal[] = [];
    const controllers: ReadableStreamDefaultController[] = [];
    const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (!String(url).includes('/stream')) return base(url, init);
      calls.push({ url: String(url), init });
      const signal = init!.signal!;
      signals.push(signal);
      const body = new ReadableStream({
        start(c) {
          controllers.push(c);
          c.enqueue(
            new TextEncoder().encode('event: chat.batch\nid: 7-3\ndata: {"batch_id":3,"messages":[]}\n\n'),
          );
          signal.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError')));
        },
      });
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    });
    const streams = () => calls.filter((c) => c.url.includes('/stream'));
    /** Manda um evento na conexão aberta mais nova. */
    const push = (event: string, data: object) =>
      controllers
        .at(-1)!
        .enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
    return { fetchImpl, streams, signals, push };
  }

  it('remoção `shadow` da reconexão não tira do autor a mensagem dele retida; a remoção comum tira', async () => {
    const { fetchImpl, streams, push } = longStream();
    setup(fetchImpl as unknown as typeof fetch);
    await waitFor(() => expect(streams()).toHaveLength(1));
    const box = await screen.findByLabelText(T.placeholder);
    fireEvent.change(box, { target: { value: 'Bora!' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: T.send }));
    });
    expect(await screen.findByText('Bora!')).toBeTruthy();
    const mine = '00000000-0000-7000-8000-0000000000aa';
    await act(async () => {
      push('chat.removed', { ids: [mine], shadow: true });
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(screen.getByText('Bora!')).toBeTruthy();
    await act(async () => {
      push('chat.removed', { ids: [mine] });
      await new Promise((r) => setTimeout(r, 20));
    });
    await waitFor(() => expect(screen.queryByText('Bora!')).toBeNull());
  });

  it('fecha o stream depois de um tempo escondida e reabre ao voltar, emendando pelo Last-Event-ID', async () => {
    const { fetchImpl, streams, signals } = longStream();
    setup(fetchImpl as unknown as typeof fetch);
    await waitFor(() => expect(streams()).toHaveLength(1));
    vi.useFakeTimers();
    act(() => setVisibility('hidden'));
    act(() => vi.advanceTimersByTime(STREAM_HIDDEN_CLOSE_MS - 1_000));
    expect(signals[0]!.aborted).toBe(false);
    act(() => vi.advanceTimersByTime(1_000));
    expect(signals[0]!.aborted).toBe(true);
    // escondida, nada reabre
    act(() => vi.advanceTimersByTime(5 * 60_000));
    expect(streams()).toHaveLength(1);
    vi.useRealTimers();
    act(() => setVisibility('visible'));
    await waitFor(() => expect(streams()).toHaveLength(2));
    expect((streams()[1]!.init?.headers as Record<string, string>)['last-event-id']).toBe('7-3');
  });

  it('escondida por pouco tempo, o stream segue aberto', async () => {
    const { fetchImpl, streams, signals } = longStream();
    setup(fetchImpl as unknown as typeof fetch);
    await waitFor(() => expect(streams()).toHaveLength(1));
    vi.useFakeTimers();
    act(() => setVisibility('hidden'));
    act(() => vi.advanceTimersByTime(STREAM_HIDDEN_CLOSE_MS / 2));
    act(() => setVisibility('visible'));
    act(() => vi.advanceTimersByTime(STREAM_HIDDEN_CLOSE_MS));
    expect(signals[0]!.aborted).toBe(false);
    expect(streams()).toHaveLength(1);
  });
});

describe('chat ao vivo: faixa da smart TV (#983)', () => {
  const b = (id: string, ...messages: ReturnType<typeof msg>[]) => ({ id, messages });
  const m2 = msg('00000000-0000-7000-8000-000000000002', 'pelo cache', '2026-11-18T19:01:00Z');
  const tvFeed = (): GsChatFeed => ({
    fixture_id: FIXTURE,
    state: 'open',
    batches: [b('5-1', m2)],
    polls: [poll()],
    reactions: { fire: 7 },
    game_messages: [],
  });

  it('chatJoinUrl: {event} vira o id do jogo; só http(s)', () => {
    expect(chatJoinUrl('https://clube.example.com/jogo/{event}/chat', 'a b')).toBe(
      'https://clube.example.com/jogo/a%20b/chat',
    );
    expect(chatJoinUrl('javascript:alert(1)', 'x')).toBeNull();
    expect(chatJoinUrl(undefined, 'x')).toBeNull();
  });

  it('só leitura pelo feed mesmo com sessão: sem campo, botões, denúncia, voto nem esconder; QR da sala', async () => {
    const { fetchImpl, calls } = api({
      room: room({ feed_url: `/v1/chat/rooms/${FIXTURE}/feed?tenant=t1` }),
      feed: tvFeed,
      sponsor: { anon: null, fan: null },
    });
    setup(fetchImpl as unknown as typeof fetch, {
      tv: true,
      joinUrl: 'https://clube.example.com/jogo/{event}/chat',
    });
    await screen.findByText('pelo cache');
    expect(await screen.findByText('Quem marca primeiro?')).toBeTruthy();
    expect(calls.some((c) => c.url.includes('/stream'))).toBe(false);
    // a TV não usa a sessão do torcedor: patrocínio pela regra de quem não entrou, sem voto buscado
    expect(calls.some((c) => c.url.includes('/sponsor/me'))).toBe(false);
    expect(calls.some((c) => c.url.includes('/v1/polls/'))).toBe(false);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    // a contagem das reações continua, sem botão
    expect(screen.getByRole('img', { name: /7/ })).toBeTruthy();
    const qr = screen.getByRole('img', { name: 'Participe pelo celular' });
    expect(qr.closest('figure')?.getAttribute('data-gs-join')).toBe(
      `https://clube.example.com/jogo/${FIXTURE}/chat`,
    );
    expect(qr.querySelector('path')?.getAttribute('d')).toMatch(/^M\d/);
  });

  it('conversa com altura fixa (corta em cima) e chat escondido no navegador aparece ao virar TV', async () => {
    localStorage.setItem('gs-live-chat-hidden', '1');
    const { fetchImpl } = api({
      room: room({ feed_url: `/v1/chat/rooms/${FIXTURE}/feed?tenant=t1` }),
      feed: tvFeed,
    });
    const tree = (tv: boolean) => (
      <GalaxieWidgetProvider
        baseUrl="https://api.exemplo.test"
        publishableKey="gs_pk_test_site"
        theme={DEFAULT_THEMES.light}
        locale="pt-BR"
        fetch={fetchImpl as unknown as typeof fetch}
        fanToken={null}
      >
        <LiveChat eventId={FIXTURE} tv={tv} height={500} />
      </GalaxieWidgetProvider>
    );
    const { rerender } = render(tree(false));
    await screen.findByRole('button', { name: T.show });
    rerender(tree(true));
    await screen.findByText('pelo cache');
    expect(screen.getByRole('log').style.height).toBe('500px');
    localStorage.removeItem('gs-live-chat-hidden');
  });

  it('a retida do autor não vai para a TV ao trocar o modo', async () => {
    const { fetchImpl } = api({
      room: room({ feed_url: `/v1/chat/rooms/${FIXTURE}/feed?tenant=t1` }),
      feed: tvFeed,
    });
    const tree = (tv: boolean) => (
      <GalaxieWidgetProvider
        baseUrl="https://api.exemplo.test"
        publishableKey="gs_pk_test_site"
        theme={DEFAULT_THEMES.light}
        locale="pt-BR"
        fetch={fetchImpl as unknown as typeof fetch}
        fanToken={TOKEN}
      >
        <LiveChat eventId={FIXTURE} tv={tv} />
      </GalaxieWidgetProvider>
    );
    const { rerender } = render(tree(false));
    const box = await screen.findByLabelText(T.placeholder);
    fireEvent.change(box, { target: { value: 'Bora!' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: T.send }));
    });
    expect(await screen.findByText('Bora!')).toBeTruthy();
    rerender(tree(true));
    await screen.findByText('pelo cache');
    expect(screen.queryByText('Bora!')).toBeNull();
  });

  it('sem joinUrl (ou fora da TV) não há QR', async () => {
    const { fetchImpl } = api({
      room: room({ feed_url: `/v1/chat/rooms/${FIXTURE}/feed?tenant=t1` }),
      feed: tvFeed,
    });
    setup(fetchImpl as unknown as typeof fetch, { tv: true });
    await screen.findByText('pelo cache');
    expect(screen.queryByRole('img', { name: 'Participe pelo celular' })).toBeNull();
  });
});
