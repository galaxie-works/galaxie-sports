/**
 * Desenho da Screen (docs/17 §5 e §7): lê o jogo uma vez, repassa a cada bloco a entidade que ele pede e
 * desenha blocos, colunas e abas com os widgets que já existem (o mesmo `EmbeddedWidget` do embed).
 *
 * - Todas as abas montam ao abrir, para saber quais têm dado; as fechadas carregam uma vez e só a aberta
 *   atualiza sozinha (`ScreenSlotContext.inactive`).
 * - Aba em que todos os blocos ficam sem dado some; grupo sem nenhuma aba visível some (decisão do dono,
 *   15/12/2026).
 * - Bloco que não vale para o esporte do jogo não é montado.
 */
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

import { widgetKindSupportsSport } from '../catalog.js';
import type { GsEvent, WidgetKind, WidgetLocale } from '../core/model.js';
import {
  ErrorState,
  GalaxieWidgetError,
  LoadingState,
  ScreenSlotContext,
  reportWidgetView,
  useGalaxieQuery,
  useGalaxieWidget,
  type ScreenSlotValue,
} from '../core/react.js';
import { EmbeddedWidget, type WidgetSlotConfig } from '../embed/widget-switch.js';
import {
  tabLabel,
  type ScreenBlock,
  type ScreenDocument,
  type ScreenInnerBlock,
  type ScreenLeafBlock,
  type ScreenTabsBlock,
} from './document.js';

/** O que a Screen sabe do jogo e repassa aos blocos. */
export interface ScreenEventContext {
  eventId: string;
  sport: string | null;
  competitionId: string | null;
  homeId: string | null;
  awayId: string | null;
  /** Temporada do jogo (`season.year` do evento): a tabela abre nela, não na atual. */
  season: number | null;
}

export function screenEventContext(eventId: string, event: GsEvent | null): ScreenEventContext {
  const side = (s: string) => event?.participants.find((p) => p.side === s)?.id ?? null;
  return {
    eventId,
    sport: event?.sport ?? null,
    competitionId: event?.competition?.id ?? null,
    homeId: side('home'),
    awayId: side('away'),
    season: event?.season?.year ?? null,
  };
}

/**
 * Configuração do widget de um bloco, com a entidade tirada do jogo (docs/17 §5). null quando o bloco não vale
 * para o esporte do jogo ou aponta para um widget salvo de tipo desconhecido.
 */
export function blockConfig(
  block: ScreenLeafBlock,
  ctx: ScreenEventContext,
  screen: Pick<ScreenDocument, 'locale' | 'market'>,
  refKinds: Readonly<Record<string, WidgetKind>> = {},
): WidgetSlotConfig | null {
  const kind = block.type === 'widget' ? block.kind : refKinds[block.widgetId];
  if (!kind) return null;
  if (ctx.sport && !widgetKindSupportsSport(kind, ctx.sport)) return null;
  const bind = block.bind;
  const defaults: WidgetSlotConfig['defaults'] = { ...(ctx.sport ? { sport: ctx.sport } : {}) };
  if (!bind) {
    defaults.eventId = ctx.eventId;
    if (ctx.competitionId) defaults.competitionId = ctx.competitionId;
  } else if (bind.from === 'event') defaults.eventId = ctx.eventId;
  else if (bind.from === 'competition') {
    if (ctx.competitionId) defaults.competitionId = ctx.competitionId;
  } else if (bind.from === 'home' || bind.from === 'away') {
    const team = bind.from === 'home' ? ctx.homeId : ctx.awayId;
    if (team) defaults.teamId = team;
  } else if (bind.entity === 'competition') defaults.competitionId = bind.id;
  else if (bind.entity === 'team') defaults.teamId = bind.id;
  else if (bind.entity === 'person') defaults.personId = bind.id;
  else defaults.eventId = bind.id;

  let options = block.type === 'widget' ? block.options : undefined;
  // tabela do campeonato do jogo: a temporada do jogo, salvo se o bloco fixou outra
  const fromEvent = !bind || bind.from === 'competition';
  if (kind === 'standings' && fromEvent && ctx.season && options?.season === undefined)
    options = { ...options, season: ctx.season };
  return {
    id: block.type === 'widget_ref' ? block.widgetId : block.id,
    kind,
    locale: screen.locale,
    market: screen.market,
    defaults,
    options,
    standings: block.type === 'widget' ? block.standings : undefined,
    liveList: block.type === 'widget' ? block.liveList : undefined,
  };
}

/** Folhas (widgets) de um bloco, para saber se a aba ficou toda vazia. */
function leafIds(block: ScreenInnerBlock): string[] {
  return block.type === 'columns' ? block.columns.flat().map((b) => b.id) : [block.id];
}

const SCREEN_CSS = `
.gs-screen{display:flex;flex-direction:column;gap:12px;container-type:inline-size}
.gs-screen-cols{display:grid;gap:12px;grid-template-columns:minmax(0,1fr)}
@container (min-width:640px){.gs-screen-cols{grid-template-columns:repeat(var(--gs-screen-cols),minmax(0,1fr))}}
.gs-screen-col{display:flex;flex-direction:column;gap:12px;min-width:0}
.gs-screen-tablist{display:flex;gap:4px;overflow-x:auto;border-bottom:1px solid var(--gs-border);scrollbar-width:thin}
.gs-screen-tab{font:inherit;color:var(--gs-muted-foreground);background:none;border:0;border-bottom:2px solid transparent;padding:8px 12px;cursor:pointer;white-space:nowrap}
.gs-screen-tab[aria-selected="true"]{color:var(--gs-foreground);border-bottom-color:var(--gs-primary);font-weight:600}
.gs-screen-tab:focus-visible{outline:2px solid var(--gs-primary);outline-offset:-2px}
.gs-screen-panel{display:flex;flex-direction:column;gap:12px;padding-top:12px}
.gs-screen-panel[hidden],.gs-screen-tabs[hidden]{display:none}
`;

interface SlotProps {
  blockId: string;
  inactive: boolean;
  setEmpty: (blockId: string, empty: boolean) => void;
  children: ReactNode;
}

/** Contexto de cada bloco: aba fechada ou aberta, e o aviso de "sem dado" para a Screen. */
function Slot({ blockId, inactive, setEmpty, children }: SlotProps) {
  const reportEmpty = useCallback((empty: boolean) => setEmpty(blockId, empty), [blockId, setEmpty]);
  const value = useMemo<ScreenSlotValue>(() => ({ inactive, reportEmpty }), [inactive, reportEmpty]);
  return <ScreenSlotContext.Provider value={value}>{children}</ScreenSlotContext.Provider>;
}

interface RenderCtx {
  ctx: ScreenEventContext;
  screen: ScreenDocument;
  refKinds: Readonly<Record<string, WidgetKind>>;
  empty: ReadonlySet<string>;
  setEmpty: (blockId: string, empty: boolean) => void;
  onTabChange?: ((tabId: string) => void) | undefined;
  /** Blocos que não vão ser montados (esporte, tipo desconhecido): contam como vazios. */
  skipped: ReadonlySet<string>;
}

function Leaf({ block, r, inactive }: { block: ScreenLeafBlock; r: RenderCtx; inactive: boolean }) {
  const config = blockConfig(block, r.ctx, r.screen, r.refKinds);
  if (!config) return null;
  return (
    <Slot blockId={block.id} inactive={inactive} setEmpty={r.setEmpty}>
      <div data-gs-screen-block={block.id}>
        <EmbeddedWidget config={config} overrides={{}} />
      </div>
    </Slot>
  );
}

function Inner({ block, r, inactive }: { block: ScreenInnerBlock; r: RenderCtx; inactive: boolean }) {
  if (block.type !== 'columns') return <Leaf block={block} r={r} inactive={inactive} />;
  return (
    <div
      className="gs-screen-cols"
      data-gs-screen-block={block.id}
      style={{ ['--gs-screen-cols' as string]: block.columns.length }}
    >
      {block.columns.map((col, i) => (
        <div className="gs-screen-col" key={i}>
          {col.map((b) => (
            <Leaf key={b.id} block={b} r={r} inactive={inactive} />
          ))}
        </div>
      ))}
    </div>
  );
}

function Tabs({ block, r, locale }: { block: ScreenTabsBlock; r: RenderCtx; locale: WidgetLocale }) {
  const baseId = useId();
  const tabEmpty = (tab: ScreenTabsBlock['tabs'][number]) =>
    tab.blocks.flatMap(leafIds).every((id) => r.empty.has(id) || r.skipped.has(id));
  const visible = block.tabs.filter((t) => !tabEmpty(t));
  const [chosen, setChosen] = useState<string | null>(null);
  // a aba escolhida pode sumir (ficou sem dado): vale a primeira visível
  const active = visible.find((t) => t.id === chosen) ?? visible[0] ?? null;
  const buttons = useRef(new Map<string, HTMLButtonElement>());

  const choose = (id: string, focus = false) => {
    setChosen(id);
    if (id !== active?.id) r.onTabChange?.(id);
    if (focus) buttons.current.get(id)?.focus();
  };
  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!active) return;
    const i = visible.findIndex((t) => t.id === active.id);
    const go: Record<string, number> = {
      ArrowRight: (i + 1) % visible.length,
      ArrowLeft: (i - 1 + visible.length) % visible.length,
      Home: 0,
      End: visible.length - 1,
    };
    const next = go[e.key];
    if (next === undefined) return;
    e.preventDefault();
    choose(visible[next]!.id, true);
  };

  return (
    // grupo sem aba visível fica montado (os blocos continuam avisando se ganharem dado), mas escondido
    <div className="gs-screen-tabs" data-gs-screen-block={block.id} hidden={!active}>
      <div className="gs-screen-tablist" role="tablist">
        {visible.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              if (el) buttons.current.set(t.id, el);
              else buttons.current.delete(t.id);
            }}
            type="button"
            role="tab"
            id={`${baseId}-tab-${t.id}`}
            aria-controls={`${baseId}-panel-${t.id}`}
            aria-selected={t.id === active?.id}
            tabIndex={t.id === active?.id ? 0 : -1}
            className="gs-screen-tab"
            onClick={() => choose(t.id)}
            onKeyDown={onKey}
          >
            {tabLabel(t, locale)}
          </button>
        ))}
      </div>
      {block.tabs.map((t) => {
        const open = t.id === active?.id;
        return (
          <div
            key={t.id}
            role="tabpanel"
            id={`${baseId}-panel-${t.id}`}
            aria-labelledby={`${baseId}-tab-${t.id}`}
            className="gs-screen-panel"
            hidden={!open}
          >
            {t.blocks.map((b) => (
              <Inner key={b.id} block={b} r={r} inactive={!open} />
            ))}
          </div>
        );
      })}
    </div>
  );
}

function Block({ block, r, locale }: { block: ScreenBlock; r: RenderCtx; locale: WidgetLocale }) {
  return block.type === 'tabs' ? (
    <Tabs block={block} r={r} locale={locale} />
  ) : (
    <Inner block={block} r={r} inactive={false} />
  );
}

export interface ScreenViewProps {
  screen: ScreenDocument;
  /** Jogo do snippet (`event-id`), já cruzado com a programação da operadora. */
  eventId: string | null | undefined;
  /** Tipo de cada widget salvo que a Screen referencia (`widget_ref`), como `/s/<id>.json` entrega. */
  refKinds?: Readonly<Record<string, WidgetKind>> | undefined;
  /** Aba aberta pelo torcedor (o embed vira o evento `galaxie:screen-tab`). */
  onTabChange?: ((tabId: string) => void) | undefined;
  /** O jogo carregou (`ok`) ou não existe (`not_found`): o embed vira `screen-ready` ou `screen-error`. */
  onStatus?: ((status: 'ok' | 'not_found') => void) | undefined;
}

/** A Screen inteira para um jogo, dentro de um `GalaxieWidgetProvider`. */
export function ScreenView({ screen, eventId, refKinds = {}, onTabChange, onStatus }: ScreenViewProps) {
  const widgetCtx = useGalaxieWidget();
  const { locale } = widgetCtx;
  const id = eventId?.trim() || null;
  const { data, error, loading, retry } = useGalaxieQuery<GsEvent>(
    id ? `/v1/events/${encodeURIComponent(id)}` : null,
  );
  const [empty, setEmptySet] = useState<ReadonlySet<string>>(() => new Set());
  const setEmpty = useCallback((blockId: string, isEmpty: boolean) => {
    setEmptySet((prev) => {
      if (prev.has(blockId) === isEmpty) return prev;
      const next = new Set(prev);
      if (isEmpty) next.add(blockId);
      else next.delete(blockId);
      return next;
    });
  }, []);

  const notFound = !id || error?.status === 404 || error?.status === 400;
  const status = notFound ? 'not_found' : data ? 'ok' : null;
  const onStatusRef = useRef(onStatus);
  onStatusRef.current = onStatus;
  useEffect(() => {
    if (status) onStatusRef.current?.(status);
  }, [status, id]);
  // uma visualização por Screen aberta para um jogo (decisão do dono de 15/12/2026): os widgets dentro não contam
  const counted = useRef<string | null>(null);
  useEffect(() => {
    if (status !== 'ok' || !id || counted.current === id) return;
    counted.current = id;
    reportWidgetView(widgetCtx, 'screen');
  }, [status, id, widgetCtx]);

  const ctx = useMemo(() => screenEventContext(id ?? '', data), [id, data]);
  const skipped = useMemo(() => {
    const out = new Set<string>();
    const visit = (b: ScreenBlock) => {
      if (b.type === 'tabs') b.tabs.forEach((t) => t.blocks.forEach(visit));
      else if (b.type === 'columns') b.columns.flat().forEach(visit);
      else if (!blockConfig(b, ctx, screen, refKinds)) out.add(b.id);
    };
    screen.blocks.forEach(visit);
    return out;
  }, [ctx, screen, refKinds]);

  let body: ReactNode;
  if (notFound)
    body = <ErrorState error={error ?? new GalaxieWidgetError(404, 'not_found')} onRetry={retry} />;
  else if (!data) body = loading ? <LoadingState lines={4} /> : <ErrorState error={error} onRetry={retry} />;
  else {
    const r: RenderCtx = { ctx, screen, refKinds, empty, setEmpty, onTabChange, skipped };
    body = screen.blocks.map((b) => <Block key={b.id} block={b} r={r} locale={locale} />);
  }
  return (
    <div className="gs-screen" data-gs-screen="">
      <style>{SCREEN_CSS}</style>
      {body}
    </div>
  );
}
