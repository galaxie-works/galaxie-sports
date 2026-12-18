import { parseScreen } from '@galaxie/widgets';
import { describe, expect, it } from 'vitest';

import { checkScenarios, previewStates, SAMPLE_EVENT, screenModules, withoutModules } from './screen-preview';
import { screenTemplate } from './screen-templates';

describe('cenários da prévia da Screen (#2557)', () => {
  it('só a Screen de jogo troca de estado; campeonato e time mostram a lista toda', () => {
    expect(previewStates('event')).toEqual(['scheduled', 'live', 'finished']);
    expect(previewStates('competition')).toEqual([]);
    expect(previewStates('team')).toEqual([]);
    expect(new Set(Object.values(SAMPLE_EVENT)).size).toBe(3);
  });

  it('o seletor de plano oferece só os módulos que a Screen usa', () => {
    expect(screenModules(screenTemplate('event', 'pt-BR', 'BR'))).toEqual(['live_chat']);
    expect(screenModules(screenTemplate('competition', 'pt-BR', 'BR'))).toEqual([]);
  });

  it('sem o módulo, o widget sai e a aba que fica vazia some, e o documento segue válido', () => {
    const doc = screenTemplate('event', 'pt-BR', 'BR');
    const without = withoutModules(doc, ['live_chat']);
    expect(JSON.stringify(without)).not.toContain('live_chat');
    expect(parseScreen(without).ok).toBe(true);
    // a aba Minuto a minuto continua: ainda tem o lance a lance
    const tabs = without.blocks.find((b) => b.type === 'tabs');
    expect(tabs?.type === 'tabs' ? tabs.tabs.length : 0).toBe(4);

    const onlyChat = {
      ...doc,
      blocks: [
        {
          id: 'g1',
          type: 'tabs' as const,
          tabs: [
            {
              id: 't1',
              label: { 'pt-BR': 'Chat' },
              blocks: [{ id: 'b1', type: 'widget' as const, kind: 'live_chat' as const }],
            },
            {
              id: 't2',
              label: { 'pt-BR': 'Placar' },
              blocks: [{ id: 'b2', type: 'widget' as const, kind: 'match_card' as const }],
            },
          ],
        },
      ],
    };
    const cut = withoutModules(onlyChat, ['live_chat']);
    expect(cut.blocks[0]?.type === 'tabs' ? cut.blocks[0].tabs.map((t) => t.id) : []).toEqual(['t2']);
  });

  it('coluna que fica com um bloco só deixa de ser colunas', () => {
    const doc = {
      ...screenTemplate('event', 'pt-BR', 'BR'),
      blocks: [
        {
          id: 'c1',
          type: 'columns' as const,
          columns: [
            [{ id: 'b1', type: 'widget' as const, kind: 'live_chat' as const }],
            [{ id: 'b2', type: 'widget' as const, kind: 'match_card' as const }],
          ],
        },
      ],
    };
    expect(withoutModules(doc, ['live_chat']).blocks).toEqual([
      { id: 'b2', type: 'widget', kind: 'match_card' },
    ]);
  });

  it('a checagem lista módulo fora do plano, esporte errado e o que só aparece com o jogo começado', () => {
    const doc = { ...screenTemplate('event', 'pt-BR', 'BR'), sport: 'formula-1' };
    const checks = checkScenarios(doc, ['live_chat']);
    expect(checks.some((c) => c.code === 'module' && c.kind === 'live_chat')).toBe(true);
    expect(checks.some((c) => c.code === 'sport' && c.kind === 'match_card')).toBe(true);
    expect(checks).toContainEqual(
      expect.objectContaining({ code: 'state', kind: 'match_timeline', states: ['scheduled'] }),
    );
  });

  it('o modelo de campeonato em futebol, com o plano completo, não tem aviso', () => {
    const doc = { ...screenTemplate('competition', 'pt-BR', 'BR'), sport: 'football' };
    expect(checkScenarios(doc, [])).toEqual([]);
  });

  it('o Shopping, que entra por widget salvo, conta no plano e sai da prévia sem o módulo', () => {
    const doc = {
      ...screenTemplate('event', 'pt-BR', 'BR'),
      blocks: [
        { id: 'r1', type: 'widget_ref' as const, widgetId: 'w-shop' },
        { id: 'b2', type: 'widget' as const, kind: 'match_card' as const },
      ],
    };
    const refs = { 'w-shop': 'shop_the_game' as const };
    expect(screenModules(doc, refs)).toEqual(['shopping']);
    expect(withoutModules(doc, ['shopping'], refs).blocks.map((b) => b.id)).toEqual(['b2']);
    expect(checkScenarios(doc, ['shop_the_game'], refs)).toContainEqual(
      expect.objectContaining({ code: 'module', kind: 'shop_the_game', module: 'shopping' }),
    );
  });
});
