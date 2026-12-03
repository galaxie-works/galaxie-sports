/**
 * Gera o SQL da importação do Catálogo de Conquistas (#1275) a partir de `docs/gamificacao/catalogo/`:
 *   pnpm game:catalog:import                 # SQL na saída padrão, resumo na de erro
 *   pnpm game:catalog:import --out <arquivo> # grava o SQL no arquivo (o fim da migration de dados)
 * Roda antes o `_validar.mjs` do Catálogo e para se ele falhar. Não toca no banco: o SQL entra numa migration, que é
 * o caminho único para produção. Ver game-catalog.ts para as regras.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CatalogImportError,
  catalogImportSql,
  catalogImportSummary,
  type CatalogFileEntry,
  type CatalogFileLevel,
} from './game-catalog.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const CATALOG = join(ROOT, 'docs/gamificacao/catalogo');

const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const out = outIdx >= 0 ? args[outIdx + 1] : null;
if ((outIdx >= 0 && !out) || args.length !== (outIdx >= 0 ? 2 : 0)) {
  console.error('uso: game-catalog-cli.js [--out <arquivo.sql>]');
  process.exit(2);
}

try {
  execFileSync(process.execPath, [join(CATALOG, '_validar.mjs')], { stdio: ['ignore', 'ignore', 'inherit'] });
} catch {
  console.error(
    'O validador do Catálogo falhou (node docs/gamificacao/catalogo/_validar.mjs). Nada foi gerado.',
  );
  process.exit(1);
}

const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;
const dir = join(CATALOG, 'conquistas');
const entries = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .flatMap((f) => readJson<CatalogFileEntry[]>(join(dir, f)));
const levels = readJson<CatalogFileLevel[]>(join(CATALOG, 'cosmeticos/niveis.json'));

try {
  const sql = catalogImportSql(entries, levels);
  if (out) writeFileSync(out, sql);
  else process.stdout.write(sql);
  const s = catalogImportSummary(entries);
  console.error(
    `Catálogo: ${s.total} Conquistas, ${s.activeInCatalog} ativas no Catálogo, ${s.activeInDb} ativas no banco.`,
  );
  for (const [reason, n] of s.heldByEngine) console.error(`  ${n} × ${reason}`);
} catch (err) {
  if (err instanceof CatalogImportError) {
    console.error(`Importação recusada:\n${err.message}`);
    process.exit(1);
  }
  throw err;
}
