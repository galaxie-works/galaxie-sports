/**
 * Agente Curador Semântico: `pnpm --filter @galaxie/ai-agents curator:run --dry-run`.
 * Padrão (e --dry-run): grava proposals.json, report.md, changes.diff e os YAML propostos em
 * --saida (padrão: diretório temporário). --open-pr aplica num branch novo e abre o PR com `gh`.
 * --pr-api abre o PR pela API do GitHub (job agendado `curator-run`, semanal, sem checkout nem `gh`): precisa de
 * CURATOR_GITHUB_TOKEN; sem token, ou sem mudança aceita, só imprime o relatório e sai com 0.
 * Outras flags: --tier <n> (padrão 1) · --limite <n> (lacunas pesquisadas, padrão 10) · --sem-llm.
 */
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { closeDb } from '@galaxie/db';
import { DEFAULT_KNOWLEDGE_DIR, loadKnowledge } from '@galaxie/knowledge';
import { curatorGithubFromEnv, openCuratorPrViaApi, pendingCuratorPr } from '../curator/github.js';
import { openCuratorPr, runCurator, writeDryRun } from '../curator/run.js';
import { dbFromEnv, intFlag, llmOrNull } from './common.js';

const { values } = parseArgs({
  options: {
    'dry-run': { type: 'boolean', default: false },
    'open-pr': { type: 'boolean', default: false },
    'pr-api': { type: 'boolean', default: false },
    saida: { type: 'string' },
    tier: { type: 'string' },
    limite: { type: 'string' },
    'sem-llm': { type: 'boolean', default: false },
  },
  strict: true,
});
const modes = [values['dry-run'], values['open-pr'], values['pr-api']].filter(Boolean).length;
if (modes > 1) throw new Error('Use só um de --dry-run, --open-pr e --pr-api.');
// sem token não há PR: falha antes de gastar o LLM (o job agendado sai com 0 e o painel mostra o aviso)
const github = values['pr-api'] ? curatorGithubFromEnv() : null;
if (values['pr-api'] && !github) {
  console.warn(
    'CURATOR_GITHUB_TOKEN vazio: o curador agendado não roda sem o token do PR (nada foi pesquisado).',
  );
  process.exit(0);
}
if (github) {
  const pending = await pendingCuratorPr(github);
  if (pending) {
    console.log(`Já há PR do curador aberto (${pending}): nada pesquisado até a revisão dele.`);
    process.exit(0);
  }
}

const db = dbFromEnv();
try {
  const llm = await llmOrNull(values['sem-llm'], db, 'curator', 'curator');
  // na imagem a base fica em /srv/data/knowledge (KNOWLEDGE_DIR), não ao lado do dist do pacote
  const knowledgeDir = process.env.KNOWLEDGE_DIR ? resolve(process.env.KNOWLEDGE_DIR) : DEFAULT_KNOWLEDGE_DIR;
  const kb = await loadKnowledge(knowledgeDir);
  const tier = intFlag(values.tier, 'tier');
  const limit = intFlag(values.limite, 'limite');
  const result = await runCurator(db, kb, {
    llm,
    ...(tier !== undefined ? { maxTier: tier } : {}),
    ...(limit !== undefined ? { limit } : {}),
  });
  console.log(result.report);
  if (github) {
    if (!result.changes.files.size) console.log('Nenhuma mudança aceita: nenhum PR aberto.');
    else {
      const pr = await openCuratorPrViaApi(github, {
        files: result.changes.files,
        originals: result.changes.originals,
        report: result.report,
      });
      if (pr.kind === 'opened') {
        console.log(`PR aberto (rascunho): ${pr.url}`);
        if (pr.skippedStale.length)
          console.log(`Fora do PR (mudaram na base depois da cópia lida): ${pr.skippedStale.join(', ')}`);
      } else if (pr.kind === 'open_pr_exists')
        console.log(`Já há PR do curador aberto (${pr.url}): nenhum PR novo até a revisão dele.`);
      else
        console.log(
          `Todos os arquivos mudaram na base depois da cópia lida: nenhum PR (${pr.skippedStale.join(', ')}).`,
        );
    }
  } else if (values['open-pr']) {
    const url = await openCuratorPr(result, {
      repoRoot: resolve(knowledgeDir, '..', '..'),
      knowledgeDir,
    });
    console.log(`PR aberto: ${url}`);
  } else {
    const out = values.saida
      ? resolve(values.saida)
      : await mkdtemp(join(tmpdir(), `galaxie-curator-${new Date().toISOString().slice(0, 10)}-`));
    const files = await writeDryRun(out, result);
    console.log(
      `Dry-run: nada foi alterado em data/knowledge. Saída em ${out} (${files.length} arquivo(s)).`,
    );
  }
} finally {
  await closeDb(db);
}
