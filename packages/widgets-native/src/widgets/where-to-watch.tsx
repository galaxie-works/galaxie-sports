import type { ReactNode } from 'react';
import { View } from 'react-native';

import {
  addonText,
  intlLocale,
  matchChannelNotice,
  operatorChannels,
  watchLogo,
  whereToWatchByMedium,
  whereToWatchData,
  whereToWatchGroups,
  type GsAvailabilityLogo,
  type GsBroadcastMedium,
  type GsEvent,
  type GsOperatorChannel,
  type GsPlatformAvailability,
  type GsWatchOption,
  type GsWatchToConfirm,
  type GsWhereToWatch,
  type WatchGroups,
  type WatchTile,
} from '@galaxie/widgets/model';

import { Focusable } from '../focus.js';
import { useGalaxieNative } from '../provider.js';
import { useGalaxieQuery } from '../query.js';
import { Crest, EmptyState, ErrorState, LoadingState, Row, T, WidgetFrame } from '../ui.js';
import { CalendarButton, GroupTitle, Tag } from './shared.js';

/** O canal que a pessoa escolheu, com o canal da operadora (do mapa de canais) quando o app sabe qual é. */
export interface WatchChoice {
  /** Id da emissora, do canal ou da plataforma na biblioteca Galaxie (a chave do `channelMap`); null sem id. */
  id: string | null;
  name: string;
  /** De onde veio: TV aberta, canal pago, canal de um plano da operadora, plataforma ou outro meio. */
  group: 'free_tv' | 'pay_tv' | 'plan_channel' | 'platform' | 'other';
  medium: GsBroadcastMedium | null;
  /**
   * O canal na operadora do app, para sintonizar sem abrir navegador: `channelMap[id]` ou, sem ele, o número (ou o id)
   * do canal na lista de canais confirmada do cliente (#702); null fora dos dois.
   */
  operatorChannel: string | null;
  /** Id do canal na operadora, da lista de canais confirmada do cliente (`tvg-id`); null sem ele. */
  operatorChannelId?: string | null;
  /** Número do canal na grade da operadora, da lista de canais confirmada (`tvg-chno`); null sem ele. */
  operatorChannelNumber?: string | null;
  /** Link "assistir" da emissora ou do streaming, quando há e `showWatchLinks` está ligado. */
  watchUrl: string | null;
}

/** As mesmas opções do `WhereToWatch` do web (`WIDGET_OPTIONS.where_to_watch`), mais as ações do app. */
export interface WhereToWatchProps {
  /** Id do evento na API Galaxie. */
  eventId: string;
  /** País ISO2 (ex.: BR). */
  market: string;
  /** UF/praça da TV aberta regional (ex.: SP). */
  region?: string | undefined;
  /** Preço dos complementos ("a partir de R$ 29,90") (padrão: sim). */
  showAddonPrices?: boolean | undefined;
  /** Link "assistir" das emissoras e streamings (padrão: sim). No app, o link vai no `WatchChoice`. */
  showWatchLinks?: boolean | undefined;
  /** "Adicionar ao calendário" antes do jogo (padrão: não); aparece com `onAddToCalendar`. */
  showCalendar?: boolean | undefined;
  onAddToCalendar?: ((event: GsEvent, ics: string) => void) | undefined;
  /**
   * Mapa de canais da operadora do app: id da emissora ou do canal na Galaxie → canal na grade dela (número, id do
   * canal no app). Vai no `WatchChoice.operatorChannel` e vence o canal da lista de canais confirmada do cliente.
   */
  channelMap?: Readonly<Record<string, string>> | undefined;
  /**
   * A pessoa escolheu um canal: o app sintoniza (TV) ou abre o próprio player, sem navegador. Sem ela, os canais não
   * são focáveis.
   */
  onChannelPress?: ((choice: WatchChoice) => void) | undefined;
  /** Foco inicial do controle remoto no primeiro canal (TV). */
  autoFocus?: boolean | undefined;
}

type ChoiceHandler = (
  choice: Omit<WatchChoice, 'operatorChannel' | 'operatorChannelId' | 'operatorChannelNumber'>,
  /** O canal da operadora da própria opção (`operator_channel`), quando a linha é uma opção. */
  own?: GsOperatorChannel | null,
) => (() => void) | undefined;

/**
 * Onde assistir o jogo no país, com o mesmo conteúdo do web: TV aberta, canais pagos e "disponível também em" (um
 * cartão por operadora ou streaming, com os planos, os canais e os streamings inclusos); sem o bloco `availability`,
 * as opções por mídia. Escolher um canal dispara `onChannelPress` com o canal da operadora.
 */
export function WhereToWatch({
  eventId,
  market,
  region,
  showAddonPrices = true,
  showWatchLinks = true,
  showCalendar = false,
  onAddToCalendar,
  channelMap,
  onChannelPress,
  autoFocus = false,
}: WhereToWatchProps) {
  const { texts, theme } = useGalaxieNative();
  const query = useGalaxieQuery<GsWhereToWatch>(
    eventId && market ? `/v1/events/${encodeURIComponent(eventId)}/where-to-watch` : null,
    { country: market.toUpperCase(), region },
  );
  const event = useGalaxieQuery<GsEvent>(
    eventId && showCalendar && onAddToCalendar ? `/v1/events/${encodeURIComponent(eventId)}` : null,
  );
  const calendar =
    showCalendar && onAddToCalendar && event.data ? (
      <CalendarButton event={event.data} onAddToCalendar={onAddToCalendar} />
    ) : null;

  if (!query.data) {
    return (
      <WidgetFrame kind="where_to_watch" busy={query.loading}>
        <T tone="strong">{texts.whereToWatch}</T>
        {query.loading ? (
          <LoadingState lines={3} />
        ) : (
          <ErrorState error={query.error} onRetry={query.retry} />
        )}
      </WidgetFrame>
    );
  }

  const data = whereToWatchData(query.data, { showWatchLinks, showAddonPrices });
  const { options, to_confirm: toConfirm, message, availability } = data;
  const dark = theme.mode === 'dark';
  const logoOf = (o: { logo: string | null; logo_dark: string | null }) => watchLogo(o, dark);
  // canal da operadora pela lista de canais confirmada do cliente (#702): id e número por emissora
  const fromList = operatorChannels(query.data);
  const pick: ChoiceHandler = (choice, own) => {
    if (!onChannelPress) return undefined;
    const listed = own !== undefined ? own : choice.id ? fromList.get(choice.id) : undefined;
    const operatorChannel =
      (choice.id ? channelMap?.[choice.id] : undefined) ?? listed?.number ?? listed?.id ?? null;
    return () =>
      onChannelPress({
        ...choice,
        operatorChannel,
        operatorChannelId: listed?.id ?? null,
        operatorChannelNumber: listed?.number ?? null,
      });
  };
  const groups = availability ? whereToWatchGroups(data, availability) : null;
  const byMedium = whereToWatchByMedium(options);
  // o foco inicial vai para o primeiro item focável na ordem da tela, escolhido antes de desenhar
  const firstKey = !autoFocus || !onChannelPress ? null : firstFocusKey(groups, byMedium);
  const isFirst = (key: string) => key === firstKey;

  if (groups && groups.count > 0) {
    return (
      <WidgetFrame kind="where_to_watch">
        <T tone="strong">{texts.whereToWatch}</T>
        <Groups groups={groups} logoOf={logoOf} pick={pick} isFirst={isFirst} />
        {calendar}
      </WidgetFrame>
    );
  }

  return (
    <WidgetFrame kind="where_to_watch">
      <T tone="strong">{texts.whereToWatch}</T>
      {byMedium.length === 0 && toConfirm.length === 0 ? (
        <EmptyState>{message ?? texts.emptyWatch}</EmptyState>
      ) : null}
      {byMedium.map(([medium, list]) => (
        <View key={medium} style={{ gap: theme.gap / 2 }} testID={`gs-medium-${medium}`}>
          <GroupTitle>{texts.media[medium]}</GroupTitle>
          {list.map((option) => (
            <OptionRow
              key={option.id}
              option={option}
              logo={logoOf(option)}
              onPress={pick(
                {
                  id: option.provider_id ?? option.id,
                  name:
                    option.channel && option.channel !== option.provider ? option.channel : option.provider,
                  group: option.medium === 'free_tv' || option.medium === 'pay_tv' ? option.medium : 'other',
                  medium: option.medium,
                  watchUrl:
                    option.watch_url && /^https?:\/\//i.test(option.watch_url) ? option.watch_url : null,
                },
                option.operator_channel,
              )}
              autoFocus={isFirst(`option:${option.id}`)}
            />
          ))}
        </View>
      ))}
      {toConfirm.length > 0 ? (
        <View style={{ gap: theme.gap / 2 }} testID="gs-to-confirm">
          <GroupTitle>{texts.toConfirm}</GroupTitle>
          {toConfirm.map((item) => (
            <OptionRow key={`${item.provider}-${item.medium}`} option={item} logo={logoOf(item)} />
          ))}
        </View>
      ) : null}
      {calendar}
    </WidgetFrame>
  );
}

/** Chave do primeiro item focável na ordem da tela: TV aberta, canais pagos, cartões, demais; ou a lista por mídia. */
export function firstFocusKey(
  groups: WatchGroups | null,
  byMedium: ReturnType<typeof whereToWatchByMedium>,
): string | null {
  if (groups && groups.count > 0) {
    if (groups.freeTv[0]) return `tile:free_tv:${groups.freeTv[0].key}`;
    if (groups.payTv[0]) return `tile:pay_tv:${groups.payTv[0].key}`;
    if (groups.cards[0]) return `platform:${groups.cards[0].platform.id}`;
    if (groups.others[0]) return `tile:other:${groups.others[0].key}`;
    return null;
  }
  const option = byMedium[0]?.[1][0];
  return option ? `option:${option.id}` : null;
}

// ─── agrupado (bloco `availability`) ─────────────────────────────────────────────────────────────

function MatchChannelNotice({ groups }: { groups: WatchGroups }) {
  const { texts, locale, theme } = useGalaxieNative();
  const notice = matchChannelNotice(groups, texts.watchGroups, intlLocale(locale));
  if (!notice) return null;
  return (
    <View
      testID={`gs-notice-${notice.state}`}
      accessibilityRole="summary"
      style={{
        gap: 2,
        padding: theme.gap / 2,
        borderRadius: theme.radius,
        borderWidth: 1,
        borderColor: notice.state === 'confirmed' ? theme.colors.primary : theme.colors.border,
      }}
    >
      <T tone="strong">{notice.title}</T>
      {notice.source ? <T tone="small">{notice.source.text}</T> : null}
      {notice.hint ? <T tone="small">{notice.hint}</T> : null}
    </View>
  );
}

function Groups({
  groups,
  logoOf,
  pick,
  isFirst,
}: {
  groups: WatchGroups;
  logoOf: (o: { logo: string | null; logo_dark: string | null }) => string | null;
  pick: ChoiceHandler;
  isFirst: (key: string) => boolean;
}) {
  const { texts, theme } = useGalaxieNative();
  const t = texts.watchGroups;
  const tiles = (list: WatchTile[], group: WatchChoice['group']) => (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.gap / 2 }}>
      {list.map((item) => (
        <TileItem
          key={item.key}
          item={item}
          logo={logoOf(item)}
          toConfirm={groups.toConfirm}
          onPress={pick({ id: item.id, name: item.name, group, medium: item.medium, watchUrl: item.href })}
          autoFocus={isFirst(`tile:${group}:${item.key}`)}
        />
      ))}
    </View>
  );
  const section = (key: string, title: string, children: ReactNode) => (
    <View key={key} style={{ gap: theme.gap / 2 }} testID={`gs-group-${key}`}>
      <GroupTitle>{title}</GroupTitle>
      {children}
    </View>
  );
  return (
    <>
      <MatchChannelNotice groups={groups} />
      {groups.freeTv.length ? section('free_tv', t.freeTv, tiles(groups.freeTv, 'free_tv')) : null}
      {groups.payTv.length ? section('pay_tv', t.payTv, tiles(groups.payTv, 'pay_tv')) : null}
      {groups.cards.length + groups.others.length > 0
        ? section(
            'also_on',
            t.alsoOn,
            <>
              {groups.cards.map((entry) => (
                <PlatformCard
                  key={entry.platform.id}
                  entry={entry}
                  mine={entry.platform.id === groups.mineId}
                  href={
                    entry.platform.broadcaster_id
                      ? (groups.watchUrl.get(entry.platform.broadcaster_id) ?? null)
                      : null
                  }
                  logoOf={logoOf}
                  pick={pick}
                  isFirst={isFirst}
                />
              ))}
              {groups.others.length ? tiles(groups.others, 'other') : null}
            </>,
          )
        : null}
    </>
  );
}

function TileItem({
  item,
  logo,
  toConfirm,
  onPress,
  autoFocus,
}: {
  item: WatchTile;
  logo: string | null;
  toConfirm: boolean;
  onPress: (() => void) | undefined;
  autoFocus: boolean;
}) {
  const { texts, theme } = useGalaxieNative();
  return (
    <Focusable onPress={onPress} autoFocus={autoFocus} label={item.name} testID="gs-watch-tile">
      <Row
        style={{
          paddingHorizontal: theme.gap / 2,
          paddingVertical: 4,
          borderRadius: theme.radius,
          borderWidth: 1,
          borderColor: theme.colors.border,
          borderStyle: toConfirm ? 'dashed' : 'solid',
        }}
      >
        <Crest src={logo} name={item.name} size="sm" />
        <T>{item.name}</T>
        {item.medium ? <T tone="small">{texts.media[item.medium]}</T> : null}
        {item.region ? <T tone="small">{item.region}</T> : null}
        {item.href ? <T tone="small">{texts.watch}</T> : null}
      </Row>
    </Focusable>
  );
}

function Chips({
  items,
  keyPrefix,
  logoOf,
  pick,
  isFirst,
}: {
  items: GsAvailabilityLogo[];
  keyPrefix: string;
  logoOf: (o: { logo: string | null; logo_dark: string | null }) => string | null;
  pick: ChoiceHandler;
  isFirst: (key: string) => boolean;
}) {
  const { theme } = useGalaxieNative();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.gap / 2 }}>
      {items.map((c) => (
        <Focusable
          key={c.id}
          onPress={pick({ id: c.id, name: c.name, group: 'plan_channel', medium: null, watchUrl: null })}
          autoFocus={isFirst(`${keyPrefix}:${c.id}`)}
          label={c.name}
          testID="gs-chip"
        >
          <Row>
            <Crest src={logoOf(c)} name={c.name} size="xs" />
            <T tone="small" lines={1}>
              {c.name}
            </T>
          </Row>
        </Focusable>
      ))}
    </View>
  );
}

/** Cartão da plataforma: logo, tipo e, por plano, os canais com o jogo e os streamings inclusos. */
function PlatformCard({
  entry,
  mine,
  href,
  logoOf,
  pick,
  isFirst,
}: {
  entry: GsPlatformAvailability;
  mine: boolean;
  href: string | null;
  logoOf: (o: { logo: string | null; logo_dark: string | null }) => string | null;
  pick: ChoiceHandler;
  isFirst: (key: string) => boolean;
}) {
  const { texts, locale, theme } = useGalaxieNative();
  const t = texts.watchGroups;
  const { platform, plans } = entry;
  const addons = entry.addons ?? [];
  const credit = platform.logo_credit ?? null;
  // só os canais vão na ação: os streamings inclusos não são um canal para sintonizar
  const noop: ChoiceHandler = () => undefined;
  return (
    <View
      testID={`gs-platform-${platform.kind}`}
      style={{
        gap: theme.gap / 2,
        padding: theme.gap / 2,
        borderRadius: theme.radius,
        borderWidth: 1,
        borderColor: mine ? theme.colors.primary : theme.colors.border,
      }}
    >
      <Focusable
        onPress={pick({
          id: platform.broadcaster_id ?? platform.id,
          name: platform.name,
          group: 'platform',
          medium: null,
          watchUrl: href,
        })}
        autoFocus={isFirst(`platform:${platform.id}`)}
        label={platform.name}
      >
        <Row>
          <Crest src={logoOf(platform)} name={platform.name} size="sm" />
          <View style={{ flex: 1, minWidth: 0 }}>
            <T tone="strong" lines={1}>
              {platform.name}
            </T>
            <T tone="small">{t.kind[platform.kind] ?? platform.kind}</T>
          </View>
          {mine ? <Tag>{t.yourOperator}</Tag> : null}
          {href ? <T tone="small">{texts.watch}</T> : null}
        </Row>
      </Focusable>
      {plans.length ? (
        plans.map((plan) => (
          <View key={plan.id} style={{ gap: 4 }} testID="gs-plan">
            <Row>
              <T style={{ flex: 1 }}>{plan.name}</T>
              <Tag>{plan.access === 'included' ? t.included : t.addon}</Tag>
            </Row>
            {plan.via_channels.length ? (
              <Chips
                items={plan.via_channels}
                keyPrefix={`chip:${platform.id}:${plan.id}`}
                logoOf={logoOf}
                pick={pick}
                isFirst={isFirst}
              />
            ) : null}
            {plan.included_services.length ? (
              <>
                <T tone="small">{t.includedServices}</T>
                <Chips
                  items={plan.included_services}
                  keyPrefix="service"
                  logoOf={logoOf}
                  pick={noop}
                  isFirst={() => false}
                />
              </>
            ) : null}
          </View>
        ))
      ) : addons.length ? null : (
        <T tone="small">{t.notInYourOperator}</T>
      )}
      {addons.length ? (
        <View style={{ gap: 2 }} testID="gs-addons">
          <T tone="small">{t.addonsAvailable}</T>
          {addons.map((a) => (
            <T key={`${a.id}|${a.channel ?? ''}`} tone="small">
              {addonText(a, t, locale)}
            </T>
          ))}
        </View>
      ) : null}
      {credit?.attribution_required ? <T tone="small">{credit.text}</T> : null}
    </View>
  );
}

// ─── lista por mídia (resposta sem `availability`) ───────────────────────────────────────────────

function OptionRow({
  option,
  logo,
  onPress,
  autoFocus = false,
}: {
  option: GsWatchOption | GsWatchToConfirm;
  logo: string | null;
  onPress?: (() => void) | undefined;
  autoFocus?: boolean;
}) {
  const { texts } = useGalaxieNative();
  const name =
    'channel' in option && option.channel && option.channel !== option.provider
      ? option.channel
      : option.provider;
  const regionText = 'region' in option && option.region ? ` · ${option.region}` : '';
  const href = 'watch_url' in option && option.watch_url && /^https?:\/\//i.test(option.watch_url);
  return (
    <Focusable onPress={onPress} autoFocus={autoFocus} label={name} testID="gs-watch-option">
      <Row>
        <Crest src={logo} name={option.provider} size="sm" />
        <View style={{ flex: 1, minWidth: 0 }}>
          <T lines={1}>{`${name}${regionText}`}</T>
          <T tone="small">{texts.access[option.access_model] || texts.media[option.medium]}</T>
        </View>
        {href ? <T tone="small">{texts.watch}</T> : null}
      </Row>
    </Focusable>
  );
}
