/**
 * Editor de Screens no Builder (docs/17 §8): o rascunho é o próprio documento da Screen (`@galaxie/widgets`), e as
 * operações daqui (pôr, mover e tirar blocos, abas e colunas) são puras, para o arrastar e soltar e para os testes.
 * Quem confere o documento antes de publicar é o `parseScreen`; o rascunho pode ficar incompleto (aba vazia, por
 * exemplo) enquanto a pessoa monta.
 */
import {
  parseScreen,
  SCREEN_LIMITS,
  SCREEN_SCHEMA,
  type ScreenBinding,
  type ScreenBlock,
  type ScreenContext,
  type ScreenDocument,
  type ScreenInnerBlock,
  type ScreenLeafBlock,
  type WidgetKind,
} from '@galaxie/widgets';

import type { EngageModule } from '@galaxie/db/engage-modules';

import { ENTITY_TYPES, OFFERED_WIDGET_KINDS, type WidgetLocale } from './config';

/** Lugar onde blocos ficam: a raiz, uma aba ou uma coluna. */
export type ScreenContainerId = 'root' | `tab:${string}:${string}` | `col:${string}:${number}`;

export const ROOT: ScreenContainerId = 'root';
export const tabContainer = (groupId: string, tabId: string): ScreenContainerId => `tab:${groupId}:${tabId}`;
export const columnContainer = (columnsId: string, index: number): ScreenContainerId =>
  `col:${columnsId}:${index}`;

/** Widgets salvos que entram por referência (têm configuração própria no Builder). */
export const SCREEN_REF_WIDGET_KINDS = [
  'shop_the_game',
  'channel_guide',
] as const satisfies readonly WidgetKind[];

/**
 * Widgets que a Screen sabe ligar ao jogo: os de um jogo, de um time (mandante ou visitante) ou de um campeonato.
 * Os de entidade fixa (hipismo, Olimpíadas) e os que vêm por referência ficam fora da paleta.
 */
export const SCREEN_PALETTE_KINDS: readonly WidgetKind[] = OFFERED_WIDGET_KINDS.filter(
  (kind) =>
    !(SCREEN_REF_WIDGET_KINDS as readonly string[]).includes(kind) &&
    ENTITY_TYPES[kind].some((t) => t === 'event' || t === 'team' || t === 'competition'),
);

/**
 * Paleta de cada tipo de Screen (#2545): a de jogo leva tudo o que se liga ao jogo; a de campeonato, os widgets de
 * campeonato (tabela, jogos, chaveamento…); a de time, os de time.
 */
export function paletteKinds(context: ScreenContext): readonly WidgetKind[] {
  if (context === 'event') return SCREEN_PALETTE_KINDS;
  const want = context === 'competition' ? 'competition' : 'team';
  return SCREEN_PALETTE_KINDS.filter((kind) => ENTITY_TYPES[kind].includes(want));
}

/** Vínculo de um bloco: o que o Builder mostra e grava (`fixed` fica de fora: é escolhido em outro lugar). */
export type ScreenBindChoice = 'event' | 'competition' | 'home' | 'away' | 'team';

/** Vínculo inicial de um widget novo, conforme o que o tipo aceita e o tipo de Screen. */
export function defaultBinding(
  kind: WidgetKind,
  context: ScreenContext = 'event',
): ScreenBinding | undefined {
  const first = bindingChoices(kind, context)[0];
  // o primeiro vínculo de uma Screen de jogo é o próprio jogo, que é o padrão sem `bind`
  if (!first || (context === 'event' && first === 'event')) return undefined;
  return { from: first };
}

/** Vínculos que o Builder oferece para um tipo (o primeiro é o padrão). */
export function bindingChoices(kind: WidgetKind, context: ScreenContext = 'event'): ScreenBindChoice[] {
  const types = ENTITY_TYPES[kind];
  if (context === 'competition') return types.includes('competition') ? ['competition'] : [];
  if (context === 'team') return types.includes('team') ? ['team'] : [];
  const out: ScreenBindChoice[] = [];
  if (types.includes('event')) out.push('event');
  if (types.includes('team')) out.push('home', 'away');
  if (types.includes('competition')) out.push('competition');
  return out;
}

/** Id curto e único para um bloco novo (o documento aceita `[A-Za-z0-9_-]{1,32}`). */
export function newBlockId(prefix = 'b'): string {
  const rand =
    globalThis.crypto?.randomUUID?.().replace(/-/g, '').slice(0, 10) ??
    Math.random().toString(36).slice(2, 12);
  return `${prefix}${rand}`;
}

/** Tipos de Screen que o Builder cria (#2545). */
export const SCREEN_KINDS = ['event', 'competition', 'team'] as const satisfies readonly ScreenContext[];

/** Tipo de uma Screen pelo rascunho (o rascunho velho, sem o campo, é de jogo). */
export function screenContextOf(draft: unknown): ScreenContext {
  const c = (draft as { context?: unknown } | null)?.context;
  return (SCREEN_KINDS as readonly unknown[]).includes(c) ? (c as ScreenContext) : 'event';
}

export function emptyScreen(
  locale: WidgetLocale,
  market: string,
  context: ScreenContext = 'event',
): ScreenDocument {
  return { schema: SCREEN_SCHEMA, context, sport: null, locale, market, blocks: [] };
}

/** Bloco de um widget novo arrastado da paleta. */
export function widgetBlock(kind: WidgetKind, context: ScreenContext = 'event'): ScreenLeafBlock {
  const bind = defaultBinding(kind, context);
  return { id: newBlockId(), type: 'widget', kind, ...(bind ? { bind } : {}) };
}

/** Grupo de abas novo, com uma aba já rotulada no idioma da Screen. */
export function tabsBlock(locale: WidgetLocale, label: string): ScreenBlock {
  return {
    id: newBlockId('g'),
    type: 'tabs',
    tabs: [{ id: newBlockId('t'), label: { [locale]: label }, blocks: [] }],
  };
}

export function columnsBlock(count = 2): ScreenInnerBlock {
  const n = Math.min(Math.max(count, 2), SCREEN_LIMITS.columns);
  return { id: newBlockId('c'), type: 'columns', columns: Array.from({ length: n }, () => []) };
}

/** O que cabe em cada lugar: abas só na raiz; colunas na raiz ou numa aba; widget em qualquer lugar. */
export function canPlace(block: ScreenBlock, container: ScreenContainerId): boolean {
  if (block.type === 'tabs') return container === 'root';
  if (block.type === 'columns') return !container.startsWith('col:');
  return true;
}

/** Os blocos de um lugar (referência viva dentro do documento), ou null se o lugar não existe. */
function listOf(blocks: ScreenBlock[], container: ScreenContainerId): ScreenBlock[] | null {
  if (container === 'root') return blocks;
  const [type, ownerId, part] = container.split(':') as [string, string, string];
  for (const b of blocks) {
    if (type === 'tab' && b.type === 'tabs' && b.id === ownerId)
      return (b.tabs.find((t) => t.id === part)?.blocks as ScreenBlock[] | undefined) ?? null;
    const inner = b.type === 'tabs' ? b.tabs.flatMap((t) => t.blocks) : [b];
    for (const ib of inner)
      if (type === 'col' && ib.type === 'columns' && ib.id === ownerId)
        return (ib.columns[Number(part)] as ScreenBlock[] | undefined) ?? null;
  }
  return null;
}

/** Todos os lugares do documento, na ordem em que aparecem. */
export function containersOf(doc: Pick<ScreenDocument, 'blocks'>): ScreenContainerId[] {
  const out: ScreenContainerId[] = [ROOT];
  const visitInner = (b: ScreenInnerBlock) => {
    if (b.type === 'columns') b.columns.forEach((_, i) => out.push(columnContainer(b.id, i)));
  };
  for (const b of doc.blocks) {
    if (b.type === 'tabs')
      for (const t of b.tabs) {
        out.push(tabContainer(b.id, t.id));
        t.blocks.forEach(visitInner);
      }
    else visitInner(b);
  }
  return out;
}

/** Onde está um bloco: o lugar e a posição. */
export function locate(
  doc: Pick<ScreenDocument, 'blocks'>,
  blockId: string,
): { container: ScreenContainerId; index: number } | null {
  for (const container of containersOf(doc)) {
    const list = listOf(doc.blocks, container);
    const index = list?.findIndex((b) => b.id === blockId) ?? -1;
    if (index >= 0) return { container, index };
  }
  return null;
}

/** Acha um bloco pelo id, em qualquer nível. */
export function findBlock(doc: Pick<ScreenDocument, 'blocks'>, blockId: string): ScreenBlock | null {
  const at = locate(doc, blockId);
  return at ? (listOf(doc.blocks, at.container)?.[at.index] ?? null) : null;
}

const clone = (doc: ScreenDocument): ScreenDocument => structuredClone(doc);

/** Põe um bloco num lugar (no fim, sem `index`). Lugar inexistente ou que não aceita o bloco = documento igual. */
export function insertBlock(
  doc: ScreenDocument,
  container: ScreenContainerId,
  block: ScreenBlock,
  index?: number,
): ScreenDocument {
  if (!canPlace(block, container)) return doc;
  const next = clone(doc);
  const list = listOf(next.blocks, container);
  if (!list) return doc;
  list.splice(index === undefined ? list.length : Math.max(0, Math.min(index, list.length)), 0, block);
  return next;
}

/** Tira um bloco (com o que houver dentro dele). */
export function removeBlock(doc: ScreenDocument, blockId: string): ScreenDocument {
  const at = locate(doc, blockId);
  if (!at) return doc;
  const next = clone(doc);
  listOf(next.blocks, at.container)!.splice(at.index, 1);
  return next;
}

/** Move um bloco para outro lugar ou posição; um bloco não entra em si mesmo nem onde não cabe. */
export function moveBlock(
  doc: ScreenDocument,
  blockId: string,
  container: ScreenContainerId,
  index: number,
): ScreenDocument {
  const at = locate(doc, blockId);
  const block = findBlock(doc, blockId);
  if (!at || !block || !canPlace(block, container)) return doc;
  // o destino não pode ficar dentro do próprio bloco (as abas ou colunas dele)
  if (container !== 'root' && container.split(':')[1] === blockId) return doc;
  const without = removeBlock(doc, blockId);
  const target = listOf(without.blocks, container);
  if (!target) return doc;
  // tirar antes, no mesmo lugar, desloca a posição de destino
  const shifted = at.container === container && at.index < index ? index - 1 : index;
  return insertBlock(without, container, block, shifted);
}

/** Troca um bloco por outro com o mesmo id (vínculo, opções). */
export function replaceBlock(doc: ScreenDocument, block: ScreenBlock): ScreenDocument {
  const at = locate(doc, block.id);
  if (!at) return doc;
  const next = clone(doc);
  listOf(next.blocks, at.container)!.splice(at.index, 1, block);
  return next;
}

/** Aba nova no fim do grupo (até o limite). */
export function addTab(
  doc: ScreenDocument,
  groupId: string,
  locale: WidgetLocale,
  label: string,
): ScreenDocument {
  const group = findBlock(doc, groupId);
  if (group?.type !== 'tabs' || group.tabs.length >= SCREEN_LIMITS.tabs) return doc;
  return replaceBlock(doc, {
    ...group,
    tabs: [...group.tabs, { id: newBlockId('t'), label: { [locale]: label }, blocks: [] }],
  });
}

export function renameTab(
  doc: ScreenDocument,
  groupId: string,
  tabId: string,
  locale: WidgetLocale,
  label: string,
): ScreenDocument {
  const group = findBlock(doc, groupId);
  if (group?.type !== 'tabs') return doc;
  return replaceBlock(doc, {
    ...group,
    tabs: group.tabs.map((t) => (t.id === tabId ? { ...t, label: { ...t.label, [locale]: label } } : t)),
  });
}

/** Tira uma aba; o grupo sem aba nenhuma sai junto. */
export function removeTab(doc: ScreenDocument, groupId: string, tabId: string): ScreenDocument {
  const group = findBlock(doc, groupId);
  if (group?.type !== 'tabs') return doc;
  const tabs = group.tabs.filter((t) => t.id !== tabId);
  return tabs.length ? replaceBlock(doc, { ...group, tabs }) : removeBlock(doc, groupId);
}

/** Muda a ordem das abas de um grupo. */
export function moveTab(doc: ScreenDocument, groupId: string, tabId: string, to: number): ScreenDocument {
  const group = findBlock(doc, groupId);
  if (group?.type !== 'tabs') return doc;
  const from = group.tabs.findIndex((t) => t.id === tabId);
  if (from < 0) return doc;
  const tabs = [...group.tabs];
  const [tab] = tabs.splice(from, 1);
  tabs.splice(Math.max(0, Math.min(to, tabs.length)), 0, tab!);
  return replaceBlock(doc, { ...group, tabs });
}

/** Quantos widgets o documento tem (o limite do `parseScreen` é {@link SCREEN_LIMITS.widgets}). */
export function countWidgets(doc: Pick<ScreenDocument, 'blocks'>): number {
  return containersOf(doc).reduce(
    (n, c) =>
      n +
      (listOf(doc.blocks as ScreenBlock[], c)?.filter((b) => b.type === 'widget' || b.type === 'widget_ref')
        .length ?? 0),
    0,
  );
}

/** Snippet do portal: o script do embed e o elemento da Screen com o jogo da página. */
/** Atributo do snippet e o texto a trocar, por tipo de Screen (#2545). */
const SNIPPET_SUBJECT: Record<ScreenContext, [attr: string, placeholder: string]> = {
  event: ['event-id', 'ID_DO_JOGO'],
  competition: ['competition-id', 'ID_DO_CAMPEONATO'],
  team: ['team-id', 'ID_DO_TIME'],
};

export function screenSnippet(id: string, base: string, context: ScreenContext = 'event'): string {
  const [attr, placeholder] = SNIPPET_SUBJECT[context];
  return [
    `<script src="${base}/embed.js" async></script>`,
    `<galaxie-screen screen="${id}" ${attr}="${placeholder}" key="gs_pk_live_…"></galaxie-screen>`,
  ].join('\n');
}

/**
 * O rascunho é igual à versão publicada? Compara a forma normalizada (o que o `parseScreen` aceita), sem depender da
 * ordem das chaves no JSON. `undefined` quando não há versão publicada para comparar.
 */
export function sameDocument(draft: unknown, published: unknown): boolean | undefined {
  if (published === undefined || published === null) return undefined;
  const norm = (v: unknown) => {
    const r = parseScreen(v);
    return stable(r.ok ? r.screen : v);
  };
  return norm(draft) === norm(published);
}

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v)
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  return JSON.stringify(v);
}

/**
 * Confere um rascunho que ainda pode estar incompleto. O `parseScreen` para no primeiro problema; aqui as abas vazias
 * ou sem nome são preenchidas numa cópia antes de conferir, para o resto do documento (abas dentro de abas, ids
 * repetidos, colunas fora do formato) ser conferido também. `ok` com `incomplete` = pode salvar, não pode publicar.
 */
export function checkDraft(
  raw: unknown,
):
  | { ok: true; incomplete: boolean }
  | { ok: false; code: Exclude<ReturnType<typeof parseScreen>, { ok: true }>['code'] } {
  const direct = parseScreen(raw);
  if (direct.ok) return { ok: true, incomplete: false };
  if (direct.code !== 'empty_tab' && direct.code !== 'tab_label') return { ok: false, code: direct.code };
  const copy = structuredClone(raw) as { locale?: unknown; blocks?: unknown };
  const locale = typeof copy.locale === 'string' ? copy.locale : 'pt-BR';
  let n = 0;
  if (Array.isArray(copy.blocks))
    for (const b of copy.blocks as Record<string, unknown>[]) {
      if (!b || b.type !== 'tabs' || !Array.isArray(b.tabs)) continue;
      for (const tab of b.tabs as Record<string, unknown>[]) {
        if (!tab || typeof tab !== 'object') continue;
        if (Array.isArray(tab.blocks) && tab.blocks.length === 0)
          tab.blocks = [{ id: `zzcheck${n++}`, type: 'widget', kind: 'match_card' }];
        const label = tab.label as Record<string, unknown> | undefined;
        const named = label && Object.values(label).some((v) => typeof v === 'string' && v.trim());
        if (!named) tab.label = { [locale]: 'x' };
      }
    }
  const filled = parseScreen(copy);
  return filled.ok ? { ok: true, incomplete: true } : { ok: false, code: filled.code };
}

/**
 * Widgets que dependem de um módulo de engajamento contratado à parte (#2537): sem o módulo, o Builder avisa no bloco
 * e, no portal, o widget não mostra nada (a aba que fica vazia some).
 */
export const KIND_MODULE: Partial<Record<WidgetKind, EngageModule>> = {
  live_chat: 'live_chat',
  community_feed: 'communities',
  community_play: 'communities',
  fan_achievements: 'gamification',
  fan_cards: 'gamification',
  fan_campaigns: 'gamification',
  shop_the_game: 'shopping',
};

/** Tipos de widget fora do plano da marca, pelos módulos que ela contratou. */
export function kindsOutsidePlan(modules: readonly string[]): WidgetKind[] {
  return (Object.entries(KIND_MODULE) as [WidgetKind, EngageModule][])
    .filter(([, m]) => !modules.includes(m))
    .map(([k]) => k);
}
