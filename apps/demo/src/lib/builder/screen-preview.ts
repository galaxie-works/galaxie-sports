/**
 * Cenários da prévia de uma Screen no Builder (#2557): o que o torcedor pode ver de cada Screen (contexto, estado do
 * jogo, tamanho, idioma e plano) e a checagem antes de publicar. Funções puras, para a tela e para os testes.
 */
import {
  PREVIEW_IDS,
  WIDGET_CATALOG,
  type ScreenBlock,
  type ScreenContext,
  type ScreenDocument,
  type ScreenInnerBlock,
  type WidgetKind,
} from '@galaxie/widgets';

import { KIND_MODULE } from './screens';

/** Estado do jogo na prévia de uma Screen de jogo. */
export const PREVIEW_STATES = ['scheduled', 'live', 'finished'] as const;
export type PreviewState = (typeof PREVIEW_STATES)[number];

/** Jogo de exemplo de cada estado (dados de exemplo do pacote de widgets). */
export const SAMPLE_EVENT: Record<PreviewState, string> = {
  scheduled: PREVIEW_IDS.scheduledEvent,
  live: PREVIEW_IDS.liveEvent,
  finished: PREVIEW_IDS.finishedEvent,
};

/** Tamanhos da prévia: largura máxima em px (null = a do painel). */
export const PREVIEW_SIZES = { desktop: null, tablet: 768, mobile: 375 } as const;
export type PreviewSize = keyof typeof PREVIEW_SIZES;

/** Os estados que a prévia oferece: só a Screen de jogo muda de estado (as outras mostram a lista toda). */
export function previewStates(context: ScreenContext): readonly PreviewState[] {
  return context === 'event' ? PREVIEW_STATES : [];
}

/** Os blocos de widget da Screen, em ordem, com a aba em que estão (null = fora de abas). */
/** Tipo de cada widget salvo por id (os blocos `widget_ref`, como o Shopping, só trazem o id). */
export type RefKinds = Readonly<Record<string, WidgetKind>>;

function leaves(
  blocks: readonly ScreenBlock[],
  refKinds: RefKinds = {},
): { kind: WidgetKind | null; blockId: string }[] {
  const out: { kind: WidgetKind | null; blockId: string }[] = [];
  const visit = (b: ScreenBlock | ScreenInnerBlock) => {
    if (b.type === 'widget') out.push({ kind: b.kind, blockId: b.id });
    else if (b.type === 'widget_ref') out.push({ kind: refKinds[b.widgetId] ?? null, blockId: b.id });
    else if (b.type === 'columns') b.columns.forEach((col) => col.forEach(visit));
    else b.tabs.forEach((t) => t.blocks.forEach(visit));
  };
  blocks.forEach(visit);
  return out;
}

/** Módulos de engajamento que os widgets da Screen usam (o seletor de plano só oferece estes). */
export function screenModules(doc: ScreenDocument, refKinds: RefKinds = {}): string[] {
  const set = new Set<string>();
  for (const { kind } of leaves(doc.blocks, refKinds)) {
    const m = kind ? KIND_MODULE[kind] : undefined;
    if (m) set.add(m);
  }
  return [...set];
}

/**
 * A Screen como a vê uma marca sem estes módulos: os widgets deles saem, a coluna e a aba que ficam vazias saem
 * junto, e o grupo de abas sem nenhuma aba some (no portal o widget não teria o que mostrar e a aba some).
 */
export function withoutModules(
  doc: ScreenDocument,
  modules: readonly string[],
  refKinds: RefKinds = {},
): ScreenDocument {
  if (!modules.length) return doc;
  const drop = (kind: WidgetKind | undefined) => {
    const m = kind ? KIND_MODULE[kind] : undefined;
    return !!m && modules.includes(m);
  };
  const inner = (blocks: readonly ScreenInnerBlock[]): ScreenInnerBlock[] =>
    blocks.flatMap((b): ScreenInnerBlock[] => {
      if (b.type === 'widget') return drop(b.kind) ? [] : [b];
      if (b.type === 'widget_ref') return drop(refKinds[b.widgetId]) ? [] : [b];
      const columns = b.columns.map((col) =>
        col.filter((x) => !drop(x.type === 'widget' ? x.kind : refKinds[x.widgetId])),
      );
      const kept = columns.filter((col) => col.length > 0);
      if (kept.length === 0) return [];
      // uma coluna só deixa de ser colunas: vira os blocos dela
      return kept.length === 1 ? kept[0]! : [{ ...b, columns: kept }];
    });
  const blocks = doc.blocks.flatMap((b): ScreenBlock[] => {
    if (b.type !== 'tabs') return inner([b]);
    const tabs = b.tabs.map((t) => ({ ...t, blocks: inner(t.blocks) })).filter((t) => t.blocks.length > 0);
    return tabs.length ? [{ ...b, tabs }] : [];
  });
  return { ...doc, blocks };
}

/** Aviso da checagem antes de publicar. */
export type ScreenCheck =
  | { code: 'sport'; blockId: string; kind: WidgetKind; sport: string }
  | { code: 'module'; blockId: string; kind: WidgetKind; module: string }
  | { code: 'state'; blockId: string; kind: WidgetKind; states: PreviewState[] };

/**
 * Estados em que um widget de jogo não tem o que mostrar (a aba em que ele está sozinho some): o lance a lance e as
 * estatísticas só existem depois que o jogo começa.
 */
const ONLY_IN: Partial<Record<WidgetKind, readonly PreviewState[]>> = {
  match_stats: ['live', 'finished'],
  match_timeline: ['live', 'finished'],
};

/**
 * Checagem antes de publicar (#2557): não impede publicar, lista o que fica vazio em algum cenário. Widget de um
 * esporte que não é o da Screen, de um módulo que a marca não contratou, e de jogo que só aparece em alguns estados.
 */
export function checkScenarios(
  doc: ScreenDocument,
  outsidePlan: readonly WidgetKind[],
  refKinds: RefKinds = {},
): ScreenCheck[] {
  const out: ScreenCheck[] = [];
  for (const { kind, blockId } of leaves(doc.blocks, refKinds)) {
    if (!kind) continue;
    const sports = WIDGET_CATALOG[kind].sports;
    if (doc.sport && sports.length && !sports.includes(doc.sport))
      out.push({ code: 'sport', blockId, kind, sport: doc.sport });
    const m = KIND_MODULE[kind];
    if (m && outsidePlan.includes(kind)) out.push({ code: 'module', blockId, kind, module: m });
    const only = doc.context === 'event' ? ONLY_IN[kind] : undefined;
    if (only) {
      const missing = PREVIEW_STATES.filter((s) => !only.includes(s));
      if (missing.length) out.push({ code: 'state', blockId, kind, states: missing });
    }
  }
  return out;
}
