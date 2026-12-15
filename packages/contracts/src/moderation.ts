import * as z from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { Problem } from './common.js';

/**
 * Denúncia, bloqueio, punição e apelação do torcedor (#953, docs/05 §9). Tudo com o token `gft_` do torcedor; a
 * fila de moderação em si (denúncias, filtro, Cosmos e apelações) fica no painel do cliente.
 */

export const MODERATION_REPORT_TARGETS = [
  'message',
  'comment',
  'post',
  'profile',
  'community_name',
  'league_name',
  'behavior',
] as const;
export const MODERATION_REPORT_REASONS = [
  'hate',
  'harassment',
  'threat',
  'sexual',
  'spam',
  'betting',
  'personal_data',
  'other',
  'underage',
] as const;
export const MODERATION_MODULES = ['chat', 'communities', 'gamification', 'shopping', 'profile'] as const;

const Ref = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[\w.:@|-]+$/, 'use only letters, digits and . _ : @ | -');

/** Corpo de `POST /v1/moderation/reports`. */
export const ModerationReportBody = z
  .strictObject({
    targetType: z.enum(MODERATION_REPORT_TARGETS),
    targetId: Ref.meta({ description: 'ID of the content in the module (message, post) or of the Profile.' }),
    targetProfileId: z.uuid().optional().meta({
      description:
        'Profile that authored the content, when known. For a chat message or a Community post or comment, the author, room and Community come from the content itself.',
    }),
    module: z.enum(MODERATION_MODULES),
    room: Ref.optional().meta({ description: 'Match room, if any.' }),
    community: Ref.optional().meta({ description: 'Community, if any.' }),
    reason: z.enum(MODERATION_REPORT_REASONS),
    note: z.string().trim().max(500).optional(),
  })
  .meta({ id: 'ModerationReportBody' });
export type ModerationReportBody = z.infer<typeof ModerationReportBody>;

export const ModerationReportResponse = z
  .object({
    data: z.object({
      case_id: z.uuid(),
      hidden: z.boolean().meta({ description: 'The content was hidden pending review.' }),
      duplicate: z.boolean().meta({ description: 'This fan had already reported the same content.' }),
    }),
  })
  .meta({ id: 'ModerationReportResponse' });
export type ModerationReportResponse = z.infer<typeof ModerationReportResponse>;

export const FanBlocks = z
  .object({
    data: z.array(
      z.object({ profile_id: z.uuid(), created_at: z.string().meta({ description: 'ISO 8601.' }) }),
    ),
  })
  .meta({ id: 'FanBlocks' });
export type FanBlocks = z.infer<typeof FanBlocks>;

export const FanBlockParams = z.object({ profileId: z.uuid() });

export const FanSanctions = z
  .object({
    data: z.array(
      z.object({
        id: z.uuid(),
        level: z.enum(['warning', 'mute', 'suspension', 'expulsion', 'ban']),
        scope: z.enum(['place', 'community', 'tenant']),
        scope_id: z.string().nullable(),
        reason: z.string(),
        starts_at: z.string(),
        ends_at: z.string().nullable(),
        revoked_at: z.string().nullable(),
        active: z.boolean(),
        appeals: z.array(
          z.object({
            id: z.uuid(),
            stage: z.number().int(),
            status: z.enum(['pending', 'upheld', 'overturned']),
            due_at: z.string(),
          }),
        ),
      }),
    ),
  })
  .meta({ id: 'FanSanctions' });
export type FanSanctions = z.infer<typeof FanSanctions>;

export const FanSanctionParams = z.object({ sanctionId: z.uuid() });

export const FanAppealBody = z
  .strictObject({ statement: z.string().trim().min(1).max(1000).optional() })
  .meta({ id: 'FanAppealBody' });
export type FanAppealBody = z.infer<typeof FanAppealBody>;

export const FanAppealResponse = z
  .object({
    data: z.object({
      appeal_id: z.uuid(),
      stage: z.number().int(),
      route: z.enum(['team', 'galaxie']).meta({
        description: '`team`: your moderation team; `galaxie`: second appeal, in the Galaxie queue.',
      }),
      due_at: z.string(),
    }),
  })
  .meta({ id: 'FanAppealResponse' });
export type FanAppealResponse = z.infer<typeof FanAppealResponse>;

const problem = (description: string) => ({
  description,
  content: { 'application/problem+json': { schema: Problem } },
});
const json = (schema: z.ZodType) => ({ 'application/json': { schema } });
const TAG = 'Fan';
const fanAuth = [{ galaxieFanToken: [] }];
const common = {
  '401': problem('Missing, invalid or expired token, or token of a deleted Profile (INVALID_KEY)'),
  '403': problem('Age band not allowed (FAN_AGE_RESTRICTED)'),
  '429': problem('Rate limit reached (RATE_LIMITED)'),
};

/** Paths da moderação do torcedor para o documento OpenAPI. */
export const moderationPaths: ZodOpenApiPathsObject = {
  '/v1/moderation/reports': {
    post: {
      summary: 'Report content or a Profile',
      description:
        'The fan reports a message, comment, post, Profile, Community or League name, or behavior. ' +
        'Reporting the same content again does not count twice (`duplicate`). With reports from ' +
        'different fans, the content is hidden pending review. More than 20 reports per hour: 429. ' +
        'A chat message, post or comment must exist and be visible to the fan (a Community post or comment: ' +
        'only its members), or the report gets 404. A message is reported in `chat`, a post or comment in ' +
        '`communities` (another `module`: 400).',
      tags: [TAG],
      security: fanAuth,
      requestBody: { content: json(ModerationReportBody) },
      responses: {
        '201': { description: 'Report queued', content: json(ModerationReportResponse) },
        '400': problem('Invalid field (INVALID_PARAMS)'),
        '404': problem('Reported Profile, message, post or comment not found (NOT_FOUND)'),
        '409': problem("Report of the fan's own content (CONFLICT)"),
        '503': problem('Country policy not configured for your account (DEGRADED)'),
        ...common,
      },
    },
  },
  '/v1/fans/me/blocks': {
    get: {
      summary: 'Profiles the fan has blocked',
      tags: [TAG],
      security: fanAuth,
      responses: { '200': { description: 'OK', content: json(FanBlocks) }, ...common },
    },
  },
  '/v1/fans/me/blocks/{profileId}': {
    put: {
      summary: 'Block a Profile',
      description: 'Blocking works both ways: neither sees the other. Repeating returns 204 again.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: FanBlockParams },
      responses: {
        '204': { description: 'Blocked' },
        '404': problem('Profile not found (NOT_FOUND)'),
        '409': problem('Blocking your own Profile (CONFLICT)'),
        ...common,
      },
    },
    delete: {
      summary: 'Unblock a Profile',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: FanBlockParams },
      responses: { '204': { description: 'Unblocked (or was not blocked)' }, ...common },
    },
  },
  '/v1/fans/me/sanctions': {
    get: {
      summary: 'Fan sanctions',
      description: 'Warnings, mutes, suspensions, removals and bans on the Profile, with their appeals.',
      tags: [TAG],
      security: fanAuth,
      responses: { '200': { description: 'OK', content: json(FanSanctions) }, ...common },
    },
  },
  '/v1/fans/me/sanctions/{sanctionId}/appeals': {
    post: {
      summary: 'Appeal a sanction',
      description:
        'One appeal per sanction, judged by someone other than who applied it. If the decision came from ' +
        'Cosmos, a second appeal is allowed, judged by a person (or by Galaxie, if you have no one to ' +
        'judge it).',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: FanSanctionParams },
      requestBody: { content: json(FanAppealBody) },
      responses: {
        '201': { description: 'Appeal queued', content: json(FanAppealResponse) },
        '400': problem('Invalid field (INVALID_PARAMS)'),
        '404': problem('Sanction not found (NOT_FOUND)'),
        '409': problem(
          'Already appealed, appeal pending, sanction revoked, or no second appeal available (CONFLICT)',
        ),
        '503': problem('Country policy not configured for your account (DEGRADED)'),
        ...common,
      },
    },
  },
};
