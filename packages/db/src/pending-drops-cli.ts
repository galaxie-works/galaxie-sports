/**
 * Check de drift com colunas pendentes de `contrair` (#1928): a migration que o `drizzle-kit generate` acabou de
 * gerar no CI só pode tirar colunas listadas em `pending-drops.txt` (ver dropped-columns.ts).
 *   node packages/db/dist/pending-drops-cli.js <pending-drops.txt> <migração-gerada.sql>...
 * Saída 0 quando todo o drift é esperado; 1 quando há outra mudança, que pede `pnpm db:generate` commitado.
 */
import { existsSync, readFileSync } from 'node:fs';
import { parsePendingDrops, unexpectedDrift } from './dropped-columns.js';

const [pendingFile, ...files] = process.argv.slice(2);
if (!pendingFile || files.length === 0) {
  console.error('uso: pending-drops-cli.js <pending-drops.txt> <migração-gerada.sql>...');
  process.exit(2);
}
const pending = existsSync(pendingFile)
  ? parsePendingDrops(readFileSync(pendingFile, 'utf8'))
  : new Set<string>();
let bad = 0;
for (const file of files) {
  for (const statement of unexpectedDrift(readFileSync(file, 'utf8'), pending)) {
    bad += 1;
    console.log(`${file}: ${statement}`);
  }
}
if (bad) process.exit(1);
console.log(`Drift só com colunas que esperam o contrair (${[...pending].join(', ')}).`);
