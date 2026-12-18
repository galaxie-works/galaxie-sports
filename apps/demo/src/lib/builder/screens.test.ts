import { parseScreen, type ScreenDocument } from '@galaxie/widgets';
import { describe, expect, it } from 'vitest';

import {
  ROOT,
  SCREEN_PALETTE_KINDS,
  addTab,
  checkDraft,
  bindingChoices,
  columnContainer,
  columnsBlock,
  containersOf,
  countWidgets,
  defaultBinding,
  emptyScreen,
  findBlock,
  insertBlock,
  locate,
  moveBlock,
  moveTab,
  removeBlock,
  removeTab,
  renameTab,
  screenSnippet,
  tabContainer,
  tabsBlock,
  widgetBlock,
} from './screens';

const w = (id: string, kind = 'match_card' as const) => ({ id, type: 'widget' as const, kind });

/** Screen da final: card no topo e abas Minuto a minuto / Estatísticas. */
const finalDoc = (): ScreenDocument => ({
  ...emptyScreen('pt-BR', 'BR'),
  blocks: [
    w('card'),
    {
      id: 'g',
      type: 'tabs',
      tabs: [
        { id: 't1', label: { 'pt-BR': 'Minuto a minuto' }, blocks: [{ ...w('tl'), kind: 'match_timeline' }] },
        { id: 't2', label: { 'pt-BR': 'Estatísticas' }, blocks: [] },
      ],
    },
  ],
});

describe('editor de Screens (#2535)', () => {
  it('paleta: só widgets que a Screen liga ao jogo, sem os que entram por referência', () => {
    expect(SCREEN_PALETTE_KINDS).toContain('match_card');
    expect(SCREEN_PALETTE_KINDS).toContain('standings');
    expect(SCREEN_PALETTE_KINDS).toContain('team_card');
    expect(SCREEN_PALETTE_KINDS).not.toContain('shop_the_game');
    expect(SCREEN_PALETTE_KINDS).not.toContain('medal_table');
    expect(defaultBinding('match_card')).toBeUndefined();
    expect(defaultBinding('team_card')).toEqual({ from: 'home' });
    expect(defaultBinding('standings')).toEqual({ from: 'competition' });
    expect(bindingChoices('transfer_market')).toEqual(['home', 'away', 'competition']);
  });

  it('arrastar da paleta para uma aba vazia e mover para outra aba', () => {
    let doc = insertBlock(finalDoc(), tabContainer('g', 't2'), { ...w('st'), kind: 'match_stats' });
    expect(locate(doc, 'st')).toEqual({ container: tabContainer('g', 't2'), index: 0 });
    doc = moveBlock(doc, 'st', tabContainer('g', 't1'), 0);
    expect(locate(doc, 'st')).toEqual({ container: tabContainer('g', 't1'), index: 0 });
    expect(locate(doc, 'tl')?.index).toBe(1);
    const parsed = parseScreen(removeTab(doc, 'g', 't2'));
    expect(parsed.ok && parsed.widgets).toBe(3);
  });

  it('mover no mesmo lugar corrige a posição depois de tirar o bloco', () => {
    let doc: ScreenDocument = { ...emptyScreen('pt-BR', 'BR'), blocks: [w('a'), w('b'), w('c')] };
    doc = moveBlock(doc, 'a', ROOT, 3);
    expect(doc.blocks.map((b) => b.id)).toEqual(['b', 'c', 'a']);
    doc = moveBlock(doc, 'a', ROOT, 0);
    expect(doc.blocks.map((b) => b.id)).toEqual(['a', 'b', 'c']);
  });

  it('abas só na raiz, colunas fora de coluna, e nada entra em si mesmo', () => {
    const doc = finalDoc();
    const group = findBlock(doc, 'g')!;
    expect(insertBlock(doc, tabContainer('g', 't1'), tabsBlock('pt-BR', 'X'))).toBe(doc);
    const cols = columnsBlock(2);
    const withCols = insertBlock(doc, tabContainer('g', 't2'), cols);
    expect(containersOf(withCols)).toContain(columnContainer(cols.id, 1));
    expect(insertBlock(withCols, columnContainer(cols.id, 0), columnsBlock())).toBe(withCols);
    expect(moveBlock(doc, 'g', tabContainer('g', 't1'), 0)).toBe(doc);
    expect(group.type).toBe('tabs');
    const inCol = moveBlock(withCols, 'card', columnContainer(cols.id, 1), 0);
    expect(locate(inCol, 'card')).toEqual({ container: columnContainer(cols.id, 1), index: 0 });
    expect(countWidgets(inCol)).toBe(2);
  });

  it('abas: adicionar, renomear no idioma da Screen, reordenar e tirar a última leva o grupo', () => {
    let doc = addTab(finalDoc(), 'g', 'pt-BR', 'Formação');
    const g = () => findBlock(doc, 'g') as Extract<ReturnType<typeof findBlock>, { type: 'tabs' }>;
    expect(g().tabs).toHaveLength(3);
    doc = renameTab(doc, 'g', 't2', 'pt-BR', 'Números');
    expect(g().tabs[1]!.label['pt-BR']).toBe('Números');
    doc = moveTab(doc, 'g', 't2', 0);
    expect(g().tabs[0]!.id).toBe('t2');
    for (const t of g().tabs.map((t) => t.id)) doc = removeTab(doc, 'g', t);
    expect(findBlock(doc, 'g')).toBeNull();
    expect(removeBlock(finalDoc(), 'card').blocks).toHaveLength(1);
  });

  it('bloco novo da paleta passa no parseScreen, e o snippet leva screen e event-id', () => {
    const doc = insertBlock(emptyScreen('es', 'AR'), ROOT, widgetBlock('team_card'));
    const r = parseScreen(doc);
    expect(r.ok).toBe(true);
    const s = screenSnippet('01a16029-9283-77d0-b2e5-1d89336b2e01', 'https://sports.exemplo.test');
    expect(s).toContain('<galaxie-screen screen="01a16029-9283-77d0-b2e5-1d89336b2e01" event-id=');
    expect(s).toContain('https://sports.exemplo.test/embed.js');
  });

  it('rascunho incompleto salva, mas o resto do documento é conferido depois da aba vazia', () => {
    const doc = finalDoc();
    expect(checkDraft(doc)).toEqual({ ok: true, incomplete: true });
    expect(checkDraft(removeTab(doc, 'g', 't2'))).toEqual({ ok: true, incomplete: false });
    // aba vazia primeiro, abas dentro de abas depois: o parseScreen parava na primeira
    const nested = structuredClone(doc) as unknown as { blocks: { tabs?: { blocks: unknown[] }[] }[] };
    nested.blocks[1]!.tabs![0]!.blocks = [];
    nested.blocks[1]!.tabs![1]!.blocks = [{ id: 'x', type: 'tabs', tabs: [] }];
    expect(checkDraft(nested)).toMatchObject({ ok: false });
    const dup = structuredClone(doc);
    dup.blocks.push(w('card'));
    expect(checkDraft(dup)).toEqual({ ok: false, code: 'duplicate_id' });
  });
});

describe('Screens de campeonato e de time (#2545)', () => {
  it('paleta, vínculo e snippet seguem o tipo da Screen', async () => {
    const m = await import('./screens');
    expect(m.paletteKinds('competition')).toContain('competition_fixtures');
    expect(m.paletteKinds('competition')).toContain('standings');
    expect(m.paletteKinds('competition')).not.toContain('match_card');
    expect(m.paletteKinds('team')).toContain('team_card');
    expect(m.paletteKinds('team')).not.toContain('match_card');
    expect(m.widgetBlock('standings', 'competition').bind).toEqual({ from: 'competition' });
    expect(m.widgetBlock('team_card', 'team').bind).toEqual({ from: 'team' });
    expect(m.widgetBlock('match_card').bind).toBeUndefined();
    expect(m.bindingChoices('team_card', 'event')).toEqual(['home', 'away']);
    expect(m.screenSnippet('s1', 'https://x.test', 'competition')).toContain(
      'competition-id="ID_DO_CAMPEONATO"',
    );
    expect(m.screenSnippet('s1', 'https://x.test')).toContain('event-id="ID_DO_JOGO"');
    expect(m.emptyScreen('pt-BR', 'BR', 'team').context).toBe('team');
    expect(m.screenContextOf({ context: 'competition' })).toBe('competition');
    expect(m.screenContextOf({})).toBe('event');
  });
});
