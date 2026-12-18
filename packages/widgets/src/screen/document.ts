// ─── Documento da Screen (docs/17 §4) ────────────────────────────────────────────────────────────
// Uma Screen é uma tela montada no Builder com widgets em blocos, colunas e abas. O mesmo `parseScreen`
// confere o documento no salvamento do rascunho, na publicação e no embed (que lê da rede: nada de confiar
// no formato). Bloco de tipo desconhecido é ignorado, para um embed.js antigo em cache não quebrar a página
// quando surgir um tipo novo.

import {
  WIDGET_KINDS,
  WIDGET_LOCALES,
  parseLiveListOptions,
  parseStandingsOptions,
  type LiveListOptions,
  type StandingsOptions,
  type WidgetKind,
  type WidgetLocale,
} from '../core/model.js';
import { parseWidgetOptions, type WidgetOptions } from '../options.js';

/** Versão do formato. Formato novo converte na leitura (`parseScreen`). */
export const SCREEN_SCHEMA = 1;

/** Limites do documento (docs/17 §4). */
export const SCREEN_LIMITS = {
  /** Widgets na Screen inteira, contando os de dentro das abas e colunas. */
  widgets: 30,
  /** Abas em um grupo de abas. */
  tabs: 8,
  /** Colunas em um bloco de colunas. */
  columns: 3,
  /** Tamanho do documento serializado, em bytes. */
  bytes: 64 * 1024,
  /** Rótulo da aba, em caracteres. */
  tabLabel: 40,
} as const;

/**
 * O que o snippet entrega à Screen: o jogo (`event-id`), o campeonato (`competition-id`) ou o time (`team-id`).
 * As de campeonato e de time navegam: tocar num jogo abre a Screen de jogo escolhida (`eventScreenId`, #2545).
 */
export const SCREEN_CONTEXTS = ['event', 'competition', 'team'] as const;
export type ScreenContext = (typeof SCREEN_CONTEXTS)[number];

/** Tipos de widget que só funcionam pelo id de um widget salvo (a API lê a configuração privada dele). */
export const SCREEN_REF_KINDS = ['shop_the_game', 'channel_guide'] as const satisfies readonly WidgetKind[];

/**
 * De onde o bloco tira a entidade (docs/17 §5): o jogo do snippet, o campeonato dele (ou o do snippet, na Screen
 * de campeonato), o mandante, o visitante, o time do snippet (Screen de time) ou um id fixo escolhido no Builder.
 * Ausente = o que o tipo de widget pede, a partir do contexto.
 */
export type ScreenBinding =
  | { from: 'event' }
  | { from: 'competition' }
  | { from: 'team' }
  | { from: 'home' }
  | { from: 'away' }
  | { from: 'fixed'; entity: 'competition' | 'team' | 'person' | 'event'; id: string };

export interface ScreenWidgetBlock {
  id: string;
  type: 'widget';
  kind: WidgetKind;
  options?: WidgetOptions | undefined;
  standings?: StandingsOptions | undefined;
  liveList?: LiveListOptions | undefined;
  bind?: ScreenBinding | undefined;
}

export interface ScreenWidgetRefBlock {
  id: string;
  type: 'widget_ref';
  /** Widget salvo no Builder (`ops.widget`), do mesmo tenant. */
  widgetId: string;
  bind?: ScreenBinding | undefined;
}

export interface ScreenColumnsBlock {
  id: string;
  type: 'columns';
  /** De 2 a {@link SCREEN_LIMITS.columns} colunas, cada uma com os blocos dela. */
  columns: ScreenLeafBlock[][];
}

export interface ScreenTab {
  id: string;
  /** Rótulo por idioma do widget; falta o idioma pedido = o primeiro que houver. */
  label: Partial<Record<WidgetLocale, string>>;
  blocks: ScreenInnerBlock[];
}

export interface ScreenTabsBlock {
  id: string;
  type: 'tabs';
  tabs: ScreenTab[];
}

/** Bloco que mostra um widget. */
export type ScreenLeafBlock = ScreenWidgetBlock | ScreenWidgetRefBlock;
/** O que pode ir dentro de uma aba: widgets e colunas (sem abas dentro de abas). */
export type ScreenInnerBlock = ScreenLeafBlock | ScreenColumnsBlock;
export type ScreenBlock = ScreenInnerBlock | ScreenTabsBlock;

/** Documento da Screen: o rascunho em `ops.screen.draft` e cada versão publicada em `ops.screen_version`. */
export interface ScreenDocument {
  schema: typeof SCREEN_SCHEMA;
  context: ScreenContext;
  /** Esporte da Screen (null = qualquer): bloco que não vale para o esporte do jogo não é montado. */
  sport: string | null;
  locale: WidgetLocale;
  /** País ISO2 do mercado. */
  market: string;
  /** Tema da marca que a Screen segue (o efetivo é resolvido no servidor, como no widget). */
  brandThemeId?: string | undefined;
  /**
   * Screen de jogo (do mesmo tenant) que abre ao tocar num jogo, na Screen de campeonato ou de time (#2545).
   * Ausente = o jogo não abre (a lista fica só para ler, ou segue o link do widget).
   */
  eventScreenId?: string | undefined;
  blocks: ScreenBlock[];
}

/** Por que o documento foi recusado; o Builder traduz o código. */
export type ScreenProblemCode =
  | 'invalid'
  | 'too_large'
  | 'too_many_widgets'
  | 'too_many_tabs'
  | 'columns_count'
  | 'empty_tab'
  | 'tab_label'
  | 'nested_tabs'
  | 'duplicate_id'
  | 'ref_kind';

export type ScreenParseResult =
  | { ok: true; screen: ScreenDocument; widgets: number; ignored: number }
  | { ok: false; code: ScreenProblemCode; blockId?: string | undefined };

const BLOCK_ID = /^[A-Za-z0-9_-]{1,32}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SPORT = /^[a-z0-9-]{2,40}$/;

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const isKind = (v: unknown): v is WidgetKind => (WIDGET_KINDS as readonly unknown[]).includes(v);
const isLocale = (v: unknown): v is WidgetLocale => (WIDGET_LOCALES as readonly unknown[]).includes(v);

class Problem extends Error {
  constructor(
    readonly code: ScreenProblemCode,
    readonly blockId?: string,
  ) {
    super(code);
  }
}

function parseBinding(raw: unknown): ScreenBinding | undefined {
  if (!isObject(raw)) return undefined;
  if (
    raw.from === 'event' ||
    raw.from === 'competition' ||
    raw.from === 'team' ||
    raw.from === 'home' ||
    raw.from === 'away'
  )
    return { from: raw.from };
  if (
    raw.from === 'fixed' &&
    (raw.entity === 'competition' ||
      raw.entity === 'team' ||
      raw.entity === 'person' ||
      raw.entity === 'event') &&
    typeof raw.id === 'string' &&
    UUID.test(raw.id)
  )
    return { from: 'fixed', entity: raw.entity, id: raw.id.toLowerCase() };
  return undefined;
}

function parseLabel(raw: unknown, tabId: string): ScreenTab['label'] {
  const out: ScreenTab['label'] = {};
  if (isObject(raw))
    for (const locale of WIDGET_LOCALES) {
      const v = raw[locale];
      if (typeof v !== 'string') continue;
      const text = v.trim();
      if (!text) continue;
      if (text.length > SCREEN_LIMITS.tabLabel) throw new Problem('tab_label', tabId);
      out[locale] = text;
    }
  if (!Object.keys(out).length) throw new Problem('tab_label', tabId);
  return out;
}

interface Walk {
  ids: Set<string>;
  widgets: number;
  ignored: number;
}

function blockId(raw: Record<string, unknown>, walk: Walk): string {
  const id = raw.id;
  if (typeof id !== 'string' || !BLOCK_ID.test(id)) throw new Problem('invalid');
  if (walk.ids.has(id)) throw new Problem('duplicate_id', id);
  walk.ids.add(id);
  return id;
}

function countWidget(walk: Walk, id: string): void {
  walk.widgets += 1;
  if (walk.widgets > SCREEN_LIMITS.widgets) throw new Problem('too_many_widgets', id);
}

function parseLeaf(raw: Record<string, unknown>, walk: Walk): ScreenLeafBlock | null {
  if (raw.type === 'widget') {
    // tipo de widget que este código não conhece: ignorado, não recusado (embed antigo, tipo novo)
    if (!isKind(raw.kind)) {
      walk.ignored += 1;
      return null;
    }
    const id = blockId(raw, walk);
    if ((SCREEN_REF_KINDS as readonly string[]).includes(raw.kind)) throw new Problem('ref_kind', id);
    countWidget(walk, id);
    const options = parseWidgetOptions(raw.kind, raw.options);
    const standings = raw.kind === 'standings' ? parseStandingsOptions(raw.standings) : undefined;
    const liveList = raw.kind === 'live_list' ? parseLiveListOptions(raw.liveList) : undefined;
    const bind = parseBinding(raw.bind);
    return {
      id,
      type: 'widget',
      kind: raw.kind,
      ...(options ? { options } : {}),
      ...(standings ? { standings } : {}),
      ...(liveList ? { liveList } : {}),
      ...(bind ? { bind } : {}),
    };
  }
  if (raw.type === 'widget_ref') {
    const id = blockId(raw, walk);
    if (typeof raw.widgetId !== 'string' || !UUID.test(raw.widgetId)) throw new Problem('invalid', id);
    countWidget(walk, id);
    const bind = parseBinding(raw.bind);
    return { id, type: 'widget_ref', widgetId: raw.widgetId.toLowerCase(), ...(bind ? { bind } : {}) };
  }
  return null;
}

function parseColumns(raw: Record<string, unknown>, walk: Walk): ScreenColumnsBlock | null {
  const id = blockId(raw, walk);
  if (!Array.isArray(raw.columns)) throw new Problem('invalid', id);
  if (raw.columns.length < 2 || raw.columns.length > SCREEN_LIMITS.columns)
    throw new Problem('columns_count', id);
  const columns = raw.columns.map((col) => {
    if (!Array.isArray(col)) throw new Problem('invalid', id);
    return col.flatMap((b) => {
      if (!isObject(b)) throw new Problem('invalid', id);
      if (b.type === 'tabs') throw new Problem('nested_tabs', id);
      const leaf = parseLeaf(b, walk);
      if (!leaf && b.type !== 'widget') walk.ignored += 1;
      return leaf ? [leaf] : [];
    });
  });
  return { id, type: 'columns', columns };
}

function parseInner(raw: unknown, walk: Walk, inTab: boolean): ScreenInnerBlock | null {
  if (!isObject(raw)) throw new Problem('invalid');
  if (raw.type === 'columns') return parseColumns(raw, walk);
  if (raw.type === 'tabs' && inTab)
    throw new Problem('nested_tabs', typeof raw.id === 'string' ? raw.id : undefined);
  const leaf = parseLeaf(raw, walk);
  if (!leaf && raw.type !== 'widget' && raw.type !== 'tabs') walk.ignored += 1;
  return leaf;
}

function parseTabs(raw: Record<string, unknown>, walk: Walk): ScreenTabsBlock {
  const id = blockId(raw, walk);
  if (!Array.isArray(raw.tabs) || raw.tabs.length === 0) throw new Problem('invalid', id);
  if (raw.tabs.length > SCREEN_LIMITS.tabs) throw new Problem('too_many_tabs', id);
  const tabs = raw.tabs.map((t): ScreenTab => {
    if (!isObject(t)) throw new Problem('invalid', id);
    const tabId = blockId(t, walk);
    if (!Array.isArray(t.blocks)) throw new Problem('invalid', tabId);
    const blocks = t.blocks.flatMap((b) => {
      const inner = parseInner(b, walk, true);
      return inner ? [inner] : [];
    });
    if (!blocks.length) throw new Problem('empty_tab', tabId);
    return { id: tabId, label: parseLabel(t.label, tabId), blocks };
  });
  return { id, type: 'tabs', tabs };
}

/**
 * Confere e normaliza o documento. Recusa o que passa dos limites ou está malformado; ignora (e conta) bloco
 * de tipo desconhecido. As opções de cada widget saem limpas por `parseWidgetOptions`, como no widget salvo.
 */
export function parseScreen(raw: unknown): ScreenParseResult {
  try {
    if (!isObject(raw)) throw new Problem('invalid');
    if (JSON.stringify(raw).length > SCREEN_LIMITS.bytes) throw new Problem('too_large');
    if (raw.schema !== SCREEN_SCHEMA) throw new Problem('invalid');
    if (!(SCREEN_CONTEXTS as readonly unknown[]).includes(raw.context)) throw new Problem('invalid');
    if (!isLocale(raw.locale)) throw new Problem('invalid');
    if (typeof raw.market !== 'string' || !/^[A-Za-z]{2}$/.test(raw.market)) throw new Problem('invalid');
    const sport = raw.sport === null || raw.sport === undefined ? null : raw.sport;
    if (sport !== null && (typeof sport !== 'string' || !SPORT.test(sport))) throw new Problem('invalid');
    const brandThemeId =
      typeof raw.brandThemeId === 'string' && UUID.test(raw.brandThemeId)
        ? raw.brandThemeId.toLowerCase()
        : undefined;
    // só a Screen de campeonato ou de time abre outra; a de jogo não aponta para outra Screen
    const eventScreenId =
      raw.context !== 'event' && typeof raw.eventScreenId === 'string' && UUID.test(raw.eventScreenId)
        ? raw.eventScreenId.toLowerCase()
        : undefined;
    if (!Array.isArray(raw.blocks)) throw new Problem('invalid');

    const walk: Walk = { ids: new Set(), widgets: 0, ignored: 0 };
    const blocks = raw.blocks.flatMap((b): ScreenBlock[] => {
      if (isObject(b) && b.type === 'tabs') return [parseTabs(b, walk)];
      const inner = parseInner(b, walk, false);
      return inner ? [inner] : [];
    });
    return {
      ok: true,
      screen: {
        schema: SCREEN_SCHEMA,
        context: raw.context as ScreenContext,
        sport,
        locale: raw.locale,
        market: raw.market.toUpperCase(),
        ...(brandThemeId ? { brandThemeId } : {}),
        ...(eventScreenId ? { eventScreenId } : {}),
        blocks,
      },
      widgets: walk.widgets,
      ignored: walk.ignored,
    };
  } catch (err) {
    if (err instanceof Problem)
      return { ok: false, code: err.code, ...(err.blockId ? { blockId: err.blockId } : {}) };
    throw err;
  }
}

/** Todos os blocos de widget da Screen, na ordem em que aparecem (abas e colunas abertas). */
export function screenLeaves(screen: Pick<ScreenDocument, 'blocks'>): ScreenLeafBlock[] {
  const out: ScreenLeafBlock[] = [];
  const visit = (b: ScreenBlock) => {
    if (b.type === 'widget' || b.type === 'widget_ref') out.push(b);
    else if (b.type === 'columns') b.columns.flat().forEach(visit);
    else b.tabs.forEach((t) => t.blocks.forEach(visit));
  };
  screen.blocks.forEach(visit);
  return out;
}

/** Rótulo da aba no idioma pedido, senão no primeiro idioma que houver. */
export function tabLabel(tab: Pick<ScreenTab, 'label'>, locale: WidgetLocale): string {
  return tab.label[locale] ?? Object.values(tab.label).find(Boolean) ?? '';
}
