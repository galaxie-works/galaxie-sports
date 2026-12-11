import { describe, expect, it } from 'vitest';

import { WIDGET_KINDS } from './core/model.js';
import {
  WIDGET_OPTIONS,
  optionProps,
  parseOptionUrl,
  parseWidgetOptions,
  widgetOptionsFor,
} from './options.js';
import { WIDGET_CATALOG } from './catalog.js';

describe('opções de conteúdo dos widgets', () => {
  it('cada opção (menos os canais da grade) é uma prop declarada do componente, sem chave repetida', () => {
    for (const kind of WIDGET_KINDS) {
      const keys = WIDGET_OPTIONS[kind].map((s) => s.key);
      expect(new Set(keys).size).toBe(keys.length);
      // os canais da grade nos canais ficam só na API (não viram prop nem saem na página)
      const props = WIDGET_OPTIONS[kind].filter((s) => s.type !== 'channels').map((s) => s.key);
      for (const key of props) expect(WIDGET_CATALOG[kind].optionalProps as readonly string[]).toContain(key);
    }
  });

  it('guarda só chaves conhecidas, com valor válido e diferente do padrão', () => {
    expect(
      parseWidgetOptions('match_card', {
        showGoals: true,
        showVenue: true, // padrão: sai
        showReferee: 'sim', // não é booleano
        inventada: true,
      }),
    ).toEqual({ showGoals: true });
    expect(parseWidgetOptions('match_card', { showVenue: true })).toBeUndefined();
    expect(parseWidgetOptions('match_card', null)).toBeUndefined();
  });

  it('números no intervalo, listas conhecidas em ordem, ids conferidos', () => {
    expect(parseWidgetOptions('head_to_head', { limit: 99 })).toEqual({ limit: 20 });
    expect(parseWidgetOptions('team_schedule', { next: '4', recent: -2 })).toEqual({ next: 4, recent: 0 });
    expect(
      parseWidgetOptions('related_videos', { types: 'interview,goal,xyz,goal', format: 'vertical' }),
    ).toEqual({ types: 'goal,interview' });
    // praça da TV aberta não é opção do Builder (a geolocalização é da operadora)
    expect(parseWidgetOptions('where_to_watch', { region: 'SP' })).toBeUndefined();
    expect(
      parseWidgetOptions('standings', {
        season: '2025',
        table: 'annual',
        highlightTeamId: '0199A5C0-0000-7000-8000-0000000000A1',
      }),
    ).toEqual({ season: 2025, table: 'annual', highlightTeamId: '0199a5c0-0000-7000-8000-0000000000a1' });
    expect(parseWidgetOptions('standings', { highlightTeamId: 'palmeiras' })).toBeUndefined();
    expect(parseWidgetOptions('team_schedule', { competitionId: 'brasileirao-serie-a' })).toEqual({
      competitionId: 'brasileirao-serie-a',
    });
  });

  it('o formato "todos" do vídeo vira ausência do filtro nas props', () => {
    expect(optionProps('related_videos', { format: 'short' })).toEqual({ format: 'short' });
    expect(optionProps('related_videos', { format: 'both' })).toEqual({});
  });

  it('modo smart TV do chat (#983): liga a faixa e guarda o link da sala só se for http(s)', () => {
    const url = 'https://clube.example.com/ao-vivo/{event}?origem=tv';
    expect(optionProps('live_chat', { tv: true, joinUrl: `  ${url} ` })).toEqual({ tv: true, joinUrl: url });
    for (const bad of [
      'javascript:alert(1)',
      'ftp://x.y/{event}',
      'clube.example.com',
      'https://a b.c',
      'x'.repeat(10),
    ])
      expect(parseWidgetOptions('live_chat', { joinUrl: bad })).toBeUndefined();
    expect(parseOptionUrl(`https://x.y/${'a'.repeat(500)}`)).toBeUndefined();
    expect(parseOptionUrl('http://x.y/{event}')).toBe('http://x.y/{event}');
    // o link vira QR na TV: com o {event} trocado pelo id do jogo, tem de caber no QR
    expect(parseOptionUrl(`https://x.y/${'a'.repeat(300)}`)).toBeUndefined();
    expect(parseOptionUrl(`https://x.y/${'a'.repeat(150)}/{event}`)).toBe(
      `https://x.y/${'a'.repeat(150)}/{event}`,
    );
    expect(parseOptionUrl(`https://x.y/${'a'.repeat(190)}/{event}`)).toBeUndefined();
    // desligado é o padrão: não fica salvo
    expect(parseWidgetOptions('live_chat', { tv: false })).toBeUndefined();
  });

  it('destaque da classificação vale em todo esporte, com o rótulo do esporte (#2430)', () => {
    const highlight = (sport: string, unit?: 'goals' | 'points') =>
      widgetOptionsFor('standings', sport, unit).find((o) => o.key === 'highlightTeamId');
    expect(highlight('formula-1')?.label['pt-BR']).toBe('Destacar um piloto ou equipe');
    expect(highlight('formula-1')?.label.en).toBe('Highlight a driver or team');
    expect(highlight('basketball', 'points')?.label['pt-BR']).toBe('Destacar um time');
    expect(highlight('football', 'goals')?.label.es).toBe('Destacar un equipo');
    // o rótulo por unidade segue valendo nas outras opções
    expect(
      widgetOptionsFor('standings', 'basketball', 'points').find((o) => o.key === 'showGoalsFor')?.label[
        'pt-BR'
      ],
    ).toBe('Pontos pró');
  });
});
