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
    for (const locale of ['pt-BR', 'es'] as const) {
      const ids = exampleIds(locale);
      expect(keys.some((k) => k.startsWith(`getEvent("${ids.match}",`))).toBe(true);
      expect(keys.some((k) => k.startsWith(`getTeamOverview("${ids.team}",`))).toBe(true);
      expect(keys.some((k) => k.startsWith(`getCompetition("${ids.competition}",`))).toBe(true);
      expect(keys.some((k) => k.startsWith(`getPersonOverview("${ids.player}",`))).toBe(true);
    }
  });

  it('toda leitura das páginas existe no idioma do conteúdo de cada versão (#1701)', () => {
    // o que cada página lê da fonte, pelo id da sua entidade
    const READS: Record<'match' | 'team' | 'competition' | 'player', FetcherName[]> = {
      match: ['getEvent', 'getEventContext', 'getH2h', 'getLineups', 'getTimeline', 'getStats'],
      team: ['getTeamOverview', 'getTeamSemantic', 'getSquad'],
      competition: ['getCompetition', 'getSeasonsWithData', 'getStandings', 'getCompetitionEvents'],
      player: ['getPersonOverview'],
    };
    // a versão em espanhol mostra a Argentina e as outras, o Brasil; a gravação base é a do idioma da amostra
    for (const locale of ['pt-BR', 'es', 'en'] as const) {
      const ids = exampleIds(locale);
      const base = locale === 'es' ? 'es-AR' : 'pt-BR';
      const content = contentLocale(locale, locale === 'es' ? 'AR' : 'BR');
      for (const [page, names] of Object.entries(READS)) {
        const id = ids[page as keyof typeof READS];
        for (const name of names) {
          const recorded = keys.filter((k) => k.startsWith(`${name}("${id}",`) && k.includes(`"${base}"`));
          expect(recorded, `${locale}: ${name} de ${page}`).not.toEqual([]);
          for (const k of recorded) {
            const args = JSON.parse(`[${k.slice(k.indexOf('(') + 1, -1)}]`) as unknown[];
            const value = snapshotValue(
              name,
              args.map((a) => (a === base ? content : a)),
            );
            expect(value, `${locale}: ${k}`).toBeDefined();
            // a página também pode ler com o idioma da interface (`es`, não `es-AR`)
            const uiValue = snapshotValue(
              name,
              args.map((a) => (a === base ? locale : a)),
            );
            expect(uiValue, `${locale} (interface): ${k}`).toBeDefined();
          }
        }
      }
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

  it('grupos da classificação com o nome no idioma da página (#1905)', () => {
    const expected = {
      'pt-BR': 'Fase de grupos · Grupo A',
      'es-AR': 'Fase de grupos · Grupo A',
      en: 'Group stage · Group A',
    };
    for (const [locale, name] of Object.entries(expected)) {
      const key = keys.find((k) => k.startsWith('getStandings(') && k.endsWith(`,"${locale}")`));
      const groups = (SNAPSHOT[key!] as { groups: { name: string | null; display_name?: string | null }[] })
        .groups;
      expect(groups.find((g) => g.name === 'Group A')?.display_name).toBe(name);
      expect(groups.every((g) => g.display_name)).toBe(true);
    }
  });
});
