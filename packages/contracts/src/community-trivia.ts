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

export const TriviaParams = z.object({ questionId: z.uuid().meta({ description: 'ID da pergunta.' }) });
export type TriviaParams = z.infer<typeof TriviaParams>;

export const CommunityTrivia = z
  .object({
    id: z.uuid(),
    scope: z.enum(COMMUNITY_TRIVIA_SCOPE_VALUES),
    community_id: z.uuid().nullable(),
    fixture_id: z.uuid().nullable(),
    question: z.string(),
    options: z.array(z.string()).meta({ description: 'De 2 a 4 opções; a resposta é a posição (0 a 3).' }),
    source: z
      .enum(COMMUNITY_TRIVIA_SOURCE_VALUES)
      .meta({ description: '`cosmos`: sugerida pela Cosmos e aprovada pela equipe antes de ir ao ar.' }),
    status: z.enum(COMMUNITY_TRIVIA_STATUS_VALUES),
    open: z.boolean(),
    closes_at: z.string().nullable(),
    total_answers: z.number().int(),
    correct_answers: z.number().int(),
    my_option_index: z
      .number()
      .int()
      .nullable()
      .meta({ description: 'Opção que o torcedor escolheu; null se ainda não respondeu.' }),
    correct_index: z.number().int().nullable().meta({
      description:
        'Opção certa: null enquanto o torcedor ainda pode responder (sai depois da resposta ou ao fechar).',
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
        'Pergunta da Comunidade. Sem ele, a pergunta é da Sala do Jogo (`fixture_id` obrigatório).',
    }),
    fixture_id: z.uuid().optional().meta({ description: 'Jogo: obrigatório na Sala do Jogo.' }),
    question: z.string().min(1).max(300),
    options: z.array(z.string().min(1).max(120)).min(2).max(4),
    correct_index: z.number().int().min(0).max(3),
    explanation: z.string().min(1).max(500).optional(),
    draft: z
      .boolean()
      .default(false)
      .meta({ description: 'Guarda sem ir ao ar; publique depois com `PATCH` `{ "published": true }`.' }),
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
const TAG = 'Comunidades';
const fanAuth = [{ galaxieFanToken: [] }];
const errors = {
  '401': problem('Chave ou token ausente, vencido ou inválido'),
  '403': problem('Módulo fora do plano (MODULE_NOT_IN_PLAN) ou faixa etária sem acesso'),
  '429': problem('Limite atingido (RATE_LIMITED)'),
};

/** Paths da trivia para o documento OpenAPI. */
export const communityTriviaPaths: ZodOpenApiPathsObject = {
  '/v1/trivia': {
    post: {
      summary: 'Criar pergunta de trivia (servidor do cliente)',
      description:
        'Chave secreta. Com `community_id`, a pergunta é da Comunidade (módulo `communities`); sem ele, da Sala do Jogo ' +
        '(módulo `live_chat`, `fixture_id` obrigatório), a trivia relâmpago do intervalo. Pergunta, opções e explicação ' +
        'passam pela base de regras. Com `draft`, fica guardada sem ir ao ar.',
      tags: [TAG],
      requestBody: { content: json(CommunityTriviaCreateBody) },
      responses: {
        '201': { description: 'Criada', content: json(CommunityTriviaResponse) },
        '400': problem('Texto recusado ou opção certa fora das opções (INVALID_PARAMS)'),
        '404': problem('Comunidade não encontrada (NOT_FOUND)'),
        ...errors,
      },
    },
    get: {
      summary: 'Banco de perguntas (servidor do cliente)',
      description:
        'Chave secreta. As perguntas da Comunidade (`community_id`) ou da Sala do Jogo (`fixture_id`), com os rascunhos ' +
        'e a resposta certa, da mais nova para a mais velha.',
      tags: [TAG],
      security: [{ galaxieKey: [] }],
      requestParams: { query: TriviaStaffQuery },
      responses: {
        '200': { description: 'OK', content: json(CommunityTriviaList) },
        '400': problem('Informe `community_id` ou `fixture_id` (INVALID_PARAMS)'),
        ...errors,
      },
    },
  },
  '/v1/trivia/{questionId}': {
    get: {
      summary: 'Pergunta de trivia',
      description:
        'Token do torcedor (membro, na Comunidade). A resposta certa só vem depois que ele respondeu ou com a pergunta fechada.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: TriviaParams },
      responses: {
        '200': { description: 'OK', content: json(CommunityTriviaResponse) },
        '404': problem('Não encontrada'),
        ...errors,
      },
    },
    patch: {
      summary: 'Publicar o rascunho ou fechar (servidor do cliente)',
      description:
        '`{ "published": true }` põe no ar o rascunho (a sugestão da Cosmos aprovada); `{ "closed": true }` encerra as ' +
        'respostas e mostra a certa para todos (no rascunho, descarta).',
      tags: [TAG],
      requestParams: { path: TriviaParams },
      requestBody: { content: json(CommunityTriviaPatchBody) },
      responses: {
        '200': { description: 'OK', content: json(CommunityTriviaResponse) },
        '404': problem('Não encontrada'),
        '409': problem('Já publicada ou já fechada (CONFLICT)'),
        ...errors,
      },
    },
  },
  '/v1/trivia/{questionId}/answers': {
    post: {
      summary: 'Responder',
      description:
        `Uma resposta por torcedor, sem troca. 13 a 17 também joga. Acertar vale Pontos pela Gamificação. Recusa em ` +
        `\`409\` com \`${COMMUNITY_TRIVIA_REFUSALS.join('`, `')}\`.`,
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: TriviaParams },
      requestBody: { content: json(CommunityTriviaAnswerBody) },
      responses: {
        '201': { description: 'Resposta contada', content: json(CommunityTriviaAnswerResult) },
        '404': problem('Não encontrada'),
        '409': problem('Resposta recusada (CONFLICT)'),
        ...errors,
      },
    },
  },
  '/v1/communities/{communityId}/trivia': {
    get: {
      summary: 'Trivia da Comunidade',
      description: 'Só para membros, da mais nova para a mais velha. Rascunhos não aparecem.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: CommunityParams, query: PollsQuery },
      responses: { '200': { description: 'OK', content: json(CommunityTriviaList) }, ...errors },
    },
  },
  '/v1/chat/rooms/{fixtureId}/trivia': {
    get: {
      summary: 'Trivia da Sala do Jogo',
      description:
        'Token do torcedor. A trivia relâmpago do intervalo, da mais nova para a mais velha. Exige o módulo `live_chat`.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: RoomPollsParams, query: PollsQuery },
      responses: { '200': { description: 'OK', content: json(CommunityTriviaList) }, ...errors },
    },
  },
};
