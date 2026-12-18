'use client';

/**
 * Editor de Screens no Builder (docs/17 §8, #2535 e #2536): a paleta de widgets e de estrutura (abas, colunas), a
 * tela com arrastar e soltar (e botões, para quem usa o teclado), a prévia com um jogo de exemplo, a publicação, as
 * versões e o snippet do portal. As operações no documento ficam em `lib/builder/screens.ts`.
 */
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  DEFAULT_THEMES,
  GalaxieWidgetProvider,
  PREVIEW_IDS,
  SCREEN_LIMITS,
  ScreenView,
  createPreviewFetch,
  parseScreen,
  tabLabel,
  type ScreenBlock,
  type ScreenDocument,
  type ScreenInnerBlock,
  type WidgetKind,
} from '@galaxie/widgets';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Columns2,
  GripVertical,
  PanelTop,
  Plus,
  Rocket,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createContext, useContext, useMemo, useState, useTransition, type ReactNode } from 'react';
import { toast } from 'sonner';

import {
  publishScreenAction,
  restoreScreenVersionAction,
  saveScreenDraftAction,
} from '@/app/[locale]/(app)/client/builder/screens/actions';
import { CodeSnippet } from '@/components/client/code-snippet';
import { KIND_ICONS, useKindTexts } from '@/components/client/widgets-panel';
import { Alert, AlertDescription } from '@/components/reui/alert';
import { Badge } from '@/components/reui/badge';
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { NAME_MAX, REGISTRY_BASE_URL, WIDGET_LOCALES, type WidgetLocale } from '@/lib/builder/config';
import {
  ROOT,
  paletteKinds,
  addTab,
  bindingChoices,
  columnContainer,
  columnsBlock,
  countWidgets,
  findBlock,
  insertBlock,
  locate,
  moveBlock,
  removeBlock,
  removeTab,
  renameTab,
  replaceBlock,
  sameDocument,
  screenSnippet,
  tabContainer,
  tabsBlock,
  widgetBlock,
  type ScreenContainerId,
} from '@/lib/builder/screens';
import { useFormatters, useI18n } from '@/lib/i18n/client';
import { fill } from '@/lib/i18n/text';
import { countryName } from '@/lib/navigation';

export interface SavedWidgetChoice {
  id: string;
  kind: WidgetKind;
  name: string;
}

export interface ScreenVersionItem {
  version: number;
  publishedAt: string;
  restoredFrom: number | null;
}

export interface ScreenEditorProps {
  id: string;
  name: string;
  revision: number;
  draft: ScreenDocument;
  published: { version: number; publishedAt: string; document: unknown } | null;
  versions: ScreenVersionItem[];
  markets: string[];
  savedWidgets: SavedWidgetChoice[];
  /** Screens de jogo publicadas da marca, para a de campeonato ou de time abrir os jogos nelas (#2545). */
  eventScreens: { id: string; name: string; document: unknown }[];
  /** Widgets de módulo que a marca não contratou: o bloco avisa, e no portal o widget não mostra nada (#2537). */
  outsidePlan?: readonly WidgetKind[];
  timeZone: string;
}

const OutsidePlanContext = createContext<readonly WidgetKind[]>([]);

/** O que a paleta solta na tela: um bloco novo, montado na hora do soltar (cada um com id próprio). */
type PaletteData = { source: 'palette'; make: () => ScreenBlock };
type BlockData = { source: 'block' };
type ContainerData = { source: 'container'; container: ScreenContainerId };

/**
 * Com lugares uns dentro dos outros (abas dentro da tela, colunas dentro da aba), vale o menor que está sob o
 * ponteiro: um bloco antes do lugar dele, uma aba antes do grupo. Sem nada sob o ponteiro, o mais próximo.
 */
const innermost: CollisionDetection = (args) => {
  const within = pointerWithin(args);
  if (!within.length) return closestCenter(args);
  const area = (id: string | number) => {
    const r = args.droppableRects.get(id);
    return r ? r.width * r.height : Infinity;
  };
  return [...within].sort((a, b) => area(a.id) - area(b.id));
};

const previewFetch = createPreviewFetch();

export function ScreenEditor(props: ScreenEditorProps) {
  const { id, revision, published, versions, markets, savedWidgets, eventScreens, timeZone } = props;
  const router = useRouter();
  const { t, locale: uiLocale } = useI18n();
  const s = t.screens;
  const e = s.editor;
  const f = useFormatters(timeZone);
  const kindTexts = useKindTexts();
  const [draft, setDraft] = useState<ScreenDocument>(props.draft);
  const [name, setName] = useState(props.name);
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<'save' | 'publish' | null>(null);

  const initialSnapshot = useMemo(() => JSON.stringify([props.name, props.draft]), [props.name, props.draft]);
  const dirty = JSON.stringify([name, draft]) !== initialSnapshot;
  const parsed = useMemo(() => parseScreen(draft), [draft]);
  const refKinds = useMemo(
    () => Object.fromEntries(savedWidgets.map((w) => [w.id, w.kind])) as Record<string, WidgetKind>,
    [savedWidgets],
  );
  const pendingPublish = published ? sameDocument(props.draft, published.document) === false : true;
  const widgets = countWidgets(draft);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const overData = over.data.current as ContainerData | BlockData | undefined;
    let container: ScreenContainerId;
    let index: number;
    if (overData?.source === 'container') {
      container = overData.container;
      index = Number.MAX_SAFE_INTEGER;
    } else {
      const at = locate(draft, String(over.id));
      if (!at) return;
      container = at.container;
      index = at.index;
      // descendo no mesmo lugar, o bloco fica depois do que estava sob o ponteiro
      const from = locate(draft, String(active.id));
      if (from && from.container === container && from.index < index) index += 1;
    }
    const data = active.data.current as PaletteData | BlockData | undefined;
    if (data?.source === 'palette') setDraft((d) => insertBlock(d, container, data.make(), index));
    else setDraft((d) => moveBlock(d, String(active.id), container, index));
  }

  const add = (block: ScreenBlock) => setDraft((d) => insertBlock(d, ROOT, block));
  const nudge = (blockId: string, delta: -1 | 1) =>
    setDraft((d) => {
      const at = locate(d, blockId);
      return at ? moveBlock(d, blockId, at.container, at.index + (delta > 0 ? 2 : -1)) : d;
    });

  function save() {
    setBusy('save');
    startTransition(async () => {
      const res = await saveScreenDraftAction({ id, revision, name, draft });
      setBusy(null);
      if (!res.ok) return void toast.error(res.error ?? s.errors.generic);
      toast.success(e.savedToast);
      router.refresh();
    });
  }

  function publish() {
    setBusy('publish');
    startTransition(async () => {
      const res = await publishScreenAction({ id, revision });
      setBusy(null);
      if (!res.ok) return void toast.error(res.error ?? s.errors.generic);
      toast.success(fill(e.publish.done, { version: res.version ?? '' }));
      router.refresh();
    });
  }

  const context = draft.context;
  const palette = paletteKinds(context);
  const openItems = [
    { value: '', label: e.openEvents.none },
    ...eventScreens.map((sc) => ({ value: sc.id, label: sc.name })),
    // a escolhida foi arquivada ou saiu do ar: aparece como indisponível (publicar pede outra)
    ...(draft.eventScreenId && !eventScreens.some((sc) => sc.id === draft.eventScreenId)
      ? [{ value: draft.eventScreenId, label: e.openEvents.unavailable }]
      : []),
  ];
  // Screen de jogo escolhida, na versão publicada, para a prévia abrir o jogo como no portal
  const eventTarget = useMemo(() => {
    const doc = eventScreens.find((sc) => sc.id === draft.eventScreenId)?.document;
    const r = doc ? parseScreen(doc) : null;
    return r?.ok && r.screen.context === 'event' ? { screen: r.screen, refKinds } : null;
  }, [eventScreens, draft.eventScreenId, refKinds]);
  const marketItems = markets.map((m) => ({ value: m, label: countryName(t, uiLocale, m) }));
  const localeItems = WIDGET_LOCALES.map((l) => ({ value: l, label: l }));

  return (
    <OutsidePlanContext.Provider value={props.outsidePlan ?? []}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button
            variant="ghost"
            size="sm"
            nativeButton={false}
            render={<Link href="/client/builder/screens" />}
          >
            <ArrowLeft />
            {e.back}
          </Button>
          <div className="flex items-center gap-2">
            {dirty ? <Badge variant="warning-light">{e.unsaved}</Badge> : null}
            <Button onClick={save} disabled={pending || !dirty || !name.trim()}>
              {busy === 'save' ? <Spinner /> : <Save aria-hidden />}
              {busy === 'save' ? e.saving : e.save}
            </Button>
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
          <DndContext sensors={sensors} collisionDetection={innermost} onDragEnd={onDragEnd}>
            <aside className="flex flex-col gap-4">
              <Frame>
                <FramePanel className="flex flex-col gap-2">
                  <FrameHeader className="p-0">
                    <FrameTitle>{e.layout}</FrameTitle>
                  </FrameHeader>
                  <PaletteItem
                    id="layout:tabs"
                    icon={<PanelTop className="size-4" aria-hidden />}
                    label={e.addTabs}
                    addLabel={e.addTabs}
                    make={() => tabsBlock(draft.locale, e.tabDefault)}
                    onAdd={add}
                  />
                  <PaletteItem
                    id="layout:columns"
                    icon={<Columns2 className="size-4" aria-hidden />}
                    label={e.addColumns}
                    addLabel={e.addColumns}
                    make={() => columnsBlock(2)}
                    onAdd={add}
                  />
                </FramePanel>
              </Frame>
              <Frame>
                <FramePanel className="flex flex-col gap-2">
                  <FrameHeader className="p-0">
                    <FrameTitle>{e.palette}</FrameTitle>
                    <FrameDescription>{e.paletteHint}</FrameDescription>
                  </FrameHeader>
                  <div className="flex max-h-[28rem] flex-col gap-1 overflow-y-auto pr-1">
                    {palette.map((kind) => {
                      const Icon = KIND_ICONS[kind];
                      return (
                        <PaletteItem
                          key={kind}
                          id={`palette:${kind}`}
                          icon={<Icon className="size-4" aria-hidden />}
                          label={kindTexts(kind).name}
                          addLabel={kindTexts(kind).name}
                          make={() => widgetBlock(kind, context)}
                          onAdd={add}
                        />
                      );
                    })}
                  </div>
                </FramePanel>
              </Frame>
              {savedWidgets.length ? (
                <Frame>
                  <FramePanel className="flex flex-col gap-2">
                    <FrameHeader className="p-0">
                      <FrameTitle>{e.saved}</FrameTitle>
                      <FrameDescription>{e.savedHint}</FrameDescription>
                    </FrameHeader>
                    {savedWidgets.map((w) => {
                      const Icon = KIND_ICONS[w.kind];
                      return (
                        <PaletteItem
                          key={w.id}
                          id={`ref:${w.id}`}
                          icon={<Icon className="size-4" aria-hidden />}
                          label={w.name}
                          addLabel={w.name}
                          make={() => ({
                            id: `r${crypto.randomUUID().slice(0, 8)}`,
                            type: 'widget_ref',
                            widgetId: w.id,
                          })}
                          onAdd={add}
                        />
                      );
                    })}
                  </FramePanel>
                </Frame>
              ) : null}
            </aside>

            <div className="flex min-w-0 flex-col gap-4">
              <Frame>
                <FramePanel className="flex flex-col gap-3">
                  <FieldGroup className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
                    <Field>
                      <FieldLabel htmlFor="screen-name">{e.name}</FieldLabel>
                      <Input
                        id="screen-name"
                        value={name}
                        maxLength={NAME_MAX}
                        onChange={(ev) => setName(ev.target.value)}
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="screen-locale">{e.locale}</FieldLabel>
                      <Select
                        items={localeItems}
                        value={draft.locale}
                        onValueChange={(v) => setDraft((d) => ({ ...d, locale: v as WidgetLocale }))}
                      >
                        <SelectTrigger id="screen-locale" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {localeItems.map((l) => (
                            <SelectItem key={l.value} value={l.value}>
                              {l.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="screen-market">{e.market}</FieldLabel>
                      <Select
                        items={marketItems}
                        value={draft.market}
                        onValueChange={(v) => setDraft((d) => ({ ...d, market: String(v) }))}
                      >
                        <SelectTrigger id="screen-market" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {marketItems.map((m) => (
                            <SelectItem key={m.value} value={m.value}>
                              {m.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                    {context !== 'event' ? (
                      <Field className="sm:col-span-2">
                        <FieldLabel htmlFor="screen-open-events">{e.openEvents.label}</FieldLabel>
                        <Select
                          items={openItems}
                          value={draft.eventScreenId ?? ''}
                          onValueChange={(v) =>
                            setDraft((d) => {
                              const { eventScreenId: _old, ...rest } = d;
                              return v ? { ...rest, eventScreenId: String(v) } : rest;
                            })
                          }
                        >
                          <SelectTrigger id="screen-open-events" className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {openItems.map((o) => (
                              <SelectItem key={o.value || 'none'} value={o.value}>
                                {o.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FieldDescription>{e.openEvents.hint}</FieldDescription>
                      </Field>
                    ) : null}
                  </FieldGroup>
                </FramePanel>
              </Frame>

              <Frame>
                <FramePanel className="flex flex-col gap-3">
                  <FrameHeader className="flex-row items-center justify-between p-0">
                    <FrameTitle>{e.canvas}</FrameTitle>
                    <span className="text-muted-foreground text-xs">
                      {fill(e.widgets, { n: widgets, max: SCREEN_LIMITS.widgets })}
                    </span>
                  </FrameHeader>
                  <Container
                    id={ROOT}
                    blocks={draft.blocks}
                    empty={e.canvasEmpty}
                    render={(b) => (
                      <BlockCard
                        key={b.id}
                        block={b}
                        draft={draft}
                        setDraft={setDraft}
                        nudge={nudge}
                        savedWidgets={savedWidgets}
                      />
                    )}
                  />
                </FramePanel>
              </Frame>
            </div>
          </DndContext>
        </div>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <Frame>
            <FramePanel className="flex flex-col gap-3">
              <FrameHeader className="p-0">
                <FrameTitle>{e.preview}</FrameTitle>
                <FrameDescription>
                  {context === 'event' ? e.previewHint : e.previewHints[context]}
                </FrameDescription>
              </FrameHeader>
              {parsed.ok ? (
                <div
                  className="rounded-lg border p-4"
                  style={{ background: DEFAULT_THEMES.light.background }}
                >
                  <GalaxieWidgetProvider
                    baseUrl="/api/galaxie"
                    publishableKey=""
                    fetch={previewFetch}
                    theme={DEFAULT_THEMES.light}
                    locale={parsed.screen.locale}
                    market={parsed.screen.market}
                  >
                    <ScreenView
                      key={JSON.stringify(parsed.screen)}
                      screen={parsed.screen}
                      eventId={context === 'event' ? PREVIEW_IDS.finishedEvent : null}
                      competitionId={context === 'competition' ? PREVIEW_IDS.competition : null}
                      teamId={context === 'team' ? PREVIEW_IDS.team : null}
                      eventScreen={eventTarget}
                      refKinds={refKinds}
                    />
                  </GalaxieWidgetProvider>
                </div>
              ) : (
                <Alert variant="warning">
                  <AlertDescription>
                    {fill(e.previewInvalid, { reason: e.problems[parsed.code] })}
                  </AlertDescription>
                </Alert>
              )}
            </FramePanel>
          </Frame>

          <div className="flex flex-col gap-4">
            <Frame>
              <FramePanel className="flex flex-col gap-3">
                <FrameHeader className="p-0">
                  <FrameTitle>{e.publish.title}</FrameTitle>
                  <FrameDescription>
                    {published
                      ? fill(e.publish.live, {
                          version: published.version,
                          date: f.dateTime(published.publishedAt),
                        })
                      : e.publish.none}
                  </FrameDescription>
                </FrameHeader>
                {published && pendingPublish ? (
                  <p className="text-muted-foreground text-sm">{e.publish.pending}</p>
                ) : null}
                {dirty ? <p className="text-muted-foreground text-sm">{e.publish.needSave}</p> : null}
                <Button onClick={publish} disabled={pending || dirty || !parsed.ok || !pendingPublish}>
                  {busy === 'publish' ? <Spinner /> : <Rocket aria-hidden />}
                  {busy === 'publish' ? e.publish.publishing : e.publish.action}
                </Button>
              </FramePanel>
            </Frame>

            <Frame>
              <FramePanel className="flex flex-col gap-2">
                <FrameHeader className="p-0">
                  <FrameTitle>{e.versions.title}</FrameTitle>
                </FrameHeader>
                {versions.length === 0 ? (
                  <p className="text-muted-foreground text-sm">{e.versions.empty}</p>
                ) : (
                  <ul className="flex flex-col gap-1">
                    {versions.map((v) => (
                      <li key={v.version} className="flex items-center justify-between gap-2 text-sm">
                        <span className="flex flex-wrap items-center gap-1.5">
                          {fill(e.versions.item, { version: v.version, date: f.dateTime(v.publishedAt) })}
                          {v.restoredFrom ? (
                            <span className="text-muted-foreground text-xs">
                              {fill(e.versions.restored, { from: v.restoredFrom })}
                            </span>
                          ) : null}
                        </span>
                        {published?.version === v.version ? (
                          <Badge variant="success-light">{e.versions.current}</Badge>
                        ) : (
                          <RestoreButton id={id} version={v.version} revision={revision} disabled={pending} />
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </FramePanel>
            </Frame>

            <Frame>
              <FramePanel className="flex flex-col gap-3">
                <FrameHeader className="p-0">
                  <FrameTitle>{e.install.title}</FrameTitle>
                  <FrameDescription>
                    {!published
                      ? e.install.needPublish
                      : context === 'event'
                        ? e.install.description
                        : e.install.descriptions[context]}
                  </FrameDescription>
                </FrameHeader>
                {published ? <CodeSnippet code={screenSnippet(id, REGISTRY_BASE_URL, context)} /> : null}
              </FramePanel>
            </Frame>
          </div>
        </div>
      </div>
    </OutsidePlanContext.Provider>
  );
}

function PaletteItem({
  id,
  icon,
  label,
  addLabel,
  make,
  onAdd,
}: {
  id: string;
  icon: ReactNode;
  label: string;
  addLabel: string;
  make: () => ScreenBlock;
  onAdd: (block: ScreenBlock) => void;
}) {
  const data: PaletteData = { source: 'palette', make };
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id, data });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform) }}
      className={`bg-background flex items-center gap-2 rounded-md border px-2 py-1.5 text-sm ${isDragging ? 'z-10 opacity-80 shadow-md' : ''}`}
    >
      <button
        type="button"
        className="text-muted-foreground flex min-w-0 flex-1 cursor-grab items-center gap-2 text-left active:cursor-grabbing"
        {...listeners}
        {...attributes}
      >
        {icon}
        <span className="truncate">{label}</span>
      </button>
      <Button variant="ghost" size="icon-xs" aria-label={`+ ${addLabel}`} onClick={() => onAdd(make())}>
        <Plus aria-hidden />
      </Button>
    </div>
  );
}

/** Um lugar que recebe blocos: a tela, uma aba ou uma coluna. */
function Container({
  id,
  blocks,
  empty,
  render,
}: {
  id: ScreenContainerId;
  blocks: readonly ScreenBlock[];
  empty: string;
  render: (block: ScreenBlock) => ReactNode;
}) {
  const data: ContainerData = { source: 'container', container: id };
  const { setNodeRef, isOver } = useDroppable({ id, data });
  return (
    <SortableContext items={blocks.map((b) => b.id)} strategy={verticalListSortingStrategy}>
      <div
        ref={setNodeRef}
        className={`flex min-h-16 flex-col gap-2 rounded-lg border border-dashed p-2 transition-colors ${isOver ? 'border-primary bg-primary/5' : ''}`}
      >
        {blocks.length ? (
          blocks.map(render)
        ) : (
          <p className="text-muted-foreground m-auto py-3 text-center text-xs">{empty}</p>
        )}
      </div>
    </SortableContext>
  );
}

function BlockCard({
  block,
  draft,
  setDraft,
  nudge,
  savedWidgets,
}: {
  block: ScreenBlock;
  draft: ScreenDocument;
  setDraft: (fn: (d: ScreenDocument) => ScreenDocument) => void;
  nudge: (blockId: string, delta: -1 | 1) => void;
  savedWidgets: SavedWidgetChoice[];
}) {
  const { t } = useI18n();
  const e = t.screens.editor;
  const kindTexts = useKindTexts();
  const data: BlockData = { source: 'block' };
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: block.id,
    data,
  });
  const [activeTab, setActiveTab] = useState(0);
  const outsidePlan = useContext(OutsidePlanContext);

  const header = (title: ReactNode, icon: ReactNode, extra?: ReactNode) => (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        className="text-muted-foreground cursor-grab active:cursor-grabbing"
        aria-label={e.drag}
        {...listeners}
        {...attributes}
      >
        <GripVertical className="size-4" aria-hidden />
      </button>
      {icon}
      <span className="min-w-0 flex-1 truncate text-sm font-medium">{title}</span>
      {extra}
      <Button variant="ghost" size="icon-xs" aria-label={e.moveUp} onClick={() => nudge(block.id, -1)}>
        <ArrowUp aria-hidden />
      </Button>
      <Button variant="ghost" size="icon-xs" aria-label={e.moveDown} onClick={() => nudge(block.id, 1)}>
        <ArrowDown aria-hidden />
      </Button>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={e.remove}
        onClick={() => setDraft((d) => removeBlock(d, block.id))}
      >
        <Trash2 aria-hidden />
      </Button>
    </div>
  );

  const child = (b: ScreenBlock) => (
    <BlockCard
      key={b.id}
      block={b}
      draft={draft}
      setDraft={setDraft}
      nudge={nudge}
      savedWidgets={savedWidgets}
    />
  );

  let body: ReactNode;
  if (block.type === 'widget' || block.type === 'widget_ref') {
    const kind =
      block.type === 'widget' ? block.kind : savedWidgets.find((w) => w.id === block.widgetId)?.kind;
    const Icon = kind ? KIND_ICONS[kind] : PanelTop;
    const title =
      block.type === 'widget'
        ? kindTexts(block.kind).name
        : (savedWidgets.find((w) => w.id === block.widgetId)?.name ?? block.widgetId);
    const choices = block.type === 'widget' ? bindingChoices(block.kind, draft.context) : [];
    const current = block.bind && block.bind.from !== 'fixed' ? block.bind.from : (choices[0] ?? 'event');
    const bindItems = choices.map((c) => ({
      value: c,
      label: c === 'competition' && draft.context === 'competition' ? e.binds.competitionSelf : e.binds[c],
    }));
    body = header(
      kind && outsidePlan.includes(kind) ? (
        <span className="flex items-center gap-1.5">
          <span className="truncate">{title}</span>
          <Badge variant="warning-light" title={e.outsidePlanHint}>
            {e.outsidePlan}
          </Badge>
        </span>
      ) : (
        title
      ),
      <Icon className="text-muted-foreground size-4" aria-hidden />,
      choices.length > 1 ? (
        <Select
          items={bindItems}
          value={current}
          onValueChange={(v) => {
            const from = v as (typeof choices)[number];
            setDraft((d) => {
              const found = findBlock(d, block.id);
              if (found?.type !== 'widget') return d;
              const { bind: _old, ...rest } = found;
              return replaceBlock(
                d,
                from === choices[0] && from === 'event' && draft.context === 'event'
                  ? rest
                  : { ...rest, bind: { from } },
              );
            });
          }}
        >
          <SelectTrigger size="sm" aria-label={e.bind} className="h-7 w-36 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {bindItems.map((b) => (
              <SelectItem key={b.value} value={b.value}>
                {b.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null,
    );
  } else if (block.type === 'columns') {
    body = (
      <div className="flex flex-col gap-2">
        {header(e.addColumns, <Columns2 className="text-muted-foreground size-4" aria-hidden />)}
        <div
          className="grid gap-2"
          style={{ gridTemplateColumns: `repeat(${block.columns.length}, minmax(0, 1fr))` }}
        >
          {block.columns.map((col, i) => (
            <div key={i} className="flex min-w-0 flex-col gap-1">
              <span className="text-muted-foreground text-xs">{fill(e.column, { n: i + 1 })}</span>
              <Container id={columnContainer(block.id, i)} blocks={col} empty={e.dropHere} render={child} />
            </div>
          ))}
        </div>
      </div>
    );
  } else {
    const tab = block.tabs[Math.min(activeTab, block.tabs.length - 1)]!;
    body = (
      <div className="flex flex-col gap-2">
        {header(e.addTabs, <PanelTop className="text-muted-foreground size-4" aria-hidden />)}
        <div className="flex flex-wrap items-center gap-1" role="tablist">
          {block.tabs.map((tb, i) => (
            <Button
              key={tb.id}
              role="tab"
              aria-selected={tb.id === tab.id}
              variant={tb.id === tab.id ? 'secondary' : 'ghost'}
              size="sm"
              onClick={() => setActiveTab(i)}
            >
              {tabLabel(tb, draft.locale) || '…'}
            </Button>
          ))}
          {block.tabs.length < SCREEN_LIMITS.tabs ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setDraft((d) => addTab(d, block.id, draft.locale, e.tabDefault));
                setActiveTab(block.tabs.length);
              }}
            >
              <Plus aria-hidden />
              {e.addTab}
            </Button>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <Input
            aria-label={e.tabLabel}
            value={tab.label[draft.locale] ?? ''}
            maxLength={SCREEN_LIMITS.tabLabel}
            onChange={(ev) => setDraft((d) => renameTab(d, block.id, tab.id, draft.locale, ev.target.value))}
            className="h-8 max-w-xs"
          />
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setDraft((d) => removeTab(d, block.id, tab.id));
              setActiveTab(0);
            }}
          >
            <X aria-hidden />
            {e.removeTab}
          </Button>
        </div>
        <Container
          id={tabContainer(block.id, tab.id)}
          blocks={tab.blocks as ScreenInnerBlock[]}
          empty={e.tabEmpty}
          render={child}
        />
      </div>
    );
  }

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`bg-card rounded-md border p-2 ${isDragging ? 'z-10 opacity-70 shadow-lg' : ''}`}
    >
      {body}
    </div>
  );
}

function RestoreButton({
  id,
  version,
  revision,
  disabled,
}: {
  id: string;
  version: number;
  revision: number;
  disabled: boolean;
}) {
  const router = useRouter();
  const { t } = useI18n();
  const v = t.screens.editor.versions;
  const [pending, startTransition] = useTransition();
  return (
    <AlertDialog>
      <AlertDialogTrigger render={<Button variant="ghost" size="sm" disabled={disabled || pending} />}>
        {pending ? <Spinner /> : <RotateCcw aria-hidden />}
        {v.restore}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{v.restore}</AlertDialogTitle>
          <AlertDialogDescription>{fill(v.restoreConfirm, { version })}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t.client.builder.cancel}</AlertDialogCancel>
          <AlertDialogAction
            onClick={() =>
              startTransition(async () => {
                const res = await restoreScreenVersionAction({ id, version, revision });
                if (!res.ok) return void toast.error(res.error ?? t.screens.errors.generic);
                toast.success(fill(v.restoredToast, { version }));
                router.refresh();
              })
            }
          >
            {v.restore}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
