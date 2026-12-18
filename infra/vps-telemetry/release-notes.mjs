#!/usr/bin/env node
/**
 * Notas de versão do deploy: publica no GitHub uma release com a tag `deploy-AAAA-MM-DD.N` (data em Brasília) no
 * commit publicado, com os PRs que entraram desde a tag anterior, agrupados em novidades e correções e por área. O
 * texto é o título de cada PR (squash merge: o assunto do commit; merge commit de pilha: a primeira linha do corpo), sem
 * edição à mão. Lógica pura em
 * release-notes-lib.mjs.
 *
 *   node infra/vps-telemetry/release-notes.mjs --to <sha>                        # chamado pelo deploy.sh
 *   node infra/vps-telemetry/release-notes.mjs --to <sha> --from <ref> --title "…"  # retroativa
 *   node infra/vps-telemetry/release-notes.mjs --to <sha> --dry                  # só imprime as notas
 *   ... --versions "api=in-abc demo=in-def" --swapped "demo"                     # o deploy: seção "Serviços publicados"
 *   ... --previous "api=in-xyz demo=in-def"                                      # versões do deploy anterior (padrão: as da release dele)
 *   ... --reason "sem dump: ..."                                                # portão pulado no disparo e por quê
 *   node infra/vps-telemetry/release-notes.mjs --rewrite deploy-A,deploy-B [--dry]   # refaz a lista de PRs de releases já publicadas
 *
 * - Tag e release saem juntas (`gh release create --target`, a tag nasce no GitHub): sem tag local, nem tag
 *   publicada sem release se a criação falhar. Tags e numeração vêm do GitHub (`git ls-remote`), não do clone;
 *   a tag anterior é a mais nova no histórico (first-parent) do commit publicado.
 * - Tags `deploy-*` ainda sem release (publicação que falhou no fluxo antigo) são concluídas antes, cada uma com os
 *   PRs dela e sem virar a "Latest"; senão as notas desses PRs se perderiam.
 * - Sem PR novo desde a última tag (redeploy do mesmo código), não cria tag nem release.
 * - "Serviços publicados": cada imagem com a tag anterior → nova, trocada ou "sem troca". A tag anterior vem da release do
 *   deploy anterior (um marcador no fim das notas, ou a linha de versões das notas antigas) ou de --previous.
 * Requer o gh autenticado com permissão de escrita no repositório.
 */
import { execFileSync } from 'node:child_process';
import {
  deployDate,
  missingReleases,
  nextTag,
  orderByHistory,
  parseCommit,
  parseRemoteTags,
  renderSections,
  rewritePrList,
  titleOf,
  previousVersions,
  reasonNote,
  servicesSection,
  versionsMarker,
} from './release-notes-lib.mjs';

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const dry = args.includes('--dry');
const run = (cmd, a, input) =>
  // maxBuffer: o log traz o corpo dos commits (a descrição do PR no squash), mais de 1 MiB em ~150 PRs
  execFileSync(cmd, a, {
    encoding: 'utf8',
    input,
    stdio: ['pipe', 'pipe', 'pipe'],
    maxBuffer: 256 * 1024 * 1024,
  }).trim();
const git = (...a) => run('git', a);

const repo = run('gh', ['repo', 'view', '--json', 'url', '--jq', '.url']);

/** PRs que entraram na main em from..to (first-parent): squash merge e merge commit de pilha. */
const prsBetween = (from, to) =>
  // assunto e corpo de cada commit (separados por \x1f, commits por \x1e): o merge commit de uma pilha traz o
  // título do PR no corpo, não no assunto
  git('log', '--first-parent', '--format=%s%x1f%b%x1e', `${from}..${to}`)
    .split('\x1e')
    .map((c) => c.replace(/^\n+/, ''))
    .filter(Boolean)
    .map((c) => parseCommit(...c.split('\x1f')))
    .filter(Boolean);

/** Publica (ou, com --dry, imprime) a release de `tag` com os PRs de from..to. */
const publish = ({ tag, title, from, fromLabel, to, existingTag, note, marker }) => {
  const prs = prsBetween(from, to);
  if (!prs.length) {
    console.log(`release: nenhum PR entre ${fromLabel} e ${to.slice(0, 7)}; sem tag nem release`);
    return;
  }
  const body = [
    `Publicado na produção: \`${to.slice(0, 7)}\` · ${prs.length} PR(s) desde \`${fromLabel}\`.`,
    ...(note ? ['', note] : []),
    '',
    ...renderSections(prs, repo),
    ...(marker ? [marker] : []),
  ].join('\n');
  if (dry) {
    console.log(`${tag} — ${title}\n\n${body}\n`);
    return;
  }
  // tag nova: o GitHub cria a tag no commit junto com a release (as duas ou nenhuma). Tag antiga concluída agora
  // não vira a "Latest" do GitHub (seria a de data de criação mais nova)
  const target = existingTag ? ['--verify-tag', '--latest=false'] : ['--target', to];
  run('gh', ['release', 'create', tag, '--title', title, '--notes-file', '-', ...target], body);
  console.log(`release ${tag}: ${prs.length} PR(s) — ${repo}/releases/tag/${tag}`);
};

const to = git('rev-parse', opt('to') ?? 'origin/main');
const remoteTags = parseRemoteTags(git('ls-remote', '--tags', 'origin', 'refs/tags/deploy-*'));
// anterior = a tag mais nova no histórico do commit publicado (o nome não serve: as antigas têm data UTC)
const history = git('log', '--first-parent', '--format=%H', to).split('\n').filter(Boolean);
const tags = orderByHistory(remoteTags, history);

// --rewrite tag1,tag2: refaz a lista de PRs de releases já publicadas (notas antigas sem os PRs de merge commit,
// #2437), cada uma desde a tag anterior no histórico. Mexe só na contagem e nas seções de PRs; com --dry só imprime.
if (opt('rewrite')) {
  let failed = 0;
  for (const name of opt('rewrite').split(',').filter(Boolean)) {
    const i = tags.findIndex((t) => t.name === name);
    const previous = tags[i + 1];
    if (i < 0 || !previous) {
      console.error(`release: ${name} não está no histórico de ${to.slice(0, 7)} ou não tem tag anterior`);
      failed++;
      continue;
    }
    const prs = prsBetween(previous.sha, tags[i].sha);
    if (!prs.length) {
      console.error(`release: nenhum PR entre ${previous.name} e ${name}; nada alterado`);
      failed++;
      continue;
    }
    const sections = renderSections(prs, repo);
    const note =
      opt('note') ??
      '_Lista de PRs refeita depois do deploy: os PRs que entraram por merge commit tinham ficado de fora._';
    try {
      const old = run('gh', ['release', 'view', name, '--json', 'body', '--jq', '.body']).replace(/\s+$/, '');
      // sem o aviso primeiro: lista igual à publicada não leva edição nem aviso falso
      const same = rewritePrList(old, prs.length, sections, undefined, previous.name);
      if (same === null) {
        console.error(`release: ${name} não tem as notas no formato do gerador; nada alterado`);
        failed++;
        continue;
      }
      if (same === old) {
        console.log(`release ${name}: lista já completa (${prs.length} PR(s))`);
        continue;
      }
      const body = rewritePrList(old, prs.length, sections, note, previous.name);
      if (dry) console.log(`${name}\n\n${body}\n`);
      else {
        run('gh', ['release', 'edit', name, '--notes-file', '-'], body);
        console.log(`release ${name}: lista refeita, ${prs.length} PR(s)`);
      }
    } catch (err) {
      console.error(
        `release: ${name} falhou (${
          String(err.stderr || err.message)
            .trim()
            .split('\n')[0]
        })`,
      );
      failed++;
    }
  }
  process.exit(failed ? 1 : 0);
}

// tags publicadas sem release (no fluxo antigo, o `gh release create` falhava depois do push da tag): todas são
// concluídas, da mais velha à mais nova, antes da nova. Uma lista só de releases, não uma chamada por tag.
const [latest] = tags;
if (!opt('from')) {
  const released = run('gh', [
    'release',
    'list',
    '--limit',
    '1000',
    '--json',
    'tagName',
    '--jq',
    '.[].tagName',
  ])
    .split('\n')
    .filter(Boolean);
  for (const { tag: orphan, previous } of missingReleases(tags, released)) {
    console.log(`release: ${orphan.name} está sem release; concluindo`);
    publish({
      tag: orphan.name,
      title: titleOf(orphan),
      from: previous.sha,
      fromLabel: previous.name,
      to: orphan.sha,
      existingTag: true,
      note: '_Release concluída depois do deploy: a publicação original falhou._',
    });
  }
}

const fromRef = opt('from');
const from = fromRef ? git('rev-parse', fromRef) : latest?.sha;
if (!from) {
  console.error('release: nenhuma tag deploy-* ainda; passe --from <ref> na primeira vez');
  process.exit(1);
}
const fromLabel = fromRef ? (fromRef.startsWith('deploy-') ? fromRef : from.slice(0, 7)) : latest.name;

const today = deployDate();
const localTags = git('tag', '--list', 'deploy-*').split('\n').filter(Boolean);
const { tag: autoTag, n } = nextTag([...remoteTags.map((t) => t.name), ...localTags], today);
const tag = opt('tag') ?? autoTag;
// as versões do deploy anterior, para mostrar "tag anterior → nova": --previous, ou as da release da tag anterior
const previousTag = fromRef ? (fromRef.startsWith('deploy-') ? fromRef : undefined) : latest?.name;
const readPrevious = () => {
  if (opt('previous') !== undefined) return opt('previous');
  if (!previousTag) return undefined;
  try {
    return previousVersions(run('gh', ['release', 'view', previousTag, '--json', 'body', '--jq', '.body']));
  } catch {
    return undefined; // sem a release anterior (ou sem rede), a troca sai sem a tag anterior
  }
};
const versions = opt('versions');
publish({
  tag,
  title: opt('title') ?? `Deploy ${today} nº ${n}`,
  from,
  fromLabel,
  to,
  note:
    [
      reasonNote(opt('reason')),
      servicesSection(versions, opt('swapped'), versions ? readPrevious() : undefined),
    ]
      .filter(Boolean)
      .join('\n\n') || undefined,
  marker: versionsMarker(versions),
});
