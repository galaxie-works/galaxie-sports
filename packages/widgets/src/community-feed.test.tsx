import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_THEMES, textsFor } from './core/model.js';
import { GalaxieWidgetProvider } from './core/react.js';
import { PREVIEW_IDS, createPreviewFetch } from './fixtures.js';
import { PREVIEW_FAN_TOKEN } from './fixtures-game.js';
import { CommunityFeed, type CommunityFeedProps } from './widgets/community-feed.js';

afterEach(cleanup);

const T = textsFor('pt-BR').communityFeed;
const CID = '0199a5c0-0000-7000-8000-00000000c0de';
const TEAM = '0199a5c0-0000-7000-8000-0000000000a1';
const OTHER = '00000000-0000-7000-8000-0000000fc099';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** API de mentira: Comunidade com termos, o torcedor fora dela e, depois de entrar, um Feed com um post de outro. */
function fakeApi(opts: { volunteer?: boolean; needsTerms?: boolean } = {}) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  let member = opts.needsTerms ?? false;
  const preview = createPreviewFetch();
  const community = () => ({
    id: CID,
    name: 'Clube Aurora',
    anchor: { type: 'participant', id: TEAM, sport: 'football' },
    join_mode: 'open',
    members: member ? 2 : 1,
    terms_version: 3,
    me: {
      membership: member ? 'active' : null,
      pending_request: false,
      accepted_terms_version: member ? (opts.needsTerms ? 2 : 3) : null,
      needs_acceptance: opts.needsTerms ?? false,
    },
  });
  const post = {
    id: '0199a5c0-0000-7000-8000-0000000000b1',
    author: { kind: 'member', profile_id: OTHER, nickname: 'Outro', avatar_url: null },
    body: 'Post de outro torcedor',
    auto: null,
    attachment: null,
    photo_url: null,
    pinned: false,
    status: 'published',
    likes: 1,
    comments: 0,
    liked_by_me: false,
    created_at: '2026-12-01T12:00:00Z',
  };
  const impl: typeof fetch = async (input, init) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw);
    const method = (init?.method ?? 'GET').toUpperCase();
    const path = url.pathname;
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    if (path === '/v1/fans/me') return preview(input, init);
    calls.push({ method, path, body });
    if (path === '/v1/communities') return json({ data: [community()] });
    if (path === `/v1/communities/${CID}`)
      return json({
        data: { ...community(), features: { member_posts: true, chat: false, member_photos: false } },
      });
    if (path === `/v1/communities/${CID}/terms/3`)
      return json({
        data: { version: 3, text: 'Respeite todo mundo.', published_at: '2026-11-01T00:00:00Z' },
      });
    if (path === `/v1/communities/${CID}/join`) {
      member = true;
      return json({ data: { result: 'joined' } });
    }
    if (path === `/v1/communities/${CID}/moderation/me`)
      return json({
        data: opts.volunteer
          ? { role: 'volunteer', hide: true, mute_max_minutes: 60 }
          : { role: null, hide: false, mute_max_minutes: null },
      });
    if (path === `/v1/communities/${CID}/posts` && method === 'GET')
      return json({ data: { pinned: [], posts: [post] }, next: null });
    if (path === `/v1/communities/${CID}/posts` && method === 'POST')
      return json(
        {
          data: {
            ...post,
            id: '0199a5c0-0000-7000-8000-0000000000b2',
            author: { ...post.author, profile_id: null, nickname: 'Eu' },
            body: body.body,
            status: 'held',
          },
        },
        201,
      );
    if (path === `/v1/posts/${post.id}/comments` && method === 'GET') {
      // duas páginas: a segunda só com o `after` da primeira
      const after = url.searchParams.get('after');
      const c = (n: number) => ({
        id: `0199a5c0-0000-7000-8000-0000000c000${n}`,
        author: { profile_id: OTHER, nickname: 'Outro', avatar_url: null },
        body: `Comentário ${n}`,
        status: 'published',
        created_at: '2026-12-01T12:00:00Z',
      });
      return after === c(1).id ? json({ data: [c(2)], next: null }) : json({ data: [c(1)], next: c(1).id });
    }
    if (path === `/v1/posts/${post.id}/like`) return json({ data: { liked: method === 'PUT', likes: 2 } });
    if (path === `/v1/posts/${post.id}/hide`) return json({ data: { ok: true } });
    if (path === `/v1/communities/${CID}/members/${OTHER}/mute`) return json({ data: { ok: true } }, 201);
    return json({ type: 'about:blank', status: 404, code: 'NOT_FOUND' }, 404);
  };
  return { impl, calls };
}

function renderFeed(props: CommunityFeedProps, impl: typeof fetch, token: string | null = PREVIEW_FAN_TOKEN) {
  return render(
    <GalaxieWidgetProvider
      baseUrl="https://api.test"
      publishableKey="pk_test"
      theme={DEFAULT_THEMES.light}
      locale="pt-BR"
      fetch={impl}
      fanToken={token}
    >
      <CommunityFeed {...props} />
    </GalaxieWidgetProvider>,
  );
}

describe('<CommunityFeed>', () => {
  it('sem torcedor, pede para entrar', async () => {
    renderFeed({ teamId: TEAM }, createPreviewFetch(), null);
    expect(await screen.findByText(textsFor('pt-BR').fan.signIn)).toBeTruthy();
  });

  it('prévia: a Comunidade de exemplo com o Feed', async () => {
    renderFeed({ communityId: PREVIEW_IDS.community }, createPreviewFetch());
    expect(await screen.findByText('Clube Aurora')).toBeTruthy();
    expect(await screen.findByText(/Que vitória ontem/)).toBeTruthy();
  });

  it('acha a Comunidade do time, entra aceitando os termos, curte e publica', async () => {
    const api = fakeApi();
    renderFeed({ teamId: TEAM }, api.impl);
    fireEvent.click(await screen.findByRole('button', { name: T.join }));
    expect(await screen.findByText('Respeite todo mundo.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: T.acceptAndJoin }));
    expect(await screen.findByText('Post de outro torcedor')).toBeTruthy();
    expect(api.calls.find((c) => c.path.endsWith('/join'))?.body).toEqual({ accepted_terms_version: 3 });
    fireEvent.click(screen.getByRole('button', { name: 'Curtir, 1 curtidas' }));
    expect(await screen.findByRole('button', { name: 'Curtir, 2 curtidas' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText(T.placeholder), { target: { value: 'Meu post' } });
    fireEvent.click(screen.getByRole('button', { name: T.publish }));
    expect(await screen.findByText('Meu post')).toBeTruthy();
    expect(screen.getAllByText(new RegExp(T.onlyYou)).length).toBeGreaterThan(0);
    // sem cargo, nada de esconder
    expect(screen.queryByRole('button', { name: T.hide })).toBeNull();
  });

  it('Voluntário esconde o post e silencia o autor até 60 min', async () => {
    const api = fakeApi({ volunteer: true });
    renderFeed({ teamId: TEAM }, api.impl);
    fireEvent.click(await screen.findByRole('button', { name: T.join }));
    fireEvent.click(await screen.findByRole('button', { name: T.acceptAndJoin }));
    await screen.findByText('Post de outro torcedor');
    fireEvent.click(await screen.findByRole('button', { name: T.mute }));
    const select = screen.getByLabelText(T.muteFor) as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(['5', '15', '30', '60']);
    fireEvent.change(select, { target: { value: '30' } });
    fireEvent.click(screen.getAllByRole('button', { name: T.mute }).at(-1)!);
    await waitFor(() =>
      expect(api.calls.find((c) => c.path.endsWith('/mute'))?.body).toEqual({ minutes: 30 }),
    );
    fireEvent.click(screen.getByRole('button', { name: T.hide }));
    await waitFor(() => expect(screen.queryByText('Post de outro torcedor')).toBeNull());
    expect(screen.getByText(T.hidden)).toBeTruthy();
  });

  it('comentários seguem o cursor da API em "Ver mais"', async () => {
    const api = fakeApi();
    renderFeed({ teamId: TEAM }, api.impl);
    fireEvent.click(await screen.findByRole('button', { name: T.join }));
    fireEvent.click(await screen.findByRole('button', { name: T.acceptAndJoin }));
    await screen.findByText('Post de outro torcedor');
    fireEvent.click(screen.getByRole('button', { expanded: false, name: /0/ }));
    expect(await screen.findByText('Comentário 1')).toBeTruthy();
    expect(screen.queryByText('Comentário 2')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: T.more }));
    expect(await screen.findByText('Comentário 2')).toBeTruthy();
    expect(screen.getByText('Comentário 1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: T.more })).toBeNull();
  });

  it('termos novos: o aviso aparece mesmo sem o campo de post', async () => {
    renderFeed({ teamId: TEAM, showComposer: false }, fakeApi({ needsTerms: true }).impl);
    await screen.findByText('Post de outro torcedor');
    expect(screen.queryByLabelText(T.placeholder)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: T.readTerms }));
    expect(await screen.findByText('Respeite todo mundo.')).toBeTruthy();
  });

  it('página sem Comunidade avisa', async () => {
    renderFeed({ teamId: '0199a5c0-0000-7000-8000-00000000dead' }, fakeApi().impl);
    expect(await screen.findByText(T.notFound)).toBeTruthy();
  });
});
