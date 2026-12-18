import type { EventLineups, EventStats, EventTimeline, SupportedLocale } from '@galaxie/contracts';
import { ChevronRight } from 'lucide-react';

import { ApiCodeButton } from '@/components/docs/api-code-button';
import { MatchTimeline } from '@/components/live/match-timeline';
import { Frame, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import { hasPitch, lineupDictionary } from '@/components/sport/lineups';
import { LiveLineup } from '@/components/sport/live-lineup';
import { MatchStats } from '@/components/sport/match-stats';
import { UrlTabs } from '@/components/sport/url-tabs';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { lineupsRequest, statsRequest, timelineRequest } from '@/lib/galaxie/api';
import type { ApiRequest } from '@/lib/galaxie/request';
import type { Locale } from '@/lib/i18n/config';
import type { Dictionary } from '@/lib/i18n/dictionary';
import {
  activeTab,
  DETAIL_PARAM,
  DETAIL_TABS,
  LINEUP_PARAM,
  LINEUP_TABS,
  panelSemantics,
  type DetailTab,
  type LineupTab,
} from '@/lib/match-details';
import { statRows } from '@/lib/match-stats';

/** Linha do topo de cada aba: o que ela mostra e o "Ver código" da chamada que a alimenta. */
function PanelIntro({ text, api }: { text: string; api: ApiRequest }) {
  return (
    <div className="text-muted-foreground flex items-center gap-2 text-xs">
      <p>{text}</p>
      <ApiCodeButton request={api} />
    </div>
  );
}

/**
 * "Detalhes da partida": frame colapsável (ReUI c-frame-5, aberto por padrão) com as abas Minuto a minuto,
 * Estatísticas e Escalação — esta com as sub-abas Titulares, Reservas e Campo. A aba ativa fica na URL
 * (`?details=lineups&lineup=pitch`). Aba sem dado não aparece; sem nenhuma, o bloco não aparece.
 * Os painéis ficam montados ao trocar de aba, para o minuto a minuto ao vivo seguir atualizando.
 */
export function MatchDetails({
  eventId,
  sport,
  timeline,
  stats,
  lineups,
  colors,
  query,
  timeZone,
  locale,
  content,
  t,
}: {
  eventId: string;
  /** Esporte do jogo (regra do valor que falta em `statRows`). */
  sport: string;
  /**
   * Minuto a minuto, só quando já faz sentido mostrar (jogo começou ou há lance). Também dá as marcas da
   * escalação (gols, cartões, trocas), que seguem o minuto a minuto ao vivo (`LiveLineup`).
   */
  timeline: EventTimeline | null;
  stats: EventStats | null;
  lineups: EventLineups | null;
  /** Cor de cada time [mandante, visitante] (`versusColors`). */
  colors: [string, string];
  /** `searchParams` da página (aba e sub-aba ativas). */
  query: Record<string, string | string[] | undefined>;
  timeZone: string;
  locale: Locale;
  /** Locale do conteúdo pedido à API (a voz do país do mandante; `contentLocale`). */
  content: SupportedLocale;
  t: Dictionary;
}) {
  const tx = t.event.details;
  const hasLineups = !!lineups?.available && lineups.lineups.length > 0;
  const hasStats = statRows(stats, sport).length > 0;
  const tabs = new Set<DetailTab>([
    ...(timeline ? (['timeline'] as const) : []),
    ...(hasStats ? (['statistics'] as const) : []),
    ...(hasLineups ? (['lineups'] as const) : []),
  ]);
  const tab = activeTab(query[DETAIL_PARAM], DETAIL_TABS, tabs);
  if (!tab) return null;
  const lineupTabs = new Set<LineupTab>(
    hasLineups
      ? [
          'starters',
          ...(lineups!.lineups.some((l) => l.substitutes.length) ? (['substitutes'] as const) : []),
          ...(hasPitch(lineups!) ? (['pitch'] as const) : []),
        ]
      : [],
  );
  const lineupTab = activeTab(query[LINEUP_PARAM], LINEUP_TABS, lineupTabs) ?? 'starters';
  const labels: Record<DetailTab, string> = {
    timeline: tx.tabs.timeline,
    statistics: tx.tabs.stats,
    lineups: tx.tabs.lineups,
  };
  const lineupLabels: Record<LineupTab, string> = {
    starters: tx.lineupTabs.starters,
    substitutes: tx.lineupTabs.bench,
    pitch: tx.lineupTabs.pitch,
  };
  // a escalação é do navegador (segue o minuto a minuto ao vivo): só os textos que ela usa
  const lineupTexts = lineupDictionary(t);

  return (
    <Frame className="w-full" stacked>
      <Collapsible defaultOpen className="group/collapsible">
        <CollapsibleTrigger className="w-full text-left" aria-label={tx.toggle}>
          <FrameHeader className="flex grow flex-row items-center justify-between gap-2">
            <div className="flex flex-col gap-0.5">
              <FrameTitle>{tx.title}</FrameTitle>
              <span className="text-muted-foreground text-xs">{tx.description}</span>
            </div>
            <ChevronRight
              className="text-muted-foreground size-4 shrink-0 transition-transform duration-200 group-data-open/collapsible:rotate-90"
              aria-hidden
            />
          </FrameHeader>
        </CollapsibleTrigger>
        <CollapsibleContent keepMounted>
          <FramePanel>
            <UrlTabs param={DETAIL_PARAM} value={tab} className="gap-4">
              {/* uma aba só (ex.: jogo ao vivo sem escalação nem estatísticas): sem barra de abas, e o
                  painel vira uma região com o nome da aba (`panelSemantics`) */}
              {tabs.size > 1 ? (
                // rola só na horizontal e sem barra visível: no Windows o overflow-x sozinho mostrava
                // as setinhas de rolagem vertical ao lado das abas
                <TabsList className="max-w-full overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {DETAIL_TABS.filter((x) => tabs.has(x)).map((x) => (
                    <TabsTrigger key={x} value={x}>
                      {labels[x]}
                    </TabsTrigger>
                  ))}
                </TabsList>
              ) : null}

              {timeline ? (
                <TabsContent
                  value="timeline"
                  keepMounted
                  className="flex flex-col gap-3"
                  {...panelSemantics(tabs, labels.timeline)}
                >
                  <PanelIntro
                    text={t.live.timeline.description}
                    api={timelineRequest(eventId, locale, content)}
                  />
                  <MatchTimeline initial={timeline} timeZone={timeZone} content={content} />
                </TabsContent>
              ) : null}

              {stats && hasStats ? (
                <TabsContent
                  value="statistics"
                  keepMounted
                  // container: as duas colunas de MatchStats seguem a largura do painel, não a da tela
                  className="@container flex flex-col gap-3"
                  {...panelSemantics(tabs, labels.statistics)}
                >
                  <PanelIntro text={t.event.stats.description} api={statsRequest(eventId, locale, content)} />
                  <MatchStats stats={stats} sport={sport} colors={colors} locale={locale} t={t} />
                </TabsContent>
              ) : null}

              {hasLineups ? (
                <TabsContent
                  value="lineups"
                  keepMounted
                  className="flex flex-col gap-3"
                  {...panelSemantics(tabs, labels.lineups)}
                >
                  <PanelIntro text={tx.lineupsDescription} api={lineupsRequest(eventId, locale, content)} />
                  <UrlTabs param={LINEUP_PARAM} value={lineupTab} className="gap-3">
                    <TabsList variant="line">
                      {LINEUP_TABS.filter((x) => lineupTabs.has(x)).map((x) => (
                        <TabsTrigger key={x} value={x}>
                          {lineupLabels[x]}
                        </TabsTrigger>
                      ))}
                    </TabsList>
                    {LINEUP_TABS.filter((x) => lineupTabs.has(x)).map((x) => (
                      <TabsContent key={x} value={x} keepMounted>
                        <LiveLineup
                          view={x}
                          eventId={eventId}
                          timeline={timeline}
                          lineups={lineups!}
                          colors={colors}
                          content={content}
                          t={lineupTexts}
                        />
                      </TabsContent>
                    ))}
                  </UrlTabs>
                </TabsContent>
              ) : null}
            </UrlTabs>
          </FramePanel>
        </CollapsibleContent>
      </Collapsible>
    </Frame>
  );
}
