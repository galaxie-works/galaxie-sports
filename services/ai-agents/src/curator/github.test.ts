import { describe, expect, it } from 'vitest';
import {
  curatorGithubFromEnv,
  gitBlobSha,
  knowledgeRepoPath,
  openCuratorPrViaApi,
  pendingCuratorPr,
} from './github.js';

type Call = { url: string; method: string; body: unknown; auth: string | null };

interface FakeOptions {
  fail?: { path: string; status: number };
  /** PRs abertos (branch → url). */
  openPrs?: Record<string, string>;
  /** Blob na `main` por caminho da repo; ausente = 404. */
  onMain?: Record<string, string>;
}

function fakeGithub(opts: FakeOptions = {}) {
  const calls: Call[] = [];
  const fetchImpl = async (url: string, init: RequestInit) => {
    const method = init.method ?? 'GET';
    const headers = init.headers as Record<string, string>;
    calls.push({
      url,
      method,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
      auth: headers.authorization ?? null,
    });
    const path = url.replace('https://api.github.com/repos/galaxie-works/galaxie-sports', '');
    if (opts.fail && path.startsWith(opts.fail.path))
      return new Response('{"message":"Resource not accessible"}', { status: opts.fail.status });
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
    if (path === '/pulls?state=open&per_page=100')
      return json(Object.entries(opts.openPrs ?? {}).map(([ref, html_url]) => ({ html_url, head: { ref } })));
    if (path.startsWith('/contents/')) {
      const repoPath = decodeURIComponent(path.slice('/contents/'.length).split('?')[0]!);
      const content = opts.onMain?.[repoPath];
      return content === undefined ? new Response('{}', { status: 404 }) : json({ sha: gitBlobSha(content) });
    }
    if (path === '/git/ref/heads/main') return json({ object: { sha: 'base-sha' } });
    if (path === '/git/commits/base-sha') return json({ tree: { sha: 'base-tree' } });
    if (path === '/git/trees') return json({ sha: 'new-tree' });
    if (path === '/git/commits') return json({ sha: 'new-commit' });
    if (path === '/git/refs') return json({ ref: 'x' });
    if (path === '/pulls')
      return json({ html_url: 'https://github.com/galaxie-works/galaxie-sports/pull/9999', number: 9999 });
    return new Response('not found', { status: 404 });
  };
  return { calls, fetchImpl };
}

const cfg = { token: 'tok', repo: 'galaxie-works/galaxie-sports', base: 'main' };
const date = new Date('2026-12-21T06:00:00Z');
const BR = 'football/teams/br.yaml';
const AR = 'football/teams/ar.yaml';

describe('PR do curador pela API do GitHub (#59)', () => {
  it('monta o commit sobre a main, cria o branch e abre o PR em rascunho com o relatório', async () => {
    const gh = fakeGithub({ onMain: { [`data/knowledge/${BR}`]: 'teams: []\n' } });
    const files = new Map([[BR, 'teams: [x]\n']]);
    const originals = new Map([[BR, 'teams: []\n']]);
    const pr = await openCuratorPrViaApi(
      cfg,
      { files, originals, report: '## Propostas', date },
      gh.fetchImpl,
    );
    const branch = `curator/2026-12-21-${date.getTime().toString(36)}`;
    expect(pr).toEqual({
      kind: 'opened',
      url: 'https://github.com/galaxie-works/galaxie-sports/pull/9999',
      number: 9999,
      branch,
      skippedStale: [],
    });
    expect(gh.calls.map((c) => `${c.method} ${c.url.split('/galaxie-sports')[1]}`)).toEqual([
      'GET /pulls?state=open&per_page=100',
      'GET /git/ref/heads/main',
      `GET /contents/data/knowledge/${BR}?ref=base-sha`,
      'GET /git/commits/base-sha',
      'POST /git/trees',
      'POST /git/commits',
      'POST /git/refs',
      'POST /pulls',
    ]);
    expect(gh.calls[4]!.body).toEqual({
      base_tree: 'base-tree',
      tree: [{ path: `data/knowledge/${BR}`, mode: '100644', type: 'blob', content: 'teams: [x]\n' }],
    });
    expect(gh.calls[5]!.body).toMatchObject({ tree: 'new-tree', parents: ['base-sha'] });
    expect(gh.calls[6]!.body).toEqual({ ref: `refs/heads/${branch}`, sha: 'new-commit' });
    expect(gh.calls[7]!.body).toMatchObject({
      base: 'main',
      head: branch,
      body: '## Propostas',
      draft: true,
    });
    expect(gh.calls.every((c) => c.auth === 'Bearer tok')).toBe(true);
  });

  it('deixa de fora o arquivo que mudou na main depois da cópia lida e avisa no corpo', async () => {
    const gh = fakeGithub({
      onMain: { [`data/knowledge/${BR}`]: 'teams: []\n', [`data/knowledge/${AR}`]: 'editado\n' },
    });
    const files = new Map([
      [BR, 'novo br\n'],
      [AR, 'novo ar\n'],
    ]);
    const originals = new Map([
      [BR, 'teams: []\n'],
      [AR, 'antigo\n'],
    ]);
    const pr = await openCuratorPrViaApi(cfg, { files, originals, report: 'R', date }, gh.fetchImpl);
    expect(pr).toMatchObject({ kind: 'opened', skippedStale: [`data/knowledge/${AR}`] });
    const tree = gh.calls.find((c) => c.url.endsWith('/git/trees'))!.body as { tree: { path: string }[] };
    expect(tree.tree.map((t) => t.path)).toEqual([`data/knowledge/${BR}`]);
    const body = (
      gh.calls.find((c) => c.url.endsWith('/pulls') && c.method === 'POST')!.body as { body: string }
    ).body;
    expect(body).toContain(`data/knowledge/${AR}`);
  });

  it('arquivo novo só entra se ainda não existir na main; tudo desatualizado não abre PR', async () => {
    const gh = fakeGithub({ onMain: { [`data/knowledge/${BR}`]: 'alguém criou\n' } });
    const pr = await openCuratorPrViaApi(
      cfg,
      { files: new Map([[BR, 'x\n']]), originals: new Map([[BR, null]]), report: '', date },
      gh.fetchImpl,
    );
    expect(pr).toEqual({ kind: 'all_stale', skippedStale: [`data/knowledge/${BR}`] });
    expect(gh.calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('com PR do curador aberto não cria outro', async () => {
    const url = 'https://github.com/galaxie-works/galaxie-sports/pull/1';
    const gh = fakeGithub({ openPrs: { 'claude/outro': 'u', 'curator/2026-12-14-abc': url } });
    expect(await pendingCuratorPr(cfg, gh.fetchImpl)).toBe(url);
    const pr = await openCuratorPrViaApi(
      cfg,
      { files: new Map([[BR, 'x']]), originals: new Map([[BR, null]]), report: '', date },
      gh.fetchImpl,
    );
    expect(pr).toEqual({ kind: 'open_pr_exists', url });
    expect(gh.calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('não chama o GitHub sem mudança e para no primeiro erro sem vazar o token', async () => {
    const empty = fakeGithub();
    await expect(
      openCuratorPrViaApi(cfg, { files: new Map(), originals: new Map(), report: '' }, empty.fetchImpl),
    ).rejects.toThrow(/nada para abrir PR/);
    expect(empty.calls).toHaveLength(0);

    const denied = fakeGithub({ fail: { path: '/git/refs', status: 403 } });
    const err = await openCuratorPrViaApi(
      cfg,
      { files: new Map([[BR, 'x']]), originals: new Map([[BR, null]]), report: '', date },
      denied.fetchImpl,
    ).catch((e: Error) => e);
    expect(String(err)).toMatch(/POST \/git\/refs: HTTP 403/);
    expect(String(err)).not.toContain('tok');
    expect(denied.calls.some((c) => c.url.endsWith('/pulls') && c.method === 'POST')).toBe(false);
  });

  it('hash de blob igual ao do Git', () => {
    // `printf 'hello\n' | git hash-object --stdin`
    expect(gitBlobSha('hello\n')).toBe('ce013625030ba8dba906f756967f9e9ca394464a');
  });

  it('recusa caminho fora da base semântica', () => {
    expect(knowledgeRepoPath(AR)).toBe(`data/knowledge/${AR}`);
    for (const bad of ['../.github/workflows/x.yaml', '/etc/x.yaml', 'football//x.yaml', 'football/x.ts'])
      expect(() => knowledgeRepoPath(bad)).toThrow();
  });

  it('lê token, repo e base do env', () => {
    expect(curatorGithubFromEnv({})).toBeNull();
    expect(curatorGithubFromEnv({ CURATOR_GITHUB_TOKEN: ' t ' })).toEqual({
      token: 't',
      repo: 'galaxie-works/galaxie-sports',
      base: 'main',
    });
    expect(
      curatorGithubFromEnv({ CURATOR_GITHUB_TOKEN: 't', CURATOR_GITHUB_BASE: 'release/2027' })?.base,
    ).toBe('release/2027');
    expect(() => curatorGithubFromEnv({ CURATOR_GITHUB_TOKEN: 't', CURATOR_GITHUB_REPO: 'x y' })).toThrow();
    expect(() => curatorGithubFromEnv({ CURATOR_GITHUB_TOKEN: 't', CURATOR_GITHUB_BASE: '../x' })).toThrow();
  });
});
