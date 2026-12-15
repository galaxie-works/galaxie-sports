import { createHash } from 'node:crypto';

/**
 * PR do Agente Curador Semântico pela API REST do GitHub (#59), para a execução agendada no serviço `agents`: a imagem
 * não tem checkout da repo nem `gh`, então os YAML propostos viram um commit montado pela API (árvore sobre a da
 * `main`), num branch `curator/<data>-<sufixo>`, e o PR sai com o relatório como corpo. Nada é mergeado: a revisão
 * editorial é humana (docs/06 §2) e o CI valida a base como em qualquer PR.
 *
 * Token: `CURATOR_GITHUB_TOKEN`, fine-grained só desta repo, com Contents e Pull requests em read and write. Sem token
 * o job agendado só grava o relatório no log (ver `curator-run.ts`).
 */

export interface CuratorGithubConfig {
  token: string;
  /** `dono/repo` (padrão: galaxie-works/galaxie-sports). */
  repo: string;
  /** Branch de base do PR (padrão: main). */
  base: string;
}

export interface CuratorPrInput {
  /** Caminho relativo a `data/knowledge` → conteúdo YAML completo do arquivo. */
  files: ReadonlyMap<string, string>;
  /**
   * Conteúdo de cada arquivo na cópia da base que o curador leu (`null` = arquivo novo). A cópia da imagem pode estar
   * dias atrás da `main`: arquivo que mudou na `main` desde então não entra, para o PR não desfazer edição alheia.
   */
  originals: ReadonlyMap<string, string | null>;
  report: string;
  date?: Date;
}

export const CURATOR_DEFAULT_REPO = 'galaxie-works/galaxie-sports';
const KNOWLEDGE_PREFIX = 'data/knowledge';
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const BRANCH_RE = /^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*$/;
/** Prefixo dos branches do curador: um PR aberto com ele segura o da semana seguinte. */
export const CURATOR_BRANCH_PREFIX = 'curator/';

/** Configuração pelo env; `null` sem token (o job segue só com o relatório). */
export function curatorGithubFromEnv(env: NodeJS.ProcessEnv = process.env): CuratorGithubConfig | null {
  const token = env.CURATOR_GITHUB_TOKEN?.trim();
  if (!token) return null;
  const repo = env.CURATOR_GITHUB_REPO?.trim() || CURATOR_DEFAULT_REPO;
  if (!REPO_RE.test(repo)) throw new Error(`CURATOR_GITHUB_REPO inválido: ${repo}`);
  const base = env.CURATOR_GITHUB_BASE?.trim() || 'main';
  if (!BRANCH_RE.test(base) || base.split('/').some((p) => p === '.' || p === '..'))
    throw new Error(`CURATOR_GITHUB_BASE inválido: ${base}`);
  return { token, repo, base };
}

/** Caminho na repo de um arquivo da base; recusa saída de `data/knowledge` e caminho absoluto. */
export function knowledgeRepoPath(rel: string): string {
  const clean = rel.replace(/\\/g, '/');
  if (!clean || clean.startsWith('/') || clean.split('/').some((p) => p === '..' || p === '' || p === '.'))
    throw new Error(`caminho fora da base semântica: ${rel}`);
  if (!clean.endsWith('.yaml') && !clean.endsWith('.yml'))
    throw new Error(`arquivo da base não é YAML: ${rel}`);
  return `${KNOWLEDGE_PREFIX}/${clean}`;
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** SHA-1 do blob do Git (`blob <tamanho>\\0<conteúdo>`), para comparar com o que a `main` tem. */
export function gitBlobSha(content: string): string {
  const body = Buffer.from(content, 'utf8');
  return createHash('sha1')
    .update(Buffer.concat([Buffer.from(`blob ${body.length}\0`), body]))
    .digest('hex');
}

/** URL do PR do curador ainda aberto, se houver (o job agendado olha antes de gastar o LLM). */
export async function pendingCuratorPr(
  cfg: CuratorGithubConfig,
  fetchImpl: FetchLike = fetch,
): Promise<string | null> {
  const res = await fetchImpl(`https://api.github.com/repos/${cfg.repo}/pulls?state=open&per_page=100`, {
    method: 'GET',
    headers: {
      authorization: `Bearer ${cfg.token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'galaxie-curator',
    },
  });
  if (!res.ok) throw new Error(`GitHub GET /pulls: HTTP ${res.status}`);
  const open = (await res.json()) as { html_url: string; head: { ref: string } }[];
  return open.find((p) => p.head.ref.startsWith(CURATOR_BRANCH_PREFIX))?.html_url ?? null;
}

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

export type CuratorPrOutcome =
  | { kind: 'opened'; url: string; number: number; branch: string; skippedStale: string[] }
  /** Já há PR do curador aberto: a revisão dele vem antes de outro. */
  | { kind: 'open_pr_exists'; url: string }
  /** Todos os arquivos mudaram na `main` desde a cópia lida: nada a propor com segurança. */
  | { kind: 'all_stale'; skippedStale: string[] };

export async function openCuratorPrViaApi(
  cfg: CuratorGithubConfig,
  input: CuratorPrInput,
  fetchImpl: FetchLike = fetch,
): Promise<CuratorPrOutcome> {
  if (!input.files.size) throw new Error('Nenhuma mudança aceita: nada para abrir PR.');
  const paths = [...input.files.keys()].map((rel) => [rel, knowledgeRepoPath(rel)] as const);

  const api = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const res = await fetchImpl(`https://api.github.com/repos/${cfg.repo}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${cfg.token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'galaxie-curator',
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) {
      // a mensagem do GitHub ajuda a diagnosticar (permissão, branch protegido); o token nunca vai junto
      const text = (await res.text().catch(() => '')).slice(0, 300);
      throw new Error(`GitHub ${method} ${path}: HTTP ${res.status} ${text}`);
    }
    return (await res.json()) as T;
  };

  const date = input.date ?? new Date();
  const stamp = date.toISOString().slice(0, 10);
  const branch = `curator/${stamp}-${date.getTime().toString(36)}`;

  // um PR do curador por vez: o aberto espera a revisão editorial
  const pending = await pendingCuratorPr(cfg, fetchImpl);
  if (pending) return { kind: 'open_pr_exists', url: pending };

  const ref = await api<{ object: { sha: string } }>('GET', `/git/ref/heads/${encodePath(cfg.base)}`);
  const baseSha = ref.object.sha;

  // arquivo que mudou na `main` desde a cópia lida fica de fora (o PR o reescreveria inteiro, desfazendo a edição)
  const fresh: (readonly [string, string])[] = [];
  const skippedStale: string[] = [];
  for (const [rel, path] of paths) {
    const res = await fetchImpl(
      `https://api.github.com/repos/${cfg.repo}/contents/${encodePath(path)}?ref=${baseSha}`,
      {
        method: 'GET',
        headers: {
          authorization: `Bearer ${cfg.token}`,
          accept: 'application/vnd.github.object+json',
          'x-github-api-version': '2022-11-28',
          'user-agent': 'galaxie-curator',
        },
      },
    );
    if (res.status !== 404 && !res.ok) throw new Error(`GitHub GET /contents/${path}: HTTP ${res.status}`);
    const onMain = res.status === 404 ? null : ((await res.json()) as { sha: string }).sha;
    const original = input.originals.get(rel) ?? null;
    const expected = original === null ? null : gitBlobSha(original);
    if (onMain === expected) fresh.push([rel, path]);
    else skippedStale.push(path);
  }
  if (!fresh.length) return { kind: 'all_stale', skippedStale };

  const baseCommit = await api<{ tree: { sha: string } }>('GET', `/git/commits/${baseSha}`);
  const tree = await api<{ sha: string }>('POST', '/git/trees', {
    base_tree: baseCommit.tree.sha,
    tree: fresh.map(([rel, path]) => ({
      path,
      mode: '100644',
      type: 'blob',
      content: input.files.get(rel)!,
    })),
  });
  const commit = await api<{ sha: string }>('POST', '/git/commits', {
    message: `chore(knowledge): propostas do curador semântico (${stamp}, draft)`,
    tree: tree.sha,
    parents: [baseSha],
  });
  await api('POST', '/git/refs', { ref: `refs/heads/${branch}`, sha: commit.sha });
  const pr = await api<{ html_url: string; number: number }>('POST', '/pulls', {
    title: `Curador semântico: propostas ${stamp} (draft)`,
    head: branch,
    base: cfg.base,
    body: skippedStale.length
      ? `${input.report}\n> Fora deste PR (o arquivo mudou na \`${cfg.base}\` depois da cópia que o curador leu): ${skippedStale.map((p) => `\`${p}\``).join(', ')}.\n`
      : input.report,
    // revisão editorial obrigatória: o PR nasce como rascunho e a fila de merge não o pega sozinha
    draft: true,
    maintainer_can_modify: true,
  });
  return { kind: 'opened', url: pr.html_url, number: pr.number, branch, skippedStale };
}
