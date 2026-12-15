import { describe, expect, it } from 'vitest';
import { curatorGithubFromEnv, knowledgeRepoPath, openCuratorPrViaApi } from './github.js';

type Call = { url: string; method: string; body: unknown; auth: string | null };

function fakeGithub(fail?: { path: string; status: number }) {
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
    if (fail && path.startsWith(fail.path))
      return new Response('{"message":"Resource not accessible"}', { status: fail.status });
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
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

describe('PR do curador pela API do GitHub (#59)', () => {
  it('monta o commit sobre a main, cria o branch e abre o PR em rascunho com o relatório', async () => {
    const gh = fakeGithub();
    const files = new Map([['football/teams/br.yaml', 'teams: []\n']]);
    const pr = await openCuratorPrViaApi(cfg, { files, report: '## Propostas', date }, gh.fetchImpl);
    expect(pr).toEqual({
      url: 'https://github.com/galaxie-works/galaxie-sports/pull/9999',
      number: 9999,
      branch: `curator/2026-12-21-${date.getTime().toString(36)}`,
    });
    expect(gh.calls.map((c) => `${c.method} ${c.url.split('/galaxie-sports')[1]}`)).toEqual([
      'GET /git/ref/heads/main',
      'GET /git/commits/base-sha',
      'POST /git/trees',
      'POST /git/commits',
      'POST /git/refs',
      'POST /pulls',
    ]);
    expect(gh.calls[2]!.body).toEqual({
      base_tree: 'base-tree',
      tree: [
        {
          path: 'data/knowledge/football/teams/br.yaml',
          mode: '100644',
          type: 'blob',
          content: 'teams: []\n',
        },
      ],
    });
    expect(gh.calls[3]!.body).toMatchObject({ tree: 'new-tree', parents: ['base-sha'] });
    expect(gh.calls[4]!.body).toEqual({ ref: `refs/heads/${pr.branch}`, sha: 'new-commit' });
    expect(gh.calls[5]!.body).toMatchObject({
      base: 'main',
      head: pr.branch,
      body: '## Propostas',
      draft: true,
    });
    expect(gh.calls.every((c) => c.auth === 'Bearer tok')).toBe(true);
  });

  it('não chama o GitHub sem mudança e para no primeiro erro sem vazar o token', async () => {
    const empty = fakeGithub();
    await expect(openCuratorPrViaApi(cfg, { files: new Map(), report: '' }, empty.fetchImpl)).rejects.toThrow(
      /nada para abrir PR/,
    );
    expect(empty.calls).toHaveLength(0);

    const denied = fakeGithub({ path: '/git/refs', status: 403 });
    const err = await openCuratorPrViaApi(
      cfg,
      { files: new Map([['football/teams/br.yaml', 'x']]), report: '', date },
      denied.fetchImpl,
    ).catch((e: Error) => e);
    expect(String(err)).toMatch(/POST \/git\/refs: HTTP 403/);
    expect(String(err)).not.toContain('tok');
    expect(denied.calls.some((c) => c.url.endsWith('/pulls'))).toBe(false);
  });

  it('recusa caminho fora da base semântica', () => {
    expect(knowledgeRepoPath('football/teams/ar.yaml')).toBe('data/knowledge/football/teams/ar.yaml');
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
    expect(() => curatorGithubFromEnv({ CURATOR_GITHUB_TOKEN: 't', CURATOR_GITHUB_REPO: 'x y' })).toThrow();
  });
});
