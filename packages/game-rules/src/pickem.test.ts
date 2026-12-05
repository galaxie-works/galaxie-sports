import { describe, expect, it } from 'vitest';
import { pickemWeekByKey, pickemWeekOf, shiftPickemWeek } from './pickem.js';
import { CAMPAIGN_TEMPLATES, campaignTemplate, templatePeriod, templateTitle } from './campaign-templates.js';
import { NO_DRAW_SPORTS, PREDICTION_SPORTS, QUANTITY_FLOORS, sportAllowsDraw } from './program.js';
import { validatePrediction } from './prediction.js';

const NY = 'America/New_York';

describe("semana do pick'em (#972)", () => {
  it('vai de terça 00:00 até a terça seguinte, no fuso do programa', () => {
    const w = pickemWeekByKey('2026-12-08', NY)!;
    expect(w.startsAt.toISOString()).toBe('2026-12-08T05:00:00.000Z');
    expect(w.endsAt.toISOString()).toBe('2026-12-15T05:00:00.000Z');
  });

  it('o jogo de segunda à noite (horário local) fica na semana que começou na terça anterior', () => {
    // MNF: segunda 14/12 20:15 em Nova York = 15/12 01:15 UTC
    expect(pickemWeekOf(new Date('2026-12-15T01:15:00Z'), NY).key).toBe('2026-12-08');
    // terça 00:30 em Nova York já é a semana nova
    expect(pickemWeekOf(new Date('2026-12-15T05:30:00Z'), NY).key).toBe('2026-12-15');
  });

  it('acerta a troca de horário de verão (fim do DST em 01/11/2026)', () => {
    const w = pickemWeekByKey('2026-10-27', NY)!;
    expect(w.startsAt.toISOString()).toBe('2026-10-27T04:00:00.000Z');
    expect(w.endsAt.toISOString()).toBe('2026-11-03T05:00:00.000Z');
  });

  it('recusa chave que não é terça ou data inválida', () => {
    expect(pickemWeekByKey('2026-12-09', NY)).toBeNull();
    expect(pickemWeekByKey('2026-02-30', NY)).toBeNull();
    expect(pickemWeekByKey('2026-12', NY)).toBeNull();
  });

  it('anda semana a semana, virando o ano', () => {
    expect(shiftPickemWeek('2026-12-29', 1)).toBe('2027-01-05');
    expect(shiftPickemWeek('2027-01-05', -1)).toBe('2026-12-29');
  });
});

describe('beisebol e esportes sem empate (#972)', () => {
  it('beisebol tem Palpite de quantidade do total, com Piso', () => {
    expect(QUANTITY_FLOORS.baseball).toEqual({ total_score: 5 });
  });

  it('empate é recusado no basquete e no beisebol, aceito no futebol e no futebol americano', () => {
    const ctx = { now: new Date('2026-12-01T00:00:00Z'), lockAt: new Date('2026-12-02T00:00:00Z') };
    for (const sport of NO_DRAW_SPORTS)
      expect(
        validatePrediction({ kind: 'winner', pick: 'draw' }, { ...ctx, allowDraw: sportAllowsDraw(sport) }),
      ).toBe('invalid_value');
    for (const sport of ['football', 'american-football'])
      expect(
        validatePrediction({ kind: 'winner', pick: 'draw' }, { ...ctx, allowDraw: sportAllowsDraw(sport) }),
      ).toBeNull();
    expect(validatePrediction({ kind: 'winner', pick: 'home' }, { ...ctx, allowDraw: false })).toBeNull();
  });
});

describe('modelos de Campanha (#972)', () => {
  it('sugere o mês atual na temporada, senão o primeiro da próxima', () => {
    const nfl = campaignTemplate('nfl-month')!;
    expect(templatePeriod(nfl, { year: 2026, month: 12 })).toBe('2026-12');
    expect(templatePeriod(nfl, { year: 2027, month: 2 })).toBe('2027-02');
    expect(templatePeriod(nfl, { year: 2027, month: 4 })).toBe('2027-09');
    expect(templatePeriod(campaignTemplate('mlb-month')!, { year: 2026, month: 12 })).toBe('2027-03');
    expect(templatePeriod(campaignTemplate('year')!, { year: 2026, month: 12 })).toBe('2026');
  });

  it('nome nos 3 idiomas com o mês por extenso ou o ano', () => {
    expect(templateTitle(campaignTemplate('nfl-month')!, '2026-12')).toEqual({
      pt: 'Desafio NFL de dezembro',
      es: 'Desafío NFL de diciembre',
      en: 'NFL December Challenge',
    });
    expect(templateTitle(campaignTemplate('year')!, '2027').en).toBe('2027 Ranking');
  });

  it('cobre NFL, NBA, MLB e MLS, cada liga num esporte com Palpite', () => {
    const leagues = CAMPAIGN_TEMPLATES.filter((t) => t.league);
    expect(leagues.map((t) => t.league)).toEqual(['NFL', 'NBA', 'MLB', 'MLS']);
    for (const t of leagues) expect(PREDICTION_SPORTS).toContain(t.sport);
  });
});
