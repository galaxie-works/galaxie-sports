import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CatalogImportError,
  DATA_PATHS,
  LEGACY_ACHIEVEMENT_IDS,
  catalogImportSql,
  collectionImportSql,
  cosmeticImportSql,
  engineGap,
  planCatalogImport,
  type CatalogFileCard,
  type CatalogFileCosmetic,
  type CatalogFileCollection,
  type CatalogFileEntry,
  type CatalogFileLevel,
} from './game-catalog.js';

const CATALOG = resolve(dirname(fileURLToPath(import.meta.url)), '../../../docs/gamificacao/catalogo');
const dir = join(CATALOG, 'conquistas');
const entries: CatalogFileEntry[] = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .flatMap((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as CatalogFileEntry[]);
const levels = JSON.parse(
  readFileSync(join(CATALOG, 'cosmeticos/niveis.json'), 'utf8'),
) as CatalogFileLevel[];

const base: CatalogFileEntry = {
  id: 'common.test.example',
  sport: null,
  category: 'hit',
  family: 'predictions',
  collection: 'common.predictions',
  rule: { input: 'prediction', correct: true },
  requires_data: ['fan.prediction'],
  stepped: true,
  seasonal: false,
  active: true,
  name: { pt: 'Exemplo', es: 'Ejemplo', en: 'Example' },
  description: { pt: 'd', es: 'd', en: 'd' },
  steps: [{ step: 1, threshold: 1, bonus_points: 20, card_key: 'common.test.example.1' }],
};

describe('importador do Catálogo (#1275)', () => {
  it('importa o Catálogo inteiro sem recusa', () => {
    const plan = planCatalogImport(entries);
    expect(plan).toHaveLength(entries.length);
    expect(
      plan
        .filter((p) => p.legacy)
        .map((p) => p.entry.id)
        .sort(),
    ).toEqual([...LEGACY_ACHIEVEMENT_IDS].sort());
  });

  it('Conquista inativa no Catálogo nunca entra ativa', () => {
    for (const p of planCatalogImport(entries)) if (!p.entry.active) expect(p.active).toBe(false);
    const [p] = planCatalogImport([{ ...base, active: false, inactive_reason: 'sem dado' }]);
    expect(p).toMatchObject({ active: false, inactiveReason: 'sem dado', inactiveSource: 'data' });
  });

  it('só entra ativa a regra que o motor sabe contar; momento espera a conferência', () => {
    for (const p of planCatalogImport(entries)) {
      if (p.active) expect(engineGap(p.entry.rule)).toBeNull();
      if (p.entry.category === 'moment') expect(p.active).toBe(false);
    }
    const [w, x] = planCatalogImport([
      { ...base, rule: { input: 'prediction', correct: true, where: { derby: true } } },
      {
        ...base,
        id: 'common.test.other',
        rule: { input: 'prediction', correct: true, where: { altitude: 3000 } },
      },
    ]);
    // desde a #1279 o motor lê o where conhecido; chave desconhecida segue inativa
    expect(w?.active).toBe(true);
    expect(x?.active).toBe(false);
    expect(x?.inactiveReason).toContain('where.altitude');
    // a origem do desligamento acompanha a inativa (#1840): o motor não lê = engine; a ativa fica sem origem
    expect(x?.inactiveSource).toBe('engine');
    expect(w?.inactiveSource).toBeNull();
    // desde a #1280 o motor lê distinct e streak conhecidos
    const [d, y] = planCatalogImport([
      { ...base, rule: { input: 'prediction', count: { mode: 'distinct', key: 'competition' } } },
      {
        ...base,
        id: 'common.test.other',
        rule: { input: 'prediction', count: { mode: 'streak', unit: 'week' } },
      },
    ]);
    expect(d?.active).toBe(true);
    expect(y?.active).toBe(false);
    expect(y?.inactiveReason).toContain('count');
  });

  it('where com chave conhecida e valor fora do formato entra inativa, como o motor o recusaria', () => {
    const bad = [
      { derby: false },
      { weekday: ['sab'] },
      { local_hour: { from: '25:00', to: '23:00' } },
      { sport: 'football' },
      { competition: ['brasileirao'] },
      { competition: [] },
    ];
    const plans = planCatalogImport(
      bad.map((where, i) => ({
        ...base,
        id: `common.test.bad${i}`,
        rule: { input: 'prediction', correct: true, where },
      })),
    );
    for (const p of plans) {
      expect(p.active).toBe(false);
      expect(p.inactiveReason).toMatch(/where\.\w+ malformado/);
    }
    const [ok] = planCatalogImport([
      {
        ...base,
        rule: {
          input: 'prediction',
          correct: true,
          where: {
            weekday: ['sat', 'sun'],
            local_hour: { from: '18:00', to: '23:59' },
            favorite_playing: true,
          },
        },
      },
    ]);
    expect(ok?.active).toBe(true);
  });

  it('recusa Conquista ativa com caminho sem coluna real ou proposed.', () => {
    expect(() => planCatalogImport([{ ...base, requires_data: ['proposed.fan.time_zone'] }])).toThrow(
      CatalogImportError,
    );
    expect(() => planCatalogImport([{ ...base, requires_data: ['event.nao_existe'] }])).toThrow(
      /event\.nao_existe/,
    );
    // inativa pode citar o que ainda não existe
    expect(() =>
      planCatalogImport([{ ...base, active: false, inactive_reason: 'x', requires_data: ['proposed.x'] }]),
    ).not.toThrow();
  });

  it('todo caminho das Conquistas ativas do Catálogo tem coluna real', () => {
    for (const e of entries.filter((x) => x.active))
      for (const p of e.requires_data ?? []) expect(DATA_PATHS, `${e.id}: ${p}`).toHaveProperty([p]);
  });

  it('SQL: as antigas só mudam texto e metadados; as novas não sobrescrevem; saída estável', () => {
    const sql = catalogImportSql(entries, levels);
    expect(sql).toBe(catalogImportSql([...entries].reverse(), [...levels].reverse()));
    for (const id of LEGACY_ACHIEVEMENT_IDS) {
      expect(sql).toContain(`WHERE "id" = '${id}'`);
      expect(sql).not.toMatch(new RegExp(`\\('${id.replace('.', '\\.')}', \\d`));
    }
    const updates = sql
      .split('--> statement-breakpoint')
      .filter((s) => s.includes('UPDATE "game"."catalog_achievement"'));
    for (const u of updates) expect(u).not.toMatch(/"active"|"rule"|"threshold"|"bonus_points"/);
    expect(sql).toContain('ON CONFLICT ("id") DO NOTHING');
    expect(sql).toContain('ON CONFLICT ("achievement_id", "step") DO NOTHING');
    expect(sql).toContain(`"name" = '{"pt":"Primeira fila","es":"Primera fila","en":"Front Row"}'::jsonb`);
  });

  it('aspas no texto não quebram o SQL', () => {
    const sql = catalogImportSql([{ ...base, name: { pt: "D'Ávila", es: 'x', en: 'x' } }], []);
    expect(sql).toContain(`D''Ávila`);
  });
});

describe('Coleções (#1281)', () => {
  const cardsDir = join(CATALOG, 'cartas');
  const collections = JSON.parse(
    readFileSync(join(cardsDir, 'colecoes.json'), 'utf8'),
  ) as CatalogFileCollection[];
  const cards: CatalogFileCard[] = readdirSync(cardsDir)
    .filter((f) => f.endsWith('.json') && f !== 'colecoes.json')
    .flatMap((f) => JSON.parse(readFileSync(join(cardsDir, f), 'utf8')) as CatalogFileCard[]);

  it('o Catálogo inteiro importa, em ordem estável', () => {
    const sql = collectionImportSql(collections, cards);
    expect(sql).toBe(collectionImportSql([...collections].reverse(), [...cards].reverse()));
    expect(
      sql.match(/^ {2}\('[a-z0-9_.]+', '[a-z0-9_.]+', '(common|special|rare|historic|legendary)'/gm),
    ).toHaveLength(1172);
    expect(sql).toContain('ON CONFLICT ("id") DO NOTHING');
    expect(sql).toContain('ON CONFLICT ("card_key") DO NOTHING');
  });

  it('recusa Carta fora de Coleção, em duas, inexistente, raridade nova e destrave com dois cosméticos', () => {
    const col: CatalogFileCollection = {
      id: 'test.col',
      sport: null,
      name: { pt: 'a', es: 'a', en: 'a' },
      description: { pt: 'a', es: 'a', en: 'a' },
      cards: ['test.a.1'],
      unlock: { title: 'title.x' },
    };
    const card: CatalogFileCard = {
      card_key: 'test.a.1',
      collection: 'test.col',
      rarity: 'common',
      name: { pt: 'a', es: 'a', en: 'a' },
    };
    expect(() => collectionImportSql([col], [card])).not.toThrow();
    const bad = (c: CatalogFileCollection[], k: CatalogFileCard[]) => () => collectionImportSql(c, k);
    expect(bad([col], [card, { ...card, card_key: 'test.b.1' }])).toThrow(/fora de qualquer Coleção/);
    expect(bad([col, { ...col, id: 'test.col2' }], [card])).toThrow(/em duas Coleções/);
    expect(bad([{ ...col, cards: ['test.a.1', 'test.z.1'] }], [card])).toThrow(/não existe/);
    expect(bad([col], [{ ...card, rarity: 'mythic' }])).toThrow(CatalogImportError);
    expect(bad([{ ...col, unlock: { title: 'title.x', frame: 'frame.x' } }], [card])).toThrow(/cosmético só/);
  });
});

describe('Cosméticos (#1282)', () => {
  const collections = JSON.parse(
    readFileSync(join(CATALOG, 'cartas/colecoes.json'), 'utf8'),
  ) as CatalogFileCollection[];
  const cosmetics = ['molduras.json', 'fundos.json', 'titulos.json'].flatMap(
    (f) => JSON.parse(readFileSync(join(CATALOG, 'cosmeticos', f), 'utf8')) as CatalogFileCosmetic[],
  );

  it('o Catálogo inteiro importa, em ordem estável, só com destrave por Nível, Coleção ou Degrau', () => {
    const sql = cosmeticImportSql(cosmetics, collections);
    expect(sql).toBe(cosmeticImportSql([...cosmetics].reverse(), collections));
    const rows = sql.match(
      /^ {2}\('[a-z0-9_.]+', '(frame|background|title)', .*, '(level|collection|achievement)', /gm,
    );
    expect(rows).toHaveLength(143);
    expect(sql).toContain('ON CONFLICT ("id") DO NOTHING');
  });

  it('recusa destrave por compra, sem Degrau, Coleção que não existe e Coleção sem o seu cosmético', () => {
    const t: CatalogFileCosmetic = {
      id: 'title.x',
      name: { pt: 'a', es: 'a', en: 'a' },
      unlock: { level: 2 },
      animated: false,
    };
    const col = { ...collections[0]!, unlock: { title: 'title.x' } } as CatalogFileCollection;
    expect(() => cosmeticImportSql([t], [col])).not.toThrow();
    const bad =
      (c: CatalogFileCosmetic[], k: CatalogFileCollection[] = [col]) =>
      () =>
        cosmeticImportSql(c, k);
    expect(bad([{ ...t, unlock: { purchase: 'sku' } as CatalogFileCosmetic['unlock'] }])).toThrow(
      /destrave precisa/,
    );
    expect(bad([{ ...t, unlock: { achievement: 'predictions.winner' } }])).toThrow(/destrave precisa/);
    expect(bad([{ ...t, unlock: { level: 11 } }])).toThrow(/destrave precisa/);
    expect(bad([{ ...t, unlock: { collection: 'nao.existe' } }])).toThrow(/não existe/);
    expect(bad([{ ...t, id: 'title.y' }])).toThrow(/não está nos cosméticos/);
    expect(bad([t, t])).toThrow(CatalogImportError);
  });
});
