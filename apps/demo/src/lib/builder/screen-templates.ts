/**
 * Modelos prontos de Screen (#2537): começar de uma tela montada em vez de uma vazia. O principal é o campeonato
 * navegável (#2545): rodada atual, tabela, artilharia e chaveamento em abas; tocar num jogo abre o modelo de jogo.
 * Os modelos usam só o que cada tipo de Screen liga sozinho (sem id fixo nem widget salvo), então valem para qualquer
 * campeonato, jogo ou time; aba que fica sem dado (módulo fora do plano, esporte sem aquele widget) some no portal.
 */
import {
  SCREEN_SCHEMA,
  type ScreenBlock,
  type ScreenContext,
  type ScreenDocument,
  type WidgetKind,
  textsFor,
  type WidgetTexts,
} from '@galaxie/widgets';

import { WIDGET_LOCALES, type WidgetLocale } from './config';
import { defaultBinding, newBlockId } from './screens';

export const SCREEN_TEMPLATES = ['competition', 'event', 'team'] as const satisfies readonly ScreenContext[];
export type ScreenTemplate = (typeof SCREEN_TEMPLATES)[number];

interface TabSpec {
  label: TabKey;
  kinds: WidgetKind[];
}

interface TemplateSpec {
  /** Widgets acima das abas (o cabeçalho da tela). */
  top: WidgetKind[];
  tabs: TabSpec[];
}

/** Aba do modelo: o rótulo vem dos textos do widget, nos quatro idiomas (o espanhol é neutro). */
type TabKey = keyof WidgetTexts['screen']['tabs'];

const SPECS: Record<ScreenTemplate, TemplateSpec> = {
  // o primeiro nível é a rodada atual; a tabela fica numa aba (decisão do Wagner de 16/12/2026)
  competition: {
    top: [],
    tabs: [
      { label: 'round', kinds: ['competition_fixtures'] },
      { label: 'table', kinds: ['standings'] },
      { label: 'leaders', kinds: ['competition_leaders'] },
      { label: 'bracket', kinds: ['bracket'] },
    ],
  },
  // o detalhe do jogo: placar no topo; antes do jogo a aba Pré-jogo, ao vivo o minuto a minuto com o chat
  event: {
    top: ['match_card'],
    tabs: [
      { label: 'live', kinds: ['match_timeline', 'live_chat'] },
      { label: 'stats', kinds: ['match_stats'] },
      { label: 'lineups', kinds: ['lineups'] },
      { label: 'preview', kinds: ['countdown', 'head_to_head', 'sidelined', 'where_to_watch'] },
    ],
  },
  team: {
    top: ['team_card'],
    tabs: [
      { label: 'schedule', kinds: ['team_schedule'] },
      { label: 'squad', kinds: ['team_squad'] },
      { label: 'stats', kinds: ['team_stats'] },
    ],
  },
};

/** Widgets que um modelo usa (para o Builder avisar o que está fora do plano). */
export function templateKinds(template: ScreenTemplate): WidgetKind[] {
  const spec = SPECS[template];
  return [...spec.top, ...spec.tabs.flatMap((t) => t.kinds)];
}

function block(kind: WidgetKind, context: ScreenContext) {
  const bind = defaultBinding(kind, context);
  return { id: newBlockId(), type: 'widget' as const, kind, ...(bind ? { bind } : {}) };
}

/**
 * Documento do modelo. `eventScreenId` liga o campeonato (ou o time) à Screen de jogo que abre ao tocar num jogo;
 * `exclude` tira os widgets que a marca não pode usar (módulo fora do plano), e a aba que fica sem nada sai junto.
 */
export function screenTemplate(
  template: ScreenTemplate,
  locale: WidgetLocale,
  market: string,
  eventScreenId?: string,
  exclude: readonly WidgetKind[] = [],
): ScreenDocument {
  const spec = SPECS[template];
  const keep = (k: WidgetKind) => !exclude.includes(k);
  const context: ScreenContext = template;
  const blocks: ScreenBlock[] = [
    ...spec.top.filter(keep).map((k) => block(k, context)),
    {
      id: newBlockId('g'),
      type: 'tabs',
      tabs: spec.tabs
        .map((tab) => ({ ...tab, kinds: tab.kinds.filter(keep) }))
        .filter((tab) => tab.kinds.length > 0)
        .map((tab) => ({
          id: newBlockId('t'),
          label: Object.fromEntries(WIDGET_LOCALES.map((l) => [l, textsFor(l).screen.tabs[tab.label]])),
          blocks: tab.kinds.map((k) => block(k, context)),
        })),
    },
  ];
  return {
    schema: SCREEN_SCHEMA,
    context,
    sport: null,
    locale,
    market,
    ...(context !== 'event' && eventScreenId ? { eventScreenId } : {}),
    blocks,
  };
}
