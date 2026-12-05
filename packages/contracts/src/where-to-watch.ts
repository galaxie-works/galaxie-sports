import 'zod-openapi';
import * as z from 'zod';
import { ClientChannelRef } from './channel-list.js';
import { LocaleQuery, LogoCredit } from './common.js';

/** Meios de transmissão (docs/05 §4, enrich.broadcast_medium). */
export const BROADCAST_MEDIA = [
  'free_tv',
  'pay_tv',
  'streaming_svod',
  'streaming_free',
  'youtube',
  'official_app',
  'radio',
] as const;
export const ACCESS_MODELS = ['free', 'subscription', 'ppv', 'unknown'] as const;

export const WhereToWatchParams = z.object({ id: z.uuid().meta({ description: 'Event ID.' }) });

export const WhereToWatchQuery = LocaleQuery.extend({
  country: z
    .string()
    .regex(/^[A-Za-z]{2}$/, 'use o código ISO 3166-1 alpha-2 (ex.: BR)')
    .transform((s) => s.toUpperCase())
    .meta({ description: 'Country (ISO 3166-1 alpha-2).', example: 'BR' }),
  region: z.string().trim().min(1).max(40).optional().meta({
    description:
      'State/region (regional free-to-air TV). With a region: national options + those of the region.',
    example: 'SP',
  }),
});
export type WhereToWatchQuery = z.infer<typeof WhereToWatchQuery>;

export const WhereToWatchSource = z
  .object({ publisher: z.string(), url: z.string() })
  .meta({ id: 'WhereToWatchSource' });

const clientChannels = z
  .array(ClientChannelRef)
  .optional()
  .meta({
    description:
      'Channels from your list that carry this broadcaster (all regions included). Only present when you ' +
      'have a confirmed channel list (`/v1/channel-list`); [] = no channel from the list.',
  });

/** Canal da operadora do cliente que passa a opção (#702), da lista de canais confirmada. */
const operatorChannel = z
  .object({
    id: z.string().nullable().meta({ description: 'Channel ID in your operator (`tvg-id`).' }),
    number: z.string().nullable().meta({ description: 'Channel number in your lineup (`tvg-chno`).' }),
  })
  .nullable()
  .optional()
  .meta({
    id: 'OperatorChannel',
    description:
      'The channel of your list that carries this option (same feed), with its ID and number in your operator, ' +
      'so your app can tune in. Only present when you have a confirmed channel list; null = no channel of the ' +
      'list with an ID or number carries it.',
  });

export const WhereToWatchOption = z
  .object({
    id: z.uuid(),
    provider: z.string().meta({ example: 'Globo' }),
    provider_id: z.string().nullable().meta({ description: 'Canonical ID in the broadcaster dictionary.' }),
    channel: z.string().nullable(),
    medium: z.enum(BROADCAST_MEDIA),
    access_model: z.enum(ACCESS_MODELS),
    region: z.string().nullable().meta({ description: 'State/region; null = national.' }),
    watch_url: z.string().nullable(),
    confidence: z.number().min(0).max(1),
    status: z.literal('confirmed'),
    last_verified_at: z.string(),
    sources: z.array(WhereToWatchSource),
    logo: z
      .string()
      .nullable()
      .meta({
        description:
          "Broadcaster logo (`/v1/broadcasters` library), the channel's own logo when the official " +
          'collection has one; null = no logo with a known source.',
      }),
    logo_dark: z
      .string()
      .nullable()
      .meta({ description: 'Logo version for dark backgrounds (official collection); null = use `logo`.' }),
    client_channels: clientChannels,
    operator_channel: operatorChannel,
  })
  .meta({ id: 'WhereToWatchOption' });
export type WhereToWatchOption = z.infer<typeof WhereToWatchOption>;

/** Detentor de direitos ainda sem o jogo confirmado ("canal a confirmar"). */
export const WhereToWatchToConfirm = z
  .object({
    provider: z.string(),
    provider_id: z.string().nullable(),
    medium: z.enum(BROADCAST_MEDIA),
    access_model: z.enum(ACCESS_MODELS),
    logo: z.string().nullable(),
    logo_dark: z.string().nullable(),
    sources: z.array(WhereToWatchSource),
    client_channels: clientChannels,
    operator_channel: operatorChannel,
  })
  .meta({ id: 'WhereToWatchToConfirm' });
export type WhereToWatchToConfirm = z.infer<typeof WhereToWatchToConfirm>;

// ─── grade das operadoras e streamings (onde o canal está) ────────────────────────────────────────

/** Tipos de plataforma da grade (enrich.platform.kind). */
export const PLATFORM_KINDS = ['pay_tv_operator', 'vmvpd', 'telco_bundle', 'streaming'] as const;
export type PlatformKind = (typeof PLATFORM_KINDS)[number];
/** Como o canal ou o streaming entra no plano: já incluso ou como adicional pago. */
export const PLAN_ACCESS = ['included', 'addon'] as const;
export type PlanAccess = (typeof PLAN_ACCESS)[number];

/** Canal ou streaming da biblioteca de emissoras, com o logo (claro e escuro). */
export const AvailabilityLogo = z
  .object({
    id: z.string().meta({ description: 'ID in the broadcaster library (`/v1/broadcasters`).' }),
    name: z.string(),
    logo: z.string().nullable(),
    logo_dark: z
      .string()
      .nullable()
      .meta({ description: 'Version for dark backgrounds; null = use `logo`.' }),
  })
  .meta({ id: 'AvailabilityLogo' });
export type AvailabilityLogo = z.infer<typeof AvailabilityLogo>;

/** Resumo do onde assistir de um jogo na lista de eventos (`/v1/events?include=broadcasts`, #676). */
export const EventBroadcasts = z
  .object({
    country: z.string().meta({ description: 'Market (ISO2) the channels refer to.', example: 'BR' }),
    status: z.enum(['confirmed', 'to_confirm', 'unknown']).meta({
      description:
        '`confirmed`: channels confirmed for this match. `to_confirm`: rights holders without the match ' +
        'confirmed yet. `unknown`: nothing recorded for the match in this market.',
    }),
    channels: z.array(AvailabilityLogo.extend({ medium: z.enum(BROADCAST_MEDIA) })).meta({
      description:
        'Channels, one per broadcaster/channel: the national ones, or the regional ones when the match ' +
        'has only regional options. Regions, sources and platforms are in ' +
        '`GET /v1/events/{id}/where-to-watch`.',
    }),
  })
  .meta({ id: 'EventBroadcasts' });
export type EventBroadcasts = z.infer<typeof EventBroadcasts>;

/** Canal ou streaming dentro de um plano, com o tipo de acesso. */
export const LineupItem = AvailabilityLogo.extend({ access: z.enum(PLAN_ACCESS) }).meta({ id: 'LineupItem' });
export type LineupItem = z.infer<typeof LineupItem>;

export const Platform = z
  .object({
    id: z.string(),
    slug: z.string(),
    name: z.string(),
    kind: z.enum(PLATFORM_KINDS).meta({
      description:
        'pay_tv_operator = pay TV operator · vmvpd = internet pay TV · telco_bundle = telecom/internet ' +
        'bundle with TV · streaming.',
    }),
    country: z.string(),
    broadcaster_id: z.string().nullable().meta({
      description:
        "The platform's own entry in the broadcaster library (e.g. the streaming service in the options).",
    }),
    logo: z
      .string()
      .nullable()
      .meta({
        description:
          'Platform logo: the one from the broadcaster library with the same official website, or the ' +
          'Wikimedia Commons logo linked through Wikidata and checked against the official website; null ' +
          '= no logo with a verifiable source.',
      }),
    logo_dark: z.string().nullable(),
    logo_credit: LogoCredit.nullable().meta({
      description:
        'Logo credit when the logo comes from Wikimedia Commons; null for the official collection.',
    }),
  })
  .meta({ id: 'Platform', description: 'Pay TV operator or streaming service (channel lineup and offers).' });
export type Platform = z.infer<typeof Platform>;

export const AvailabilityPlan = z
  .object({
    id: z.string(),
    name: z.string(),
    access: z.enum(PLAN_ACCESS).meta({
      description: '`included` = the match is in the plan at no extra cost; `addon` = only with an add-on.',
    }),
    via_channels: z.array(LineupItem).meta({ description: 'Channels in the plan that carry the match.' }),
    included_services: z
      .array(AvailabilityLogo)
      .meta({ description: 'Streaming services included in the plan.' }),
  })
  .meta({ id: 'AvailabilityPlan' });
export type AvailabilityPlan = z.infer<typeof AvailabilityPlan>;

/** Oferta de um complemento: o mensal e o com fidelidade são duas. */
export const PlatformAddonOffer = z
  .object({
    name: z.string().meta({ description: 'Name as the platform sells it (e.g. "Premiere Fidelidade").' }),
    price: z.number().nullable().meta({ description: 'Monthly price; null = no verified price.' }),
    currency: z.string().nullable().meta({ description: 'ISO 4217.' }),
    commitment_months: z
      .number()
      .int()
      .nullable()
      .meta({ description: 'Contract term in months; null = monthly.' }),
  })
  .meta({ id: 'PlatformAddonOffer' });
export type PlatformAddonOffer = z.infer<typeof PlatformAddonOffer>;

/**
 * Complemento da plataforma: serviço ou canal que qualquer plano contrata à parte. Para quem tem um plano
 * sem o serviço: "disponível como complemento: Premiere a partir de R$ 49,90".
 */
export const PlatformAddon = AvailabilityLogo.extend({
  kind: z
    .enum(['service', 'channel'])
    .meta({ description: 'service = streaming service or bundle · channel = standalone channel.' }),
  channel: z
    .string()
    .nullable()
    .meta({ description: 'The broadcaster\'s numbered channel (e.g. "ESPN 6"), when it is a channel.' }),
  price_from: z.number().nullable().meta({ description: 'Lowest monthly price among the offers ("from").' }),
  currency: z.string().nullable(),
  offers: z.array(PlatformAddonOffer),
}).meta({ id: 'PlatformAddon' });
export type PlatformAddon = z.infer<typeof PlatformAddon>;

export const PlatformAvailability = z
  .object({
    platform: Platform,
    plans: z.array(AvailabilityPlan),
    addons: z
      .array(PlatformAddon)
      .optional()
      .meta({
        description:
          "Platform add-ons with the match's channel or streaming service, purchased separately with any " +
          'plan.',
      }),
  })
  .meta({ id: 'PlatformAvailability' });
export type PlatformAvailability = z.infer<typeof PlatformAvailability>;

/** Momento do jogo para o onde assistir (status do evento). */
export const MATCH_PHASES = ['pre', 'live', 'post'] as const;
export const MATCH_CHANNEL_STATES = ['confirmed', 'to_confirm', 'not_confirmed'] as const;
export const CONFIRMED_CHANNEL_SOURCE_KINDS = ['official', 'press', 'editorial', 'rights'] as const;

export const ConfirmedChannelSource = z
  .object({
    publisher: z.string().meta({ example: 'ge.globo.com' }),
    url: z.string(),
    excerpt: z.string().meta({
      description:
        'Short excerpt from the source with both teams and the channel (a paraphrase, never the article).',
    }),
    kind: z.enum(CONFIRMED_CHANNEL_SOURCE_KINDS).meta({
      description:
        'official = organizer or the broadcaster itself (and its group) · press = sports press · ' +
        'editorial = correction by our team · rights = the rights table guarantees the match (exclusive ' +
        'rights holder).',
    }),
  })
  .meta({ id: 'ConfirmedChannelSource' });
export type ConfirmedChannelSource = z.infer<typeof ConfirmedChannelSource>;

/** Canal confirmado do jogo, com a fonte e a data. */
export const ConfirmedChannel = AvailabilityLogo.extend({
  channel: z
    .string()
    .nullable()
    .meta({ description: 'Specific channel of the broadcaster (e.g. "SporTV 2").' }),
  medium: z.enum(BROADCAST_MEDIA),
  confirmed_at: z.string().meta({ description: "When this match's channel was first confirmed." }),
  post_match: z
    .boolean()
    .meta({ description: 'Also confirmed after the match (who actually broadcast it).' }),
  source: ConfirmedChannelSource.nullable(),
}).meta({ id: 'ConfirmedChannel' });
export type ConfirmedChannel = z.infer<typeof ConfirmedChannel>;

/**
 * Canal do jogo por momento (antes, ao vivo, encerrado). `headline` já vem no idioma pedido:
 * "Passa em Globo e Premiere" · "Ao vivo em Premiere" · "Transmitido por Premiere" ·
 * "Canal deste jogo a confirmar" · "Não confirmamos o canal deste jogo" (encerrado sem canal).
 */
export const MatchChannel = z
  .object({
    phase: z.enum(MATCH_PHASES).meta({
      description: 'pre = before the match (including postponed) · live = in progress · post = finished.',
    }),
    state: z.enum(MATCH_CHANNEL_STATES).meta({
      description:
        'confirmed = there is a confirmed channel for THIS match · to_confirm = before/live without a ' +
        'confirmed channel · not_confirmed = finished match whose channel was never confirmed.',
    }),
    headline: z.string().meta({ example: 'Transmitido por Premiere' }),
    hint: z
      .string()
      .nullable()
      .meta({
        description:
          'Title supplement. Only before the match and without a channel ("The match channel will be ' +
          'announced closer to kickoff"); null otherwise.',
      }),
    channels: z.array(ConfirmedChannel),
  })
  .meta({ id: 'MatchChannel', description: 'Confirmed match channel, with the source, by match phase.' });
export type MatchChannel = z.infer<typeof MatchChannel>;

export const WhereToWatchAvailability = z
  .object({
    free_tv: z.array(AvailabilityLogo).meta({ description: 'Free-to-air channels showing the match.' }),
    pay_tv_channels: z.array(AvailabilityLogo).meta({ description: 'Pay TV channels with the rights.' }),
    platforms: z.array(PlatformAvailability).meta({
      description:
        'Operators and streaming services that carry the match ("also available on"), with the plan or ' +
        'plans. Accounts with their own operator and `show_other_operators = false`: only your own ' +
        'operator and the streaming services.',
    }),
    your_operator: PlatformAvailability.nullable().meta({
      description:
        'Your own operator, with the plans that include the match (`plans: []` = not in its lineup); ' +
        'null when you have no operator.',
    }),
    channel_status: z.enum(['confirmed', 'to_confirm']).meta({
      description:
        '`to_confirm` = the match channel has not been confirmed yet ("channel to be confirmed"): ' +
        'free-to-air TV, pay TV channels and platforms are those of the rights holders in the country ' +
        '(the same as `to_confirm`), not the match channel. `confirmed` otherwise.',
    }),
    match_channel: MatchChannel,
  })
  .meta({
    id: 'WhereToWatchAvailability',
    description: 'Where to watch grouped by free-to-air TV, pay TV channels and platforms.',
  });
export type WhereToWatchAvailability = z.infer<typeof WhereToWatchAvailability>;

export const WhereToWatch = z
  .object({
    event_id: z.uuid(),
    country: z.string(),
    status: z.enum(['resolved', 'unknown']),
    message: z.string().nullable().meta({ description: 'Localized message when status = unknown.' }),
    options: z.array(WhereToWatchOption),
    to_confirm: z.array(WhereToWatchToConfirm).meta({
      description:
        'Rights holders without the match confirmed ("channel to be confirmed"). Only filled when ' +
        '`options` is empty.',
    }),
    availability: WhereToWatchAvailability,
    updated_at: z.string().nullable(),
  })
  .meta({ id: 'WhereToWatch', description: 'Where to watch an event in a country.' });
export type WhereToWatch = z.infer<typeof WhereToWatch>;

// ─── biblioteca de emissoras ─────────────────────────────────────────────────────────────────────

export const BROADCASTER_KINDS = ['free_tv', 'pay_tv', 'streaming', 'radio'] as const;

export const BroadcasterLogo = z
  .object({
    url: z
      .string()
      .meta({ description: 'Logo served from our storage (or the original, if not mirrored yet).' }),
    dark_url: z
      .string()
      .nullable()
      .meta({ description: 'Version for dark backgrounds (official collection); null = use `url`.' }),
    source_url: z.string().meta({
      description: 'Origin of the file (URL, or `acervo-oficial://<node>` for the official logo collection).',
    }),
    source_page: z.string().nullable(),
    license: z.string().nullable().meta({ description: 'License/usage note provided by the origin.' }),
  })
  .meta({ id: 'BroadcasterLogo' });

export const BroadcasterChannelLogo = z
  .object({
    channel: z.string().meta({ example: 'ESPN 2' }),
    url: z.string(),
    dark_url: z.string().nullable(),
  })
  .meta({
    id: 'BroadcasterChannelLogo',
    description: "Logo of one of the broadcaster's channels (official collection).",
  });

export const BroadcasterMarket = z
  .object({
    country: z.string(),
    name: z.string(),
    medium: z.enum(BROADCAST_MEDIA),
    access_model: z.enum(ACCESS_MODELS),
    channels: z.array(z.string()),
  })
  .meta({ id: 'BroadcasterMarket' });

export const Broadcaster = z
  .object({
    id: z.string().meta({ example: 'espn' }),
    name: z.string(),
    aliases: z.array(z.string()),
    kind: z.enum(BROADCASTER_KINDS).meta({
      description: 'free_tv = free-to-air TV · pay_tv = pay TV (cable/satellite/IPTV) · streaming · radio.',
    }),
    countries: z.array(z.string()),
    channels: z.array(z.string()),
    website: z.string().nullable(),
    logo: BroadcasterLogo.nullable(),
    channel_logos: z.array(BroadcasterChannelLogo),
    markets: z.array(BroadcasterMarket),
  })
  .meta({ id: 'Broadcaster', description: 'Broadcaster or platform from the where-to-watch library.' });
export type Broadcaster = z.infer<typeof Broadcaster>;

export const BroadcastersQuery = LocaleQuery.extend({
  country: z
    .string()
    .regex(/^[A-Za-z]{2}$/, 'use o código ISO 3166-1 alpha-2 (ex.: BR)')
    .transform((s) => s.toUpperCase())
    .optional()
    .meta({ description: 'Only broadcasters present in the country.', example: 'BR' }),
});
export type BroadcastersQuery = z.infer<typeof BroadcastersQuery>;

export const BroadcasterParams = z.object({
  id: z
    .string()
    .regex(/^[a-z0-9_]+$/)
    .meta({ description: 'Broadcaster ID.', example: 'espn' }),
});

// ─── grade: rotas /v1/platforms ─────────────────────────────────────────────────────────────────

export const PlatformsQuery = BroadcastersQuery;
export type PlatformsQuery = z.infer<typeof PlatformsQuery>;

export const PlatformParams = z.object({
  id: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,64}$/)
    .meta({ description: 'Platform ID.' }),
});

export const LineupPlan = z
  .object({
    id: z.string(),
    name: z.string(),
    channels: z.array(LineupItem),
    services: z
      .array(LineupItem)
      .meta({ description: 'Streaming services in the plan (included or add-ons).' }),
  })
  .meta({ id: 'LineupPlan' });

export const PlatformLineup = z
  .object({
    platform: Platform,
    plans: z.array(LineupPlan),
    addons: z.array(PlatformAddon).optional().meta({ description: 'Add-on catalog (purchased separately).' }),
  })
  .meta({ id: 'PlatformLineup', description: 'Channel and streaming lineup of each plan on the platform.' });
export type PlatformLineup = z.infer<typeof PlatformLineup>;
