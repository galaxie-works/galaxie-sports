import { parseScreen } from '@galaxie/widgets';
import { describe, expect, it } from 'vitest';

import { WIDGET_LOCALES } from './config';
import { SCREEN_TEMPLATES, screenTemplate, templateKinds } from './screen-templates';
import { paletteKinds } from './screens';

const EVENT_SCREEN = '3f2b6c1e-8d4a-4b7e-9c1f-2a5d6e7f8a9b';

describe('modelos prontos de Screen (#2537)', () => {
  it.each(SCREEN_TEMPLATES)(
    'o modelo %s já sai publicável, com abas rotuladas nos quatro idiomas',
    (template) => {
      const doc = screenTemplate(template, 'pt-BR', 'BR', EVENT_SCREEN);
      const parsed = parseScreen(doc);
      expect(parsed.ok).toBe(true);
      const tabs = doc.blocks.find((b) => b.type === 'tabs');
      expect(tabs && tabs.type === 'tabs' ? tabs.tabs.length : 0).toBeGreaterThan(1);
      for (const b of doc.blocks)
        if (b.type === 'tabs')
          for (const tab of b.tabs) {
            for (const locale of WIDGET_LOCALES) expect(tab.label[locale]?.trim()).toBeTruthy();
            expect(tab.blocks.length).toBeGreaterThan(0);
          }
    },
  );

  it.each(SCREEN_TEMPLATES)('o modelo %s só usa widgets da paleta do seu tipo', (template) => {
    const palette = paletteKinds(template);
    for (const kind of templateKinds(template)) expect(palette).toContain(kind);
  });

  it('o campeonato abre na rodada e já vem ligado à Screen de jogo', () => {
    const doc = screenTemplate('competition', 'es', 'AR', EVENT_SCREEN);
    expect(doc.context).toBe('competition');
    expect(doc.eventScreenId).toBe(EVENT_SCREEN);
    const tabs = doc.blocks[0];
    expect(tabs?.type === 'tabs' && tabs.tabs[0]?.blocks[0]).toMatchObject({
      kind: 'competition_fixtures',
      bind: { from: 'competition' },
    });
  });

  it('a Screen de jogo não leva Screen de jogo, e os ids dos blocos não se repetem', () => {
    const doc = screenTemplate('event', 'en', 'US', EVENT_SCREEN);
    expect(doc.eventScreenId).toBeUndefined();
    const ids = JSON.stringify(doc).match(/"id":"[^"]+"/g) ?? [];
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('sem o módulo, o modelo de jogo sai sem o chat e mantém a aba que ainda tem dado', () => {
    const doc = screenTemplate('event', 'pt-BR', 'BR', undefined, ['live_chat']);
    expect(JSON.stringify(doc)).not.toContain('live_chat');
    expect(parseScreen(doc).ok).toBe(true);
  });

  it('aba que fica sem nenhum widget sai do modelo', () => {
    const doc = screenTemplate('team', 'pt-BR', 'BR', EVENT_SCREEN, ['team_squad']);
    const tabs = doc.blocks.find((b) => b.type === 'tabs');
    expect(tabs?.type === 'tabs' ? tabs.tabs.map((t) => t.label['pt-BR']) : []).toEqual([
      'Agenda',
      'Estatísticas',
    ]);
  });
});
