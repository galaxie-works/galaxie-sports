import { describe, expect, it } from 'vitest';

import { contentLocale } from '@/lib/i18n/config';
import type { FetcherName } from '@/lib/galaxie/source-key';

import { exampleIds } from './pages';
import data from './snapshot.json';
import { snapshotValue } from './snapshot';

const SNAPSHOT = data as Record<string, unknown>;
const keys = Object.keys(SNAPSHOT);
const text = JSON.stringify(SNAPSHOT);

describe('cópia gravada do exemplo público', () => {
  it('tem as leituras principais das quatro páginas de cada versão', () => {
    for (const locale of ['pt-BR', 'es-AR'] as const) {
      const ids = exampleIds(locale);
      expect(keys.some((k) => k.startsWith(`getEvent("${ids.match}",`))).toBe(true);
      expect(keys.some((k) => k.startsWith(`getTeamOverview("${ids.team}",`))).toBe(true);
      expect(keys.some((k) => k.startsWith(`getCompetition("${ids.competition}",`))).toBe(true);
      expect(keys.some((k) => k.startsWith(`getPersonOverview("${ids.player}",`))).toBe(true);
    }
  });

  it('toda leitura das páginas existe no idioma do conteúdo de cada versão (#1701)', () => {
    // a versão em espanhol mostra a Argentina e as outras, o Brasil; a gravação base é a do idioma da amostra
    for (const locale of ['pt-BR', 'es-AR', 'en'] as const) {
      const base = locale === 'es-AR' ? 'es-AR' : 'pt-BR';
      const content = contentLocale(locale, locale === 'es-AR' ? 'AR' : 'BR');
      const missing = keys
        .filter((k) => k.includes(`"${base}"`))
        .filter((k) => {
          const name = k.slice(0, k.indexOf('(')) as FetcherName;
          const args = JSON.parse(`[${k.slice(k.indexOf('(') + 1, -1)}]`) as unknown[];
          return (
            snapshotValue(
              name,
              args.map((a) => (a === base ? content : a)),
            ) === undefined
          );
        });
      expect(missing, locale).toEqual([]);
    }
  });

  it('não leva onde assistir nem conteúdo relacionado', () => {
    expect(keys.filter((k) => /^(getWhereToWatch|getRelated)\(/.test(k))).toEqual([]);
  });

  it('não aponta para o bucket, a rede interna ou o fornecedor de dados', () => {
    expect(text).not.toMatch(/192\.168\.|localhost|api-sports|external_ids/);
  });

  it('as imagens são do próprio site (/example/img)', () => {
    const images = text.match(/"[^"]+\.(png|jpe?g|svg|webp|gif)"/gi) ?? [];
    expect(images.length).toBeGreaterThan(50);
    expect(images.filter((i) => !i.startsWith('"/example/img/'))).toEqual([]);
  });
});
