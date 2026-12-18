#!/usr/bin/env node
// Empacota o embed HTML (`src/embed/entry.ts` + React) num script só, para `<script src=".../embed.js">`.
//
// Saídas (depois do tsc, em dist/):
//   - dist/embed.js            o script, minificado (para conferir o tamanho ou servir como arquivo);
//   - dist/embed-script.js     `EMBED_SCRIPT` (o mesmo script como texto) e `EMBED_VERSION` (hash curto),
//                              que a rota `/embed.js` da demo serve sem depender do disco em produção;
//   - dist/embed-meta.js       só `EMBED_VERSION` e `EMBED_INTEGRITY` (o hash SRI, `sha384-…`), leve para o navegador:
//                              o snippet com versão fixa e `integrity` (#2185) sai daqui sem levar o script junto.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const root = new URL('../', import.meta.url);
const out = (path) => new URL(path, root);

const result = await build({
  entryPoints: [fileURLToPath(new URL('src/embed/entry.ts', root))],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020'],
  platform: 'browser',
  jsx: 'automatic',
  legalComments: 'none',
  define: { 'process.env.NODE_ENV': '"production"' },
  write: false,
});

const code = result.outputFiles[0].text;
const version = createHash('sha256').update(code).digest('hex').slice(0, 12);
const banner = `/*! Galaxie Sports embed ${version} */\n`;
const script = banner + code;
// SRI (#2185): o hash do arquivo inteiro, como o navegador confere em <script integrity>
const integrity = `sha384-${createHash('sha384').update(script).digest('base64')}`;

mkdirSync(out('dist'), { recursive: true });
writeFileSync(out('dist/embed.js'), script);
writeFileSync(
  out('dist/embed-script.js'),
  `// gerado por scripts/build-embed.mjs\nexport const EMBED_VERSION = ${JSON.stringify(version)};\nexport const EMBED_SCRIPT = ${JSON.stringify(script)};\n`,
);
writeFileSync(
  out('dist/embed-script.d.ts'),
  '/** Hash curto do script (ETag). */\nexport declare const EMBED_VERSION: string;\n/** O `embed.js` inteiro, como texto. */\nexport declare const EMBED_SCRIPT: string;\n',
);
writeFileSync(
  out('dist/embed-meta.js'),
  `// gerado por scripts/build-embed.mjs\nexport const EMBED_VERSION = ${JSON.stringify(version)};\nexport const EMBED_INTEGRITY = ${JSON.stringify(integrity)};\n`,
);
writeFileSync(
  out('dist/embed-meta.d.ts'),
  '/** Hash curto do script: a versão na URL fixa `/embed/v/<versão>/embed.js`. */\nexport declare const EMBED_VERSION: string;\n/** Hash SRI do script (`sha384-…`), para o atributo `integrity`. */\nexport declare const EMBED_INTEGRITY: string;\n',
);
console.log(`embed.js: ${(script.length / 1024).toFixed(1)} KB (${version})`);
