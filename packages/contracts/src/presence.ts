import * as z from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { Problem } from './common.js';

/**
 * Presença ao vivo verificada (#906, docs/05 §9): o widget ou o app do cliente manda um sinal a cada `heartbeat_s`
 * enquanto o jogo está visível. O servidor grava pelo relógio dele; o do aparelho nunca vale.
 */

export const FanPresenceBody = z
  .strictObject({
    eventId: z.uuid().meta({ description: 'Match (API event ID).' }),
    visible: z.boolean().meta({
      description: 'The match tab or screen is visible (`document.visibilityState === "visible"`).',
    }),
    interacted: z.boolean().optional().meta({
      description: 'The fan tapped or clicked since the last signal (answers `interaction_due`).',
    }),
  })
  .meta({ id: 'FanPresenceBody' });
export type FanPresenceBody = z.infer<typeof FanPresenceBody>;

export const FanPresenceResponse = z
  .object({
    data: z.object({
      counted: z.boolean().meta({ description: 'The signal counted as attendance.' }),
      reason: z
        .enum(['hidden', 'interaction_needed', 'too_many_games'])
        .nullable()
        .meta({
          description:
            '`hidden`: tab hidden; `interaction_needed`: ask the fan for a tap; `too_many_games`: the ' +
            'Profile is already at the limit of simultaneous matches.',
        }),
      interaction_due: z
        .boolean()
        .meta({ description: 'Ask the fan for a tap and send `interacted: true`.' }),
      heartbeat_s: z.number().int().meta({ description: 'Interval until the next signal.' }),
      present: z.number().int().meta({ description: 'Your fans at the match right now.' }),
      server_time: z.string().meta({ description: 'Server clock (ISO 8601), the only one that counts.' }),
    }),
  })
  .meta({ id: 'FanPresenceResponse' });
export type FanPresenceResponse = z.infer<typeof FanPresenceResponse>;

export const PresenceEventParams = z.object({ eventId: z.uuid() });

export const EventPresence = z
  .object({ data: z.object({ event_id: z.uuid(), present: z.number().int() }) })
  .meta({ id: 'EventPresence' });
export type EventPresence = z.infer<typeof EventPresence>;

const problem = (description: string) => ({
  description,
  content: { 'application/problem+json': { schema: Problem } },
});
const json = (schema: z.ZodType) => ({ 'application/json': { schema } });
const TAG = 'Fan';
const fanAuth = [{ galaxieFanToken: [] }];

export const presencePaths: ZodOpenApiPathsObject = {
  '/v1/fans/me/presence': {
    post: {
      summary: 'Live attendance signal',
      description:
        'Send every `heartbeat_s` (30 s) while the match is on screen. Only counts with the tab visible; ' +
        'from time to time, ask for a tap (`interaction_due`). There is a limit of simultaneous matches ' +
        'per Profile. Opening after a play does not earn that play: attendance counts from the first ' +
        'signal onward, by the server clock.',
      tags: [TAG],
      security: fanAuth,
      requestBody: { content: json(FanPresenceBody) },
      responses: {
        '200': { description: 'Signal received (see `counted`)', content: json(FanPresenceResponse) },
        '400': problem('Invalid field (INVALID_PARAMS)'),
        '401': problem('Missing, invalid or expired token, or token of a deleted Profile (INVALID_KEY)'),
        '403': problem('Age band not allowed (FAN_AGE_RESTRICTED)'),
        '404': problem('Match not found (NOT_FOUND)'),
        '409': problem('Match not live (CONFLICT)'),
        '429': problem('Rate limit reached (RATE_LIMITED)'),
      },
    },
  },
  '/v1/events/{eventId}/presence': {
    get: {
      summary: 'Fans at the match right now',
      description: 'How many of your fans sent an attendance signal for the match in the last 90 seconds.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: PresenceEventParams },
      responses: {
        '200': { description: 'OK', content: json(EventPresence) },
        '401': problem('Missing, invalid or expired token, or token of a deleted Profile (INVALID_KEY)'),
        '403': problem('Age band not allowed (FAN_AGE_RESTRICTED)'),
        '429': problem('Rate limit reached (RATE_LIMITED)'),
      },
    },
  },
};
