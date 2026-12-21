import { useState, type ReactNode } from 'react';
import { View } from 'react-native';

import {
  parseLiveListOptions,
  parseStandingsOptions,
  type GsEvent,
  type WidgetLocale,
  type WidgetTheme,
} from '@galaxie/widgets/model';

import { Focusable } from './focus.js';
import { useGalaxieNative } from './provider.js';
import { useGalaxieQuery } from './query.js';
import { ErrorState, LoadingState, Row, T } from './ui.js';
import { AiContext } from './widgets/ai-context.js';
import { HeadToHead } from './widgets/head-to-head.js';
import { LiveList } from './widgets/live-list.js';
import { MatchCard } from './widgets/match-card.js';
import { MatchStakes } from './widgets/match-stakes.js';
import { RelatedVideos } from './widgets/related-videos.js';
import { StandingsTable } from './widgets/standings-table.js';
import { TeamSchedule } from './widgets/team-schedule.js';
import { WhereToWatch } from './widgets/where-to-watch.js';

/** Vínculo do bloco com o jogo (docs/17 §5); igual ao `ScreenBinding` do web. */
type Binding =
  | { from: 'event' | 'competition' | 'team' | 'home' | 'away' }
  | { from: 'fixed'; entity: 'competition' | 'team' | 'person' | 'event'; id: string };

interface LeafBlock {
  id: string;
  type: 'widget' | 'widget_ref';
  kind?: string;
  widgetId?: string;
  options?: Record<string, unknown>;
  /** Legenda e cores das zonas (tabela), como salvas no Builder. */
  standings?: unknown;
  /** Modo, dia e dados extras (lista de jogos), como salvos no Builder. */
  liveList?: unknown;
  bind?: Binding;
}
interface ColumnsBlock {
  id: string;
  type: 'columns';
  columns: LeafBlock[][];
}
interface TabsBlock {
  id: string;
  type: 'tabs';
  tabs: { id: string; label: Partial<Record<WidgetLocale, string>>; blocks: (LeafBlock | ColumnsBlock)[] }[];
}
type Block = LeafBlock | ColumnsBlock | TabsBlock;

/** O que `GET /v1/screens/{id}` devolve (#2540). */
export interface GalaxieScreenData {
  id: string;
  version: number;
  /** Tema da marca escolhido na Screen; null = o padrão. O app pode passar este tema ao provider. */
  theme: WidgetTheme | null;
  ref_kinds: Record<string, string>;
  screen: {
    schema: number;
    context: 'event' | 'competition' | 'team';
    sport: string | null;
    locale: WidgetLocale;
    market: string;
    eventScreenId?: string;
    blocks: Block[];
  };
}

/** Tipos de widget que têm versão nativa. Os outros caem em `renderFallback` (padrão: o bloco não aparece). */
export const NATIVE_SCREEN_KINDS = [
  'match_card',
  'live_list',
  'standings',
  'where_to_watch',
  'ai_context',
  'match_stakes',
  'related_videos',
  'head_to_head',
  'team_schedule',
] as const;

export interface GalaxieScreenProps {
  /** Id da Screen publicada no Builder. */
  screenId: string;
  /** Jogo da Screen de jogo. */
  eventId?: string | undefined;
  /** Campeonato da Screen de campeonato. */
  competitionId?: string | undefined;
  /** Time da Screen de time. */
  teamId?: string | undefined;
  /** O app escolhe o que fazer quando a pessoa aperta um jogo (abrir a Screen de jogo, `eventScreenId`). */
  onEventPress?: ((event: GsEvent, eventScreenId: string | null) => void) | undefined;
  /**
   * Bloco sem versão nativa (ou de widget salvo de tipo desconhecido). Padrão: o bloco não aparece, e a Screen segue
   * com os outros. Devolva, por exemplo, um WebView do embed para aquele bloco.
   */
  renderFallback?: ((block: ScreenFallbackBlock) => ReactNode) | undefined;
}

/** O que o app recebe para montar a queda de um bloco sem versão nativa (um WebView do embed, por exemplo). */
export interface ScreenFallbackBlock {
  id: string;
  kind: string | null;
  /** Widget salvo (`widget_ref`); null = widget montado na própria Screen. */
  widgetId: string | null;
  /** Entidades do bloco (o jogo, o campeonato, o time), pelo vínculo. */
  eventId: string | null;
  competitionId: string | null;
  teamId: string | null;
  /** Opções de conteúdo salvas no bloco. */
  options: Record<string, unknown>;
}

interface Ctx {
  eventId: string | null;
  competitionId: string | null;
  teamId: string | null;
  homeId: string | null;
  awayId: string | null;
  season: number | null;
  sport: string | null;
  market: string;
  onEventPress: ((event: GsEvent) => void) | undefined;
  refKinds: Record<string, string>;
  renderFallback: GalaxieScreenProps['renderFallback'];
}

/** Entidades do bloco, pelo vínculo; a mesma regra do `blockConfig` do web. */
export function blockEntities(
  bind: Binding | undefined,
  ctx: Pick<Ctx, 'eventId' | 'competitionId' | 'teamId' | 'homeId' | 'awayId'>,
): { eventId?: string; competitionId?: string; teamId?: string } {
  const out: { eventId?: string; competitionId?: string; teamId?: string } = {};
  const set = (k: keyof typeof out, v: string | null) => {
    if (v) out[k] = v;
  };
  if (!bind) {
    set('eventId', ctx.eventId);
    set('competitionId', ctx.competitionId);
    set('teamId', ctx.teamId);
  } else if (bind.from === 'event') set('eventId', ctx.eventId);
  else if (bind.from === 'competition') set('competitionId', ctx.competitionId);
  else if (bind.from === 'team') set('teamId', ctx.teamId);
  else if (bind.from === 'home') set('teamId', ctx.homeId);
  else if (bind.from === 'away') set('teamId', ctx.awayId);
  else if (bind.from === 'fixed') {
    if (bind.entity === 'competition') set('competitionId', bind.id);
    else if (bind.entity === 'team') set('teamId', bind.id);
    else if (bind.entity === 'event') set('eventId', bind.id);
  }
  return out;
}

/** Rótulo da aba no idioma da Screen; falta ele = o primeiro que houver (como o `tabLabel` do web). */
const tabsLabelFor = (tab: { label: Partial<Record<WidgetLocale, string>> }, locale: WidgetLocale) =>
  tab.label[locale] ?? Object.values(tab.label).find(Boolean) ?? '';

/** O app não abre aba nova: a opção do web não vale aqui. */
function omitNewTab<T extends { eventLinkNewTab?: unknown }>(o: T | undefined): Omit<T, 'eventLinkNewTab'> {
  if (!o) return {} as Omit<T, 'eventLinkNewTab'>;
  const { eventLinkNewTab: _drop, ...rest } = o;
  return rest;
}

/** Aba com algum bloco que pode aparecer (o web esconde a aba vazia). */
function hasContent(blocks: (LeafBlock | ColumnsBlock)[], ctx: Ctx): boolean {
  const kinds: readonly string[] = NATIVE_SCREEN_KINDS;
  const leaf = (b: LeafBlock) => {
    const kind = b.type === 'widget' ? b.kind : ctx.refKinds[b.widgetId ?? ''];
    return !!ctx.renderFallback || (!!kind && kinds.includes(kind));
  };
  return blocks.some((b) => (b.type === 'columns' ? b.columns.some((c) => c.some(leaf)) : leaf(b)));
}

function Leaf({ block, ctx }: { block: LeafBlock; ctx: Ctx }) {
  const kind = block.type === 'widget' ? (block.kind ?? null) : (ctx.refKinds[block.widgetId ?? ''] ?? null);
  const e = blockEntities(block.bind, ctx);
  const press = ctx.onEventPress;
  const opt = (block.type === 'widget' ? block.options : undefined) ?? {};
  const fromEvent = !block.bind || block.bind.from === 'competition';
  let node: ReactNode = null;
  switch (kind) {
    case 'match_card':
      if (e.eventId) node = <MatchCard eventId={e.eventId} onEventPress={press} />;
      break;
    case 'live_list':
      node = (
        <LiveList
          {...omitNewTab(parseLiveListOptions(block.liveList))}
          competitionId={e.competitionId}
          teamId={e.teamId}
          sport={ctx.sport ?? undefined}
          onEventPress={press}
        />
      );
      break;
    case 'standings':
      if (e.competitionId)
        node = (
          <StandingsTable
            {...parseStandingsOptions(block.standings)}
            competitionId={e.competitionId}
            season={
              typeof opt.season === 'number' ? opt.season : fromEvent && ctx.season ? ctx.season : undefined
            }
            highlightTeamId={e.teamId}
          />
        );
      break;
    case 'where_to_watch':
      if (e.eventId) node = <WhereToWatch eventId={e.eventId} market={ctx.market} />;
      break;
    case 'ai_context':
      if (e.eventId) node = <AiContext eventId={e.eventId} />;
      break;
    case 'match_stakes':
      if (e.eventId) node = <MatchStakes eventId={e.eventId} />;
      break;
    case 'related_videos':
      if (e.eventId) node = <RelatedVideos eventId={e.eventId} />;
      break;
    case 'head_to_head':
      if (e.eventId) node = <HeadToHead eventId={e.eventId} onEventPress={press} />;
      break;
    case 'team_schedule':
      if (e.teamId)
        node = <TeamSchedule teamId={e.teamId} competitionId={e.competitionId} onEventPress={press} />;
      break;
    default:
      // sem versão nativa: a queda é do app; sem ela, o bloco não aparece
      node =
        ctx.renderFallback?.({
          id: block.id,
          kind,
          widgetId: block.widgetId ?? null,
          eventId: e.eventId ?? null,
          competitionId: e.competitionId ?? null,
          teamId: e.teamId ?? null,
          options: opt,
        }) ?? null;
  }
  return node ? <View testID={`gs-screen-block-${block.id}`}>{node}</View> : null;
}

function Inner({ block, ctx }: { block: LeafBlock | ColumnsBlock; ctx: Ctx }) {
  const { theme } = useGalaxieNative();
  if (block.type !== 'columns') return <Leaf block={block} ctx={ctx} />;
  // celular: uma coluna embaixo da outra; TV: lado a lado
  const side = theme.preset !== 'phone';
  return (
    <View style={{ flexDirection: side ? 'row' : 'column', gap: theme.gap }}>
      {block.columns.map((col, i) => (
        <View key={i} style={{ flex: side ? 1 : undefined, gap: theme.gap }}>
          {col.map((b) => (
            <Leaf key={b.id} block={b} ctx={ctx} />
          ))}
        </View>
      ))}
    </View>
  );
}

function Tabs({ block, ctx, locale }: { block: TabsBlock; ctx: Ctx; locale: WidgetLocale }) {
  const { theme } = useGalaxieNative();
  // aba guardada pelo id: versão nova com outra ordem ou menos abas não troca a aba da pessoa
  const [activeId, setActiveId] = useState<string | null>(null);
  const tabs = block.tabs.filter((t) => hasContent(t.blocks, ctx));
  const tab = tabs.find((t) => t.id === activeId) ?? tabs[0];
  if (!tab) return null;
  return (
    <View style={{ gap: theme.gap }}>
      <Row testID={`gs-screen-tabs-${block.id}`}>
        {tabs.map((t) => (
          <Focusable
            key={t.id}
            label={tabsLabelFor(t, locale)}
            onPress={() => setActiveId(t.id)}
            testID={`gs-screen-tab-${t.id}`}
            style={{
              paddingVertical: theme.gap / 2,
              paddingHorizontal: theme.gap,
              backgroundColor: t.id === tab.id ? theme.colors.primary : theme.colors.surface,
            }}
          >
            <T tone="strong" style={t.id === tab.id ? { color: theme.colors.primaryForeground } : undefined}>
              {tabsLabelFor(t, locale)}
            </T>
          </Focusable>
        ))}
      </Row>
      {tab.blocks.map((b) => (
        <Inner key={b.id} block={b} ctx={ctx} />
      ))}
    </View>
  );
}

/**
 * Screen do Builder no app (#2540): lê a versão publicada em `GET /v1/screens/{id}` e desenha cada bloco com o widget
 * nativo, com as entidades tiradas do jogo, do campeonato ou do time, como o embed HTML. Colunas ficam lado a lado na
 * TV e uma embaixo da outra no celular; abas viram botões focáveis.
 */
export function GalaxieScreen({
  screenId,
  eventId,
  competitionId,
  teamId,
  onEventPress,
  renderFallback,
}: GalaxieScreenProps) {
  const { theme } = useGalaxieNative();
  const query = useGalaxieQuery<GalaxieScreenData>(
    screenId ? `/v1/screens/${encodeURIComponent(screenId)}` : null,
  );
  const doc = query.data?.screen;
  // Screen de jogo: o jogo dá o campeonato, os lados e a temporada aos blocos
  const eventQuery = useGalaxieQuery<GsEvent>(
    doc?.context === 'event' && eventId ? `/v1/events/${encodeURIComponent(eventId)}` : null,
  );
  const event = eventQuery.data;

  if (!query.data || !doc) {
    if (query.error) return <ErrorState error={query.error} onRetry={query.retry} />;
    return query.loading ? <LoadingState /> : null;
  }
  // sem o jogo, os blocos do campeonato e dos lados não montam: mostra o erro com o botão de tentar de novo
  if (!event && eventQuery.error) return <ErrorState error={eventQuery.error} onRetry={eventQuery.retry} />;
  const side = (s: string) => event?.participants.find((p) => p.side === s)?.id ?? null;
  const next = doc.eventScreenId ?? null;
  const ctx: Ctx = {
    eventId: doc.context === 'event' ? (eventId ?? null) : null,
    competitionId: doc.context === 'competition' ? (competitionId ?? null) : (event?.competition?.id ?? null),
    teamId: doc.context === 'team' ? (teamId ?? null) : null,
    homeId: side('home'),
    awayId: side('away'),
    season: event?.season?.year ?? null,
    sport: doc.sport ?? event?.sport ?? null,
    market: doc.market,
    onEventPress: onEventPress ? (ev) => onEventPress(ev, next) : undefined,
    refKinds: query.data.ref_kinds,
    renderFallback,
  };
  return (
    <View testID={`gs-screen-${query.data.id}`} style={{ gap: theme.gap }}>
      {doc.blocks.map((b) =>
        b.type === 'tabs' ? (
          <Tabs key={b.id} block={b} ctx={ctx} locale={doc.locale} />
        ) : (
          <Inner key={b.id} block={b} ctx={ctx} />
        ),
      )}
    </View>
  );
}
