#!/usr/bin/env node
// Embute o núcleo dos widgets (`@galaxie/widgets/model`) no dist deste pacote, depois do tsc.
//
// O `@galaxie/widgets` é privado e não vai para o npm; o `model.ts` dele não importa nada (é a regra do arquivo),
// então basta copiar o `model.js` e o `model.d.ts` compilados para `dist/vendor/` e trocar o caminho dos imports
// no `.js` e no `.d.ts` de cada arquivo do dist. O pacote publicado não depende de nada além de react e react-native.
import { copyFileSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
// import, export ... from, import() ou require() de um pacote @galaxie/ (comentários não contam)
const IMPORTS_GALAXIE = /(?:\sfrom\s*|\bimport\(\s*|\brequire\(\s*|^\s*import\s*)['"]@galaxie\//m;
const dist = join(root, 'dist');
const vendor = join(dist, 'vendor');
const SPEC = '@galaxie/widgets/model';

const require = createRequire(join(root, 'package.json'));
const modelJs = require.resolve(SPEC);
const modelDts = modelJs.replace(/\.js$/, '.d.ts');

mkdirSync(vendor, { recursive: true });
copyFileSync(modelJs, join(vendor, 'model.js'));
copyFileSync(modelDts, join(vendor, 'model.d.ts'));

for (const file of ['model.js', 'model.d.ts']) {
  const text = readFileSync(join(vendor, file), 'utf8');
  if (/^\s*(?:import|export)\b[^;\n]*\sfrom\s*['"][^'"]+['"]\s*;?\s*$|\bimport\(\s*['"]|^\s*import\s*['"]/m.test(text)) {
    console.error(`vendor-model: ${file} importa outro módulo; o núcleo precisa continuar sem imports`);
    process.exit(1);
  }
}

const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? (path === vendor ? [] : walk(path)) : [path];
  });

let rewritten = 0;
for (const file of walk(dist)) {
  if (!/\.(?:js|d\.ts)$/.test(file)) continue;
  const text = readFileSync(file, 'utf8');
  if (!text.includes(SPEC)) continue;
  let rel = relative(dirname(file), join(vendor, 'model.js')).split(sep).join('/');
  if (!rel.startsWith('.')) rel = `./${rel}`;
  writeFileSync(file, text.replaceAll(`'${SPEC}'`, `'${rel}'`).replaceAll(`"${SPEC}"`, `"${rel}"`));
  rewritten += 1;
}

const leftover = walk(dist).filter((file) => IMPORTS_GALAXIE.test(readFileSync(file, 'utf8')));
if (leftover.length > 0) {
  console.error(`vendor-model: ainda há import de pacote @galaxie/ em ${leftover.map((f) => relative(root, f)).join(', ')}`);
  process.exit(1);
}
console.log(`vendor-model: núcleo copiado para dist/vendor, ${rewritten} arquivo(s) apontados para ele`);
