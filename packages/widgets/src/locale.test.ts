import { describe, expect, it } from 'vitest';
import { SUPPORTED_LOCALES } from '@galaxie/contracts';

import {
  apiLocale,
  builderLocale,
  gameText,
  intlLocale,
  normalizeLocale,
  ordinal,
  queryTimeZone,
  textsFor,
  type WidgetLocale,
} from './core/model.js';
import { createPreviewFetch } from './fixtures.js';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SAMPLE_TEXTS, localizeSample } from './fixtures-locale.js';

describe('apiLocale', () => {
  it('manda o locale de cada idioma para a API (inglês incluso)', () => {
    expect(apiLocale('pt-BR')).toBe('pt-BR');
    expect(apiLocale('en')).toBe('en');
    expect(apiLocale('en', 'US')).toBe('en');
  });

  it('o espanhol segue o mercado, com es-AR fora dos mercados', () => {
    expect(apiLocale('es', 'mx')).toBe('es-MX');
    expect(apiLocale('es', 'BR')).toBe('es-AR');
    expect(apiLocale('es')).toBe('es-AR');
  });

  it('locale fora da lista cai no inglês, nos textos e na API (#2205)', () => {
    const unknown = 'de' as unknown as WidgetLocale;
    expect(textsFor(unknown)).toBe(textsFor('en'));
    expect(apiLocale(unknown)).toBe('en');
    expect(apiLocale('fr')).toBe('en');
  });

  it('intlLocale usa a variante do mercado só no espanhol', () => {
    expect(intlLocale('es', 'CL')).toBe('es-CL');
    expect(intlLocale('en', 'BR')).toBe('en');
    expect(intlLocale('pt-BR')).toBe('pt-BR');
  });
});

describe('normalizeLocale (#2466)', () => {
  const raw = (v: string) => v as unknown as WidgetLocale;

  it('mantém os idiomas da lista e reduz variantes ao idioma base', () => {
    for (const l of ['pt-BR', 'es', 'en', 'fr'] as const) expect(normalizeLocale(l)).toBe(l);
    expect(normalizeLocale('pt')).toBe('pt-BR');
    expect(normalizeLocale('pt-PT')).toBe('pt-BR');
    expect(normalizeLocale('es-MX')).toBe('es');
    expect(normalizeLocale('EN_us')).toBe('en');
    expect(normalizeLocale('fr-CA')).toBe('fr');
  });

  it('o resto, e o que nem é texto, cai no inglês', () => {
    expect(normalizeLocale('de')).toBe('en');
    expect(normalizeLocale('')).toBe('en');
    expect(normalizeLocale(undefined)).toBe('en');
  });

  it('variante chega aos textos, à API, às datas, ao Catálogo e aos ordinais pelo idioma base', () => {
    expect(textsFor(raw('pt-PT'))).toBe(textsFor('pt-BR'));
    expect(apiLocale(raw('es-MX'), 'MX')).toBe('es-MX');
    expect(apiLocale(raw('de'), 'MX')).toBe('en');
    expect(intlLocale(raw('de'))).toBe('en');
    expect(intlLocale(raw('pt-PT'))).toBe('pt-BR');
    expect(gameText({ pt: 'Ouro', es: 'Oro', en: 'Gold' }, raw('de'))).toBe('Gold');
    expect(ordinal(3, raw('de'))).toBe('3rd');
    expect(ordinal(3, raw('es-AR'))).toBe('3.º');
  });
});

describe('dados de exemplo no idioma do widget', () => {
  const get = async (locale?: string) => {
    const fetchImpl = createPreviewFetch();
    const qs = locale ? `?locale=${locale}` : '';
    const res = await fetchImpl(`https://api.exemplo.test/v1/events${qs}`);
    return (await res.json()) as {
      data: { competition: { name: string }; stage: { name: string }; venue: { name: string } }[];
    };
  };

  it('em pt-BR (ou sem locale) ficam como estão', async () => {
    for (const body of [await get('pt-BR'), await get()]) {
      expect(body.data[0]?.competition.name).toBe('Liga Exemplo');
      expect(body.data[0]?.stage.name).toBe('Rodada 12');
    }
  });

  it('em inglês e espanhol saem traduzidos, como a API real com ?locale', async () => {
    const en = await get('en');
    expect(en.data[0]?.competition.name).toBe('Sample League');
    expect(en.data[0]?.stage.name).toBe('Matchday 12');
    expect(en.data[0]?.venue.name).toBe('Sample Arena');
    const es = await get('es-AR');
    expect(es.data[0]?.competition.name).toBe('Liga Ejemplo');
    expect(es.data[0]?.stage.name).toBe('Fecha 12');
  });

  it('localizeSample só troca textos inteiros conhecidos', () => {
    expect(localizeSample({ a: 'Liga Exemplo', b: ['Rodada 3', 'Aurora'], n: 1 }, 'en')).toEqual({
      a: 'Sample League',
      b: ['Matchday 3', 'Aurora'],
      n: 1,
    });
  });
});

describe('dicionário dos dados de exemplo', () => {
  it('cada chave existe, idêntica, em algum fixture (senão a tradução nunca pega)', () => {
    const dir = dirname(fileURLToPath(import.meta.url));
    const sources = readdirSync(dir)
      .filter((f) => /^fixtures.*\.ts$/.test(f) && f !== 'fixtures-locale.ts')
      .map((f) => readFileSync(join(dir, f), 'utf8'))
      .join('\n');
    const missing = Object.keys(SAMPLE_TEXTS).filter(
      (k) => !sources.includes(`'${k}'`) && !sources.includes(k),
    );
    expect(missing).toEqual([]);
  });
});

describe('voz do espanhol por mercado', () => {
  it('segue os es-XX de SUPPORTED_LOCALES; outro país cai em es-AR', () => {
    const voices = SUPPORTED_LOCALES.filter((l) => l.startsWith('es-'));
    for (const l of voices) expect(apiLocale('es', l.slice(3))).toBe(l);
    expect(apiLocale('es', 'PY')).toBe('es-AR');
  });
});

describe('francês do Québec (#1113)', () => {
  it('pede os dados em inglês à API e formata datas em fr-CA', () => {
    expect(apiLocale('fr')).toBe('en');
    expect(apiLocale('fr', 'CA')).toBe('en');
    expect(intlLocale('fr', 'CA')).toBe('fr-CA');
  });

  it('o widget em francês tem todos os textos do inglês, sem nenhum vazio fora dos já vazios', () => {
    const leaves = (o: unknown, p = ''): [string, unknown][] =>
      o && typeof o === 'object'
        ? Object.entries(o).flatMap(([k, v]) => leaves(v, `${p}${k}.`))
        : [[p.slice(0, -1), o]];
    const en = new Map(leaves(textsFor('en')));
    const fr = new Map(leaves(textsFor('fr')));
    expect([...fr.keys()].sort()).toEqual([...en.keys()].sort());
    const vars = (s: unknown) =>
      typeof s === 'string' ? [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]) : [];
    const empty = [...fr].filter(([k, v]) => v === '' && en.get(k) !== '').map(([k]) => k);
    expect(empty).toEqual([]);
    // as variáveis do francês existem no inglês (o francês pode dispensar o ordinal inglês, `{ord}`)
    const extra = [...fr]
      .filter(([k, v]) => vars(v).some((x) => !vars(en.get(k)).includes(x)))
      .map(([k]) => k);
    expect(extra).toEqual([]);
  });

  it('o catálogo segue nos idiomas do Builder; o francês usa o inglês ali', () => {
    expect(builderLocale('fr')).toBe('en');
    expect(builderLocale('es')).toBe('es');
  });
});

describe('queryTimeZone (#2177)', () => {
  const tz = 'America/Sao_Paulo';

  it('rota que não lê o fuso não recebe o tz', () => {
    for (const path of [
      '/v1/teams/t1',
      '/v1/teams/t1/squad',
      '/v1/teams/t1/statistics',
      '/v1/events/e1/sidelined',
      '/v1/people/p1',
      '/v1/competitions/c1/champions',
      '/v1/equestrian/rankings',
      '/v1/multisport/games/paris-2024/medals',
      '/v1/widgets/w1/shop',
    ])
      expect(queryTimeZone(path, tz), path).toBeUndefined();
  });

  it('rota que lê o fuso, ou fora da lista, continua recebendo', () => {
    for (const path of [
      '/v1/events',
      '/v1/events/e1',
      '/v1/teams/t1/events',
      '/v1/teams/t1/overview',
      '/v1/people/p1/overview',
      '/v1/multisport/games/paris-2024/schedule',
      '/v1/rankings/k1?limit=5',
    ])
      expect(queryTimeZone(path, tz), path).toBe(tz);
  });

  it('ignora a query do caminho', () => {
    expect(queryTimeZone('/v1/teams/t1/squad?season=2026', tz)).toBeUndefined();
  });
});
