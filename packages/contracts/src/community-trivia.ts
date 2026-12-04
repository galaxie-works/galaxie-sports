import * as z from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { Problem } from './common.js';
import { CommunityParams } from './communities.js';
import { PollsQuery, RoomPollsParams } from './community-polls.js';

/**
 * Trivia (#960): o quiz da Comunidade e da Sala do Jogo, valendo Pontos na carteira única. O servidor do cliente cria,
 * aprova e fecha (chave secreta); o torcedor responde com o token `gft_` (13 a 17 também joga). Uma resposta por
 * torcedor, sem troca. A resposta certa só aparece para quem já respondeu ou depois de fechada.
 */

export const COMMUNITY_TRIVIA_SCOPE_VALUES = ['community', 'room'] as const;
export const COMMUNITY_TRIVIA_SOURCE_VALUES = ['staff', 'cosmos'] as const;
export const COMMUNITY_TRIVIA_STATUS_VALUES = ['draft', 'published', 'closed'] as const;
export const COMMUNITY_TRIVIA_REFUSALS = [
  'closed',
  'already_answered',
  'not_member',
  'bad_option',
  'sanctioned',
] as const;

export const TriviaParams = z.object({ questionId: z.uuid().meta({ description: 'Question ID.' }) });
export type TriviaParams = z.infer<typeof TriviaParams>;

export const CommunityTrivia = z
  .object({
    id: z.uuid(),
    scope: z.enum(COMMUNITY_TRIVIA_SCOPE_VALUES),
    community_id: z.uuid().nullable(),
    fixture_id: z.uuid().nullable(),
    question: z.string(),
    options: z
      .array(z.string())
      .meta({ description: '2 to 4 options; the answer is the position (0 to 3).' }),
    source: z
      .enum(COMMUNITY_TRIVIA_SOURCE_VALUES)
      .meta({ description: '`cosmos`: suggested by AI and approved by staff before going live.' }),
    status: z.enum(COMMUNITY_TRIVIA_STATUS_VALUES),
    open: z.boolean(),
    closes_at: z.string().nullable(),
    total_answers: z.number().int(),
    correct_answers: z.number().int(),
    my_option_index: z
      .number()
      .int()
      .nullable()
      .meta({ description: 'Option the fan picked; null if they have not answered yet.' }),
    correct_index: z.number().int().nullable().meta({
      description:
        'Correct option: null while the fan can still answer (shown after they answer or once closed).',
    }),
    explanation: z.string().nullable(),
    created_at: z.string(),
  })
  .meta({ id: 'CommunityTrivia' });
export type CommunityTrivia = z.infer<typeof CommunityTrivia>;

export const CommunityTriviaResponse = z
  .object({ data: CommunityTrivia })
  .meta({ id: 'CommunityTriviaResponse' });
export type CommunityTriviaResponse = z.infer<typeof CommunityTriviaResponse>;

export const CommunityTriviaList = z
  .object({ data: z.array(CommunityTrivia), next: z.uuid().nullable() })
  .meta({ id: 'CommunityTriviaList' });
export type CommunityTriviaList = z.infer<typeof CommunityTriviaList>;

export const CommunityTriviaCreateBody = z
  .strictObject({
    community_id: z.uuid().optional().meta({
      description:
        'Community question. Without it, the question belongs to the match room (`fixture_id` required).',
    }),
    fixture_id: z.uuid().optional().meta({ description: 'Match: required in the match room.' }),
    question: z.string().min(1).max(300),
    options: z.array(z.string().min(1).max(120)).min(2).max(4),
    correct_index: z.number().int().min(0).max(3),
    explanation: z.string().min(1).max(500).optional(),
    draft: z
      .boolean()
      .default(false)
      .meta({ description: 'Saves without going live; publish later with `PATCH` `{ "published": true }`.' }),
    closes_at: z.iso.datetime({ offset: true }).optional(),
  })
  .meta({ id: 'CommunityTriviaCreateBody' });
export type CommunityTriviaCreateBody = z.infer<typeof CommunityTriviaCreateBody>;

export const CommunityTriviaPatchBody = z
  .union([z.strictObject({ published: z.literal(true) }), z.strictObject({ closed: z.literal(true) })])
  .meta({ id: 'CommunityTriviaPatchBody' });
export type CommunityTriviaPatchBody = z.infer<typeof CommunityTriviaPatchBody>;

export const CommunityTriviaAnswerBody = z
  .strictObject({ option_index: z.number().int().min(0).max(3) })
  .meta({ id: 'CommunityTriviaAnswerBody' });
export type CommunityTriviaAnswerBody = z.infer<typeof CommunityTriviaAnswerBody>;

export const CommunityTriviaAnswerResult = z
  .object({
    data: z.object({
      correct: z.boolean(),
      correct_index: z.number().int(),
      explanation: z.string().nullable(),
      question: CommunityTrivia,
    }),
  })
  .meta({ id: 'CommunityTriviaAnswerResult' });
export type CommunityTriviaAnswerResult = z.infer<typeof CommunityTriviaAnswerResult>;

/** Idiomas das perguntas sugeridas pela Cosmos. */
export const COMMUNITY_TRIVIA_SUGGEST_LOCALES = ['pt-BR', 'es', 'en'] as const;
/** Por que a Cosmos não sugeriu nada (409, em `errors[0].message`). */
export const COMMUNITY_TRIVIA_SUGGEST_REFUSALS = [
  'insufficient_credits',
  'cosmos_unavailable',
  'no_facts',
  'no_suggestion',
] as const;

export const CommunityTriviaSuggestBody = z
  .strictObject({
    count: z
      .number()
      .int()
      .min(1)
      .max(5)
      .default(3)
      .meta({ description: 'How many questions to suggest (1 to 5).' }),
    locale: z.enum(COMMUNITY_TRIVIA_SUGGEST_LOCALES).optional().meta({
      description: "Language of the questions. Defaults to the account's default language, or `pt-BR`.",
    }),
  })
  .meta({ id: 'CommunityTriviaSuggestBody' });
export type CommunityTriviaSuggestBody = z.infer<typeof CommunityTriviaSuggestBody>;

export const CommunityTriviaSuggestResult = z
  .object({
    data: z.array(CommunityTrivia).meta({
      description:
        'The suggested questions, saved as drafts (`source: cosmos`). Publish each one with `PATCH`.',
    }),
    rejected: z
      .number()
      .int()
      .meta({ description: 'Suggestions dropped by the checks (number or answer not in the data, rules).' }),
    credits: z
      .number()
      .nonnegative()
      .meta({ description: 'Cosmos credits charged for this request (up to 3 decimal places).' }),
  })
  .meta({ id: 'CommunityTriviaSuggestResult' });
export type CommunityTriviaSuggestResult = z.infer<typeof CommunityTriviaSuggestResult>;

export const TriviaStaffQuery = PollsQuery.extend({
  community_id: z.uuid().optional(),
  fixture_id: z.uuid().optional(),
});
export type TriviaStaffQuery = z.infer<typeof TriviaStaffQuery>;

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

/** Paths da trivia para o documento OpenAPI. */
export const communityTriviaPaths: ZodOpenApiPathsObject = {
  '/v1/trivia': {
    post: {
      summary: 'Create trivia question (client server)',
      description:
        'Secret key. With `community_id`, the question belongs to the Community (`communities` module); without it, to the ' +
        'match room (`live_chat` module, `fixture_id` required), as half-time flash trivia. Question, options and ' +
        'explanation go through content rules. With `draft`, it is saved without going live.',
      tags: [TAG],
      requestBody: { content: json(CommunityTriviaCreateBody) },
      responses: {
        '201': { description: 'Created', content: json(CommunityTriviaResponse) },
        '400': problem('Text refused or correct option outside the options (INVALID_PARAMS)'),
        '404': problem('Community not found (NOT_FOUND)'),
        ...errors,
      },
    },
    get: {
      summary: 'Question bank (client server)',
      description:
        'Secret key. Questions of the Community (`community_id`) or the match room (`fixture_id`), including drafts ' +
        'and the correct answer, newest first.',
      tags: [TAG],
      security: [{ galaxieKey: [] }],
      requestParams: { query: TriviaStaffQuery },
      responses: {
        '200': { description: 'OK', content: json(CommunityTriviaList) },
        '400': problem('Send `community_id` or `fixture_id` (INVALID_PARAMS)'),
        ...errors,
      },
    },
  },
  '/v1/communities/{communityId}/trivia/suggestions': {
    post: {
      summary: 'Suggest trivia questions with AI (client server)',
      description:
        "Secret key. The Cosmos writes questions about the Community's anchor (team, competition, athlete or sport) " +
        'using only our sports data: profile and recent results. Each suggestion is checked automatically (the correct ' +
        'answer must be a value from the data, numbers must appear in it, content rules) and saved as a draft ' +
        "(`source: cosmos`): staff confirm it answers the question before publishing with `PATCH`. Spends Cosmos credits from the Community's quota; a request with no usable " +
        `question is not charged. Refused with \`409\` and \`${COMMUNITY_TRIVIA_SUGGEST_REFUSALS.join('`, `')}\`.`,
      tags: [TAG],
      requestParams: { path: CommunityParams },
      requestBody: { content: json(CommunityTriviaSuggestBody) },
      responses: {
        '201': { description: 'Drafts created', content: json(CommunityTriviaSuggestResult) },
        '404': problem('Community not found (NOT_FOUND)'),
        '409': problem('No suggestion (CONFLICT)'),
        '503': problem('Cosmos temporarily unavailable (DEGRADED)'),
        ...errors,
      },
    },
  },
  '/v1/trivia/{questionId}': {
    get: {
      summary: 'Trivia question',
      description:
        'Fan token (a member, for a Community question). The correct answer only comes after the fan answers or once the question is closed.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: TriviaParams },
      responses: {
        '200': { description: 'OK', content: json(CommunityTriviaResponse) },
        '404': problem('Not found (NOT_FOUND)'),
        ...errors,
      },
    },
    patch: {
      summary: 'Publish the draft or close (client server)',
      description:
        '`{ "published": true }` puts the draft live (an approved AI suggestion); `{ "closed": true }` stops answers ' +
        'and shows the correct one to everyone (on a draft, discards it).',
      tags: [TAG],
      requestParams: { path: TriviaParams },
      requestBody: { content: json(CommunityTriviaPatchBody) },
      responses: {
        '200': { description: 'OK', content: json(CommunityTriviaResponse) },
        '404': problem('Not found (NOT_FOUND)'),
        '409': problem('Already published or already closed (CONFLICT)'),
        ...errors,
      },
    },
  },
  '/v1/trivia/{questionId}/answers': {
    post: {
      summary: 'Answer',
      description:
        `One answer per fan, no changes. Ages 13 to 17 can play. A correct answer earns Points through Gamification. ` +
        `Refused with \`409\` and \`${COMMUNITY_TRIVIA_REFUSALS.join('`, `')}\`.`,
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: TriviaParams },
      requestBody: { content: json(CommunityTriviaAnswerBody) },
      responses: {
        '201': { description: 'Answer counted', content: json(CommunityTriviaAnswerResult) },
        '404': problem('Not found (NOT_FOUND)'),
        '409': problem('Answer refused (CONFLICT)'),
        ...errors,
      },
    },
  },
  '/v1/communities/{communityId}/trivia': {
    get: {
      summary: 'Community trivia',
      description: 'Members only, newest first. Drafts are not listed.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: CommunityParams, query: PollsQuery },
      responses: { '200': { description: 'OK', content: json(CommunityTriviaList) }, ...errors },
    },
  },
  '/v1/chat/rooms/{fixtureId}/trivia': {
    get: {
      summary: 'Match room trivia',
      description: 'Fan token. Half-time flash trivia, newest first. Requires the `live_chat` module.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: RoomPollsParams, query: PollsQuery },
      responses: { '200': { description: 'OK', content: json(CommunityTriviaList) }, ...errors },
    },
  },
};
