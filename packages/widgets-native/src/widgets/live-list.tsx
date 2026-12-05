import { useState } from 'react';
import { Image, Linking, View } from 'react-native';

import {
  LIVE_LIST_FIELD_DEFAULTS,
  LIVE_LIST_LIMIT,
  STARTED_STATUSES,
  apiLocale,
  eventLinkFor,
  isEventLinkTemplate,
  isoDate,
  liveListGroups,
  liveListRequest,
  localTimeZone,
  sidesOf,
  stakeTags,
  type GsEvent,
  type GsEventBroadcasts,
  type GsEventList,
  type GsParticipant,
  type LiveListOptions,
} from '@galaxie/widgets/model';

import { Focusable } from '../focus.js';
import { useGalaxieNative } from '../provider.js';
import { useGalaxieQuery, type GalaxieNativeError } from '../query.js';
import {
  Crest,
  EmptyState,
  ErrorState,
  LoadingState,
  Row,
  StatusBadge,
  T,
  WidgetFrame,
  useFormatters,
} from '../ui.js';

/** As mesmas opções do `LiveList` do web (`WIDGET_OPTIONS.live_list`), mais as ações do app. */
export interface LiveListProps extends Omit<LiveListOptions, 'eventLinkNewTab'> {
  /** UUID ou slug da competição; sem ela, todas as competições do plano. */
  competitionId?: string | undefined;
  /** UUID do time: só os jogos dele. */
  teamId?: string | undefined;
  /** Esporte (ex.: football). */
  sport?: string | undefined;
  /** Dia AAAA-MM-DD; `live` = só os jogos ao vivo agora. Tem precedência sobre `day`. */
  date?: string | undefined;
  /**
   * O app escolhe o que fazer quando a pessoa aperta um jogo (abrir o placar, ir ao canal). Tem precedência sobre
   * `eventLink`, que abre o link no navegador do aparelho. Nome provisório até as ações do épico Base (#700).
   */
  onEventPress?: ((event: GsEvent) => void) | undefined;
  /** Foco inicial do controle remoto no primeiro jogo (TV). */
  autoFocus?: boolean | undefined;
}

/**
 * Jogos de um dia (ou só os ao vivo, os próximos ou os encerrados), agrupados por campeonato ou numa lista só, com
 * a mesma atualização do web enquanto houver bola rolando. Na TV, cada jogo com ação vira um item do controle remoto.
 */
export function LiveList({
  competitionId,
  teamId,
  sport,
  date,
  limit = LIVE_LIST_LIMIT.default,
  mode,
  day = 'today',
  order = 'time',
  minRelevance,
  country,
  teamName = 'full',
  eventLink,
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
  onEventPress,
  autoFocus = false,
}: LiveListProps) {
  const { texts, timeZone, locale, market, theme, baseUrl, publishableKey } = useGalaxieNative();
  // canais pedidos mas recusados pela API (plano sem o módulo, mercado fora do plano): a lista segue sem eles.
  // A recusa vale só para a chave e o mercado em que aconteceu; trocar um dos dois pede os canais de novo (como no web).
  const channelsKey = `${baseUrl}|${publishableKey ?? ''}|${market ?? ''}`;
  const [refusal, setRefusal] = useState<{ key: string; error: GalaxieNativeError } | null>(null);
  const withChannels = showChannels && refusal?.key !== channelsKey;
  const fmt = useFormatters();
  const today = isoDate(new Date(), timeZone ?? localTimeZone());
  const req = liveListRequest(
    {
      competitionId,
      teamId,
      sport,
      date,
      mode,
      day,
      order,
      minRelevance,
      country,
      market,
      limit,
      autoRefresh,
      include: withChannels ? 'broadcasts' : undefined,
    },
    today,
    texts,
  );
  const link = isEventLinkTemplate(eventLink) ? eventLink : null;
  const query = useGalaxieQuery<GsEventList>(req.path, req.params, req.refreshMs);
  // ao trocar a chave, a URL ou o mercado, o erro que o hook ainda guarda é da configuração anterior: não vale
  // como recusa da nova (só um erro que chegar depois dela)
  const [errorKey, setErrorKey] = useState<{ key: string; stale: GalaxieNativeError | null }>({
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
  const title = (
    <T tone="strong" testID="gs-title">
      {req.title}
    </T>
  );

  if (!query.data) {
    return (
      <WidgetFrame kind="live_list" busy={query.loading}>
        {title}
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
    liveOnly: req.liveOnly,
    byRelevance: req.byRelevance,
    minRelevance,
    max: req.max,
    single,
    groupByCompetition,
  });
  const lang = apiLocale(locale, market);
  const press =
    onEventPress ?? (link ? (e: GsEvent) => void Linking.openURL(eventLinkFor(link, e.id)) : undefined);
  const firstId = events[0]?.id;

  return (
    <WidgetFrame kind="live_list">
      {title}
      {events.length === 0 ? (
        <EmptyState>{req.liveOnly ? texts.emptyLive : texts.emptyDay}</EmptyState>
      ) : (
        groups.map((group) => {
          const { sharedRound } = group;
          // vários campeonatos: cabeçalho por grupo; um só: o cabeçalho aparece para levar o logo (ou a rodada)
          const header = Boolean(
            group.name && (single ? showCompetitionLogo || (showRound && sharedRound) : groupByCompetition),
          );
          return (
            <View key={group.key} style={{ gap: theme.gap / 2 }} testID="gs-group">
              {header ? (
                <Row>
                  {showCompetitionLogo ? <Crest src={group.logo} name={group.name} size="xs" /> : null}
                  <T tone="small" lines={1}>
                    {showRound && sharedRound ? `${group.name} · ${sharedRound}` : group.name}
                  </T>
                </Row>
              ) : null}
              {group.events.map((event) => (
                <EventRow
                  key={event.id}
                  event={event}
                  time={fmt.time(event.starts_at)}
                  competition={!groupByCompetition && !single}
                  competitionLogo={showCompetitionLogo}
                  round={showRound && !(header && sharedRound)}
                  venue={showVenue}
                  city={showCity}
                  derby={showDerby}
                  stakes={showStakes}
                  referee={showReferee}
                  refereeLabel={texts.referee}
                  penalties={showPenalties}
                  channels={withChannels}
                  channelTexts={{ label: texts.whereToWatch, toConfirm: texts.toConfirm }}
                  dark={theme.mode === 'dark'}
                  shortNames={teamName === 'short'}
                  lang={lang}
                  onPress={press ? () => press(event) : undefined}
                  autoFocus={autoFocus && event.id === firstId}
                />
              ))}
            </View>
          );
        })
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
  lang,
  onPress,
  autoFocus,
}: {
  event: GsEvent;
  time: string;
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
  lang: string | undefined;
  onPress: (() => void) | undefined;
  autoFocus: boolean;
}) {
  const { theme } = useGalaxieNative();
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
  const label = [home?.name, away?.name].filter(Boolean).join(' x ');
  return (
    <Focusable
      onPress={onPress}
      autoFocus={autoFocus}
      label={label}
      testID={`gs-event-${event.id}`}
      style={{ flexDirection: 'row', gap: theme.gap, paddingVertical: theme.gap / 4 }}
    >
      <View style={{ minWidth: theme.fontSize * 3.5, alignItems: 'flex-start' }}>
        {showBadge ? <StatusBadge event={event} /> : <T tone="small">{time}</T>}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Line p={home} short={shortNames} goals={started ? event.score.home : null} pen={pen?.home} />
        <Line p={away} short={shortNames} goals={started ? event.score.away : null} pen={pen?.away} />
        {comp || stage || place || ref ? (
          <Row style={{ flexWrap: 'wrap' }}>
            {comp ? (
              <Row>
                {competitionLogo ? <Crest src={comp.logo} name={comp.name} size="xs" /> : null}
                <T tone="small" lines={1}>
                  {comp.name}
                </T>
              </Row>
            ) : null}
            {stage ? <T tone="small">{stage}</T> : null}
            {place ? <T tone="small">{place}</T> : null}
            {ref ? <T tone="small">{`${refereeLabel}: ${ref}`}</T> : null}
          </Row>
        ) : null}
        {channels && event.broadcasts ? (
          <Channels broadcasts={event.broadcasts} texts={channelTexts} dark={dark} />
        ) : null}
        {derbyName || tags.length ? (
          <Row style={{ flexWrap: 'wrap' }}>
            {derbyName ? <Tag>{derbyName}</Tag> : null}
            {tags.map((t) => (
              <Tag key={t.key}>{t.text}</Tag>
            ))}
          </Row>
        ) : null}
      </View>
    </Focusable>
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
  const { theme } = useGalaxieNative();
  if (broadcasts.status === 'unknown' || broadcasts.channels.length === 0) return null;
  return (
    <View
      accessibilityLabel={texts.label}
      testID={`gs-channels-${broadcasts.status}`}
      style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: theme.gap / 2 }}
    >
      {broadcasts.channels.slice(0, 4).map((c) => (
        <ChannelLogo key={c.id} name={c.name} src={dark ? (c.logo_dark ?? c.logo) : c.logo} />
      ))}
      {broadcasts.status === 'to_confirm' ? <T tone="small">{texts.toConfirm}</T> : null}
    </View>
  );
}

/** Logo do canal; sem logo ou com o logo quebrado, o nome por extenso (iniciais dizem pouco num canal). */
function ChannelLogo({ name, src }: { name: string; src: string | null }) {
  const { theme } = useGalaxieNative();
  const [broken, setBroken] = useState(false);
  if (!src || broken) return <Tag>{name}</Tag>;
  const h = Math.round(theme.fontSize * 1.25);
  return (
    <Image
      source={{ uri: src }}
      accessibilityLabel={name}
      resizeMode="contain"
      style={{ height: h, width: h * 2.5 }}
      onError={() => setBroken(true)}
    />
  );
}

function Tag({ children }: { children: string }) {
  const { theme } = useGalaxieNative();
  return (
    <View
      style={{
        paddingHorizontal: theme.gap / 2,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: theme.colors.border,
      }}
    >
      <T tone="small">{children}</T>
    </View>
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
  const lost = p.winner === false;
  return (
    <Row>
      <Crest src={p.logo} name={p.name} size="sm" />
      <T tone={lost ? 'muted' : 'normal'} lines={1} style={{ flex: 1 }}>
        {name}
      </T>
      {goals !== null ? (
        <T tone={lost ? 'muted' : 'strong'}>
          {goals}
          {pen !== null && pen !== undefined ? ` (${pen})` : ''}
        </T>
      ) : null}
    </Row>
  );
}
