import 'zod-openapi';
import * as z from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { Problem } from './common.js';

/**
 * IDs permanentes de transmissão (#2392, épico #2374). Cada jogo + país + detentor confirmado tem um ID
 * Galaxie (`gsb_` + 32 hex) que nunca muda nem é reaproveitado; o cliente grava o ID da grade dele uma
 * vez e daí em diante casa direto. Esquemas externos: a grade do próprio cliente (`tenant`), Gracenote
 * (`tms`), EIDR e SDX.
 */
export const BROADCAST_ID_SCHEMES = ['tenant', 'tms', 'eidr', 'sdx'] as const;
export type BroadcastIdScheme = (typeof BROADCAST_ID_SCHEMES)[number];

/** Prefixo público do ID permanente de transmissão. */
export const BROADCAST_ID_PREFIX = 'gsb_';
const BROADCAST_ID_RE = /^gsb_[0-9a-f]{32}$/;
const EXTERNAL_REF_RE = /^(tenant|tms|eidr|sdx):.{1,200}$/s;

/** UUID (match_channel.id) → ID público `gsb_…`. */
export const toBroadcastId = (uuid: string): string => BROADCAST_ID_PREFIX + uuid.replaceAll('-', '');

/** ID público `gsb_…` → UUID; null se não for um ID de transmissão. */
export function fromBroadcastId(id: string): string | null {
  const s = id.toLowerCase();
  if (!BROADCAST_ID_RE.test(s)) return null;
  const h = s.slice(4);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** `scheme:value` → par; null se não for uma referência externa. */
export function parseExternalRef(ref: string): { scheme: BroadcastIdScheme; value: string } | null {
  if (!EXTERNAL_REF_RE.test(ref)) return null;
  const i = ref.indexOf(':');
  const value = ref.slice(i + 1).trim();
  return value ? { scheme: ref.slice(0, i) as BroadcastIdScheme, value } : null;
}

export const BroadcastsQuery = z.object({
  event_id: z.uuid().meta({ description: 'Event ID.' }),
  country: z
    .string()
    .regex(/^[A-Za-z]{2}$/, 'use an ISO 3166-1 alpha-2 code (e.g. BR)')
    .transform((s) => s.toUpperCase())
    .meta({ description: 'Country (ISO 3166-1 alpha-2).', example: 'BR' }),
});
export type BroadcastsQuery = z.infer<typeof BroadcastsQuery>;

export const BroadcastParams = z.object({
  id: z
    .string()
    .min(5)
    .max(210)
    .refine((s) => !!fromBroadcastId(s) || !!parseExternalRef(s), {
      message: 'use gsb_… or scheme:value (tenant, tms, eidr, sdx)',
    })
    .meta({
      description:
        'Galaxie broadcast ID (`gsb_…`) or an external ID as `scheme:value` (e.g. `tenant:ABC123`). ' +
        'Percent-encode `/` in the value (EIDR: `eidr:10.5240%2F…`).',
      example: 'gsb_019b0e7c4d2a7f3e9a1b2c3d4e5f6a7b',
    }),
});

export const BroadcastExternalIdBody = z
  .object({
    scheme: z.enum(BROADCAST_ID_SCHEMES).meta({
      description: '`tenant` = the ID in your own schedule; `tms`, `eidr` or `sdx` = industry IDs.',
    }),
    value: z.string().trim().min(1).max(200).meta({ example: 'EP-2026-12-14-FLAxPAL' }),
  })
  .strict();
export type BroadcastExternalIdBody = z.infer<typeof BroadcastExternalIdBody>;

export const BroadcastExternalId = z
  .object({
    scheme: z.enum(BROADCAST_ID_SCHEMES),
    value: z.string(),
  })
  .meta({ id: 'BroadcastExternalId' });

export const Broadcast = z
  .object({
    id: z.string().meta({
      description:
        'Permanent broadcast ID. Never changes (kickoff moved, match postponed, channel renamed within the ' +
        'same broadcaster) and is never reused; a different broadcaster is a different broadcast.',
      example: 'gsb_019b0e7c4d2a7f3e9a1b2c3d4e5f6a7b',
    }),
    event_id: z.string(),
    country: z.string(),
    broadcaster_id: z.string().meta({ description: 'Broadcaster (same IDs as where to watch).' }),
    channel: z.string().nullable().meta({ description: 'Specific channel, when the source names it.' }),
    status: z.enum(['confirmed', 'retracted']).meta({
      description: '`retracted` = no longer confirmed; the ID keeps resolving.',
    }),
    confidence: z.number().min(0).max(1),
    first_confirmed_at: z.string(),
    confirmed_at: z.string(),
    post_match_confirmed: z.boolean().meta({ description: 'Also confirmed after the match.' }),
    external_ids: z.array(BroadcastExternalId).meta({
      description: 'Equivalent IDs: our curated industry IDs plus the ones your account recorded.',
    }),
  })
  .meta({ id: 'Broadcast' });
export type Broadcast = z.infer<typeof Broadcast>;

export const BroadcastList = z
  .object({
    event_id: z.string(),
    country: z.string(),
    data: z.array(Broadcast),
  })
  .meta({ id: 'BroadcastList' });
export type BroadcastList = z.infer<typeof BroadcastList>;

const json = (schema: z.ZodType) => ({ 'application/json': { schema } });
const problem = (description: string) => ({
  description,
  content: { 'application/problem+json': { schema: Problem } },
});
const common = {
  '400': problem('Invalid parameter (INVALID_PARAMS)'),
  '401': problem('Missing or invalid key (INVALID_KEY)'),
  '403': problem(
    '`where_to_watch` module or country not in your plan, or publishable key on a write ' +
      '(MODULE_NOT_IN_PLAN / MARKET_NOT_IN_PLAN / PUBLISHABLE_KEY_NOT_ALLOWED)',
  ),
  '429': problem('Account rate limit reached (RATE_LIMITED)'),
};

export const broadcastPaths: ZodOpenApiPathsObject = {
  '/v1/broadcasts': {
    get: {
      summary: 'Broadcasts of a match in a country, with permanent IDs',
      description:
        'One item per broadcaster confirmed for the match in the country, retracted ones included, each ' +
        'with its permanent `gsb_…` ID and the equivalent IDs (yours and industry ones). Requires the ' +
        '`where_to_watch` module and the country among your markets.',
      tags: ['Where to watch'],
      requestParams: { query: BroadcastsQuery },
      responses: { '200': { description: 'OK', content: json(BroadcastList) }, ...common },
    },
  },
  '/v1/broadcasts/{id}': {
    get: {
      summary: 'Resolve a broadcast by its permanent ID or by your own ID',
      description:
        'Accepts `gsb_…` or `scheme:value` (e.g. `tenant:ABC123`, the ID you recorded for your schedule). ' +
        'IDs recorded by another account are never visible; with the publishable key, only `gsb_…` and our ' +
        'curated industry IDs (never your own schedule IDs).',
      tags: ['Where to watch'],
      requestParams: { path: BroadcastParams },
      responses: {
        '200': { description: 'OK', content: json(Broadcast) },
        '404': problem('Unknown broadcast (NOT_FOUND)'),
        ...common,
      },
    },
  },
  '/v1/broadcasts/{id}/external-ids': {
    put: {
      summary: 'Record your ID (or an industry ID) for a broadcast',
      description:
        'One ID per scheme and broadcast for your account: recording again replaces it. The same ID ' +
        'cannot point to two broadcasts (409). Live secret key only: test keys get 403 LIVE_KEY_REQUIRED.',
      tags: ['Where to watch'],
      requestParams: { path: BroadcastParams },
      requestBody: { content: json(BroadcastExternalIdBody) },
      responses: {
        '200': { description: 'Recorded', content: json(Broadcast) },
        '404': problem('Unknown broadcast (NOT_FOUND)'),
        '409': problem('This ID already points to another broadcast (CONFLICT)'),
        ...common,
        '403': problem(
          '`where_to_watch` module or country not in your plan, publishable key, or test key ' +
            '(MODULE_NOT_IN_PLAN / MARKET_NOT_IN_PLAN / PUBLISHABLE_KEY_NOT_ALLOWED / LIVE_KEY_REQUIRED)',
        ),
      },
    },
  },
};
