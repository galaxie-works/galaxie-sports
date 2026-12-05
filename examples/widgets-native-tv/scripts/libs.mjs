#!/usr/bin/env node
// Empacota o @galaxie/widgets-native e o @galaxie/widgets do monorepo em vendor/*.tgz, que o package.json instala.
// Roda antes do `npm install` (e de novo sempre que os pacotes mudarem). Quando o widgets-native estiver no npm, o
// app passa a usar a versão publicada; o @galaxie/widgets continua daqui, só pelos dados de prévia (sem chave).
import { execFileSync } from 'node:child_process';
import { mkdirSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const vendor = fileURLToPath(new URL('../vendor/', import.meta.url));
mkdirSync(vendor, { recursive: true });

for (const [pkg, out] of [
  ['@galaxie/widgets', 'galaxie-widgets.tgz'],
  ['@galaxie/widgets-native', 'galaxie-widgets-native.tgz'],
]) {
  execFileSync('pnpm', ['--filter', pkg, 'build'], { cwd: root, stdio: 'inherit' });
  const [file] = execFileSync('pnpm', ['--filter', pkg, 'pack', '--pack-destination', vendor], {
    cwd: root,
    encoding: 'utf8',
  })
    .trim()
    .split('\n')
    .filter((l) => l.endsWith('.tgz'))
    .slice(-1);
  renameSync(file.startsWith('/') ? file : `${vendor}${file}`, `${vendor}${out}`);
  console.log(`libs: ${pkg} → vendor/${out}`);
}
