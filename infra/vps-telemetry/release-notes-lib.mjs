/**
 * Lógica pura das notas de versão (infra/vps-telemetry/release-notes.mjs): leitura do assunto dos PRs, agrupamento,
 * data do deploy e numeração das tags `deploy-AAAA-MM-DD.N`. Sem git nem gh aqui, para os testes
 * (release-notes.test.mjs) rodarem sem rede.
 */

/** Fuso das tags: um deploy às 21:30 em Brasília é do mesmo dia, não do seguinte (UTC). */
export const DEPLOY_TIME_ZONE = 'America/Sao_Paulo';

/**
 * PR pelo assunto do squash merge: "tipo(área): título (#123)". Assunto sem o prefixo convencional, mas com o
 * número do PR no fim ("Sobre o jogo: ... (#274)"), vira tipo `outros` e cai em "Outros". Sem `(#N)` no fim
 * (commit direto na main) → null.
 */
/**
 * PR pelo commit inteiro, assunto e corpo. Squash merge: o assunto já traz "título (#N)" (parseSubject). Merge commit
 * ("Merge pull request #N from dono/branch", o jeito de as pilhas entrarem na main): o número vem do assunto e o
 * título da primeira linha do corpo, onde o GitHub grava o título do PR. Sem corpo, o título vira o nome do branch.
 * Outros merges ("Merge branch 'main' into …") → null.
 */
export function parseCommit(subject, body = '') {
  const merge = subject.match(/^Merge pull request #(\d+) from \S+?\/(\S+)\s*$/);
  if (!merge) return parseSubject(subject);
  const [, number, branch] = merge;
  const first = body
    .split('\n')
    .map((l) => l.trim())
    .find(Boolean);
  if (!first) return { type: 'outros', scopes: [], title: branch, number };
  return parseSubject(`${first} (#${number})`);
}

export function parseSubject(subject) {
  const pr = subject.match(/^(.*?)\s*\(#(\d+)\)$/);
  if (!pr) return null;
  const [, text, number] = pr;
  const m = text.match(/^(\w+)(?:\(([^)]*)\))?!?:\s*(.+)$/);
  // só tipo convencional conhecido; "Carteira: …" ou "API: …" é título, não tipo, e fica inteiro
  if (!m || !KINDS.some(([, types]) => types.includes(m[1])))
    return { type: 'outros', scopes: [], title: text.trim(), number };
  return { type: m[1], scopes: (m[2] ?? '').split(',').map((s) => s.trim()), title: m[3], number };
}

/** Área pela primeira área do PR que bate, nesta ordem (do mais específico ao mais geral). */
export const AREAS = [
  ['Fórmula 1', ['f1', 'race', 'formula-1', 'pilotos']],
  ['Onde assistir e grades', ['wtw', 'onde-assistir', 'grade', 'lineups', 'canais', 'channel-list']],
  ['Vídeos relacionados', ['related', 'videos', 'vídeos']],
  ['IA e custos', ['ai', 'ia', 'agents', 'llm', 'stakes', 'context', 'titulos']],
  ['Painel e revisão', ['ajustes', 'revisao', 'review', 'painel', 'ops', 'operacao']],
  [
    'Dados e ingestão',
    [
      'ingestion',
      'ingestor',
      'scheduler',
      'assets',
      'nomes',
      'pessoas',
      'perfis',
      'sync',
      'geo',
      'quality',
      'qualidade',
    ],
  ],
  ['API', ['api', 'contracts', 'webhooks', 'widgets']],
  ['App e navegação', ['demo', 'site', 'console', 'explorar', 'nav', 'live']],
  ['Infra e qualidade', ['infra', 'ci', 'smoke', 'deps', 'docker', 'db', 'test', 'tests']],
];
export const areaOf = (pr) =>
  AREAS.find(([, keys]) => pr.scopes.some((s) => keys.includes(s)))?.[0] ?? 'Geral';
export const KINDS = [
  ['Novidades', ['feat']],
  ['Correções', ['fix']],
  ['Bastidores', ['chore', 'docs', 'refactor', 'perf', 'test', 'ci', 'style', 'build']],
];

/** Seções em Markdown: novidades, correções e bastidores por área; o resto em "Outros". */
export function renderSections(prs, repoUrl) {
  const line = (pr) =>
    `- ${pr.title.charAt(0).toUpperCase()}${pr.title.slice(1)} ([#${pr.number}](${repoUrl}/pull/${pr.number}))`;
  const sections = [];
  for (const [kind, types] of KINDS) {
    const list = prs.filter((p) => types.includes(p.type));
    if (!list.length) continue;
    sections.push(`## ${kind}`);
    const byArea = new Map();
    for (const p of list) byArea.set(areaOf(p), [...(byArea.get(areaOf(p)) ?? []), p]);
    const order = [...AREAS.map(([a]) => a), 'Geral'];
    for (const area of order.filter((a) => byArea.has(a))) {
      sections.push(`### ${area}`, ...byArea.get(area).map(line), '');
    }
  }
  const others = prs.filter((p) => !KINDS.some(([, types]) => types.includes(p.type)));
  if (others.length) sections.push('## Outros', ...others.map(line), '');
  return sections;
}

/** Data AAAA-MM-DD no fuso do deploy. */
export function deployDate(now = new Date(), timeZone = DEPLOY_TIME_ZONE) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

const TAG_RE = /^deploy-(\d{4}-\d{2}-\d{2})\.(\d+)$/;

/** `deploy-2026-10-25.3` → { name, date: '2026-10-25', n: 3 }; outro nome → null. */
export function parseTagName(name) {
  const m = name.match(TAG_RE);
  return m ? { name, date: m[1], n: Number(m[2]) } : null;
}

/** Pelo nome, mais recente primeiro: data e número (10 depois de 9). Só desempate; a ordem vale pelo histórico. */
export const byTagDesc = (a, b) => (a.date === b.date ? b.n - a.n : a.date < b.date ? 1 : -1);

/**
 * Tags `deploy-*` do `git ls-remote --tags origin` (linhas "<sha>\trefs/tags/<nome>", e "<nome>^{}" com o
 * commit de uma tag anotada) → [{ name, date, n, sha }] com o sha do commit, mais recente primeiro.
 */
export function parseRemoteTags(lsRemote) {
  const byName = new Map();
  for (const row of lsRemote.split('\n').filter(Boolean)) {
    const [sha, ref] = row.split('\t');
    if (!ref?.startsWith('refs/tags/')) continue;
    const peeled = ref.endsWith('^{}');
    const tag = parseTagName(ref.slice('refs/tags/'.length).replace(/\^\{\}$/, ''));
    if (!tag) continue;
    // o commit (^{}) ganha do objeto da tag anotada; tag leve só tem a linha do commit
    if (peeled || !byName.has(tag.name)) byName.set(tag.name, { ...tag, sha });
  }
  return [...byName.values()].sort(byTagDesc);
}

/**
 * Tags no histórico publicado, mais recente primeiro pela posição do commit em `history` (os SHAs de
 * `git log --first-parent --format=%H <to>`, do mais novo ao mais velho), não pelo nome: tags do fluxo antigo
 * levam a data em UTC, e um deploy à noite ganhou o nome do dia seguinte, que passaria à frente das de depois.
 * Tag fora do histórico (commit que não é ancestral de `to`) fica de fora.
 */
export function orderByHistory(tags, history) {
  const pos = new Map(history.map((sha, i) => [sha, i]));
  return tags
    .filter((t) => pos.has(t.sha))
    .sort((a, b) => pos.get(a.sha) - pos.get(b.sha) || byTagDesc(a, b));
}

/** Títulos das seções de PRs nas notas (renderSections); a lista vai do primeiro deles até o marcador de versões. */
const PR_SECTION = /^## (Novidades|Correções|Bastidores|Outros)$/;

/**
 * Notas de uma release já publicada com a lista de PRs refeita (`--rewrite`): troca a contagem da primeira linha
 * ("· N PR(s) desde") e as seções de PRs, e guarda o resto (serviços publicados, avisos, marcador de versões). `note`
 * entra uma vez, depois da primeira linha; `fromLabel` troca o "desde `…`" (a lista é refeita desde essa tag). Sai sem
 * espaço no fim, para comparar com o corpo antigo. Sem a primeira linha no formato do gerador → null (não mexe).
 */
export function rewritePrList(body, count, sections, note, fromLabel) {
  const lines = body.replace(/\s+$/, '').split('\n');
  if (!/· \d+ PR\(s\) desde `[^`]*`/.test(lines[0])) return null;
  const head = lines[0].replace(
    /· \d+ PR\(s\) desde `([^`]*)`/,
    (_, label) => `· ${count} PR(s) desde \`${fromLabel ?? label}\``,
  );
  const markerAt = lines.findIndex((l) => l.startsWith('<!-- galaxie-versions:'));
  const end = markerAt < 0 ? lines.length : markerAt;
  const startAt = lines.findIndex((l, i) => i > 0 && i < end && PR_SECTION.test(l));
  const start = startAt < 0 ? end : startAt;
  const before = lines.slice(1, start);
  while (before.length && before.at(-1) === '') before.pop();
  if (note && !before.includes(note)) before.unshift('', note);
  return [head, ...before, '', ...sections, ...(markerAt < 0 ? [] : lines.slice(markerAt))]
    .join('\n')
    .replace(/\s+$/, '');
}

/**
 * Tags sem release, cada uma com a anterior no histórico (de onde partem as notas dela), da mais velha à mais nova.
 * `tags` na ordem de orderByHistory; a primeira tag do histórico não tem anterior e fica de fora.
 */
export function missingReleases(tags, released) {
  const has = new Set(released);
  return tags
    .map((tag, i) => ({ tag, previous: tags[i + 1] }))
    .filter(({ tag, previous }) => previous && !has.has(tag.name))
    .reverse();
}

/**
 * Próxima tag do dia: o maior N já usado no dia (no GitHub ou só local) + 1. Pelo maior e não pela contagem, para
 * um buraco na sequência não repetir um nome que já existe.
 */
export function nextTag(names, today) {
  const used = names
    .map(parseTagName)
    .filter((t) => t && t.date === today)
    .map((t) => t.n);
  const n = Math.max(0, ...used) + 1;
  return { tag: `deploy-${today}.${n}`, n };
}

/**
 * Serviços que rodam cada imagem (o deploy informa os serviços trocados; a versão é da imagem). O resto é 1 para 1. A
 * imagem da demo roda como `site` e `console` (#546); um deploy de um SHA anterior à divisão troca o serviço `demo`, que
 * conta como a própria imagem.
 */
export const IMAGE_SERVICES = {
  api: ['api', 'webhooks', 'migrate'],
  demo: ['site', 'console'],
  ingestor: ['ingestor', 'agents', 'worker'],
};

const short = (tag) => tag.slice(0, 10);

/** "api=in-abc demo=in-def" → [['api', 'in-abc'], ['demo', 'in-def']]. */
export const parseVersions = (text) =>
  (text ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((pair) => pair.split('='))
    .filter(([name, tag]) => name && tag);

const MARKER_RE = /<!-- galaxie-versions: ([^>]*?) -->/;

/** A linha invisível no fim das notas, com as tags inteiras: a release seguinte lê dela a tag anterior de cada imagem. */
export const versionsMarker = (versions) => {
  const pairs = parseVersions(versions);
  return pairs.length ? `<!-- galaxie-versions: ${pairs.map((p) => p.join('=')).join(' ')} -->` : undefined;
};

/**
 * As versões gravadas numa release: o marcador, ou, nas notas de antes dele, a linha "SHA `abc` · `api` in-abc (trocada)"
 * (tags cortadas em 10 caracteres, o bastante para comparar). Sem nenhum dos dois, undefined.
 */
export function previousVersions(body) {
  const marker = (body ?? '').match(MARKER_RE);
  if (marker) return marker[1];
  const legacy = (body ?? '').split('\n').find((line) => line.startsWith('SHA `'));
  if (!legacy) return undefined;
  const pairs = [...legacy.matchAll(/`([\w-]+)` ((?:in-)?[0-9a-f]+)/g)].map((m) => `${m[1]}=${m[2]}`);
  return pairs.length ? pairs.join(' ') : undefined;
}

/**
 * A seção "Serviços publicados": uma linha por imagem com os serviços que a rodam, a versão (tag anterior → nova
 * quando trocou) e se o deploy a trocou ou não. `versions` = "api=in-abc demo=in-def" (a tag no ar agora);
 * `swapped` = os serviços que o deploy trocou, separados por espaço; `previous` = as versões do deploy anterior,
 * no formato de `versions` (sem elas, a troca sai sem a tag anterior). Serviço trocado que não roda nenhuma dessas
 * imagens (a `maintenance`, por exemplo, que é de terceiros) ganha a própria linha. Vazio sem versões.
 */
export function servicesSection(versions, swapped = '', previous = '') {
  const pairs = parseVersions(versions);
  if (!pairs.length) return undefined;
  const changed = new Set(swapped.split(/\s+/).filter(Boolean));
  const before = new Map(parseVersions(previous));
  const code = (items) => items.map((i) => `\`${i}\``).join(', ');
  const rows = pairs.map(([name, tag]) => {
    const services = IMAGE_SERVICES[name] ?? [name];
    const old = before.get(name);
    let state = 'sem troca';
    let version = `\`${short(tag)}\``;
    if (changed.has(name) || services.some((s) => changed.has(s))) {
      if (!old) state = 'trocada (anterior não registrada)';
      else if (short(old) === short(tag)) state = 'trocada (mesma versão)';
      else {
        state = 'trocada';
        version = `\`${short(old)}\` → \`${short(tag)}\``;
      }
    }
    return `| ${code(services)} | ${version} | ${state} |`;
  });
  const covered = new Set(pairs.flatMap(([name]) => [name, ...(IMAGE_SERVICES[name] ?? [])]));
  for (const service of [...changed].filter((s) => !covered.has(s))) {
    rows.push(`| \`${service}\` | sem imagem nossa | trocada |`);
  }
  return ['## Serviços publicados', '', '| Serviço | Versão | Situação |', '|---|---|---|', ...rows].join(
    '\n',
  );
}

/** Portão pulado no disparo (dump ou CI) e por quê (#2236); sem motivo, nada. */
export const reasonNote = (reason) => (reason?.trim() ? `**Portão pulado:** ${reason.trim()}` : undefined);

/** Título padrão da release a partir do nome da tag. */
export const titleOf = (tag) => `Deploy ${tag.date} nº ${tag.n}`;
