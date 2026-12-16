/**
 * Tradutor da base de conhecimento (#2082): `pnpm --filter @galaxie/ai-agents knowledge:translate`.
 * Traduz o texto livre de todo time, seleção, piloto e clássico que ainda não existe em português, espanhol ou
 * inglês para `data/knowledge/i18n/<locale>.yaml`: a que passa nas conferências (original aprovado) entra `approved` e vai
 * ao ar; a reprovada ou de original em revisão entra `draft` para o painel (opção A, 16/12/2026).
 * Padrão: dry-run, que grava report.md, changes.diff e os YAML propostos em --saida (padrão: diretório temporário).
 * --gravar escreve direto em data/knowledge (para abrir o PR à mão).
 * Outras flags: --locale pt-BR|es|en (repetível; padrão os três) · --limite <n> (itens traduzidos, padrão 50).
 */
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { closeDb } from '@galaxie/db';
import { DEFAULT_KNOWLEDGE_DIR, loadKnowledge, type TextLocale } from '@galaxie/knowledge';
import {
  applyTranslations,
  missingTranslations,
  translateItem,
  translationReport,
  TRANSLATION_TARGETS,
  type TranslationResult,
} from '../translate/translate.js';
import { dbFromEnv, intFlag, llmOrNull } from './common.js';

const { values } = parseArgs({
  options: {
    locale: { type: 'string', multiple: true },
    limite: { type: 'string' },
    saida: { type: 'string' },
    gravar: { type: 'boolean', default: false },
  },
  strict: true,
});
const targets = (values.locale?.length ? values.locale : TRANSLATION_TARGETS) as TextLocale[];
for (const t of targets)
  if (!TRANSLATION_TARGETS.includes(t))
    throw new Error(`--locale ${t}: use ${TRANSLATION_TARGETS.join(', ')}`);

const db = dbFromEnv();
try {
  const llm = await llmOrNull(false, db, 'curator', 'curator');
  if (!llm) throw new Error('Sem LLM não há tradução: confira a função de IA do curador em Ajustes → IA.');
  const kb = await loadKnowledge(DEFAULT_KNOWLEDGE_DIR);
  const todo = missingTranslations(kb, targets);
  const limit = intFlag(values.limite, 'limite') ?? 50;
  const results: TranslationResult[] = [];
  for (const { target, source } of todo.slice(0, limit))
    results.push(await translateItem(llm, source, target));
  const changes = await applyTranslations(kb, results);
  console.log(translationReport(results, changes, Math.max(0, todo.length - limit)));
  const base = values.gravar
    ? DEFAULT_KNOWLEDGE_DIR
    : values.saida
      ? resolve(values.saida)
      : await mkdtemp(join(tmpdir(), `galaxie-translate-${new Date().toISOString().slice(0, 10)}-`));
  for (const [rel, text] of Object.entries(changes.files)) {
    await mkdir(dirname(join(base, rel)), { recursive: true });
    await writeFile(join(base, rel), text);
  }
  if (!values.gravar) {
    await writeFile(
      join(base, 'report.md'),
      translationReport(results, changes, todo.length - results.length),
    );
    await writeFile(join(base, 'changes.diff'), changes.diff);
    console.log(`Dry-run: nada foi alterado em data/knowledge. Saída em ${base}.`);
  } else console.log(`Gravado em ${base}: ${Object.keys(changes.files).join(', ') || 'nada'}.`);
} finally {
  await closeDb(db);
}
