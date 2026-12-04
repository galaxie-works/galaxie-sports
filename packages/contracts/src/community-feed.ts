import * as z from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { Problem } from './common.js';
import { CommunityParams } from './communities.js';

/**
 * Feed das Comunidades (#946): posts curtos com texto e card de jogo, time ou jogador anexado, comentários e
 * curtidas. Só membros leem; só `18plus` escreve (13 a 17 lê e curte). Texto passa pela base de regras (#969); loja
 * nunca aparece como post. Foto só de cargos da equipe, até a moderação de imagem do Feed.
 */

export const COMMUNITY_POST_AUTHOR_VALUES = ['system', 'staff', 'member'] as const;
export const COMMUNITY_POST_ATTACHMENT_VALUES = ['event', 'participant', 'person'] as const;
export const COMMUNITY_WRITE_REFUSALS = [
  'not_member',
  'member_posts_off',
  'terms_required',
  'sanctioned',
  'age_band',
] as const;

export const PostParams = z.object({ postId: z.uuid().meta({ description: 'Post ID.' }) });
export type PostParams = z.infer<typeof PostParams>;

export const FeedQuery = z.object({
  before: z.uuid().optional().meta({ description: 'Next page: the `next` from the previous page.' }),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type FeedQuery = z.infer<typeof FeedQuery>;

export const CommentsQuery = z.object({
  after: z
    .uuid()
    .optional()
    .meta({ description: 'Comments after this one (the `next` from the previous page).' }),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type CommentsQuery = z.infer<typeof CommentsQuery>;

const Author = z.object({
  kind: z.enum(COMMUNITY_POST_AUTHOR_VALUES),
  profile_id: z.uuid().nullable(),
  nickname: z.string().nullable(),
  avatar_url: z.string().nullable(),
});

export const CommunityPost = z
  .object({
    id: z.uuid(),
    author: Author,
    body: z.string().nullable().meta({ description: 'Post text; null for automatic posts (use `auto`).' }),
    auto: z
      .object({ kind: z.string(), data: z.record(z.string(), z.unknown()) })
      .nullable()
      .meta({
        description:
          'Automatic match post: `kind` is `upcoming`, `kickoff`, `goal` or `full_time`; `data` carries the ' +
          'teams, the score, the play and `text` with ready-made text in `pt-BR`, `es` and `en` (show the one in the ' +
          "reader's language). A goal disallowed by VAR stays, with `cancelled: true`.",
      }),
    attachment: z.object({ type: z.enum(COMMUNITY_POST_ATTACHMENT_VALUES), id: z.uuid() }).nullable(),
    photo_url: z.string().nullable(),
    pinned: z.boolean(),
    status: z
      .enum(['published', 'held'])
      .meta({ description: '`held`: held by moderation, only the author sees it.' }),
    likes: z.number().int(),
    comments: z.number().int(),
    liked_by_me: z.boolean(),
    created_at: z.string(),
  })
  .meta({ id: 'CommunityPost' });
export type CommunityPost = z.infer<typeof CommunityPost>;

export const CommunityFeed = z
  .object({
    data: z.object({ pinned: z.array(CommunityPost), posts: z.array(CommunityPost) }),
    next: z.uuid().nullable(),
  })
  .meta({ id: 'CommunityFeed' });
export type CommunityFeed = z.infer<typeof CommunityFeed>;

export const CommunityPostBody = z
  .strictObject({
    body: z.string().min(1).max(5000),
    attachment: z.object({ type: z.enum(COMMUNITY_POST_ATTACHMENT_VALUES), id: z.uuid() }).nullish(),
    photo_url: z
      .url({ protocol: /^https$/ })
      .max(2048)
      .nullish()
      .meta({
        description:
          "Member's photo (HTTPS), only with `features.member_photos` turned on in the Community. The photo goes through image moderation: until the decision, only the author sees it.",
      }),
  })
  .meta({ id: 'CommunityPostBody' });
export type CommunityPostBody = z.infer<typeof CommunityPostBody>;

export const CommunityPostResponse = z.object({ data: CommunityPost }).meta({ id: 'CommunityPostResponse' });
export type CommunityPostResponse = z.infer<typeof CommunityPostResponse>;

export const CommunityComment = z
  .object({
    id: z.uuid(),
    author: Author.omit({ kind: true }),
    body: z.string(),
    status: z.enum(['published', 'held']),
    created_at: z.string(),
  })
  .meta({ id: 'CommunityComment' });
export type CommunityComment = z.infer<typeof CommunityComment>;

export const CommunityComments = z
  .object({ data: z.array(CommunityComment), next: z.uuid().nullable() })
  .meta({ id: 'CommunityComments' });
export type CommunityComments = z.infer<typeof CommunityComments>;

export const CommunityCommentBody = z
  .strictObject({ body: z.string().min(1).max(2000) })
  .meta({ id: 'CommunityCommentBody' });
export type CommunityCommentBody = z.infer<typeof CommunityCommentBody>;

export const CommunityCommentResponse = z
  .object({ data: CommunityComment })
  .meta({ id: 'CommunityCommentResponse' });
export type CommunityCommentResponse = z.infer<typeof CommunityCommentResponse>;

export const CommunityReactionResponse = z
  .object({ data: z.object({ liked: z.boolean(), likes: z.number().int() }) })
  .meta({ id: 'CommunityReactionResponse' });
export type CommunityReactionResponse = z.infer<typeof CommunityReactionResponse>;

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
const refusals = `Refused with \`409\` and the reason in \`errors[].message\` (\`${COMMUNITY_WRITE_REFUSALS.join('`, `')}\`).`;

/** Paths do Feed das Comunidades para o documento OpenAPI. */
export const communityFeedPaths: ZodOpenApiPathsObject = {
  '/v1/communities/{communityId}/posts': {
    get: {
      summary: 'Community feed',
      description: 'Members only. Newest first; pinned posts come on the first page.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: CommunityParams, query: FeedQuery },
      responses: {
        '200': { description: 'OK', content: json(CommunityFeed) },
        '404': problem('Community not found (NOT_FOUND)'),
        '409': problem('Not a member (CONFLICT)'),
        ...fanErrors,
      },
    },
    post: {
      summary: 'Post to the feed',
      description: `Only \`18plus\` members, with member posts enabled and acceptance of the terms in force. ${refusals}`,
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: CommunityParams },
      requestBody: { content: json(CommunityPostBody) },
      responses: {
        '201': { description: 'Published or held', content: json(CommunityPostResponse) },
        '400': problem('Text rejected by the rules (INVALID_PARAMS)'),
        '409': problem('Post refused (CONFLICT)'),
        ...fanErrors,
      },
    },
  },
  '/v1/posts/{postId}/comments': {
    get: {
      summary: 'Post comments',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: PostParams, query: CommentsQuery },
      responses: {
        '200': { description: 'OK', content: json(CommunityComments) },
        '404': problem('Post not found (NOT_FOUND)'),
        ...fanErrors,
      },
    },
    post: {
      summary: 'Comment',
      description: `Only \`18plus\` members with acceptance of the terms in force. ${refusals}`,
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: PostParams },
      requestBody: { content: json(CommunityCommentBody) },
      responses: {
        '201': { description: 'Published or held', content: json(CommunityCommentResponse) },
        '400': problem('Text rejected by the rules (INVALID_PARAMS)'),
        '404': problem('Post not found (NOT_FOUND)'),
        '409': problem('Post refused (CONFLICT)'),
        ...fanErrors,
      },
    },
  },
  '/v1/posts/{postId}/like': {
    put: {
      summary: 'Like',
      description: 'Members can like, including those aged 13 to 17. Repeating does not duplicate.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: PostParams },
      responses: {
        '200': { description: 'OK', content: json(CommunityReactionResponse) },
        '404': problem('Post not found (NOT_FOUND)'),
        ...fanErrors,
      },
    },
    delete: {
      summary: 'Unlike',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: PostParams },
      responses: {
        '200': { description: 'OK', content: json(CommunityReactionResponse) },
        '404': problem('Post not found (NOT_FOUND)'),
        ...fanErrors,
      },
    },
  },
};
