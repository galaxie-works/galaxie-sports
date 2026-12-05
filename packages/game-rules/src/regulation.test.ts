import { describe, expect, it } from 'vitest';
import { buildRegulation, type RegulationInput } from './regulation.js';

const base: RegulationInput = {
  organizer: 'Clube Exemplo',
  title: 'Craque do mês',
  country: 'BR',
  basis: 'ranking_month',
  period: '2026-12',
  currency: 'BRL',
  timeZone: 'America/Sao_Paulo',
  sponsor: 'Patrocinador X',
  prizes: [
    { kind: 'coupon', name: 'Cupom', unitValue: 50, trigger: 'rank', rankFrom: 1, rankTo: 1 },
    { kind: 'badge', name: 'Selo', unitValue: 10, trigger: 'rank', rankFrom: 2, rankTo: 10 },
  ],
};

describe('regulamento gerado (#945)', () => {
  it('traz as regras fixas nos três idiomas', () => {
    const pt = buildRegulation(base, 'pt');
    expect(pt).toContain('Clube Exemplo');
    expect(pt).toContain('Nunca há sorteio');
    expect(pt).toContain('Apple e Google não patrocinam');
    expect(pt).toContain('Patrocínio: Patrocinador X');
    expect(pt).toContain('1º lugar: Cupom');
    expect(pt).toMatch(/R\$\s?50,00/);
    // selo não tem valor
    expect(pt).toContain('do 2º ao 10º lugar: Selo (selo de reconhecimento, sem valor)');
    expect(buildRegulation(base, 'es')).toContain('Nunca hay sorteo');
    expect(buildRegulation(base, 'en')).toContain('There is never a drawing');
  });

  it('Campanha com liga (#1962): só os Palpites da liga contam, nos três idiomas', () => {
    const pt = buildRegulation({ ...base, league: 'NFL' }, 'pt');
    expect(pt).toContain('Palpites nos jogos da liga NFL');
    expect(pt).toContain('de Conquistas e de participação nos jogos não contam');
    expect(pt).not.toContain('da participação real nos jogos');
    expect(buildRegulation({ ...base, league: 'NFL' }, 'es')).toContain('partidos de la liga NFL');
    expect(buildRegulation({ ...base, league: 'NFL' }, 'en')).toContain('Predictions on NFL games');
    // sem liga, o texto do Ranking geral
    expect(buildRegulation(base, 'pt')).toContain('da participação real nos jogos');
  });

  it('Campanha de Conquistas: janela e gatilhos por ordem de chegada', () => {
    const txt = buildRegulation(
      {
        ...base,
        basis: 'achievements',
        period: null,
        startsAt: new Date('2026-12-01T03:00:00Z'),
        endsAt: new Date('2027-01-01T03:00:00Z'),
        prizes: [
          { kind: 'ticket', name: 'Ingresso', unitValue: 80, trigger: 'level', level: 3, quantity: 20 },
          {
            kind: 'physical',
            name: 'Camisa',
            unitValue: null,
            trigger: 'achievement_step',
            achievementName: 'Fiel',
            step: 4,
          },
        ],
      },
      'pt',
    );
    expect(txt).toContain('ao alcançar o Nível 3: Ingresso');
    expect(txt).toContain('limitado a 20 unidade(s)');
    expect(txt).toContain('Degrau 4 da Conquista "Fiel"');
    expect(txt).toContain('por ordem de chegada');
  });

  it('lista as regiões excluídas pela ficha do país (#1730)', () => {
    expect(buildRegulation(base, 'pt')).not.toContain('não vale para participantes residentes');
    const r = { ...base, excludedRegions: ['Quebec', 'Porto Rico'] };
    expect(buildRegulation(r, 'pt')).toContain(
      'não vale para participantes residentes em: Quebec, Porto Rico.',
    );
    expect(buildRegulation(r, 'es')).toContain(
      'no es válida para participantes residentes en: Quebec, Porto Rico.',
    );
    expect(buildRegulation(r, 'en')).toContain('void for participants residing in: Quebec, Porto Rico.');
  });
});
