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

export const BracketContestParams = z.object({ contestId: z.uuid().meta({ description: 'ID do bolão.' }) });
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
        'Confrontos da 1ª fase na ordem do chaveamento: os vencedores do 1º e do 2º se cruzam na fase seguinte, e assim por diante.',
    }),
    rounds: z.number().int().meta({ description: 'Fases até a final (a última escolha é o campeão).' }),
    round_points: z
      .array(z.number().int())
      .meta({
        description: 'Pontos por acerto em cada fase (dobram a cada fase).',
        example: [10, 20, 40, 80],
      }),
    locks_at: z.string().meta({ description: 'Começo do primeiro jogo: depois disso, ninguém troca.' }),
    open: z.boolean().meta({ description: 'Ainda dá para preencher ou trocar.' }),
    scored_rounds: z.number().int(),
    winners: z
      .array(z.array(z.uuid()))
      .meta({ description: 'Vencedores reais das fases já pontuadas, na ordem dos confrontos.' }),
    finished: z.boolean(),
    created_at: z.string(),
  })
  .meta({ id: 'CommunityBracketContest' });
export type CommunityBracketContest = z.infer<typeof CommunityBracketContest>;

export const CommunityBracketEntry = z
  .object({
    picks: z.array(z.array(z.uuid())).meta({
      description:
        'Vencedor escolhido em cada confronto, fase a fase: `picks[0]` tem um time por confronto da 1ª fase; `picks[r][i]` é um dos escolhidos para `picks[r-1][2i]` e `picks[r-1][2i+1]`; o último é o campeão.',
    }),
    points: z.number().int(),
    hits: z.array(z.number().int()).meta({ description: 'Acertos em cada fase já pontuada.' }),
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
      .regex(/^(\d{4}|current)$/, 'use o ano (ex.: 2026) ou "current"')
      .default('current')
      .meta({ description: 'Ano da temporada ou `current`.' }),
    slots: z.array(Slot).min(1).max(64).optional().meta({
      description:
        'Ordem oficial do chaveamento (o sorteio), com os mesmos confrontos da 1ª fase. Sem ela, vale a ordem do `/bracket`.',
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
const TAG = 'Comunidades';
const fanAuth = [{ galaxieFanToken: [] }];
const errors = {
  '401': problem('Chave ou token ausente, vencido ou inválido'),
  '403': problem('Módulo fora do plano (MODULE_NOT_IN_PLAN) ou faixa etária sem acesso'),
  '429': problem('Limite atingido (RATE_LIMITED)'),
};

/** Paths do Palpite de chaveamento para o documento OpenAPI. */
export const communityBracketPaths: ZodOpenApiPathsObject = {
  '/v1/brackets': {
    post: {
      summary: 'Abrir o palpite de chaveamento (servidor do cliente)',
      description:
        'Chave secreta, módulo `communities`. Um bolão por temporada, aberto com os confrontos da 1ª fase do mata-mata ' +
        '(todos definidos, em número potência de 2) antes do primeiro jogo. Futebol e basquete.',
      tags: [TAG],
      requestBody: { content: json(CommunityBracketCreateBody) },
      responses: {
        '201': { description: 'Aberto', content: json(CommunityBracketContestResponse) },
        '400': problem(
          'Mata-mata sem confrontos definidos, ou `slots` diferente da 1ª fase (INVALID_PARAMS)',
        ),
        '404': problem('Competição ou temporada não encontrada (NOT_FOUND)'),
        '409': problem('Já existe bolão nesta temporada, ou o mata-mata já começou (CONFLICT)'),
        ...errors,
      },
    },
    get: {
      summary: 'Bolões de chaveamento (servidor do cliente)',
      description: 'Chave secreta. Do mais novo para o mais velho.',
      tags: [TAG],
      security: [{ galaxieKey: [] }],
      requestParams: { query: PollsQuery },
      responses: { '200': { description: 'OK', content: json(CommunityBracketContestList) }, ...errors },
    },
  },
  '/v1/brackets/{contestId}': {
    get: {
      summary: 'Palpite de chaveamento',
      description:
        'Token do torcedor. O bolão e o chaveamento dele (null se ainda não preencheu). Para nomes e escudos, use ' +
        '`/v1/competitions/{id}/seasons/{season}/bracket`.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: BracketContestParams },
      responses: {
        '200': { description: 'OK', content: json(CommunityBracketResponse) },
        '404': problem('Não encontrado'),
        ...errors,
      },
    },
  },
  '/v1/brackets/{contestId}/entry': {
    put: {
      summary: 'Preencher ou trocar o chaveamento',
      description:
        `O mata-mata inteiro, até o campeão; troca à vontade até o primeiro jogo. 13 a 17 também joga. Recusa em ` +
        `\`409\` com \`${COMMUNITY_BRACKET_REFUSALS.join('`, `')}\`.`,
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: BracketContestParams },
      requestBody: { content: json(CommunityBracketEntryBody) },
      responses: {
        '200': { description: 'Gravado', content: json(CommunityBracketResponse) },
        '404': problem('Não encontrado'),
        '409': problem('Chaveamento recusado (CONFLICT)'),
        ...errors,
      },
    },
  },
};
