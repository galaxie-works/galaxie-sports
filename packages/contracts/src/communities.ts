import * as z from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { Problem } from './common.js';
import { CHAT_ROOM_STATES } from './chat.js';

/**
 * Comunidades (épico #936, #939): uma Comunidade por Âncora (esporte, campeonato, time ou atleta) em cada cliente. O
 * cliente liga o escopo no console; o torcedor nunca cria. Tudo exige o token `gft_` do torcedor: sem login não
 * aparece nada, e quem não é membro vê só a vitrine.
 */

export const COMMUNITY_ANCHOR_TYPE_VALUES = ['sport', 'competition', 'participant', 'person'] as const;
export const COMMUNITY_JOIN_MODE_VALUES = ['open', 'approval', 'closed'] as const;
export const COMMUNITY_MEMBERSHIP_VALUES = ['active', 'left', 'removed'] as const;
export const COMMUNITY_JOIN_RESULTS = ['joined', 'already_member', 'requested', 'already_requested'] as const;
export const COMMUNITY_JOIN_REFUSALS = [
  'not_active',
  'invite_required',
  'invite_invalid',
  'terms_required',
  'removed',
] as const;

export const CommunityParams = z.object({
  communityId: z.uuid().meta({ description: 'Community ID.' }),
});
export type CommunityParams = z.infer<typeof CommunityParams>;

export const CommunityTermsParams = CommunityParams.extend({
  version: z.coerce.number().int().min(1).meta({ description: 'Terms version.' }),
});
export type CommunityTermsParams = z.infer<typeof CommunityTermsParams>;

export const CommunitySummary = z
  .object({
    id: z.uuid(),
    name: z
      .string()
      .nullable()
      .meta({ description: 'Anchor name (competition and team names are not translated).' }),
    anchor: z.object({
      type: z.enum(COMMUNITY_ANCHOR_TYPE_VALUES),
      id: z.string().meta({ description: 'Sport slug or entity ID (the same as in the data routes).' }),
      sport: z.string().nullable(),
    }),
    join_mode: z.enum(COMMUNITY_JOIN_MODE_VALUES),
    members: z.number().int(),
    terms_version: z
      .number()
      .int()
      .nullable()
      .meta({ description: 'Version of the terms in force; null = only the base code of conduct.' }),
    me: z.object({
      membership: z.enum(COMMUNITY_MEMBERSHIP_VALUES).nullable(),
      pending_request: z.boolean(),
      accepted_terms_version: z.number().int().nullable(),
      needs_acceptance: z.boolean().meta({
        description:
          'Member with terms newer than their last acceptance: can read, but must accept before writing.',
      }),
    }),
  })
  .meta({ id: 'CommunitySummary' });
export type CommunitySummary = z.infer<typeof CommunitySummary>;

export const CommunityList = z.object({ data: z.array(CommunitySummary) }).meta({ id: 'CommunityList' });
export type CommunityList = z.infer<typeof CommunityList>;

export const CommunityDetail = z
  .object({
    data: CommunitySummary.extend({
      features: z.object({
        member_posts: z.boolean(),
        chat: z.boolean().meta({ description: 'Community chat enabled by you.' }),
        member_photos: z
          .boolean()
          .meta({ description: 'Adult members can add a photo to a post. Off by default.' }),
      }),
    }),
  })
  .meta({ id: 'CommunityDetail' });
export type CommunityDetail = z.infer<typeof CommunityDetail>;

export const CommunityJoinBody = z
  .strictObject({
    accepted_terms_version: z.number().int().min(1).nullish().meta({
      description: 'Version of the terms the fan read and accepted (required when there are terms).',
    }),
    invite_code: z
      .string()
      .min(8)
      .max(64)
      .regex(/^[A-Za-z0-9_-]+$/)
      .nullish()
      .meta({ description: 'Invite code (closed entry, or to skip approval).' }),
  })
  .meta({ id: 'CommunityJoinBody' });
export type CommunityJoinBody = z.infer<typeof CommunityJoinBody>;

export const CommunityJoinResponse = z
  .object({ data: z.object({ result: z.enum(COMMUNITY_JOIN_RESULTS) }) })
  .meta({ id: 'CommunityJoinResponse' });
export type CommunityJoinResponse = z.infer<typeof CommunityJoinResponse>;

export const CommunityAcceptBody = z
  .strictObject({ version: z.number().int().min(1) })
  .meta({ id: 'CommunityAcceptBody' });
export type CommunityAcceptBody = z.infer<typeof CommunityAcceptBody>;

export const CommunityTerms = z
  .object({
    data: z.object({
      version: z.number().int(),
      text: z.string().meta({ description: "Text in the fan's language (pt, es or en)." }),
      published_at: z.string(),
    }),
  })
  .meta({ id: 'CommunityTerms' });
export type CommunityTerms = z.infer<typeof CommunityTerms>;

/** Jogos da Âncora (#949): a Comunidade leva à Sala do Jogo de cada partida (uma por jogo e cliente, torcidas juntas). */
export const CommunityGamesQuery = z.object({
  days: z.coerce.number().int().min(1).max(30).default(14).meta({
    description: 'How many days ahead (default 14). Matches in progress and from the last 6 h are included.',
  }),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type CommunityGamesQuery = z.infer<typeof CommunityGamesQuery>;

export const CommunityGame = z
  .object({
    fixture_id: z.uuid().meta({ description: 'Match ID (the same as in /v1/events/{id}).' }),
    sport: z.string(),
    competition: z.object({ id: z.uuid(), name: z.string().nullable() }).nullable(),
    starts_at: z.string(),
    status: z.string().meta({ description: 'Match status (scheduled, live, finished...).' }),
    participants: z.array(z.object({ id: z.uuid(), name: z.string().nullable(), side: z.string() })),
    room: z
      .object({
        state: z.enum(CHAT_ROOM_STATES),
        opens_at: z.string(),
        closes_at: z.string(),
        href: z
          .string()
          .meta({ description: 'Path of the Match Room in the API (`/v1/chat/rooms/{fixture_id}`).' }),
      })
      .nullable()
      .meta({
        description:
          "The match's Match Room, with its opening and closing window. `null` when the client does not have the " +
          '`live_chat` module: the access is not shown.',
      }),
  })
  .meta({ id: 'CommunityGame' });
export type CommunityGame = z.infer<typeof CommunityGame>;

export const CommunityGameList = z.object({ data: z.array(CommunityGame) }).meta({ id: 'CommunityGameList' });
export type CommunityGameList = z.infer<typeof CommunityGameList>;

export const CommunityMembersQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(200).optional().meta({ description: 'O `next` da página anterior.' }),
});
export type CommunityMembersQuery = z.infer<typeof CommunityMembersQuery>;

export const CommunityMember = z
  .object({
    profile_id: z.uuid(),
    nickname: z.string(),
    avatar_url: z
      .string()
      .nullable()
      .meta({ description: 'Só a foto liberada pela moderação e que o torcedor deixou pública.' }),
    joined_at: z.string(),
  })
  .meta({ id: 'CommunityMember' });

export const CommunityMemberList = z
  .object({
    total: z.number().int().meta({ description: 'Membros ativos, de todas as idades.' }),
    data: z.array(CommunityMember).meta({
      description:
        'Membros adultos, do mais novo na Comunidade ao mais antigo. Menores de 18 não aparecem na lista (#1107).',
    }),
    next: z.string().nullable(),
  })
  .meta({ id: 'CommunityMemberList' });
export type CommunityMemberList = z.infer<typeof CommunityMemberList>;

const problem = (description: string) => ({
  description,
  content: { 'application/problem+json': { schema: Problem } },
});
const json = (schema: z.ZodType) => ({ 'application/json': { schema } });
const TAG = 'Communities';
const fanAuth = [{ galaxieFanToken: [] }];
const fanErrors = {
  '401': problem('Fan token missing, expired or invalid'),
  '403': problem('`communities` module not in your plan (MODULE_NOT_IN_PLAN) or age band without access'),
  '429': problem('Rate limit reached (RATE_LIMITED)'),
};

/** Paths das Comunidades para o documento OpenAPI. */
export const communityPaths: ZodOpenApiPathsObject = {
  '/v1/communities': {
    get: {
      summary: 'Your Communities',
      description:
        "Your active Communities, in alphabetical order in the fan's language, with the fan's status in " +
        'each one. Requires the fan token and the `communities` module.',
      tags: [TAG],
      security: fanAuth,
      responses: { '200': { description: 'OK', content: json(CommunityList) }, ...fanErrors },
    },
  },
  '/v1/communities/{communityId}': {
    get: {
      summary: 'Community showcase',
      description:
        'Name, Anchor, members, entry mode and terms in force. Feed, Chat and List are for members ' +
        'only.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: CommunityParams },
      responses: {
        '200': { description: 'OK', content: json(CommunityDetail) },
        '404': problem('Community not found or offline (NOT_FOUND)'),
        ...fanErrors,
      },
    },
  },
  '/v1/communities/{communityId}/terms/{version}': {
    get: {
      summary: 'Community terms',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: CommunityTermsParams },
      responses: {
        '200': { description: 'OK', content: json(CommunityTerms) },
        '404': problem('Version not found (NOT_FOUND)'),
        ...fanErrors,
      },
    },
  },
  '/v1/communities/{communityId}/games': {
    get: {
      summary: "Anchor's matches and access to the Match Rooms",
      description:
        "The matches of the Community's Anchor (in progress, from the last 6 h and the coming days), in calendar " +
        "order, each with the match's Match Room and its opening and closing window. The Room is the same for both " +
        'sets of fans and does not belong to the Community. Members only (`409` `not_member`). Without the ' +
        '`live_chat` module, `room` is `null`.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: CommunityParams, query: CommunityGamesQuery },
      responses: {
        '200': { description: 'OK', content: json(CommunityGameList) },
        '404': problem('Community not found or offline (NOT_FOUND)'),
        '409': problem('Members only (CONFLICT, `not_member`)'),
        ...fanErrors,
      },
    },
  },
  '/v1/communities/{communityId}/members': {
    get: {
      summary: 'Lista de membros',
      description:
        'Total de membros ativos e a lista dos membros adultos (Apelido, foto liberada e pública, data de entrada), ' +
        'do mais novo ao mais antigo. Menores de 18 contam no total, mas não aparecem. Só para membros (`409` ' +
        '`not_member`).',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: CommunityParams, query: CommunityMembersQuery },
      responses: {
        '200': { description: 'OK', content: json(CommunityMemberList) },
        '404': problem('Comunidade não encontrada ou fora do ar (NOT_FOUND)'),
        '409': problem('Só para membros (CONFLICT, `not_member`)'),
        ...fanErrors,
      },
    },
  },
  '/v1/communities/{communityId}/join': {
    post: {
      summary: 'Join the Community',
      description:
        'Open: joins directly. With approval: opens a request in your queue. Closed: invite only. With terms ' +
        'in force, send the accepted version. Refused with `409` and the reason in `errors[].message` (`' +
        COMMUNITY_JOIN_REFUSALS.join('`, `') +
        '`).',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: CommunityParams },
      requestBody: { content: json(CommunityJoinBody) },
      responses: {
        '200': { description: 'OK', content: json(CommunityJoinResponse) },
        '404': problem('Community not found (NOT_FOUND)'),
        '409': problem('Entry refused (CONFLICT)'),
        ...fanErrors,
      },
    },
  },
  '/v1/communities/{communityId}/leave': {
    post: {
      summary: 'Leave the Community',
      description: 'Leaves (or withdraws the open request). Repeating does not return an error.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: CommunityParams },
      responses: {
        '204': { description: 'Left' },
        '404': problem('Community not found (NOT_FOUND)'),
        ...fanErrors,
      },
    },
  },
  '/v1/communities/{communityId}/accept': {
    post: {
      summary: 'Accept the new version of the terms',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: CommunityParams },
      requestBody: { content: json(CommunityAcceptBody) },
      responses: {
        '204': { description: 'Acceptance recorded' },
        '404': problem('Community or version not found (NOT_FOUND)'),
        ...fanErrors,
      },
    },
  },
};
