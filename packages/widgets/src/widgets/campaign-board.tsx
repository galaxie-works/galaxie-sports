'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  fillText,
  gameText,
  pluralText,
  englishOrdinal,
  prizeWhen,
  sortCampaigns,
  type GsAchievementCatalogEntry,
  type GsCampaign,
  type GsCampaignPrize,
  type GsCampaigns,
  type GsFanPrize,
} from '../core/model.js';
import {
  ErrorState,
  FanGate,
  LoadingState,
  WidgetFrame,
  useFanJson,
  useFanSession,
  useFormatters,
  useGalaxieWidget,
} from '../core/react.js';

export interface CampaignBoardProps {
  /** O que abrir primeiro: as Campanhas do programa ou os Prêmios do torcedor (padrão: as Campanhas). */
  view?: 'campaigns' | 'prizes' | undefined;
  /** Mostrar também as Campanhas encerradas (padrão: sim). */
  showClosed?: boolean | undefined;
}

/** As Campanhas mudam pouco (publicar, encerrar): reler a cada 5 min com a aba visível basta. */
const CAMPAIGNS_REFRESH_MS = 5 * 60_000;
/** Os Prêmios saem no fechamento (a cada 10 min na API) ou no Degrau: reler a cada 2 min. */
const PRIZES_REFRESH_MS = 2 * 60_000;
const TABS = ['campaigns', 'prizes'] as const;

/**
 * Campanhas e Prêmios do torcedor (#941, #945): as Campanhas publicadas do programa, com os Prêmios, quando cada um
 * sai e o regulamento, e os Prêmios que o torcedor ganhou (com o código do lote, quando há). Grátis, sem compra e
 * sem sorte. Precisa do token do torcedor; Prêmio é só para maiores de 18 (13 a 17 vê o aviso).
 */
export function CampaignBoard(props: CampaignBoardProps) {
  const { texts } = useGalaxieWidget();
  return (
    <WidgetFrame kind="fan_campaigns">
      <div className="gs-header">
        <h3 className="gs-title gs-grow">{texts.campaigns.title}</h3>
      </div>
      <FanGate need="read">
        <BoardBody {...props} />
      </FanGate>
    </WidgetFrame>
  );
}

function BoardBody({ view = 'campaigns', showClosed = true }: CampaignBoardProps) {
  const { texts } = useGalaxieWidget();
  const T = texts.campaigns;
  const fan = useFanSession();
  const adult = fan.me?.age_band === '18plus';
  const [tab, setTab] = useState<(typeof TABS)[number]>(view);
  // o Builder troca a opção com o widget montado: a aba acompanha
  useEffect(() => setTab(view), [view]);
  if (!adult) return <p className="gs-chat-note">{T.adultsOnly}</p>;
  return (
    <div className="gs-group">
      <div className="gs-ach-top">
        <span className="gs-seg" role="group" aria-label={T.title}>
          {TABS.map((k) => (
            <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>
              {k === 'campaigns' ? T.tabCampaigns : T.tabPrizes}
            </button>
          ))}
        </span>
      </div>
      {tab === 'campaigns' ? <CampaignList showClosed={showClosed} /> : <PrizeList />}
      <p className="gs-small gs-muted">{T.note}</p>
    </div>
  );
}

function CampaignList({ showClosed }: { showClosed: boolean }) {
  const { texts } = useGalaxieWidget();
  const data = useFanJson<GsCampaigns>('/v1/campaigns', CAMPAIGNS_REFRESH_MS);
  const list = data.data ? sortCampaigns(data.data.campaigns, { showClosed }) : [];
  // o nome da Conquista só é preciso quando algum Prêmio sai por Degrau
  const needsCatalog = list.some((c) => c.prizes.some((p) => p.trigger === 'achievement_step'));
  const catalog = useFanJson<{ achievements: GsAchievementCatalogEntry[] }>(
    needsCatalog ? '/v1/achievements' : null,
  );
  const [open, setOpen] = useState<string | null>(null);

  if (data.loading) return <LoadingState lines={3} />;
  if (data.error || !data.data) return <ErrorState error={null} onRetry={data.reload} />;
  if (list.length === 0) return <p className="gs-chat-note">{texts.campaigns.empty}</p>;
  const names = new Map((catalog.data?.achievements ?? []).map((a) => [a.id, a.name]));
  return (
    <ul className="gs-list">
      {list.map((c) => (
        <li key={c.id}>
          <CampaignItem
            campaign={c}
            timeZone={data.data!.time_zone}
            achievementNames={names}
            regulationOpen={open === c.id}
            onToggleRegulation={() => setOpen(open === c.id ? null : c.id)}
          />
        </li>
      ))}
    </ul>
  );
}

/** Dia no fuso do programa (as datas da Campanha valem lá, não no fuso de quem vê). */
function useProgramDate(timeZone: string | undefined) {
  const fmt = useFormatters();
  return useMemo(() => {
    let f: Intl.DateTimeFormat;
    try {
      f = new Intl.DateTimeFormat(fmt.intl, { day: '2-digit', month: '2-digit', year: '2-digit', timeZone });
    } catch {
      // fuso desconhecido no navegador: o formato padrão do widget
      return fmt.date;
    }
    return (iso: string) => {
      const d = new Date(iso);
      return Number.isNaN(d.getTime()) ? '' : f.format(d);
    };
  }, [fmt, timeZone]);
}

function usePeriodText(timeZone: string | undefined) {
  const { texts } = useGalaxieWidget();
  const fmt = useFormatters();
  const day = useProgramDate(timeZone);
  return (c: GsCampaign): string => {
    const T = texts.campaigns;
    if (c.basis === 'ranking_year' && c.period) return fillText(T.year, { year: c.period });
    if (c.basis === 'ranking_month' && c.period && /^\d{4}-\d{2}$/.test(c.period)) {
      // o mês do Ranking (no meio do dia, em UTC, para não cair no mês vizinho em fuso nenhum)
      const month = new Intl.DateTimeFormat(fmt.intl, {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(new Date(`${c.period}-15T12:00:00Z`));
      return fillText(T.month, { month });
    }
    if (c.starts_at && c.ends_at) {
      // o fim gravado é o começo do dia seguinte (exclusivo): o último dia é um instante antes
      const last = new Date(new Date(c.ends_at).getTime() - 1).toISOString();
      return fillText(T.window, { from: day(c.starts_at), to: day(last) });
    }
    if (c.starts_at) return fillText(T.from, { from: day(c.starts_at) });
    return '';
  };
}

function CampaignItem({
  campaign: c,
  timeZone,
  achievementNames,
  regulationOpen,
  onToggleRegulation,
}: {
  campaign: GsCampaign;
  timeZone: string;
  achievementNames: Map<string, GsAchievementCatalogEntry['name']>;
  regulationOpen: boolean;
  onToggleRegulation: () => void;
}) {
  const { texts, locale } = useGalaxieWidget();
  const T = texts.campaigns;
  const period = usePeriodText(timeZone)(c);
  const title = gameText(c.title, locale);
  const description = gameText(c.description, locale);
  return (
    <article className="gs-group" aria-label={title} data-gs-campaign={c.id}>
      <div className="gs-header">
        <strong className="gs-grow">{title}</strong>
        <span className="gs-small gs-muted" data-gs-status={c.status}>
          {T.status[c.status]}
        </span>
      </div>
      {period ? <p className="gs-small gs-muted">{period}</p> : null}
      {description ? <p className="gs-small">{description}</p> : null}
      <ul className="gs-list">
        {c.prizes.map((p) => (
          <li key={p.id}>
            <PrizeLine
              prize={p}
              currency={c.currency}
              achievementName={
                p.achievement_id ? gameText(achievementNames.get(p.achievement_id), locale) : ''
              }
            />
          </li>
        ))}
      </ul>
      <button type="button" className="gs-button" aria-expanded={regulationOpen} onClick={onToggleRegulation}>
        {regulationOpen ? T.hideRegulation : T.regulation}
      </button>
      {regulationOpen ? <Regulation campaignId={c.id} /> : null}
    </article>
  );
}

function PrizeLine({
  prize: p,
  currency,
  achievementName,
}: {
  prize: GsCampaignPrize;
  currency: string;
  achievementName: string;
}) {
  const { texts, locale } = useGalaxieWidget();
  const fmt = useFormatters();
  const T = texts.campaigns;
  const extra = [T.kinds[p.kind]];
  if (p.unit_value !== null && p.kind !== 'badge') {
    const value = new Intl.NumberFormat(fmt.intl, { style: 'currency', currency }).format(p.unit_value);
    extra.push(fillText(T.value, { value }));
  }
  if (p.quantity) extra.push(pluralText(T.quantity, p.quantity, fmt.intl, fmt.integer));
  return (
    <span className="gs-small">
      <strong>{prizeWhen(p, texts, achievementName)}</strong>: {gameText(p.name, locale)}{' '}
      <span className="gs-muted">({extra.join(' · ')})</span>
    </span>
  );
}

function Regulation({ campaignId }: { campaignId: string }) {
  const { locale } = useGalaxieWidget();
  // o regulamento só existe em pt, es e en: francês lê o inglês
  const lang = locale === 'pt-BR' ? 'pt' : locale === 'fr' ? 'en' : locale;
  const reg = useFanJson<{ body: string; version: number }>(
    `/v1/campaigns/${encodeURIComponent(campaignId)}/regulation?locale=${lang}`,
  );
  if (reg.loading) return <LoadingState lines={3} />;
  if (reg.error || !reg.data) return <ErrorState error={null} onRetry={reg.reload} />;
  return (
    <div className="gs-small" data-gs-regulation={campaignId} style={{ whiteSpace: 'pre-line' }}>
      {reg.data.body}
    </div>
  );
}

function PrizeList() {
  const { texts, locale } = useGalaxieWidget();
  const T = texts.campaigns;
  const fmt = useFormatters();
  const data = useFanJson<{ prizes: GsFanPrize[] }>('/v1/fans/me/prizes', PRIZES_REFRESH_MS);
  if (data.loading) return <LoadingState lines={3} />;
  if (data.error || !data.data) return <ErrorState error={null} onRetry={data.reload} />;
  const prizes = [...data.data.prizes].sort((a, b) => b.awarded_at.localeCompare(a.awarded_at));
  if (prizes.length === 0) return <p className="gs-chat-note">{T.prizesEmpty}</p>;
  return (
    <ul className="gs-list">
      {prizes.map((p) => (
        <li key={p.award_id} className="gs-group" data-gs-award={p.award_id}>
          <div className="gs-header">
            <strong className="gs-grow">{gameText(p.name, locale)}</strong>
            <span className="gs-small gs-muted" data-gs-status={p.status}>
              {T.prizeStatus[p.status]}
            </span>
          </div>
          <p className="gs-small gs-muted">
            {[
              gameText(p.campaign_title, locale),
              p.position ? fillText(T.position, { n: p.position, ord: englishOrdinal(p.position) }) : null,
              fmt.date(p.awarded_at),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {p.code ? (
            <p className="gs-small">
              {T.code}: <code>{p.code}</code>
            </p>
          ) : null}
          {p.status === 'pending_client' ? <p className="gs-small gs-muted">{T.pendingNote}</p> : null}
        </li>
      ))}
    </ul>
  );
}
