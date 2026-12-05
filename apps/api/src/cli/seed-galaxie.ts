import { parseArgs } from 'node:util';
import { closeDb, createDb } from '@galaxie/db';
import { seedGalaxie } from '../seed-galaxie/seed.js';

const USAGE = `Uso: node dist/cli/seed-galaxie.js [--slug galaxie] [--base AAAA-MM-DD] [--assets https://platform.galaxiesports.com]

Povoa o tenant da demo da Galaxie (#1935) com Comunidades, torcedores fictícios e interações. Idempotente: rodar
de novo com a mesma --base não muda nada. Uma --base nova (o conteúdo sai do ar em 90 dias pela ficha do país) traz
uma nova leva de conteúdo para os mesmos torcedores. O tenant precisa existir, com o módulo communities. Com
COMMUNITY_APP_DOMAIN no ambiente, cria também o App da Comunidade em <slug>.<domínio> (uma vez).

  --slug    tenant (padrão: galaxie)
  --base    data de referência do conteúdo, que fica nos 21 dias antes dela (padrão: 2026-12-05)
  --assets  origem das fotos fictícias servidas pela demo em /demo-seed/ (padrão: https://platform.galaxiesports.com)
`;

const { values } = parseArgs({
  options: {
    slug: { type: 'string', default: 'galaxie' },
    base: { type: 'string', default: '2026-12-05' },
    assets: { type: 'string', default: 'https://platform.galaxiesports.com' },
    help: { type: 'boolean', short: 'h' },
  },
  args: process.argv.slice(2).filter((a, i) => !(i === 0 && a === '--')),
});

if (values.help) {
  console.log(USAGE);
  process.exit(0);
}
if (!/^\d{4}-\d{2}-\d{2}$/.test(values.base!)) {
  console.error('--base deve ser AAAA-MM-DD.');
  process.exit(1);
}
if (!/^https:\/\/[a-z0-9.-]+$/.test(values.assets!)) {
  console.error('--assets deve ser uma origem https, sem barra no fim.');
  process.exit(1);
}
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL não definida (veja .env.example).');
  process.exit(1);
}

const db = createDb(url, { max: 2 });
try {
  await seedGalaxie(db, {
    slug: values.slug!,
    base: new Date(`${values.base}T12:00:00Z`),
    assetsOrigin: values.assets!,
    appDomain: process.env.COMMUNITY_APP_DOMAIN?.trim().toLowerCase() || null,
    log: (m) => console.log(m),
  });
  console.log('Seed concluído.');
} finally {
  await closeDb(db);
}
