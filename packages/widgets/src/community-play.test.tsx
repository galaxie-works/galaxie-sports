import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_THEMES, textsFor } from './core/model.js';
import { GalaxieWidgetProvider } from './core/react.js';
import { PREVIEW_IDS, createPreviewFetch } from './fixtures.js';
import { PREVIEW_FAN_TOKEN } from './fixtures-game.js';
import { CommunityPlay, type CommunityPlayProps } from './widgets/community-play.js';

afterEach(cleanup);

const T = textsFor('pt-BR').communityPlay;
const CID = '0199a5c0-0000-7000-8000-00000000c0de';
const TEAM = '0199a5c0-0000-7000-8000-0000000000a1';
const POLL = '0199a5c0-0000-7000-8000-0000000000d1';
const QUESTION = '0199a5c0-0000-7000-8000-0000000000e1';
const OPT = (n: number) => `0199a5c0-0000-7000-8000-0000000000d${n + 1}`;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const refused = (refusal: string) =>
  json(
    { type: 'about:blank', status: 409, code: 'CONFLICT', errors: [{ path: 'refusal', message: refusal }] },
    409,
  );

/** API de mentira: uma enquete aberta e uma pergunta aberta numa Comunidade da qual o torcedor é (ou não) membro. */
function fakeApi(
  opts: {
    member?: boolean;
    voteRefusal?: string;
    answerRefusal?: string;
    teen?: string[];
    voteStatus?: number;
    /** Enquete automática do jogo: a gravada vem em pt-BR, com os três idiomas em `question_i18n`. */
    autoPoll?: boolean;
  } = {},
) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const preview = createPreviewFetch();
  const poll = (mine: string | null) => ({
    id: POLL,
    scope: 'community',
    community_id: CID,
    fixture_id: null,
    kind: 'free',
    question: opts.autoPoll ? 'Quem marca primeiro?' : 'Melhor reforço da temporada?',
    auto_kind: opts.autoPoll ? 'first_scorer' : null,
    question_i18n: opts.autoPoll
      ? { 'pt-BR': 'Quem marca primeiro?', es: '¿Quién anota primero?', en: 'Who scores first?' }
      : null,
    open: true,
    closes_at: null,
    total_votes: mine ? 4 : 3,
    my_option_id: mine,
    options: [
      {
        id: OPT(1),
        label: 'Atacante',
        person: null,
        team: null,
        votes: mine ? 3 : 2,
        share: mine ? 0.75 : 0.67,
      },
      { id: OPT(2), label: 'Goleiro', person: null, team: null, votes: 1, share: mine ? 0.25 : 0.33 },
    ],
    created_at: '2026-12-01T12:00:00Z',
  });
  const question = (mine: number | null) => ({
    id: QUESTION,
    scope: 'community',
    community_id: CID,
    fixture_id: null,
    question: 'Em que ano o clube foi fundado?',
    options: ['1914', '1920', '1902'],
    source: 'cosmos',
    status: 'published',
    open: true,
    closes_at: null,
    total_answers: mine === null ? 5 : 6,
    correct_answers: mine === null ? 3 : 3,
    my_option_index: mine,
    correct_index: mine === null ? null : 0,
    explanation: mine === null ? null : 'Fundado em 1914.',
    created_at: '2026-12-01T12:00:00Z',
  });
  const impl: typeof fetch = async (input, init) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw);
    const method = (init?.method ?? 'GET').toUpperCase();
    const path = url.pathname;
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    if (path === '/v1/fans/me') {
      const res = await preview(input, init);
      if (!opts.teen) return res;
      const me = (await res.json()) as { data: Record<string, unknown> };
      return json({
        data: { ...me.data, age_band: opts.teen.length ? '13_17' : 'under13', capabilities: opts.teen },
      });
    }
    calls.push({ method, path, body });
    const community = {
      id: CID,
      name: 'Clube Aurora',
      anchor: { type: 'participant', id: TEAM, sport: 'football' },
      join_mode: 'open',
      members: 3,
      terms_version: null,
      me: {
        membership: opts.member === false ? null : 'active',
        pending_request: false,
        accepted_terms_version: null,
        needs_acceptance: false,
      },
    };
    if (path === '/v1/communities') return json({ data: [community] });
    if (path === `/v1/communities/${CID}`) return json({ data: community });
    if (path === `/v1/communities/${CID}/polls`) return json({ data: [poll(null)], next: null });
    if (path === `/v1/communities/${CID}/trivia`) return json({ data: [question(null)], next: null });
    if (path === `/v1/polls/${POLL}/votes` && opts.voteStatus)
      return json({ type: 'about:blank', status: opts.voteStatus, code: 'FORBIDDEN' }, opts.voteStatus);
    if (path === `/v1/polls/${POLL}/votes`)
      return opts.voteRefusal ? refused(opts.voteRefusal) : json({ data: poll(body.option_id) }, 201);
    if (path === `/v1/trivia/${QUESTION}` && method === 'GET')
      return json({
        data: { ...question(null), open: false, correct_index: 0, explanation: 'Fundado em 1914.' },
      });
    if (path === `/v1/trivia/${QUESTION}/answers` && opts.answerRefusal) return refused(opts.answerRefusal);
    if (path === `/v1/trivia/${QUESTION}/answers`)
      return json(
        {
          data: {
            correct: body.option_index === 0,
            correct_index: 0,
            explanation: 'Fundado em 1914.',
            question: question(body.option_index),
          },
        },
        201,
      );
    return json({ type: 'about:blank', status: 404, code: 'NOT_FOUND' }, 404);
  };
  return { impl, calls };
}

function renderPlay(
  props: CommunityPlayProps,
  impl: typeof fetch,
  token: string | null = PREVIEW_FAN_TOKEN,
  locale: 'pt-BR' | 'es' | 'en' = 'pt-BR',
) {
  return render(
    <GalaxieWidgetProvider
      baseUrl="https://api.test"
      publishableKey="pk_test"
      theme={DEFAULT_THEMES.light}
      locale={locale}
      fetch={impl}
      fanToken={token}
    >
      <CommunityPlay {...props} />
    </GalaxieWidgetProvider>,
  );
}

describe('<CommunityPlay>', () => {
  it('sem torcedor, pede para entrar', async () => {
    renderPlay({ teamId: TEAM }, createPreviewFetch(), null);
    expect(await screen.findByText(textsFor('pt-BR').fan.signIn)).toBeTruthy();
  });

  it('prévia: a enquete aberta e a trivia respondida com a explicação', async () => {
    renderPlay({ communityId: PREVIEW_IDS.community }, createPreviewFetch());
    expect(await screen.findByText('Qual foi o gol mais bonito do mês?')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Votar em Voleio do camisa 9' })).toBeTruthy();
    expect(await screen.findByText(/O Clube Aurora nasceu em 1914/)).toBeTruthy();
    // votar na prévia mostra o resultado, sem erro
    fireEvent.click(screen.getByRole('button', { name: 'Votar em Falta no ângulo' }));
    expect(await screen.findByText(`Falta no ângulo · ${T.yourVote}`)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('acha a Comunidade do time, vota e vê o resultado com o voto marcado', async () => {
    const api = fakeApi();
    renderPlay({ teamId: TEAM }, api.impl);
    fireEvent.click(await screen.findByRole('button', { name: 'Votar em Atacante' }));
    expect(await screen.findByText('Atacante · seu voto')).toBeTruthy();
    expect(screen.getByText('75%')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Votar em Goleiro' })).toBeNull();
    expect(api.calls.find((c) => c.path.endsWith('/votes'))?.body).toEqual({ option_id: OPT(1) });
  });

  it('enquete automática do jogo no idioma de quem lê, não no pt-BR gravado (#2094)', async () => {
    renderPlay({ teamId: TEAM, show: 'polls' }, fakeApi({ autoPoll: true }).impl, PREVIEW_FAN_TOKEN, 'es');
    expect(await screen.findByText('¿Quién anota primero?')).toBeTruthy();
    expect(screen.queryByText('Quem marca primeiro?')).toBeNull();
  });

  it('responde a trivia e vê a certa e a explicação', async () => {
    const api = fakeApi();
    renderPlay({ communityId: CID }, api.impl);
    fireEvent.click(await screen.findByRole('button', { name: 'Responder 1920' }));
    expect(await screen.findByText(T.wrong)).toBeTruthy();
    expect(screen.getByText(`1914 · ${T.correct}`)).toBeTruthy();
    expect(screen.getByText(`1920 · ${T.yourAnswer}`)).toBeTruthy();
    expect(screen.getByText('Fundado em 1914.')).toBeTruthy();
    expect(api.calls.find((c) => c.path.endsWith('/answers'))?.body).toEqual({ option_index: 1 });
  });

  it('pergunta fechou antes de responder: aviso e relê a pergunta com a certa e a explicação', async () => {
    renderPlay({ communityId: CID }, fakeApi({ answerRefusal: 'closed' }).impl);
    fireEvent.click(await screen.findByRole('button', { name: 'Responder 1920' }));
    expect((await screen.findByRole('alert')).textContent).toBe(T.closedNow);
    expect(await screen.findByText(`1914 · ${T.correct}`)).toBeTruthy();
    expect(screen.getByText('Fundado em 1914.')).toBeTruthy();
  });

  it('recusa da API vira aviso (voto repetido)', async () => {
    renderPlay({ communityId: CID }, fakeApi({ voteRefusal: 'already_voted' }).impl);
    fireEvent.click(await screen.findByRole('button', { name: 'Votar em Goleiro' }));
    expect((await screen.findByRole('alert')).textContent).toBe(T.alreadyVoted);
  });

  it('de 13 a 17 vota e responde só com a autorização de leitura (rota age: react)', async () => {
    const api = fakeApi({ teen: ['read'] });
    renderPlay({ communityId: CID }, api.impl);
    expect(await screen.findByRole('button', { name: 'Responder 1914' })).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Votar em Atacante' }));
    expect(await screen.findByText('Atacante · seu voto')).toBeTruthy();
  });

  it('menor de 13: nada de enquete nem trivia', async () => {
    const api = fakeApi({ teen: [] });
    renderPlay({ communityId: CID }, api.impl);
    expect(await screen.findByText(textsFor('pt-BR').fan.restricted)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Votar em/ })).toBeNull();
    expect(api.calls.some((c) => c.path.endsWith('/polls'))).toBe(false);
  });

  it('403 da API (idade ou limite do dia) vira aviso', async () => {
    renderPlay({ communityId: CID }, fakeApi({ voteStatus: 403 }).impl);
    fireEvent.click(await screen.findByRole('button', { name: 'Votar em Goleiro' }));
    expect((await screen.findByRole('alert')).textContent).toBe(T.notAllowed);
  });

  it('fora da Comunidade, manda entrar pelo Feed e nem pede as listas', async () => {
    const api = fakeApi({ member: false });
    renderPlay({ communityId: CID, show: 'polls' }, api.impl);
    expect(await screen.findByText(T.joinHint)).toBeTruthy();
    await waitFor(() => expect(api.calls.some((c) => c.path.endsWith('/polls'))).toBe(false));
  });

  it('show="trivia" esconde as enquetes', async () => {
    renderPlay({ communityId: CID, show: 'trivia' }, fakeApi().impl);
    expect(await screen.findByText('Em que ano o clube foi fundado?')).toBeTruthy();
    expect(screen.queryByText('Melhor reforço da temporada?')).toBeNull();
  });
});
