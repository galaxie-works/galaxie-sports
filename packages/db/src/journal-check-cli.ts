/**
 * Confere a ordem das migrations no journal e os snapshots de cada uma (ver journal.ts). Usado no CI:
 *   node packages/db/dist/journal-check-cli.js [--base <journal da base.json>]
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { journalProblems, snapshotProblems, type Journal, type SnapshotRef } from './journal.js';
import { migrationsFolder } from './migrate.js';

const read = (path: string): Journal => JSON.parse(readFileSync(path, 'utf8')) as Journal;

const args = process.argv.slice(2);
const i = args.indexOf('--base');
const basePath = i >= 0 ? args[i + 1] : undefined;
if (i >= 0 && !basePath) {
  console.error('uso: journal-check-cli.js [--base <arquivo>]');
  process.exit(2);
}

const head = read(join(migrationsFolder, 'meta', '_journal.json'));
const readSnapshot = (prefix: string): SnapshotRef | undefined => {
  const path = join(migrationsFolder, 'meta', `${prefix}_snapshot.json`);
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as SnapshotRef) : undefined;
};
const problems = [
  ...journalProblems(head, basePath ? read(basePath) : undefined),
  ...snapshotProblems(head, readSnapshot),
];
if (problems.length) {
  for (const p of problems) console.error(`journal de migrations: ${p}`);
  process.exit(1);
}
console.log(
  `journal de migrations em ordem: ${head.entries.length} migrations, snapshots encadeados${basePath ? ', base preservada' : ''}.`,
);
