import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import sport from './i18n/messages/sport';
import { winPct, zoneClass, zoneLabel } from './standings';

describe('winPct', () => {
  it('em inglês formata como a NFL: três casas, sem o zero à esquerda; empate vale meia vitória', () => {
    expect(winPct(13, 0, 17, 'en')).toBe('.765');
    expect(winPct(8, 1, 17, 'en')).toBe('.500');
    expect(winPct(17, 0, 17, 'en')).toBe('1.000');
    expect(winPct(0, 0, 17, 'en')).toBe('.000');
    expect(winPct(0, 0, 0, 'en')).toBe('—');
  });

  it('em português e espanhol usa a vírgula e mantém o zero (#2217)', () => {
    expect(winPct(13, 0, 17, 'pt-BR')).toBe('0,765');
    expect(winPct(17, 0, 17, 'pt-BR')).toBe('1,000');
    expect(winPct(8, 1, 17, 'es')).toBe('0,500');
  });
});

describe('zoneClass', () => {
  it('dá uma cor a cada degrau do Brasileirão', () => {
    const tones = ['libertadores_group_stage', 'libertadores_qualifying', 'sudamericana', 'relegation'].map(
      zoneClass,
    );
    expect(tones).toEqual(['bg-primary', 'bg-sky-400', 'bg-orange-500', 'bg-destructive']);
  });

  it('não repete cor entre as zonas de uma mesma liga europeia', () => {
    const ligue1 = [
      'champions_league',
      'champions_league_qualifying',
      'europa_league',
      'conference_league',
      'relegation_playoff',
      'relegation',
    ].map(zoneClass);
    expect(new Set(ligue1).size).toBe(ligue1.length);
  });

  it('lê o texto livre do fornecedor', () => {
    expect(zoneClass('Promotion - CONMEBOL Libertadores (Group Stage: )')).toBe('bg-primary');
    expect(zoneClass('Promotion - Copa Sudamericana (Group Stage: )')).toBe('bg-orange-500');
    expect(zoneClass('Promotion - Champions League (Qualification: )')).toBe('bg-sky-400');
    expect(zoneClass('Relegation')).toBe('bg-destructive');
    // uma palavra só, sem ser código da regra: ainda é o texto do fornecedor
    expect(zoneClass('Rebaixamento')).toBe('bg-destructive');
    expect(zoneClass('Descenso')).toBe('bg-destructive');
  });

  it('sem descrição não pinta; zona desconhecida fica neutra', () => {
    expect(zoneClass(null)).toBe('bg-transparent');
    expect(zoneClass('')).toBe('bg-transparent');
    expect(zoneClass('mystery_zone')).toBe('bg-muted-foreground');
  });
});

describe('zoneLabel', () => {
  const pt = sport['pt-BR'].standings.zones;
  const es = sport['es-AR'].standings.zones;

  it('traduz o código da zona', () => {
    expect(zoneLabel('libertadores_group_stage', pt)).toBe('Libertadores (fase de grupos)');
    expect(zoneLabel('libertadores_qualifying', pt)).toBe('Libertadores (pré-Libertadores)');
    expect(zoneLabel('sudamericana', pt)).toBe('Sul-Americana');
    expect(zoneLabel('relegation', pt)).toBe('Rebaixamento');
    expect(zoneLabel('libertadores_qualifying', es)).toBe('Libertadores (fase previa)');
    expect(zoneLabel('relegation', es)).toBe('Descenso');
    expect(zoneLabel('relegation', sport.en.standings.zones)).toBe('Relegation');
  });

  it('cobre nos três idiomas e numa cor todos os códigos de zona das regras (config/rules)', () => {
    const dir = join(__dirname, '../../../../config/rules');
    const codes = new Set<string>();
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.yaml')))
      for (const m of readFileSync(join(dir, file), 'utf8').matchAll(/\bid:\s*([a-z0-9_]+)\s*,\s*kind:/g))
        codes.add(m[1]!);
    expect(codes.size).toBeGreaterThan(10);
    for (const code of codes) {
      expect(zoneClass(code), code).not.toBe('bg-muted-foreground');
      for (const locale of ['pt-BR', 'en', 'es-AR'] as const)
        expect(sport[locale].standings.zones[code], `${locale} ${code}`).toBeTruthy();
    }
  });

  it('código desconhecido vira texto, nunca snake_case; texto do fornecedor fica com o destino', () => {
    expect(zoneLabel('knockout_round_playoff', pt)).toBe('Playoffs do mata-mata');
    expect(zoneLabel('mystery_cup', pt)).toBe('Mystery cup');
    expect(zoneLabel('Promotion - CONMEBOL Libertadores', pt)).toBe('CONMEBOL Libertadores');
    expect(zoneLabel('Relegation - Championship', pt)).toBe('Rebaixamento');
    expect(zoneLabel('Bundesliga (Relegation: )', es)).toBe('Repechaje por el descenso');
  });

  it('traduz as fases genéricas do fornecedor (#2189)', () => {
    expect(zoneLabel('Promotion - Champions League (League phase: )', pt)).toBe(
      'Champions League (Fase de liga)',
    );
    expect(zoneLabel('Promotion - Copa Sudamericana (Group Stage: )', es)).toBe(
      'Copa Sudamericana (Fase de grupos)',
    );
    expect(zoneLabel('Promotion - Paulista (Play Offs: Quarter-finals)', pt)).toBe(
      'Paulista (Playoffs · Quartas de final)',
    );
    expect(zoneLabel('Promotion - Championship (Play Offs: )', pt)).toBe('Championship (Playoffs)');
    expect(zoneLabel('Promotion - Copa Libertadores (Qualification: )', es)).toBe(
      'Copa Libertadores (Fase previa)',
    );
    expect(zoneLabel('Group Stage', pt)).toBe('Fase de grupos');
    expect(zoneLabel('League phase', es)).toBe('Fase liga');
    expect(zoneLabel('Play Offs', pt)).toBe('Playoffs');
    expect(zoneLabel('Relegation Round', pt)).toBe('Grupo do rebaixamento');
    expect(zoneLabel('Championship Round', pt)).toBe('Grupo do título');
    expect(zoneLabel('Promotion - Champions League (League phase: )', sport.en.standings.zones)).toBe(
      'Champions League (League phase)',
    );
  });

  it('fase só com palavras genéricas sai do parêntese; destino assim vira o nome da faixa ou nada', () => {
    expect(zoneLabel('Promotion - Serie A (Upper Stage: )', pt)).toBe('Serie A');
    expect(zoneLabel('Promotion - Second Stage', pt)).toBe('Classificação');
    expect(zoneLabel('Upper Play Offs', pt)).toBe('Classificação');
    expect(zoneLabel('Lower Group', pt)).toBe('');
    expect(zoneLabel('Final Four', pt)).toBe('');
  });

  it('nome próprio com a fase colada fica, com a fase traduzida', () => {
    expect(zoneLabel('Promotion - Copa Libertadores Group Stage', pt)).toBe(
      'Copa Libertadores (Fase de grupos)',
    );
    expect(zoneLabel('Promotion - NBA - Play Offs', pt)).toBe('NBA (Playoffs)');
    expect(zoneLabel('Promotion - Western Conference Finals', pt)).toBe('Western Conference (Final)');
    expect(zoneLabel('Promotion - Eredivisie (Conference League Play-offs: )', pt)).toBe(
      'Eredivisie (Conference League · Playoffs)',
    );
    expect(zoneLabel('Promotion - Primera B (Promotion Play-offs: )', es)).toBe('Primera B (Playoffs)');
  });

  it('em inglês (idioma do fornecedor) nada se perde', () => {
    const en = sport.en.standings.zones;
    expect(zoneLabel('Final Four', en)).toBe('Final Four');
    expect(zoneLabel('Promotion - Western Conference Finals', en)).toBe('Western Conference Finals');
    expect(zoneLabel('Promotion - Group A', en)).toBe('Group A');
    expect(zoneLabel('Promotion - Eredivisie (Conference League Play-offs: )', en)).toBe(
      'Eredivisie (Conference League Play-offs)',
    );
    expect(zoneLabel('Promotion - Paulista (Play Offs: Quarter-finals)', en)).toBe(
      'Paulista (Play-offs · Quarter-finals)',
    );
  });
});

describe('zonas de qualquer campeonato (texto da api-sports)', () => {
  it.each([
    ['Promotion - Champions League (League phase: )', 'bg-primary'],
    ['Promotion - Champions League (Qualification: )', 'bg-sky-400'],
    ['Promotion - Europa League (League phase: )', 'bg-orange-500'],
    ['Promotion - Conference League (Qualification: )', 'bg-success'],
    ['Relegation - 2. Bundesliga', 'bg-destructive'],
    ['Bundesliga (Relegation: )', 'bg-warning'],
    ['Relegation Round', 'bg-warning'],
    ['Promotion - Copa Libertadores (Qualification: )', 'bg-sky-400'],
    ['Promotion - Copa Sudamericana (Group Stage: )', 'bg-orange-500'],
    ['Promotion - CONCACAF Champions Cup', 'bg-primary'],
    ['Promotion - CAF Confederation Cup', 'bg-orange-500'],
    ['Promotion - AFC Champions League Two', 'bg-orange-500'],
    ['Promotion - Premier League', 'bg-primary'],
    ['Promotion - Championship (Play Offs: )', 'bg-sky-400'],
    ['Relegation - Championship', 'bg-destructive'],
    ['Promotion - Paulista (Play Offs: Quarter-finals)', 'bg-primary'],
    ['Liguilla', 'bg-primary'],
    ['Play-in', 'bg-sky-400'],
    ['Championship Round', 'bg-primary'],
  ])('%s', (description, tone) => {
    expect(zoneClass(description)).toBe(tone);
  });
});
