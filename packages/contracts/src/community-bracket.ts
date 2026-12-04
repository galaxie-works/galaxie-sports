import * as z from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { Problem } from './common.js';
import { PollsQuery } from './community-polls.js';

/**
 * Palpite de chaveamento (#961): o bolão individual do mata-mata, um por cliente e temporada. O servidor do cliente
 * abre o bolão (chave secreta); o torcedor preenche o mata-mata inteiro com o token `gft_` (13 a 17 também joga) e pode
 * trocar até o primeiro jogo começar. Cada fase decidida vale Pontos no Ranking único, com peso que dobra por fase.
 * Sem ligas nem grupos privados.
 */

export const COMMUNITY_BRACKET_REFUSALS = ['locked', 'bad_picks', 'sanctioned'] as const;

export const BracketContestParams = z.object({
  contestId: z.uuid().meta({ description: 'Bracket contest ID.' }),
});
export type BracketContestParams = z.infer<typeof BracketContestParams>;

const Slot = z.object({ home_id: z.uuid(), away_id: z.uuid() });

export const CommunityBracketContest = z
  .object({
    id: z.uuid(),
    competition_id: z.uuid(),
    season_id: z.uuid(),
    sport: z.string(),
    slots: z.array(Slot).meta({
      description:
        'First-round matchups in bracket order: the winners of the 1st and 2nd meet in the next round, and so on.',
    }),
    rounds: z.number().int().meta({ description: 'Rounds up to the final (the last pick is the champion).' }),
    round_points: z.array(z.number().int()).meta({
      description: 'Points per correct pick in each round (doubling every round).',
      example: [10, 20, 40, 80],
    }),
    locks_at: z
      .string()
      .meta({ description: 'Kickoff of the first match: after that, picks cannot change.' }),
    open: z.boolean().meta({ description: 'Picks can still be made or changed.' }),
    scored_rounds: z.number().int(),
    winners: z
      .array(z.array(z.uuid()))
      .meta({ description: 'Actual winners of the rounds already scored, in matchup order.' }),
    finished: z.boolean(),
    created_at: z.string(),
  })
  .meta({ id: 'CommunityBracketContest' });
export type CommunityBracketContest = z.infer<typeof CommunityBracketContest>;

export const CommunityBracketEntry = z
  .object({
    picks: z.array(z.array(z.uuid())).meta({
      description:
        'Winner picked for each matchup, round by round: `picks[0]` has one team per first-round matchup; `picks[r][i]` is one of the teams picked for `picks[r-1][2i]` and `picks[r-1][2i+1]`; the last one is the champion.',
    }),
    points: z.number().int(),
    hits: z.array(z.number().int()).meta({ description: 'Correct picks in each round already scored.' }),
    updated_at: z.string(),
  })
  .meta({ id: 'CommunityBracketEntry' });
export type CommunityBracketEntry = z.infer<typeof CommunityBracketEntry>;

export const CommunityBracketResponse = z
  .object({ data: z.object({ contest: CommunityBracketContest, entry: CommunityBracketEntry.nullable() }) })
  .meta({ id: 'CommunityBracketResponse' });
export type CommunityBracketResponse = z.infer<typeof CommunityBracketResponse>;

export const CommunityBracketContestResponse = z
  .object({ data: CommunityBracketContest })
  .meta({ id: 'CommunityBracketContestResponse' });
export type CommunityBracketContestResponse = z.infer<typeof CommunityBracketContestResponse>;

export const CommunityBracketContestList = z
  .object({ data: z.array(CommunityBracketContest), next: z.uuid().nullable() })
  .meta({ id: 'CommunityBracketContestList' });
export type CommunityBracketContestList = z.infer<typeof CommunityBracketContestList>;

export const CommunityBracketCreateBody = z
  .strictObject({
    competition_id: z.uuid(),
    season: z
      .string()
      .regex(/^(\d{4}|current)$/, 'use the year (e.g. 2026) or "current"')
      .default('current')
      .meta({ description: 'Season year or `current`.' }),
    slots: z
      .array(Slot)
      .min(1)
      .max(64)
      .optional()
      .meta({
        description:
          'Official bracket order (the draw), with the same first-round matchups: the winners of slots 1 and 2 meet ' +
          'next, and so on. Required while the next round is not set yet (the `/bracket` order is then by date); ' +
          'with a single matchup, or once the next round is set, the `/bracket` order applies.',
      }),
  })
  .meta({ id: 'CommunityBracketCreateBody' });
export type CommunityBracketCreateBody = z.infer<typeof CommunityBracketCreateBody>;

export const CommunityBracketEntryBody = z
  .strictObject({ picks: z.array(z.array(z.uuid()).min(1).max(64)).min(1).max(7) })
  .meta({ id: 'CommunityBracketEntryBody' });
export type CommunityBracketEntryBody = z.infer<typeof CommunityBracketEntryBody>;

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

/** Paths do Palpite de chaveamento para o documento OpenAPI. */
export const communityBracketPaths: ZodOpenApiPathsObject = {
  '/v1/brackets': {
    post: {
      summary: 'Open a bracket challenge (client server)',
      description:
        'Secret key, `communities` module. One bracket challenge per season, opened with the knockout first-round ' +
        'matchups (all set, a power of 2) before the first match. Football and basketball.',
      tags: [TAG],
      requestBody: { content: json(CommunityBracketCreateBody) },
      responses: {
        '201': { description: 'Opened', content: json(CommunityBracketContestResponse) },
        '400': problem(
          'Knockout matchups not set yet, `slots` missing while the next round is not set, or `slots` differ ' +
            'from the first round (INVALID_PARAMS)',
        ),
        '404': problem('Competition or season not found (NOT_FOUND)'),
        '409': problem(
          'A bracket challenge already exists for this season, or the knockout has started (CONFLICT)',
        ),
        ...errors,
      },
    },
    get: {
      summary: 'Bracket challenges (client server)',
      description: 'Secret key. Newest first.',
      tags: [TAG],
      security: [{ galaxieKey: [] }],
      requestParams: { query: PollsQuery },
      responses: { '200': { description: 'OK', content: json(CommunityBracketContestList) }, ...errors },
    },
  },
  '/v1/brackets/{contestId}': {
    get: {
      summary: 'Bracket challenge',
      description:
        "Fan token. The challenge and the fan's bracket (null if not filled in yet). For names and crests, use " +
        '`/v1/competitions/{id}/seasons/{season}/bracket`.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: BracketContestParams },
      responses: {
        '200': { description: 'OK', content: json(CommunityBracketResponse) },
        '404': problem('Not found (NOT_FOUND)'),
        ...errors,
      },
    },
  },
  '/v1/brackets/{contestId}/entry': {
    put: {
      summary: 'Fill in or change the bracket',
      description:
        `The whole knockout, up to the champion; changes allowed until the first match. Ages 13 to 17 can play. ` +
        `Refused with \`409\` and \`${COMMUNITY_BRACKET_REFUSALS.join('`, `')}\`.`,
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: BracketContestParams },
      requestBody: { content: json(CommunityBracketEntryBody) },
      responses: {
        '200': { description: 'Saved', content: json(CommunityBracketResponse) },
        '404': problem('Not found (NOT_FOUND)'),
        '409': problem('Bracket refused (CONFLICT)'),
        ...errors,
      },
    },
  },
};
