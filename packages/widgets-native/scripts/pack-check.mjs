#!/usr/bin/env node
// Confere o que o `npm publish` levaria: só dist, licença, changelog e README; nenhum import de pacote @galaxie/
// (o @galaxie/widgets é privado) e nenhuma dependência além das peers. Roda no prepublishOnly e no CI.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
// import, export ... from, import() ou require() de um pacote @galaxie/ (comentários não contam)
const IMPORTS_GALAXIE = /(?:\sfrom\s*|\bimport\(\s*|\brequire\(\s*|^\s*import\s*)['"]@galaxie\//m;
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const problems = [];

if (pkg.private) problems.push('package.json ainda tem "private": true');
if (pkg.dependencies && Object.keys(pkg.dependencies).length > 0) {
  problems.push(`dependências de runtime não são permitidas (só peers): ${Object.keys(pkg.dependencies).join(', ')}`);
}
if (pkg.license !== 'SEE LICENSE IN LICENSE.md') problems.push('a licença precisa apontar para o LICENSE.md');

const [report] = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: root, encoding: 'utf8' }));
const paths = report.files.map((f) => f.path);
for (const required of ['LICENSE.md', 'CHANGELOG.md', 'README.md', 'package.json', 'dist/index.js', 'dist/index.d.ts', 'dist/vendor/model.js', 'dist/vendor/model.d.ts']) {
  if (!paths.includes(required)) problems.push(`falta ${required} no pacote`);
}
const stray = paths.filter((p) => !/^(?:dist\/|LICENSE\.md$|CHANGELOG\.md$|README\.md$|package\.json$)/.test(p));
if (stray.length > 0) problems.push(`arquivos fora da lista: ${stray.join(', ')}`);
const tests = paths.filter((p) => /\.test\.|test-setup/.test(p));
if (tests.length > 0) problems.push(`testes no pacote: ${tests.join(', ')}`);
for (const p of paths.filter((x) => x.startsWith('dist/'))) {
  if (IMPORTS_GALAXIE.test(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'))) problems.push(`${p} importa um pacote @galaxie/`);
}

if (problems.length > 0) {
  console.error(`pack:check falhou:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log(`pack:check ok: ${paths.length} arquivos, ${(report.unpackedSize / 1024).toFixed(0)} KB descompactado`);
