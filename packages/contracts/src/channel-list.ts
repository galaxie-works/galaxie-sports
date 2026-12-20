import 'zod-openapi';
import * as z from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { Problem } from './common.js';

/**
 * Lista de canais do cliente casada com os direitos de transmissão (docs/05 §4.2, docs/07 §2.2.3). Nomes
 * de canais e, quando o cliente manda, o id e o número do canal na operadora (#702); nunca a programação
 * do EPG (licenciada ao cliente pelo fornecedor dele).
 */

export const CHANNEL_MATCH_KINDS = ['exact', 'generic_feed', 'name_mismatch', 'not_in_list'] as const;
export const CHANNEL_LINK_KINDS = ['exact', 'generic_feed', 'name_mismatch'] as const;

const MATCH_DESCRIPTION =
  '`exact` = the channel is the broadcaster in the country (any region: geolocation is up to the ' +
  "operator) · `generic_feed` = pan-regional or another country's feed, with no feed for the country in " +
  'the list · `name_mismatch` = same brand with a different suffix (check it) · `not_in_list`.';

const operatorChannelId = z
  .string()
  .nullable()
  .optional()
  .meta({
    example: 'globo.sp',
    description:
      'Channel ID in your operator (the `tvg-id` of the M3U or the `id` column of the CSV), so your app can ' +
      'tune in; null when your list does not have it (absent in responses cached before this field).',
  });
const operatorChannelNumber = z
  .string()
  .nullable()
  .optional()
  .meta({
    example: '505',
    description:
      'Channel number in your lineup (the `tvg-chno` of the M3U or the `number` column of the CSV); null ' +
      'when your list does not have it.',
  });

/** Canal da lista do cliente que leva a emissora (no onde assistir, em `client_channels`). */
export const ClientChannelRef = z
  .object({
    index: z
      .number()
      .int()
      .min(0)
      .meta({ description: 'Position of the channel in the uploaded list (starting at 0).' }),
    name: z.string().meta({ example: 'BR: |SP| GLOBO HD', description: 'Name as it appears in your list.' }),
    match: z.enum(CHANNEL_LINK_KINDS).meta({ description: MATCH_DESCRIPTION }),
    operator_channel_id: operatorChannelId,
    operator_channel_number: operatorChannelNumber,
  })
  .meta({ id: 'ClientChannelRef' });
export type ClientChannelRef = z.infer<typeof ClientChannelRef>;

export const ChannelListBody = z
  .object({
    content: z
      .string()
      .min(1)
      .max(2 * 1024 * 1024)
      .meta({
        description:
          'M3U file, CSV with a header row or channel names, one per line. Read: the name, the group and ' +
          'the channel ID and number in your operator (M3U `tvg-id`/`tvg-chno`; CSV columns `name`, `id`, ' +
          '`number`, `group`). Stream URLs, logos and EPG programmes are discarded.',
      }),
    format: z
      .enum(['m3u', 'csv', 'text'])
      .optional()
      .meta({
        description:
          'Default: detected from the content (`#EXTM3U`/`#EXTINF` = m3u; a first row with a `name` column ' +
          'and an `id`, `number` or `group` column = csv).',
      }),
    default_country: z
      .string()
      .regex(/^[A-Za-z]{2}$/)
      .transform((s) => s.toUpperCase())
      .nullable()
      .optional()
      .meta({ description: 'Country for channels with no country in their name or group (ISO2). Optional.' }),
  })
  .meta({ id: 'ChannelListBody' });
export type ChannelListBody = z.infer<typeof ChannelListBody>;

export const ChannelListChannel = z
  .object({
    index: z.number().int(),
    name: z.string(),
    group: z.string().nullable(),
    operator_channel_id: operatorChannelId,
    operator_channel_number: operatorChannelNumber,
  })
  .meta({ id: 'ChannelListChannel' });

export const ChannelListMatch = z
  .object({
    country: z.string(),
    provider_id: z.string().meta({ description: 'ID in the broadcaster library (`/v1/broadcasters`).' }),
    provider: z.string(),
    access: z.enum(['linear', 'streaming']),
    match: z.enum(CHANNEL_MATCH_KINDS).meta({ description: MATCH_DESCRIPTION }),
    channels: z.array(
      z.object({
        index: z.number().int(),
        name: z.string(),
        operator_channel_id: operatorChannelId,
        operator_channel_number: operatorChannelNumber,
      }),
    ),
    origin: z.enum(['code', 'ai', 'client']).meta({
      description:
        '`code` = broadcaster dictionary · `ai` = leftovers, checked by the validator · `client` = ' +
        'correction made in the portal.',
    }),
    note: z
      .string()
      .nullable()
      .meta({ description: 'Audit note in English (mismatch, validator, correction).' }),
    note_code: z
      .enum([
        'client_fixed',
        'client_no_channel',
        'suffix_mismatch',
        'validator_rejected',
        'ai_name_mismatch',
        'ai_note',
      ])
      .nullable()
      .meta({
        description:
          'Code of the note, to translate it on your side. `ai_note` is free text from the AI; null when there is no note.',
      }),
  })
  .meta({
    id: 'ChannelListMatch',
    description: 'A broadcaster in a country (rights holder) and the channels from your list.',
  });
export type ChannelListMatch = z.infer<typeof ChannelListMatch>;

export const ChannelList = z
  .object({
    status: z.enum(['review', 'confirmed']).meta({
      description: '`review` = proposed match awaiting confirmation · `confirmed` = what the API serves.',
    }),
    ai_status: z.enum(['not_needed', 'pending', 'done', 'failed']).meta({
      description: 'AI only checks the leftovers of the code-based matching; `pending` = not checked yet.',
    }),
    // um CSV aparece como `text` (o enum da resposta não cresce: o contrato /v1 é só aditivo)
    source: z.enum(['m3u', 'text']).meta({ description: '`m3u` or `text` (pasted names or CSV).' }),
    default_country: z.string().nullable(),
    markets: z.array(z.string()).meta({ description: 'Rights countries considered.' }),
    processed_at: z.string(),
    confirmed_at: z.string().nullable(),
    channels: z.array(ChannelListChannel),
    matches: z.array(ChannelListMatch).meta({ description: 'Current (proposed) match.' }),
    confirmed_matches: z
      .array(ChannelListMatch)
      .nullable()
      .meta({ description: 'The match served in `client_channels` (from the last confirmation).' }),
  })
  .meta({ id: 'ChannelList' });
export type ChannelList = z.infer<typeof ChannelList>;

export const ChannelListUpload = ChannelList.extend({
  duplicates: z.number().int().min(0).meta({ description: 'Duplicate names discarded on upload.' }),
  truncated: z.number().int().min(0).meta({
    description:
      'Channels over the 5,000 limit (not counting duplicates) that were left out; 0 = the whole list.',
  }),
}).meta({ id: 'ChannelListUpload' });
export type ChannelListUpload = z.infer<typeof ChannelListUpload>;

const json = (schema: z.ZodType) => ({ 'application/json': { schema } });
const problem = (description: string) => ({
  description,
  content: { 'application/problem+json': { schema: Problem } },
});
const common = {
  '401': problem('Missing or invalid key (INVALID_KEY)'),
  '403': problem(
    '`where_to_watch` module not in your plan, or publishable key (MODULE_NOT_IN_PLAN / ' +
      'PUBLISHABLE_KEY_NOT_ALLOWED)',
  ),
  '429': problem('Account rate limit reached (RATE_LIMITED)'),
};
/** Escritas: a lista vale para os widgets no ar, então a chave de teste também fica de fora (#2015). */
const writeErrors = {
  ...common,
  '403': problem(
    '`where_to_watch` module not in your plan, publishable key, or test key (MODULE_NOT_IN_PLAN / ' +
      'PUBLISHABLE_KEY_NOT_ALLOWED / LIVE_KEY_REQUIRED)',
  ),
};

export const channelListPaths: ZodOpenApiPathsObject = {
  '/v1/channel-list': {
    get: {
      summary: 'Your channel list and its match against broadcast rights',
      description:
        'The uploaded list (names only), the proposed match (`matches`) and the confirmed one ' +
        '(`confirmed_matches`, what goes into `client_channels` in where to watch). Requires the ' +
        '`where_to_watch` module.',
      tags: ['Where to watch'],
      responses: {
        '200': { description: 'OK', content: json(ChannelList) },
        '404': problem('No channel list for your account (NOT_FOUND)'),
        ...common,
      },
    },
    put: {
      summary: 'Upload (or replace) the channel list',
      description:
        "M3U or pasted names. Never send EPG: only each channel's name is read. Code-based matching " +
        'happens immediately (`status: review`); leftovers go to AI review (`ai_status: pending`). ' +
        'Corrections made in the portal keep applying to channels with the same name. Up to 5,000 ' +
        'channels: duplicates and channels over the limit are left out and counted in `duplicates` and ' +
        '`truncated`. Live secret key only: the list applies to your live widgets.',
      tags: ['Where to watch'],
      requestBody: { content: json(ChannelListBody) },
      responses: {
        '200': { description: 'List saved', content: json(ChannelListUpload) },
        '400': problem('Empty list, no names, or over the limit (INVALID_PARAMS)'),
        ...writeErrors,
      },
    },
  },
  '/v1/channel-list/reprocess': {
    post: {
      summary: 'Reprocess the list with the current broadcaster dictionary',
      description:
        'Redoes the code-based matching (the dictionary and markets may have changed) and queues the ' +
        'leftovers for AI review again. Your corrections are kept; the confirmed version stays served ' +
        'until the next confirmation. Live secret key only.',
      tags: ['Where to watch'],
      responses: {
        '200': { description: 'Reprocessed', content: json(ChannelList) },
        '404': problem('No channel list for your account (NOT_FOUND)'),
        ...writeErrors,
      },
    },
  },
  '/v1/channel-list/confirm': {
    post: {
      summary: 'Confirm the proposed match',
      description:
        'The current match starts being served in `client_channels` in where to watch. Live secret key only.',
      tags: ['Where to watch'],
      responses: {
        '200': { description: 'Confirmed', content: json(ChannelList) },
        '404': problem('No channel list for your account (NOT_FOUND)'),
        ...writeErrors,
      },
    },
  },
};
