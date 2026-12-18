'use client';

import { useState } from 'react';

import {
  LIVE_LIST_FIELD_DEFAULTS,
  LIVE_LIST_LIMIT,
  STARTED_STATUSES,
  apiLocale,
  eventLinkFor,
  gameSelectedData,
  isEventLinkTemplate,
  isoDate,
  liveListGroups,
  liveListRequest,
  sliceGroups,
  localTimeZone,
  sidesOf,
  stakeTags,
  type GsEvent,
  type GsEventBroadcasts,
  type GsEventList,
  type GsParticipant,
  type LiveListOptions,
} from '../core/model.js';
import {
  Crest,
  EmptyState,
  ErrorState,
  type GalaxieWidgetError,
  LoadingState,
  StatusBadge,
  TvPaged,
  WidgetFrame,
  useFormatters,
  useGalaxieQuery,
  useGalaxieWidget,
  useWidgetAction,
} from '../core/react.js';

export interface LiveListProps extends LiveListOptions {
  /** UUID ou slug da competição; sem ela, todas as competições do plano. */
  competitionId?: string | undefined;
  /** UUID do time: só os jogos dele. */
  teamId?: string | undefined;
  /** Esporte (ex.: football). */
  sport?: string | undefined;
  /** Dia AAAA-MM-DD; `live` = só os jogos ao vivo agora. Tem precedência sobre `day`. */
  date?: string | undefined;
  /** @deprecated use `mode="live"`. */
  liveOnly?: boolean | undefined;
}

/**
 * Jogos de um dia (ou só os ao vivo, os próximos ou os encerrados), agrupados por campeonato ou numa lista
 * só, com polling enquanto houver bola rolando. Recortes: campeonato, time, país e relevância no país. Cada
 * linha pode mostrar rodada, estádio, cidade, árbitro, selo de clássico, o que está em jogo e o link do
 * jogo no site do cliente.
 */
export function LiveList({
  competitionId,
  teamId,
  sport,
  date,
  limit = LIVE_LIST_LIMIT.default,
  liveOnly: liveOnlyProp,
  mode: modeProp,
  day: dayProp = 'today',
  order = 'time',
  minRelevance,
  country,
  teamName = 'full',
  eventLink,
  eventLinkNewTab = false,
  groupByCompetition = true,
  autoRefresh = true,
  showCompetitionLogo = LIVE_LIST_FIELD_DEFAULTS.showCompetitionLogo,
  showRound = LIVE_LIST_FIELD_DEFAULTS.showRound,
  showVenue = LIVE_LIST_FIELD_DEFAULTS.showVenue,
  showCity = LIVE_LIST_FIELD_DEFAULTS.showCity,
  showDerby = LIVE_LIST_FIELD_DEFAULTS.showDerby,
  showStakes = LIVE_LIST_FIELD_DEFAULTS.showStakes,
  showReferee = LIVE_LIST_FIELD_DEFAULTS.showReferee,
  showPenalties = LIVE_LIST_FIELD_DEFAULTS.showPenalties,
  showChannels = LIVE_LIST_FIELD_DEFAULTS.showChannels,
}: LiveListProps) {
  const { texts, timeZone, locale, market, theme, baseUrl, publishableKey } = useGalaxieWidget();
  // canais pedidos mas recusados pela API (plano sem o módulo, mercado fora do plano): a lista segue sem eles.
  // A recusa vale só para a chave e o mercado em que aconteceu; trocar um dos dois pede os canais de novo.
  const channelsKey = `${baseUrl}|${publishableKey ?? ''}|${market ?? ''}`;
  const [refusal, setRefusal] = useState<{ key: string; error: GalaxieWidgetError } | null>(null);
  const withChannels = showChannels && refusal?.key !== channelsKey;
  const include = withChannels ? 'broadcasts' : undefined;
  const fmt = useFormatters();
  const today = isoDate(new Date(), timeZone ?? localTimeZone());
  const req = liveListRequest(
    {
      competitionId,
      teamId,
      sport,
      date,
      liveOnly: liveOnlyProp,
      mode: modeProp,
      day: dayProp,
      order,
      minRelevance,
      country,
      market,
      limit,
      autoRefresh,
      include,
    },
    today,
    texts,
  );
  const { liveOnly, title } = req;
  const link = isEventLinkTemplate(eventLink) ? eventLink : null;
  const query = useGalaxieQuery<GsEventList>(req.path, req.params, req.refreshMs);
  // ao trocar a chave, a URL ou o mercado, o erro que o hook ainda guarda é da configuração anterior: não
  // vale como recusa da nova (só um erro que chegar depois dela)
  const [errorKey, setErrorKey] = useState<{ key: string; stale: GalaxieWidgetError | null }>({
    key: channelsKey,
    stale: null,
  });
  if (errorKey.key !== channelsKey) setErrorKey({ key: channelsKey, stale: query.error });
  const freshError = errorKey.key === channelsKey && query.error !== errorKey.stale ? query.error : null;
  // ajuste no render (não em efeito): o erro da consulta com os canais não chega a aparecer
  if (withChannels && !query.data && freshError && (freshError.status === 400 || freshError.status === 403))
    setRefusal({ key: channelsKey, error: freshError });
  // até a consulta sem os canais começar, o erro na mão ainda é o da recusa: mostra carregando
  const retrying = refusal !== null && query.error === refusal.error;

  if (!query.data) {
    return (
      <WidgetFrame kind="live_list" busy={query.loading}>
        <h3 className="gs-title">{title}</h3>
        {query.loading || retrying ? (
          <LoadingState lines={5} />
        ) : (
          <ErrorState error={query.error} onRetry={query.retry} />
        )}
      </WidgetFrame>
    );
  }

  const single = Boolean(competitionId);
  const { events, groups } = liveListGroups(query.data.data, {
    liveOnly,
    byRelevance: req.byRelevance,
    minRelevance,
    max: req.max,
    single,
    groupByCompetition,
  });
  const lang = apiLocale(locale, market);
  const row = {
    competitionLogo: showCompetitionLogo,
    venue: showVenue,
    city: showCity,
    derby: showDerby,
    stakes: showStakes,
    referee: showReferee,
    penalties: showPenalties,
    channels: withChannels,
    channelTexts: { label: texts.whereToWatch, toConfirm: texts.toConfirm },
    dark: theme.mode === 'dark',
    shortNames: teamName === 'short',
    link,
    newTab: eventLinkNewTab,
    lang,
  };

  return (
    <WidgetFrame kind="live_list">
      <h3 className="gs-title">{title}</h3>
      {events.length === 0 ? (
        <EmptyState>{liveOnly ? texts.emptyLive : texts.emptyDay}</EmptyState>
      ) : (
        <TvPaged
          total={groups.reduce((n, g) => n + g.events.length, 0)}
          resetKey={`${req.path}?${JSON.stringify(req.params)}`}
        >
          {(start, end) =>
            sliceGroups(groups, (g) => g.events, start, end).map(({ group, items }) => {
              const { sharedRound } = group;
              // vários campeonatos: cabeçalho por grupo; um só: o cabeçalho aparece para levar o logo (ou a rodada)
              const header = Boolean(
                group.name &&
                (single ? showCompetitionLogo || (showRound && sharedRound) : groupByCompetition),
              );
              return (
                <div key={group.key} className="gs-group">
                  {header ? (
                    <div className="gs-group-title">
                      {showCompetitionLogo ? (
                        <Crest decorative src={group.logo} name={group.name} size="xs" />
                      ) : null}
                      <span className="gs-truncate">
                        {showRound && sharedRound ? `${group.name} · ${sharedRound}` : group.name}
                      </span>
                    </div>
                  ) : null}
                  <ul className="gs-list">
                    {items.map((event) => (
                      <EventRow
                        key={event.id}
                        event={event}
                        time={fmt.time(event.starts_at)}
                        competition={!groupByCompetition && !single}
                        round={showRound && !(header && sharedRound)}
                        refereeLabel={texts.referee}
                        {...row}
                      />
                    ))}
                  </ul>
                </div>
              );
            })
          }
        </TvPaged>
      )}
    </WidgetFrame>
  );
}

function EventRow({
  event,
  time,
  competition,
  competitionLogo,
  round,
  venue,
  city,
  derby,
  stakes,
  referee,
  refereeLabel,
  penalties,
  channels,
  channelTexts,
  dark,
  shortNames,
  link,
  newTab,
  lang,
}: {
  event: GsEvent;
  time: string;
  /** Nome do campeonato na linha (lista sem agrupar). */
  competition: boolean;
  competitionLogo: boolean;
  round: boolean;
  venue: boolean;
  city: boolean;
  derby: boolean;
  stakes: boolean;
  referee: boolean;
  refereeLabel: string;
  penalties: boolean;
  /** Onde assistir na linha (`include=broadcasts`). */
  channels: boolean;
  channelTexts: { label: string; toConfirm: string };
  dark: boolean;
  shortNames: boolean;
  link: string | null;
  newTab: boolean;
  lang: string | undefined;
}) {
  const { select, appNavigates } = useWidgetAction();
  const { home, away } = sidesOf(event);
  const started = STARTED_STATUSES.has(event.status);
  const showBadge = started || event.status !== 'scheduled';
  const place = [venue ? event.venue?.name : null, city ? event.venue?.city : null]
    .filter(Boolean)
    .join(', ');
  const comp = competition ? event.competition : null;
  const stage = round ? event.stage?.name : null;
  const ref = referee ? event.referee?.name : null;
  const derbyName = derby ? event.derby?.name : null;
  const tags = stakes ? stakeTags(event, lang) : [];
  const pen =
    penalties && event.score.penalty && event.score.penalty.home !== null ? event.score.penalty : null;
  const content = (
    <>
      <div className="gs-row-status">
        {showBadge ? <StatusBadge event={event} /> : <time dateTime={event.starts_at}>{time}</time>}
      </div>
      <div className="gs-row-teams">
        <Line p={home} short={shortNames} goals={started ? event.score.home : null} pen={pen?.home} />
        <Line p={away} short={shortNames} goals={started ? event.score.away : null} pen={pen?.away} />
        {comp || stage || place || ref ? (
          <div className="gs-row-meta">
            {comp ? (
              <span data-gs-meta="competition">
                {competitionLogo ? <Crest decorative src={comp.logo} name={comp.name} size="xs" /> : null}
                <span className="gs-truncate">{comp.name}</span>
              </span>
            ) : null}
            {stage ? <span data-gs-meta="round">{stage}</span> : null}
            {place ? <span data-gs-meta="venue">{place}</span> : null}
            {ref ? <span data-gs-meta="referee">{`${refereeLabel}: ${ref}`}</span> : null}
          </div>
        ) : null}
        {channels && event.broadcasts ? (
          <Channels broadcasts={event.broadcasts} texts={channelTexts} dark={dark} />
        ) : null}
        {derbyName || tags.length ? (
          <div className="gs-row-tags">
            {derbyName ? (
              <span className="gs-row-tag" data-tag="derby">
                {derbyName}
              </span>
            ) : null}
            {tags.map((t) => (
              <span key={t.key} className="gs-row-tag" data-tag="stake">
                {t.text}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </>
  );
  // ação `game_selected` (#700): com o app decidindo a navegação, a linha vira botão mesmo sem link
  const choose = (e: { preventDefault(): void }) => select('game_selected', gameSelectedData(event), e);
  if (!link && appNavigates)
    return (
      <li className="gs-row" data-gs-event={event.id} data-linked="">
        <button type="button" className="gs-row-link" onClick={choose}>
          {content}
        </button>
      </li>
    );
  if (!link)
    return (
      <li className="gs-row" data-gs-event={event.id}>
        {content}
      </li>
    );
  return (
    <li className="gs-row" data-gs-event={event.id} data-linked="">
      <a
        className="gs-row-link"
        href={eventLinkFor(link, event.id)}
        onClick={choose}
        {...(newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      >
        {content}
      </a>
    </li>
  );
}

/** Até quatro canais do jogo (logo ou nome); só com os direitos, o aviso de canal a confirmar. */
function Channels({
  broadcasts,
  texts,
  dark,
}: {
  broadcasts: GsEventBroadcasts;
  texts: { label: string; toConfirm: string };
  dark: boolean;
}) {
  if (broadcasts.status === 'unknown' || broadcasts.channels.length === 0) return null;
  return (
    <div className="gs-row-channels" role="group" data-status={broadcasts.status} aria-label={texts.label}>
      {broadcasts.channels.slice(0, 4).map((c) => (
        <ChannelLogo key={c.id} name={c.name} src={dark ? (c.logo_dark ?? c.logo) : c.logo} />
      ))}
      {broadcasts.status === 'to_confirm' ? (
        <span className="gs-row-channels-note">{texts.toConfirm}</span>
      ) : null}
    </div>
  );
}

/** Logo do canal; sem logo ou com o logo quebrado, o nome por extenso (iniciais dizem pouco num canal). */
function ChannelLogo({ name, src }: { name: string; src: string | null }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken)
    return (
      <span className="gs-row-tag" data-tag="channel">
        {name}
      </span>
    );
  return (
    <img
      className="gs-channel-logo"
      src={src}
      alt={name}
      loading="lazy"
      decoding="async"
      onError={() => setBroken(true)}
    />
  );
}

function Line({
  p,
  short,
  goals,
  pen,
}: {
  p: GsParticipant | undefined;
  short: boolean;
  goals: number | null;
  pen: number | null | undefined;
}) {
  if (!p) return null;
  const name = short ? p.short_name || p.name : p.name;
  return (
    <div className="gs-line" data-lost={p.winner === false || undefined}>
      <Crest decorative={name === p.name} src={p.logo} name={p.name} size="sm" />
      <span className="gs-truncate" title={name === p.name ? undefined : p.name}>
        {name}
      </span>
      {goals !== null ? (
        <span className="gs-line-score">
          {goals}
          {pen !== null && pen !== undefined ? <span className="gs-line-pen">({pen})</span> : null}
        </span>
      ) : null}
    </div>
  );
}
