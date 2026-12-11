import * as z from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { Problem } from './common.js';
import { CommunityParams } from './communities.js';

/**
 * Enquetes (#947): motor único da Comunidade e da Sala do Jogo. O servidor do cliente cria e fecha (chave secreta);
 * o torcedor vota com o token `gft_` (13 a 17 também vota). Um voto por torcedor, resultado ao vivo. O craque do
 * jogo monta as opções com a escalação.
 */

export const COMMUNITY_POLL_KIND_VALUES = ['free', 'man_of_match'] as const;
export const COMMUNITY_POLL_SCOPE_VALUES = ['community', 'room'] as const;
export const COMMUNITY_VOTE_REFUSALS = [
  'closed',
  'already_voted',
  'not_member',
  'bad_option',
  'sanctioned',
] as const;

export const PollParams = z.object({ pollId: z.uuid().meta({ description: 'Poll ID.' }) });
export type PollParams = z.infer<typeof PollParams>;

export const RoomPollsParams = z.object({
  fixtureId: z.uuid().meta({ description: 'Match ID (the same as in /v1/events/{id}).' }),
});
export type RoomPollsParams = z.infer<typeof RoomPollsParams>;

export const PollsQuery = z.object({
  before: z.uuid().optional().meta({ description: 'Next page: the `next` from the previous page.' }),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type PollsQuery = z.infer<typeof PollsQuery>;

export const CommunityPollOption = z
  .object({
    id: z.uuid(),
    label: z
      .string()
      .nullable()
      .meta({ description: 'Option text; null for player of the match (use `person`).' }),
    person: z.object({ id: z.uuid(), name: z.string().nullable() }).nullable(),
    team: z.object({ id: z.uuid(), name: z.string().nullable() }).nullable(),
    votes: z.number().int(),
    share: z.number().meta({ description: 'Share of the votes (0 to 1), for the result bar.' }),
  })
  .meta({ id: 'CommunityPollOption' });

export const CommunityPoll = z
  .object({
    id: z.uuid(),
    scope: z.enum(COMMUNITY_POLL_SCOPE_VALUES),
    community_id: z.uuid().nullable(),
    fixture_id: z.uuid().nullable(),
    kind: z.enum(COMMUNITY_POLL_KIND_VALUES),
    question: z
      .string()
      .nullable()
      .meta({
        description:
          "Question. On an automatic match poll (`auto_kind`), fan routes return it in the reader's language " +
          '(the fan profile language; on the match room list, the request language). Routes and streams without a ' +
          'reader language return the stored text (pt-BR, or null for player of the match): use `question_i18n` ' +
          'to show it in your screen language.',
      }),
    auto_kind: z
      .enum(['first_scorer', 'man_of_match'])
      .nullable()
      .meta({
        description:
          'Automatic match poll: `first_scorer` ("who scores first?", closes at kickoff) or ' +
          '`man_of_match` (player of the match, open for 12 h after full time). null for polls created by your team.',
      }),
    question_i18n: z
      .object({ 'pt-BR': z.string(), es: z.string(), en: z.string() })
      .nullable()
      .meta({ description: "In automatic polls, the question in the three languages (show the reader's)." }),
    open: z.boolean(),
    closes_at: z.string().nullable(),
    total_votes: z.number().int(),
    my_option_id: z
      .uuid()
      .nullable()
      .meta({ description: 'Where the fan voted; null without a token or a vote.' }),
    options: z.array(CommunityPollOption),
    created_at: z.string(),
  })
  .meta({ id: 'CommunityPoll' });
export type CommunityPoll = z.infer<typeof CommunityPoll>;

export const CommunityPollResponse = z.object({ data: CommunityPoll }).meta({ id: 'CommunityPollResponse' });
export type CommunityPollResponse = z.infer<typeof CommunityPollResponse>;

export const CommunityPollList = z
  .object({ data: z.array(CommunityPoll), next: z.uuid().nullable() })
  .meta({ id: 'CommunityPollList' });
export type CommunityPollList = z.infer<typeof CommunityPollList>;

export const CommunityPollCreateBody = z
  .strictObject({
    community_id: z
      .uuid()
      .optional()
      .meta({ description: 'Community poll. Without it, the poll belongs to the Match room.' }),
    fixture_id: z
      .uuid()
      .optional()
      .meta({ description: 'Match: required for the Match room and for player of the match.' }),
    kind: z.enum(COMMUNITY_POLL_KIND_VALUES).default('free'),
    question: z.string().min(1).max(200).optional(),
    options: z
      .array(z.string().min(1).max(120))
      .min(2)
      .max(10)
      .optional()
      .meta({ description: 'Options of a free-form poll (2 to 10). Player of the match uses the lineup.' }),
    closes_at: z.iso.datetime({ offset: true }).optional(),
  })
  .meta({ id: 'CommunityPollCreateBody' });
export type CommunityPollCreateBody = z.infer<typeof CommunityPollCreateBody>;

export const CommunityPollPatchBody = z
  .strictObject({ closed: z.literal(true) })
  .meta({ id: 'CommunityPollPatchBody' });
export type CommunityPollPatchBody = z.infer<typeof CommunityPollPatchBody>;

export const CommunityVoteBody = z.strictObject({ option_id: z.uuid() }).meta({ id: 'CommunityVoteBody' });
export type CommunityVoteBody = z.infer<typeof CommunityVoteBody>;

const problem = (description: string) => ({
  description,
  content: { 'application/problem+json': { schema: Problem } },
});
const json = (schema: z.ZodType) => ({ 'application/json': { schema } });
const TAG = 'Communities';
const fanAuth = [{ galaxieFanToken: [] }];
const errors = {
  '401': problem('Key or token missing, expired or invalid'),
  '403': problem('Module not in your plan (MODULE_NOT_IN_PLAN) or age band without access'),
  '429': problem('Rate limit reached (RATE_LIMITED)'),
};

/** Paths das enquetes para o documento OpenAPI. */
export const communityPollPaths: ZodOpenApiPathsObject = {
  '/v1/polls': {
    post: {
      summary: 'Create a poll (your server)',
      description:
        'Secret key. With `community_id`, the poll belongs to the Community (`communities` module); ' +
        'without it, to the Match room (`live_chat` module, `fixture_id` required). Player of the match ' +
        '(`man_of_match`) uses the match lineup and there is only one per match and place: repeating ' +
        'returns the same poll. Question and options go through the moderation rules.',
      tags: [TAG],
      requestBody: { content: json(CommunityPollCreateBody) },
      responses: {
        '201': { description: 'Created', content: json(CommunityPollResponse) },
        '200': {
          description: 'Player of the match poll already existed',
          content: json(CommunityPollResponse),
        },
        '400': problem('Question or option rejected, or no lineup (INVALID_PARAMS)'),
        '404': problem('Community or match not found (NOT_FOUND)'),
        ...errors,
      },
    },
  },
  '/v1/polls/{pollId}': {
    get: {
      summary: 'Poll with live results',
      description: 'Fan token (a member, for a Community poll). Includes their vote in `my_option_id`.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: PollParams },
      responses: {
        '200': { description: 'OK', content: json(CommunityPollResponse) },
        '404': problem('Not found'),
        ...errors,
      },
    },
    patch: {
      summary: 'Close voting (your server)',
      tags: [TAG],
      requestParams: { path: PollParams },
      requestBody: { content: json(CommunityPollPatchBody) },
      responses: {
        '200': { description: 'OK', content: json(CommunityPollResponse) },
        '404': problem('Not found'),
        ...errors,
      },
    },
  },
  '/v1/polls/{pollId}/votes': {
    post: {
      summary: 'Vote',
      description: `One vote per fan, no changes. Fans aged 13 to 17 can vote too. Refused with \`409\` and \`${COMMUNITY_VOTE_REFUSALS.join('`, `')}\`.`,
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: PollParams },
      requestBody: { content: json(CommunityVoteBody) },
      responses: {
        '201': { description: 'Vote counted', content: json(CommunityPollResponse) },
        '404': problem('Not found'),
        '409': problem('Vote refused (CONFLICT)'),
        ...errors,
      },
    },
  },
  '/v1/communities/{communityId}/polls': {
    get: {
      summary: 'Community polls',
      description: 'Members only, newest first.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: CommunityParams, query: PollsQuery },
      responses: { '200': { description: 'OK', content: json(CommunityPollList) }, ...errors },
    },
  },
  '/v1/chat/rooms/{fixtureId}/polls': {
    get: {
      summary: 'Match room polls',
      description:
        'Your key (publishable in the browser), like reading the room. Requires the `live_chat` module.',
      tags: [TAG],
      requestParams: { path: RoomPollsParams, query: PollsQuery },
      responses: { '200': { description: 'OK', content: json(CommunityPollList) }, ...errors },
    },
  },
};
