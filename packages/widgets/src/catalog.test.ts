// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { STAKES_SPORTS, WIDGET_CATALOG } from './catalog.js';
import { TEAM_SPORTS } from './core/model.js';

const CONFIG = fileURLToPath(new URL('../../../config/', import.meta.url));

/** Esporte de cada competição: o arquivo de config/competitions em que o slug aparece. */
function sportOfCompetition(): Map<string, string> {
  const out = new Map<string, string>();
  for (const file of readdirSync(`${CONFIG}competitions`)) {
    if (!file.endsWith('.yaml')) continue;
    const sport = file.replace(/\.yaml$/, '');
    for (const m of readFileSync(`${CONFIG}competitions/${file}`, 'utf8').matchAll(
      /^\s+- slug: ([\w-]+)/gm,
    )) {
      out.set(m[1]!, sport);
    }
  }
  return out;
}

describe('esportes do catálogo (#1493)', () => {
  it('"o que está em jogo" vale nos esportes com regulamento no motor de regras', () => {
    const sportOf = sportOfCompetition();
    const withRules = new Set<string>();
    for (const file of readdirSync(`${CONFIG}rules`)) {
      if (!file.endsWith('.yaml') || file === 'default.yaml') continue;
      const sport = sportOf.get(file.replace(/\.yaml$/, ''));
      // regulamento de competição fora do catálogo (tier 3, slug com o id da api-sports): é do futebol
      withRules.add(sport ?? 'football');
    }
    expect([...STAKES_SPORTS].sort()).toEqual([...withRules].sort());
    expect(WIDGET_CATALOG.match_stakes.sports).toEqual(STAKES_SPORTS);
  });

  it('contexto de IA vale nos coletivos, na F1 e no MMA', () => {
    expect([...WIDGET_CATALOG.ai_context.sports].sort()).toEqual([...TEAM_SPORTS, 'formula-1', 'mma'].sort());
  });
});
