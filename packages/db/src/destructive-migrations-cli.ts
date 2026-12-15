/**
 * Procura declarações que contraem o schema nas migrations novas de um PR (ver destructive-migrations.ts). Usado
 * no CI, com os `.sql` que o PR acrescenta em packages/db/drizzle:
 *   node packages/db/dist/destructive-migrations-cli.js [--allowed | --warn] [--schema-dir=<pasta>] <arquivo.sql>...
 * Sem flag, achar uma declaração destrutiva é erro (saída 1). `--allowed` é o PR com o rótulo `contrair`: lista e
 * passa. `--warn` é a fila de merge e o push na main, onde o PR já passou pelo check: só avisa.
 * Também confere as migrations marcadas com `-- galaxie:concurrently` (só CREATE INDEX IF NOT EXISTS), para o erro
 * aparecer no PR e não no migrate do deploy.
 * Com `--schema-dir` (o `packages/db/src/schema` da base do PR), um `DROP COLUMN` de coluna que esse schema ainda
 * declara também é erro, com ou sem o rótulo: o insert do drizzle da versão antiga nomeia a coluna (dropped-columns.ts).
 * `CHECK`/`FOREIGN KEY` em tabela existente sem `NOT VALID` só gera aviso, em qualquer modo (#2099).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { concurrentIndexesOf, isConcurrentMigration } from './concurrent-indexes.js';
import { destructiveStatements, validatingConstraints } from './destructive-migrations.js';
import { droppedColumns, stillDeclared, type SchemaSource } from './dropped-columns.js';

const RULE =
  'Migration que contrai o schema só entra num PR próprio, com o rótulo `contrair`, depois do deploy que parou de usar ' +
  'o que sai (docs/runbooks/migrations.md). Para só acrescentar (coluna opcional ou com DEFAULT, tabela, índice) ' +
  'não precisa de rótulo: reescreva a migration para expandir e deixe a contração para o PR seguinte.';

const SCHEMA_RULE =
  'A coluna ainda está no schema do drizzle da base, e o insert do drizzle nomeia toda coluna declarada: nos segundos ' +
  'entre o migrate e a troca, a versão antiga falha ao inserir na tabela. Tire a coluna de packages/db/src/schema ' +
  'num PR anterior (sem migration), faça o deploy dele e só então o `contrair` (docs/runbooks/migrations.md).';

const VALIDATE_RULE =
  'valida a tabela inteira segurando a trava (no FK, também a escrita na tabela referenciada). Acrescente com ' +
  '`NOT VALID` e faça o `VALIDATE CONSTRAINT` numa migration seguinte, como a 0277 (docs/runbooks/migrations.md).';

const args = process.argv.slice(2);
const schemaArg = args.find((a) => a.startsWith('--schema-dir='));
const schemaDir = schemaArg?.slice('--schema-dir='.length);
const flags = args.filter((a) => a.startsWith('--') && a !== schemaArg);
const files = args.filter((a) => !a.startsWith('--'));
const unknown = flags.filter((f) => f !== '--allowed' && f !== '--warn');
if (unknown.length || flags.length > 1 || schemaDir === '') {
  console.error(
    'uso: destructive-migrations-cli.js [--allowed | --warn] [--schema-dir=<pasta>] <arquivo.sql>...',
  );
  process.exit(2);
}
const level = flags[0] === '--allowed' ? 'notice' : flags[0] === '--warn' ? 'warning' : 'error';
const github = process.env.GITHUB_ACTIONS === 'true';

const report = (file: string, line: number, message: string, lvl = level) =>
  console.log(github ? `::${lvl} file=${file},line=${line}::${message}` : `${file}:${line}: ${message}`);

const schemaSources = (dir: string): SchemaSource[] =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    // o nome que aparece é o do repositório, não o da cópia temporária da base
    .map((f) => ({ file: `packages/db/src/schema/${f}`, text: readFileSync(join(dir, f), 'utf8') }));
const sources = schemaDir ? schemaSources(schemaDir) : [];

let destructive = 0;
let invalid = 0;
let declared = 0;
for (const file of files) {
  const text = readFileSync(file, 'utf8');
  if (isConcurrentMigration(text)) {
    try {
      concurrentIndexesOf(text);
    } catch (err) {
      invalid += 1;
      report(file, 1, (err as Error).message, 'error');
    }
  }
  for (const s of destructiveStatements(text)) {
    destructive += 1;
    report(file, s.line, `${s.rule}: ${s.excerpt}`);
  }
  for (const v of validatingConstraints(text))
    report(file, v.line, `${v.rule}: ${v.excerpt}. ${VALIDATE_RULE}`, 'warning');
  for (const d of stillDeclared(droppedColumns(text), sources)) {
    declared += 1;
    report(
      file,
      d.line,
      `${d.schema}.${d.table}.${d.column} ainda está em ${d.file}. ${SCHEMA_RULE}`,
      level === 'warning' ? 'warning' : 'error',
    );
  }
}

if (invalid) process.exit(1);
if (declared && level !== 'warning') {
  console.error(
    `${declared} coluna(s) removida(s) que o schema do drizzle da base ainda declara. ${SCHEMA_RULE}`,
  );
  process.exit(1);
}
if (!destructive) {
  console.log(`${files.length} migration(s) nova(s), nenhuma contrai o schema.`);
} else if (level === 'error') {
  console.error(
    `${destructive} declaração(ões) que contrai(em) o schema, e o PR não tem o rótulo \`contrair\`. ${RULE}`,
  );
  process.exit(1);
} else {
  console.log(
    `${destructive} declaração(ões) que contrai(em) o schema em ${files.length} migration(s) nova(s)` +
      (level === 'notice' ? ': PR com o rótulo `contrair`.' : ': conferido no PR (aqui só aviso).'),
  );
}
