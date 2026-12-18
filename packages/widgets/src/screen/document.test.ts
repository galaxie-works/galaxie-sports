import { describe, expect, it } from 'vitest';

import { SCREEN_LIMITS, parseScreen, screenLeaves, tabLabel } from './document.js';

const W = '0192c7e2-6c1f-7a33-9a51-5b3e0f7c2d10';

/** O exemplo de docs/17 §1: placar com gols e as abas Minuto a minuto, Estatísticas e Formação. */
const finalScreen = () => ({
  schema: 1,
  context: 'event',
  sport: 'football',
  locale: 'pt-BR',
  market: 'br',
  blocks: [
    { id: 'b1', type: 'widget', kind: 'match_card', options: { showGoals: true } },
    {
      id: 'b2',
      type: 'tabs',
      tabs: [
        {
          id: 't1',
          label: { 'pt-BR': 'Minuto a minuto' },
          blocks: [{ id: 'b3', type: 'widget', kind: 'match_timeline' }],
        },
        {
          id: 't2',
          label: { 'pt-BR': 'Estatísticas' },
          blocks: [{ id: 'b4', type: 'widget', kind: 'match_stats' }],
        },
        {
          id: 't3',
          label: { 'pt-BR': 'Formação', en: 'Lineups' },
          blocks: [{ id: 'b5', type: 'widget', kind: 'lineups' }],
        },
      ],
    },
  ],
});

const parsed = (raw: unknown) => {
  const r = parseScreen(raw);
  if (!r.ok) throw new Error(`recusado: ${r.code}`);
  return r;
};

describe('parseScreen', () => {
  it('aceita o exemplo da final e normaliza o mercado', () => {
    const r = parsed(finalScreen());
    expect(r.widgets).toBe(4);
    expect(r.ignored).toBe(0);
    expect(r.screen.market).toBe('BR');
    expect(screenLeaves(r.screen).map((b) => (b.type === 'widget' ? b.kind : b.widgetId))).toEqual([
      'match_card',
      'match_timeline',
      'match_stats',
      'lineups',
    ]);
  });

  it('limpa as opções do widget como no widget salvo (padrão e chave desconhecida saem)', () => {
    const raw = finalScreen();
    raw.blocks[0] = {
      id: 'b1',
      type: 'widget',
      kind: 'match_card',
      options: { showGoals: true, inventada: 1 } as never,
    };
    const leaf = screenLeaves(parsed(raw).screen)[0]!;
    expect(leaf).toEqual({ id: 'b1', type: 'widget', kind: 'match_card', options: { showGoals: true } });
  });

  it('ignora e conta tipo de widget ou de bloco desconhecido, sem recusar', () => {
    const raw = {
      ...finalScreen(),
      blocks: [
        ...finalScreen().blocks,
        { id: 'x1', type: 'widget', kind: 'do_futuro' },
        { id: 'x2', type: 'carrossel' },
      ],
    };
    const r = parsed(raw);
    expect(r.ignored).toBe(2);
    expect(r.screen.blocks).toHaveLength(2);
  });

  it('colunas com dois ou três lados; uma só ou quatro é recusado', () => {
    const cols = (n: number) => ({
      ...finalScreen(),
      blocks: [
        {
          id: 'c',
          type: 'columns',
          columns: Array.from({ length: n }, (_, i) => [
            { id: `w${i}`, type: 'widget', kind: 'match_stats' },
          ]),
        },
      ],
    });
    expect(parsed(cols(2)).widgets).toBe(2);
    expect(parsed(cols(3)).widgets).toBe(3);
    expect(parseScreen(cols(1))).toEqual({ ok: false, code: 'columns_count', blockId: 'c' });
    expect(parseScreen(cols(4))).toEqual({ ok: false, code: 'columns_count', blockId: 'c' });
  });

  it('colunas dentro de aba valem; abas dentro de aba ou de coluna não', () => {
    const inTab = finalScreen();
    (inTab.blocks[1] as { tabs: { blocks: unknown[] }[] }).tabs[0]!.blocks.push({
      id: 'c1',
      type: 'columns',
      columns: [
        [{ id: 'w1', type: 'widget', kind: 'head_to_head' }],
        [{ id: 'w2', type: 'widget', kind: 'sidelined' }],
      ],
    });
    expect(parsed(inTab).widgets).toBe(6);

    const nested = finalScreen();
    (nested.blocks[1] as { tabs: { blocks: unknown[] }[] }).tabs[0]!.blocks.push({
      id: 'tt',
      type: 'tabs',
      tabs: [],
    });
    expect(parseScreen(nested)).toMatchObject({ ok: false, code: 'nested_tabs' });

    const inColumn = {
      ...finalScreen(),
      blocks: [{ id: 'c', type: 'columns', columns: [[{ id: 'tt', type: 'tabs', tabs: [] }], []] }],
    };
    expect(parseScreen(inColumn)).toMatchObject({ ok: false, code: 'nested_tabs' });
  });

  it('limites: widgets, abas, rótulo, aba vazia e id repetido', () => {
    const many = {
      ...finalScreen(),
      blocks: Array.from({ length: SCREEN_LIMITS.widgets + 1 }, (_, i) => ({
        id: `w${i}`,
        type: 'widget',
        kind: 'match_stats',
      })),
    };
    expect(parseScreen(many)).toMatchObject({ ok: false, code: 'too_many_widgets' });

    const tab = (i: number) => ({
      id: `t${i}`,
      label: { en: `T${i}` },
      blocks: [{ id: `w${i}`, type: 'widget', kind: 'match_stats' }],
    });
    const tabs = {
      ...finalScreen(),
      blocks: [
        { id: 'g', type: 'tabs', tabs: Array.from({ length: SCREEN_LIMITS.tabs + 1 }, (_, i) => tab(i)) },
      ],
    };
    expect(parseScreen(tabs)).toEqual({ ok: false, code: 'too_many_tabs', blockId: 'g' });

    const noLabel = finalScreen();
    (noLabel.blocks[1] as { tabs: { label: unknown }[] }).tabs[0]!.label = { 'pt-BR': '  ' };
    expect(parseScreen(noLabel)).toEqual({ ok: false, code: 'tab_label', blockId: 't1' });

    const empty = finalScreen();
    (empty.blocks[1] as { tabs: { blocks: unknown[] }[] }).tabs[0]!.blocks = [];
    expect(parseScreen(empty)).toEqual({ ok: false, code: 'empty_tab', blockId: 't1' });

    const dup = finalScreen();
    (dup.blocks[0] as { id: string }).id = 'b3';
    expect(parseScreen(dup)).toMatchObject({ ok: false, code: 'duplicate_id', blockId: 'b3' });
  });

  it('documento grande demais é recusado antes de qualquer outra conferência', () => {
    const big = { ...finalScreen(), filler: 'x'.repeat(SCREEN_LIMITS.bytes) };
    expect(parseScreen(big)).toEqual({ ok: false, code: 'too_large' });
  });

  it('Shopping e grade nos canais só por referência a um widget salvo', () => {
    const inline = { ...finalScreen(), blocks: [{ id: 's', type: 'widget', kind: 'shop_the_game' }] };
    expect(parseScreen(inline)).toEqual({ ok: false, code: 'ref_kind', blockId: 's' });
    const ref = { ...finalScreen(), blocks: [{ id: 's', type: 'widget_ref', widgetId: W.toUpperCase() }] };
    expect(screenLeaves(parsed(ref).screen)).toEqual([{ id: 's', type: 'widget_ref', widgetId: W }]);
  });

  it('vínculo do bloco: do jogo, mandante, visitante ou id fixo; vínculo inválido é descartado', () => {
    const raw = {
      ...finalScreen(),
      blocks: [
        { id: 'a', type: 'widget', kind: 'standings', bind: { from: 'competition' } },
        { id: 'b', type: 'widget', kind: 'team_squad', bind: { from: 'home' } },
        { id: 'c', type: 'widget', kind: 'team_card', bind: { from: 'fixed', entity: 'team', id: W } },
        {
          id: 'd',
          type: 'widget',
          kind: 'team_card',
          bind: { from: 'fixed', entity: 'team', id: 'nao-uuid' },
        },
      ],
    };
    const leaves = screenLeaves(parsed(raw).screen);
    expect(leaves.map((l) => l.bind)).toEqual([
      { from: 'competition' },
      { from: 'home' },
      { from: 'fixed', entity: 'team', id: W },
      undefined,
    ]);
  });

  it('recusa formato errado: schema, contexto, idioma, mercado e esporte', () => {
    for (const patch of [
      { schema: 2 },
      { context: 'person' },
      { locale: 'de' },
      { market: 'BRA' },
      { sport: 'Futebol!' },
    ])
      expect(parseScreen({ ...finalScreen(), ...patch })).toEqual({ ok: false, code: 'invalid' });
    expect(parseScreen(null)).toEqual({ ok: false, code: 'invalid' });
    expect(parseScreen([])).toEqual({ ok: false, code: 'invalid' });
  });
});

describe('tabLabel', () => {
  it('usa o idioma pedido e cai no primeiro que houver', () => {
    const tab = { label: { 'pt-BR': 'Formação', en: 'Lineups' } };
    expect(tabLabel(tab, 'en')).toBe('Lineups');
    expect(tabLabel(tab, 'es')).toBe('Formação');
  });
});
