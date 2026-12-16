'use client';

import { createContext, useContext } from 'react';

import {
  addonText,
  intlLocale,
  matchChannelNotice,
  operatorChannels,
  safeLink,
  watchLogo,
  whereToWatchByMedium,
  whereToWatchData,
  whereToWatchGroups,
  type GsAvailabilityLogo,
  type GsBroadcastMedium,
  type GsOperatorChannel,
  type GsEvent,
  type GsPlatformAvailability,
  type GsWatchOption,
  type GsWatchToConfirm,
  type GsWhereToWatch,
  type WatchGroups as Groups,
  type WatchTile,
} from '../core/model.js';
import {
  CalendarButton,
  Crest,
  EmptyState,
  ErrorState,
  LoadingState,
  WidgetFrame,
  useGalaxieQuery,
  useGalaxieWidget,
  useWidgetAction,
} from '../core/react.js';

/** Jogo e canais da operadora, para a ação `channel_selected` (#700) sair com o canal do guia do cliente. */
const ChannelActionContext = createContext<{
  eventId: string;
  operator: Map<string, GsOperatorChannel>;
}>({ eventId: '', operator: new Map() });

/** Avisa o app do canal escolhido; com `navigation="app"`, o link não abre. */
function useChooseChannel() {
  const { eventId, operator } = useContext(ChannelActionContext);
  const { select, appNavigates } = useWidgetAction();
  const choose =
    (
      channel: { id: string | null | undefined; name: string; url: string | null },
      own?: GsOperatorChannel | null,
    ) =>
    (e: { preventDefault(): void }) =>
      select(
        'channel_selected',
        {
          event_id: eventId || null,
          channel_id: channel.id ?? null,
          channel_name: channel.name,
          operator_channel: own ?? (channel.id ? (operator.get(channel.id) ?? null) : null),
          url: channel.url,
        },
        e,
      );
  return { choose, appNavigates };
}

export interface WhereToWatchProps {
  /** Id do evento na API Galaxie. */
  eventId: string;
  /** País ISO2 (ex.: BR). */
  market: string;
  /** UF/praça da TV aberta regional (ex.: SP). */
  region?: string | undefined;
  /** Preço dos complementos ("a partir de R$ 29,90") (padrão: sim). */
  showAddonPrices?: boolean | undefined;
  /** Link "assistir" das emissoras e streamings (padrão: sim). */
  showWatchLinks?: boolean | undefined;
  /** Botão "adicionar ao calendário" antes do jogo (padrão: não). */
  showCalendar?: boolean | undefined;
}

type LogoPair = { logo: string | null; logo_dark: string | null };

/**
 * Onde assistir o jogo no país. Com o bloco `availability` da API: TV aberta, canais pagos e
 * "disponível também em" (um cartão por operadora ou streaming, com o plano, os canais e os streamings
 * inclusos); com o canal a confirmar, os detentores dos direitos e um aviso. Sem o bloco (resposta
 * antiga): as opções por mídia, com o logo das emissoras e o link quando houver.
 */
export function WhereToWatch({
  eventId,
  market,
  region,
  showAddonPrices = true,
  showWatchLinks = true,
  showCalendar = false,
}: WhereToWatchProps) {
  const { texts, theme } = useGalaxieWidget();
  const query = useGalaxieQuery<GsWhereToWatch>(
    eventId && market ? `/v1/events/${encodeURIComponent(eventId)}/where-to-watch` : null,
    { country: market.toUpperCase(), region },
  );
  const event = useGalaxieQuery<GsEvent>(
    eventId && showCalendar ? `/v1/events/${encodeURIComponent(eventId)}` : null,
  );
  const calendar = showCalendar && event.data ? <CalendarButton event={event.data} /> : null;

  if (!query.data) {
    return (
      <WidgetFrame kind="where_to_watch" busy={query.loading}>
        <h3 className="gs-title">{texts.whereToWatch}</h3>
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
  const logoOf = (o: LogoPair) => watchLogo(o, dark);
  const groups = availability ? whereToWatchGroups(data, availability) : null;
  const channelAction = { eventId, operator: operatorChannels(query.data) };

  if (groups && groups.count > 0) {
    return (
      <WidgetFrame kind="where_to_watch">
        <h3 className="gs-title">{texts.whereToWatch}</h3>
        <ChannelActionContext.Provider value={channelAction}>
          <Groups groups={groups} logoOf={logoOf} />
        </ChannelActionContext.Provider>
        {calendar}
      </WidgetFrame>
    );
  }

  const byMedium = whereToWatchByMedium(options);

  return (
    <WidgetFrame kind="where_to_watch">
      <ChannelActionContext.Provider value={channelAction}>
        <h3 className="gs-title">{texts.whereToWatch}</h3>
        {byMedium.length === 0 && toConfirm.length === 0 ? (
          <EmptyState>{message ?? texts.emptyWatch}</EmptyState>
        ) : null}
        {byMedium.map(([medium, list]) => (
          <div key={medium} className="gs-group" data-gs-medium={medium}>
            <div className="gs-group-title">{texts.media[medium]}</div>
            <ul className="gs-list">
              {list.map((option) => (
                <OptionRow key={option.id} option={option} logo={logoOf(option)} />
              ))}
            </ul>
          </div>
        ))}
        {toConfirm.length > 0 ? (
          <div className="gs-group">
            <div className="gs-group-title">{texts.toConfirm}</div>
            <ul className="gs-list">
              {toConfirm.map((item) => (
                <ToConfirmRow key={`${item.provider}-${item.medium}`} item={item} logo={logoOf(item)} />
              ))}
            </ul>
          </div>
        ) : null}
        {calendar}
      </ChannelActionContext.Provider>
    </WidgetFrame>
  );
}

// ─── agrupado (bloco `availability`) ─────────────────────────────────────────────────────────────

/** Aviso do canal do jogo (confirmado com a fonte, a confirmar ou não confirmado). */
function MatchChannelNotice({ groups }: { groups: Groups }) {
  const { texts, locale } = useGalaxieWidget();
  const notice = matchChannelNotice(groups, texts.watchGroups, intlLocale(locale));
  if (!notice) return null;
  const marks =
    notice.state === 'confirmed'
      ? { 'data-gs-match-channel': 'confirmed', 'data-gs-phase': notice.phase ?? undefined }
      : notice.state === 'not_confirmed'
        ? { 'data-gs-to-confirm': '', 'data-gs-match-channel': 'not_confirmed' }
        : { 'data-gs-to-confirm': '' };
  return (
    <div className="gs-notice" role="note" {...marks}>
      <strong>{notice.title}</strong>
      {notice.source ? (
        notice.source.href ? (
          <a className="gs-muted gs-small" href={notice.source.href} target="_blank" rel="noreferrer">
            {notice.source.text}
          </a>
        ) : (
          <span className="gs-muted gs-small">{notice.source.text}</span>
        )
      ) : null}
      {notice.hint ? <span className="gs-muted gs-small">{notice.hint}</span> : null}
    </div>
  );
}

function Groups({ groups, logoOf }: { groups: Groups; logoOf: (o: LogoPair) => string | null }) {
  const { texts } = useGalaxieWidget();
  const t = texts.watchGroups;
  const tiles = (list: WatchTile[]) => (
    <ul className="gs-tiles">
      {list.map((item) => (
        <TileItem key={item.key} item={item} logo={logoOf(item)} toConfirm={groups.toConfirm} />
      ))}
    </ul>
  );
  return (
    <>
      <MatchChannelNotice groups={groups} />
      {groups.freeTv.length ? (
        <div className="gs-group" data-gs-group="free_tv">
          <div className="gs-group-title">{t.freeTv}</div>
          {tiles(groups.freeTv)}
        </div>
      ) : null}
      {groups.payTv.length ? (
        <div className="gs-group" data-gs-group="pay_tv">
          <div className="gs-group-title">{t.payTv}</div>
          {tiles(groups.payTv)}
        </div>
      ) : null}
      {groups.cards.length + groups.others.length > 0 ? (
        <div className="gs-group" data-gs-group="also_on">
          <div className="gs-group-title">{t.alsoOn}</div>
          {groups.cards.length ? (
            <div className="gs-cards">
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
                />
              ))}
            </div>
          ) : null}
          {groups.others.length ? tiles(groups.others) : null}
        </div>
      ) : null}
    </>
  );
}

function TileItem({ item, logo, toConfirm }: { item: WatchTile; logo: string | null; toConfirm: boolean }) {
  const { texts } = useGalaxieWidget();
  const { choose, appNavigates } = useChooseChannel();
  const onChoose = choose({ id: item.id, name: item.name, url: item.href });
  const body = (
    <>
      <Crest decorative src={logo} name={item.name} className="gs-logo" />
      <span>{item.name}</span>
      {item.medium ? <span className="gs-muted gs-small">{texts.media[item.medium]}</span> : null}
      {item.region ? <span className="gs-muted gs-small">{item.region}</span> : null}
    </>
  );
  const marks = toConfirm ? { 'data-to-confirm': '' } : {};
  return (
    <li>
      {item.href ? (
        <a
          className="gs-tile"
          href={item.href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={onChoose}
          {...marks}
        >
          {body}
        </a>
      ) : appNavigates ? (
        <button type="button" className="gs-tile" onClick={onChoose} {...marks}>
          {body}
        </button>
      ) : (
        <div className="gs-tile" {...marks}>
          {body}
        </div>
      )}
    </li>
  );
}

function Chips({ items, logoOf }: { items: GsAvailabilityLogo[]; logoOf: (o: LogoPair) => string | null }) {
  return (
    <ul className="gs-chips">
      {items.map((c) => (
        <li key={c.id} className="gs-chip" title={c.name}>
          <Crest decorative src={logoOf(c)} name={c.name} className="gs-logo" />
          <span className="gs-truncate">{c.name}</span>
        </li>
      ))}
    </ul>
  );
}

/** Cartão da plataforma: logo, tipo e, por plano, os canais com o jogo e os streamings inclusos. */
function PlatformCard({
  entry,
  mine,
  href,
  logoOf,
}: {
  entry: GsPlatformAvailability;
  mine: boolean;
  /** Link da opção publicada quando a plataforma é o próprio streaming do jogo. */
  href: string | null;
  logoOf: (o: LogoPair) => string | null;
}) {
  const { texts, locale } = useGalaxieWidget();
  // streaming do próprio jogo: o "assistir" também é `channel_selected` e, com navigation=app, não abre o link
  const { choose } = useChooseChannel();
  const t = texts.watchGroups;
  const { platform, plans } = entry;
  const addons = entry.addons ?? [];
  const credit = platform.logo_credit ?? null;
  const creditHref = safeLink(credit?.page_url);
  return (
    <div className="gs-platform" data-gs-platform={platform.kind} {...(mine ? { 'data-mine': '' } : {})}>
      <div className="gs-platform-head">
        <span title={credit?.text}>
          <Crest src={logoOf(platform)} name={platform.name} className="gs-logo" />
        </span>
        <div className="gs-watch-text">
          <strong className="gs-platform-name">{platform.name}</strong>
          <span className="gs-muted gs-small">{t.kind[platform.kind] ?? platform.kind}</span>
        </div>
        {mine ? (
          <span className="gs-badge" data-tone="primary">
            {t.yourOperator}
          </span>
        ) : null}
        {href ? (
          <a
            className="gs-link"
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={choose({ id: platform.broadcaster_id ?? platform.id, name: platform.name, url: href })}
          >
            {texts.watch}
          </a>
        ) : null}
      </div>
      {plans.length ? (
        plans.map((plan) => (
          <div key={plan.id} className="gs-plan">
            <div className="gs-plan-head">
              <span>{plan.name}</span>
              <span className="gs-pill" data-access={plan.access}>
                {plan.access === 'included' ? t.included : t.addon}
              </span>
            </div>
            {plan.via_channels.length ? <Chips items={plan.via_channels} logoOf={logoOf} /> : null}
            {plan.included_services.length ? (
              <>
                <span className="gs-muted gs-small">{t.includedServices}</span>
                <Chips items={plan.included_services} logoOf={logoOf} />
              </>
            ) : null}
          </div>
        ))
      ) : addons.length ? null : (
        <div className="gs-plan gs-muted gs-small">{t.notInYourOperator}</div>
      )}
      {addons.length ? (
        <div className="gs-plan">
          <span className="gs-muted gs-small">{t.addonsAvailable}</span>
          {addons.map((a) => (
            <span key={`${a.id}|${a.channel ?? ''}`} className="gs-small">
              {addonText(a, t, locale)}
            </span>
          ))}
        </div>
      ) : null}
      {credit?.attribution_required ? (
        // o crédito vem do fornecedor: sem http(s), fica só o texto (#2183)
        creditHref ? (
          <a className="gs-credit" href={creditHref} target="_blank" rel="noopener noreferrer">
            {credit.text}
          </a>
        ) : (
          <span className="gs-credit">{credit.text}</span>
        )
      ) : null}
    </div>
  );
}

// ─── lista por mídia (resposta sem `availability`) ───────────────────────────────────────────────

function AccessText({
  medium,
  access,
}: {
  medium: GsBroadcastMedium;
  access: GsWatchOption['access_model'];
}) {
  const { texts } = useGalaxieWidget();
  const label = texts.access[access];
  return <span className="gs-muted gs-small">{label || texts.media[medium]}</span>;
}

function OptionRow({ option, logo }: { option: GsWatchOption; logo: string | null }) {
  const { texts } = useGalaxieWidget();
  const name = option.channel && option.channel !== option.provider ? option.channel : option.provider;
  const { choose, appNavigates } = useChooseChannel();
  const onChoose = choose(
    { id: option.provider_id, name, url: safeLink(option.watch_url) },
    option.operator_channel ?? null,
  );
  return (
    <li className="gs-watch" data-gs-provider={option.provider}>
      <Crest src={logo} name={option.provider} className="gs-logo" />
      <div className="gs-watch-text">
        <span className="gs-truncate">
          {name}
          {option.region ? <span className="gs-muted"> · {option.region}</span> : null}
        </span>
        <AccessText medium={option.medium} access={option.access_model} />
      </div>
      {option.watch_url && /^https?:\/\//i.test(option.watch_url) ? (
        <a
          className="gs-link"
          href={option.watch_url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={onChoose}
        >
          {texts.watch}
        </a>
      ) : appNavigates ? (
        <button type="button" className="gs-link" onClick={onChoose}>
          {texts.watch}
        </button>
      ) : null}
    </li>
  );
}

function ToConfirmRow({ item, logo }: { item: GsWatchToConfirm; logo: string | null }) {
  return (
    <li className="gs-watch">
      <Crest src={logo} name={item.provider} className="gs-logo" />
      <div className="gs-watch-text">
        <span className="gs-truncate">{item.provider}</span>
        <AccessText medium={item.medium} access={item.access_model} />
      </div>
    </li>
  );
}
