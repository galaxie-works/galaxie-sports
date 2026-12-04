import * as z from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { Problem } from './common.js';

/**
 * Chat ao vivo (Sala do Jogo, épico #915, #959): uma sala por jogo e por cliente. Ler a sala usa a chave do cliente
 * (secreta no servidor, publicável no navegador) e não exige login; enviar exige o token `gft_` de um torcedor
 * `18plus`. As mensagens chegam às telas em lotes pelo canal ao vivo (#964).
 */

export const CHAT_ROOM_STATES = ['scheduled', 'open', 'frozen', 'read_only_peak', 'closed'] as const;
export const CHAT_STRICTNESS_VALUES = ['standard', 'strict'] as const;
export const CHAT_GAME_KIND_VALUES = [
  'kickoff',
  'goal',
  'red_card',
  'var',
  'half_time',
  'full_time',
] as const;

/** Mensagem do jogo (#965): gol, cartão vermelho, VAR, início, intervalo e fim. Não se denuncia nem se apaga. */
export const ChatGameMessage = z
  .object({
    id: z.uuid(),
    kind: z.enum(CHAT_GAME_KIND_VALUES),
    minute: z.number().int().nullable(),
    extra: z.number().int().nullable(),
    team: z
      .object({ id: z.uuid(), name: z.string(), crest_url: z.string().nullable() })
      .nullable()
      .meta({ description: 'Time do lance, com o escudo.' }),
    player: z.string().nullable(),
    score: z.object({ home: z.number().int(), away: z.number().int() }).nullable(),
    cancelled: z
      .boolean()
      .meta({ description: 'Gol anulado pelo VAR: a mensagem fica, marcada como anulada.' }),
    text: z.object({ 'pt-BR': z.string(), es: z.string(), en: z.string() }),
    created_at: z.string(),
    updated_at: z.string(),
  })
  .meta({ id: 'ChatGameMessage' });
export type ChatGameMessage = z.infer<typeof ChatGameMessage>;

export const CHAT_SEND_REFUSALS = [
  'age_band',
  'room_scheduled',
  'room_frozen',
  'room_closed',
  'room_read_only_peak',
  'sanctioned',
  'flood',
  'guidelines',
  'bot',
] as const;

export const ChatRoomParams = z.object({
  fixtureId: z.uuid().meta({ description: 'ID do jogo (o mesmo de /v1/events/{id}).' }),
});
export type ChatRoomParams = z.infer<typeof ChatRoomParams>;

export const ChatAuthor = z
  .object({
    profile_id: z.uuid().meta({ description: 'Id opaco do Perfil (nunca o id do cliente).' }),
    nickname: z.string().nullable(),
    avatar_url: z.string().nullable().meta({ description: 'null quando o torcedor esconde o avatar.' }),
  })
  .meta({ id: 'ChatAuthor' });

export const ChatMessage = z
  .object({
    id: z.uuid(),
    body: z.string(),
    author: ChatAuthor,
    created_at: z.string(),
  })
  .meta({ id: 'ChatMessage' });
export type ChatMessage = z.infer<typeof ChatMessage>;

export const ChatRoomSettings = z
  .object({
    slow_mode_seconds: z
      .number()
      .int()
      .meta({ description: 'Segundos entre mensagens do mesmo torcedor; 0 = livre.' }),
    strictness: z.enum(CHAT_STRICTNESS_VALUES),
    max_chars: z.number().int(),
  })
  .meta({ id: 'ChatRoomSettings' });

export const CHAT_REACTION_VALUES = ['fire', 'clap', 'shock', 'laugh', 'angry', 'ball'] as const;

/** Contagem das reações por reação (só as que têm contagem). */
export const ChatReactionCounts = z.partialRecord(z.enum(CHAT_REACTION_VALUES), z.number().int()).meta({
  id: 'ChatReactionCounts',
  description: 'fire 🔥, clap 👏, shock 😱, laugh 😂, angry 😡, ball ⚽.',
});

export const ChatReactionBody = z
  .strictObject({ reaction: z.enum(CHAT_REACTION_VALUES) })
  .meta({ id: 'ChatReactionBody' });
export type ChatReactionBody = z.infer<typeof ChatReactionBody>;

export const ChatReactionResponse = z
  .object({
    data: z.object({
      accepted: z.boolean().meta({
        description:
          '`false`: a reação foi descartada sem erro (passou do limite por segundo, ou o contador está ' +
          'indisponível no momento).',
      }),
    }),
  })
  .meta({ id: 'ChatReactionResponse' });
export type ChatReactionResponse = z.infer<typeof ChatReactionResponse>;

export const ChatSponsor = z
  .object({
    data: z
      .object({
        scope: z.enum(['room', 'competition', 'tenant']).meta({
          description:
            'Onde o patrocínio foi configurado: a sala do jogo, a competição ou todas as salas do cliente.',
        }),
        sponsor: z.object({
          id: z.uuid(),
          name: z.string(),
          link_url: z.string().nullable(),
          logo_light_url: z.string().nullable().meta({ description: 'Logo para fundo claro.' }),
          logo_dark_url: z.string().nullable().meta({ description: 'Logo para fundo escuro.' }),
        }),
        pinned_text: z
          .string()
          .nullable()
          .meta({ description: 'Mensagem fixada do patrocinador no topo da sala (até 200 caracteres).' }),
        brand_color: z
          .string()
          .nullable()
          .meta({ description: 'Cor da marca, `#rrggbb`, para a faixa do patrocinador.' }),
      })
      .nullable()
      .meta({ description: '`null`: nenhum patrocínio que este torcedor possa ver nesta sala agora.' }),
  })
  .meta({ id: 'ChatSponsor' });
export type ChatSponsor = z.infer<typeof ChatSponsor>;

export const ChatRoom = z
  .object({
    data: z.object({
      room_id: z.uuid().nullable().meta({
        description:
          'null enquanto ninguém escreveu nem o cliente ajustou a sala (a leitura não cria a sala).',
      }),
      fixture_id: z.uuid(),
      state: z.enum(CHAT_ROOM_STATES).meta({
        description:
          '`scheduled`: ainda não abriu; `open`: aberta; `frozen`: congelada pela moderação (só leitura); ' +
          '`read_only_peak`: só leitura para quem entra, pico do plano estourado; `closed`: encerrada (só leitura).',
      }),
      opens_at: z.string(),
      closes_at: z.string(),
      settings: ChatRoomSettings,
      messages: z
        .array(ChatMessage)
        .meta({ description: 'Últimas mensagens, da mais antiga para a mais nova.' }),
      pinned: ChatMessage.nullable().meta({
        description: 'Mensagem fixada no topo pela moderação do cliente; null quando não há.',
      }),
      reactions: ChatReactionCounts.meta({ description: 'Total de reações do jogo nesta sala.' }),
      game_messages: z.array(ChatGameMessage).meta({
        description:
          'O jogo dentro do chat, só com os tipos que o cliente ligou, da mais antiga para a mais nova.',
      }),
      feed_url: z
        .string()
        .optional()
        .meta({
          description:
            'Caminho do feed cacheável da sala (#978), com o tenant na URL: leitor sem login e TV leem por ele a ' +
            'cada 2 s em vez do stream.',
        }),
    }),
  })
  .meta({ id: 'ChatRoom' });
export type ChatRoom = z.infer<typeof ChatRoom>;

export const ChatFeedQuery = z
  .strictObject({
    tenant: z.uuid().meta({ description: 'Tenant da sala: o mesmo da chave (o feed_url da sala já traz).' }),
  })
  .meta({ id: 'ChatFeedQuery' });
export type ChatFeedQuery = z.infer<typeof ChatFeedQuery>;

export const ChatFeedBatch = z
  .object({
    id: z.string().meta({ description: '`<época>-<lote>`, o mesmo `id:` do evento `chat.batch` do stream.' }),
    crowd: z.boolean().optional().meta({ description: 'Modo multidão (#979): o lote é uma seleção.' }),
    omitted: z.number().int().optional().meta({ description: 'No modo multidão: quantas ficaram de fora.' }),
    messages: z.array(ChatMessage),
  })
  .meta({ id: 'ChatFeedBatch' });
export type ChatFeedBatch = z.infer<typeof ChatFeedBatch>;

export const ChatFeed = z
  .object({
    data: z.object({
      fixture_id: z.uuid(),
      state: z.enum(CHAT_ROOM_STATES),
      batches: z.array(ChatFeedBatch).meta({
        description:
          'Os últimos lotes da sala (até 8 s), do mais antigo para o mais novo. O cliente aplica os de número maior ' +
          'que o último que viu; época diferente ou buraco antes do primeiro: relê a sala pelo GET.',
      }),
      removed: z.array(z.uuid()).meta({
        description:
          'Mensagens da sala tiradas do ar (moderação ou Perfil excluído) entre as mais novas: o cliente tira da tela, ' +
          'como no `chat.removed` do stream. Os lotes já vêm sem elas.',
      }),
      // CommunityPoll (community-polls.ts) importa communities.ts, que importa este arquivo: o ciclo fica de fora
      polls: z.array(z.looseObject({ id: z.uuid() })).meta({
        description:
          'Enquetes da sala (#984) no formato `CommunityPoll`, as 5 mais novas, sem o voto de ninguém ' +
          '(`my_option_id` null): a lista troca, como o `chat.polls` da abertura do stream.',
      }),
      reactions: ChatReactionCounts,
      game_messages: z
        .array(ChatGameMessage)
        .meta({ description: 'A lista inteira do jogo no chat (troca).' }),
    }),
  })
  .meta({ id: 'ChatFeed' });
export type ChatFeed = z.infer<typeof ChatFeed>;

export const ChatGuidelines = z
  .object({
    data: z.object({
      version: z
        .number()
        .int()
        .meta({ description: 'Versão das Diretrizes; versão nova pede aceite de novo.' }),
      accepted_version: z.number().int().nullable().meta({
        description: 'Última versão que o torcedor aceitou; null se nunca aceitou.',
      }),
      title: z.string(),
      intro: z.string(),
      not_allowed_title: z.string(),
      not_allowed: z.array(z.string()),
      who_writes: z.string(),
      consequences: z.string(),
      report: z.string(),
      accept: z.string().meta({ description: 'Texto do botão de aceite.' }),
    }),
  })
  .meta({ id: 'ChatGuidelines' });
export type ChatGuidelines = z.infer<typeof ChatGuidelines>;

export const ChatGuidelinesAcceptBody = z
  .strictObject({
    version: z
      .number()
      .int()
      .min(1)
      .meta({ description: 'A versão que o torcedor leu (a de `GET /v1/chat/guidelines`).' }),
  })
  .meta({ id: 'ChatGuidelinesAcceptBody' });
export type ChatGuidelinesAcceptBody = z.infer<typeof ChatGuidelinesAcceptBody>;

export const ChatMessageBody = z
  .strictObject({
    body: z.string().meta({ description: 'Texto e emoji. O tamanho máximo vem de `settings.max_chars`.' }),
  })
  .meta({ id: 'ChatMessageBody' });
export type ChatMessageBody = z.infer<typeof ChatMessageBody>;

export const ChatMessageResponse = z
  .object({
    data: ChatMessage.extend({
      status: z.enum(['published', 'held']).meta({
        description:
          '`published`: entra no próximo lote da sala. `held`: só o autor vê (a moderação decide). O autor não ' +
          'precisa tratar diferente: a mensagem aparece para ele nos dois casos.',
      }),
    }),
  })
  .meta({ id: 'ChatMessageResponse' });
export type ChatMessageResponse = z.infer<typeof ChatMessageResponse>;

/** Ajuste de uma sala pelo servidor do cliente (chave secreta). `null` volta ao padrão do cliente. */
export const ChatRoomPatchBody = z
  .strictObject({
    state: z.enum(['open', 'frozen']).optional(),
    slowModeSeconds: z.number().int().min(0).max(600).nullable().optional(),
    strictness: z.enum(CHAT_STRICTNESS_VALUES).nullable().optional(),
  })
  .meta({ id: 'ChatRoomPatchBody' });
export type ChatRoomPatchBody = z.infer<typeof ChatRoomPatchBody>;

/** Padrão do cliente para todas as salas (chave secreta). `null` volta ao padrão da Galaxie. */
export const ChatConfigBody = z
  .strictObject({
    openBeforeMinutes: z.number().int().min(0).max(1440).nullable().optional(),
    closeAfterMinutes: z.number().int().min(0).max(1440).nullable().optional(),
    slowModeSeconds: z.number().int().min(0).max(600).nullable().optional(),
    strictness: z.enum(CHAT_STRICTNESS_VALUES).nullable().optional(),
    eventKinds: z
      .array(z.enum(CHAT_GAME_KIND_VALUES))
      .max(CHAT_GAME_KIND_VALUES.length)
      .nullable()
      .optional()
      .meta({
        description:
          'Tipos de mensagem do jogo nas salas; `null` = todos. Lista vazia desliga o jogo no chat.',
      }),
    floodMaxPerMinute: z.number().int().min(3).max(60).nullable().optional().meta({
      description:
        'Anti-flood: mensagens por torcedor em 60 s antes do bloqueio; `null` = padrão da Galaxie (10).',
    }),
    floodBlockSeconds: z.number().int().min(30).max(1800).nullable().optional().meta({
      description:
        'Anti-flood: segundos sem enviar depois de passar do limite; `null` = padrão da Galaxie (180).',
    }),
    autoPolls: z
      .boolean()
      .nullable()
      .optional()
      .meta({
        description:
          'Enquetes automáticas do jogo nas salas ("quem marca primeiro?" antes do jogo e o craque no fim); ' +
          '`false` desliga, `null` volta ao padrão (ligadas).',
      }),
  })
  .meta({ id: 'ChatConfigBody' });
export type ChatConfigBody = z.infer<typeof ChatConfigBody>;

export const ChatConfig = z
  .object({
    data: z.object({
      open_before_minutes: z.number().int(),
      close_after_minutes: z.number().int(),
      slow_mode_seconds: z.number().int(),
      strictness: z.enum(CHAT_STRICTNESS_VALUES),
      event_kinds: z.array(z.enum(CHAT_GAME_KIND_VALUES)),
      flood_max_per_minute: z.number().int(),
      flood_block_seconds: z.number().int(),
      auto_polls: z.boolean().meta({ description: 'Enquetes automáticas do jogo nas salas (#947).' }),
      custom: z
        .array(z.string())
        .meta({ description: 'Campos com valor próprio do cliente (o resto é padrão).' }),
    }),
  })
  .meta({ id: 'ChatConfig' });
export type ChatConfig = z.infer<typeof ChatConfig>;

const problem = (description: string) => ({
  description,
  content: { 'application/problem+json': { schema: Problem } },
});
const json = (schema: z.ZodType) => ({ 'application/json': { schema } });
const TAG = 'Chat ao vivo';
const fanAuth = [{ galaxieFanToken: [] }];
const keyErrors = {
  '401': problem('Chave ausente ou inválida (INVALID_KEY)'),
  '403': problem(
    'Módulo live_chat fora do plano (MODULE_NOT_IN_PLAN) ou chave publicável fora da leitura (PUBLISHABLE_KEY_NOT_ALLOWED)',
  ),
  '429': problem('Limite atingido (RATE_LIMITED)'),
};

/** Paths do Chat ao vivo para o documento OpenAPI. */
export const chatPaths: ZodOpenApiPathsObject = {
  '/v1/chat/rooms/{fixtureId}': {
    get: {
      summary: 'Estado da Sala do Jogo e últimas mensagens',
      description:
        'Cria a sala no primeiro acesso ao jogo. Ler não exige login: no navegador use a chave publicável. A sala ' +
        'abre antes do início e fecha depois do fim, pela janela do cliente. Mensagens de Perfis excluídos e as ' +
        'retidas pela moderação não aparecem. Exige o módulo `live_chat`.',
      tags: [TAG],
      requestParams: { path: ChatRoomParams },
      responses: {
        '200': { description: 'OK', content: json(ChatRoom) },
        '404': problem('Jogo não encontrado (NOT_FOUND)'),
        ...keyErrors,
      },
    },
    patch: {
      summary: 'Congela, reabre ou ajusta uma sala',
      description:
        'Chamado pelo servidor do cliente, com a chave secreta. Congelar deixa a sala só leitura até reabrir. ' +
        'Modo lento e rigor valem só para esta sala; `null` volta ao padrão do cliente.',
      tags: [TAG],
      requestParams: { path: ChatRoomParams },
      requestBody: { content: json(ChatRoomPatchBody) },
      responses: {
        '200': { description: 'Sala ajustada', content: json(ChatRoom) },
        '400': problem('Campo inválido (INVALID_PARAMS)'),
        '404': problem('Jogo não encontrado (NOT_FOUND)'),
        ...keyErrors,
      },
    },
  },
  '/v1/chat/rooms/{fixtureId}/sponsor': {
    get: {
      summary: 'Patrocínio da sala para quem não entrou',
      description:
        'Faixa do patrocinador, mensagem fixada e cor da marca (#985). Vale o patrocínio mais específico: a sala, ' +
        'depois a competição, depois todas as salas do cliente. Sem login, a peça segue a regra mais restrita: ' +
        'como menor de idade, no país principal do cliente (bebida alcoólica não aparece; publicidade a menor só ' +
        'onde a ficha do país permite). Com login, use `/sponsor/me`. Exige o módulo `live_chat`.',
      tags: [TAG],
      requestParams: { path: ChatRoomParams },
      responses: {
        '200': { description: 'OK', content: json(ChatSponsor) },
        '404': problem('Jogo não encontrado (NOT_FOUND)'),
        ...keyErrors,
      },
    },
  },
  '/v1/chat/rooms/{fixtureId}/sponsor/me': {
    get: {
      summary: 'Patrocínio da sala para o torcedor',
      description:
        'O mesmo de `/sponsor`, pela faixa etária e pelo país do torcedor do token. Bebida alcoólica só para ' +
        'maiores de 18; menores só onde a ficha do país permite publicidade a menor.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: ChatRoomParams },
      responses: {
        '200': { description: 'OK', content: json(ChatSponsor) },
        '401': problem('Token ausente, inválido, vencido ou de Perfil excluído (INVALID_KEY)'),
        '403': problem('Faixa etária (FAN_AGE_RESTRICTED) ou módulo fora do plano (MODULE_NOT_IN_PLAN)'),
        '404': problem('Jogo não encontrado (NOT_FOUND)'),
      },
    },
  },
  '/v1/chat/guidelines': {
    get: {
      summary: 'Diretrizes do chat',
      description:
        'As regras que o torcedor aceita antes da primeira mensagem (#957), no idioma do token, com a versão atual ' +
        'e a última que ele aceitou. Sem o aceite da versão atual, o envio volta 409 com o motivo `guidelines`.',
      tags: [TAG],
      security: fanAuth,
      responses: {
        '200': { description: 'Diretrizes', content: json(ChatGuidelines) },
        '401': problem('Token ausente, inválido, vencido ou de Perfil excluído (INVALID_KEY)'),
        '403': problem('Faixa etária (FAN_AGE_RESTRICTED) ou módulo fora do plano (MODULE_NOT_IN_PLAN)'),
      },
    },
  },
  '/v1/chat/guidelines/accept': {
    post: {
      summary: 'Aceita as Diretrizes do chat',
      description:
        'Registra o aceite da versão lida, com data. Versão diferente da atual: 409 (releia e aceite).',
      tags: [TAG],
      security: fanAuth,
      requestBody: { content: json(ChatGuidelinesAcceptBody) },
      responses: {
        '204': { description: 'Aceite registrado' },
        '400': problem('Corpo inválido (INVALID_PARAMS)'),
        '401': problem('Token ausente, inválido, vencido ou de Perfil excluído (INVALID_KEY)'),
        '403': problem('Faixa etária (FAN_AGE_RESTRICTED) ou módulo fora do plano (MODULE_NOT_IN_PLAN)'),
        '409': problem(
          'A versão mudou; releia as Diretrizes (CONFLICT). `errors[path=version]` traz a versão atual',
        ),
      },
    },
  },
  '/v1/chat/rooms/{fixtureId}/reactions': {
    post: {
      summary: 'Reage ao jogo',
      description:
        'Seis reações fixas. A reação não vira mensagem: soma num contador e sai agregada a cada segundo no SSE ' +
        '(`chat.reactions` com `delta` do segundo e `total` do jogo). Não é texto, então 13 a 17 anos também ' +
        'reagem (portão de idade, `react`). Acima de 5 por segundo por torcedor, a reação é descartada sem erro ' +
        '(`accepted: false`). Sala ainda fechada ou encerrada, ou torcedor banido ou suspenso no cliente: 409 ' +
        '(sala congelada continua aceitando).',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: ChatRoomParams },
      requestBody: { content: json(ChatReactionBody) },
      responses: {
        '202': { description: 'Recebida', content: json(ChatReactionResponse) },
        '400': problem('Reação desconhecida (INVALID_PARAMS)'),
        '401': problem('Token ausente, inválido, vencido ou de Perfil excluído (INVALID_KEY)'),
        '403': problem('Faixa etária (FAN_AGE_RESTRICTED) ou módulo fora do plano (MODULE_NOT_IN_PLAN)'),
        '404': problem('Jogo não encontrado (NOT_FOUND)'),
        '409': problem(
          'Sala ainda fechada ou encerrada, ou torcedor banido ou suspenso no cliente (CONFLICT)',
        ),
      },
    },
  },
  '/v1/chat/rooms/{fixtureId}/messages': {
    post: {
      summary: 'Envia uma mensagem',
      description:
        'Só torcedor `18plus` escreve; `13_17` lê e reage (403 FAN_AGE_RESTRICTED). A mensagem passa pela base de ' +
        'regras de moderação antes de entrar no lote da sala. Sala congelada, encerrada, ainda fechada ou só ' +
        'leitura por pico responde 409; o motivo vai em `errors` (`path: refusal`, um de CHAT_SEND_REFUSALS). Modo lento: 429 com Retry-After. Anti-flood (muitas mensagens em 60 s, ou a mesma repetida): 429 com Retry-After e `refusal: flood`.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: ChatRoomParams },
      requestBody: { content: json(ChatMessageBody) },
      responses: {
        '201': { description: 'Mensagem aceita', content: json(ChatMessageResponse) },
        '400': problem('Mensagem vazia, longa demais ou recusada pelas regras (INVALID_PARAMS)'),
        '401': problem('Token ausente, inválido, vencido ou de Perfil excluído (INVALID_KEY)'),
        '403': problem('Faixa etária (FAN_AGE_RESTRICTED) ou módulo fora do plano (MODULE_NOT_IN_PLAN)'),
        '404': problem('Jogo não encontrado (NOT_FOUND)'),
        '409': problem(
          'Sala fechada para envio ou punição ativa (CONFLICT; motivo em `errors`) Também `refusal: guidelines`: Diretrizes não aceitas; integração própria chama `GET /v1/chat/guidelines` e `POST /v1/chat/guidelines/accept`',
        ),
        '429': problem('Modo lento, anti-flood ou limite do torcedor (RATE_LIMITED)'),
        '503': problem('Ficha do país não configurada para o cliente (DEGRADED)'),
      },
    },
  },
  '/v1/chat/rooms/{fixtureId}/feed': {
    get: {
      summary: 'Feed cacheável da sala (leitor sem login e TV)',
      description:
        'Os últimos lotes da sala, o estado, as reações e o jogo no chat, numa resposta pública guardada pelo cache ' +
        'por 2 s (`cache-control: public, max-age=2`) e liberada para qualquer origem (só o que a sala já mostra a ' +
        'todos; nada do torcedor que lê). O tenant vai na URL para a chave de cache ser por cliente; o `feed_url` ' +
        'da sala já vem montado. Quem escreve fica no stream. Exige o módulo `live_chat`.',
      tags: [TAG],
      requestParams: { path: ChatRoomParams, query: ChatFeedQuery },
      responses: {
        '200': { description: 'OK', content: json(ChatFeed) },
        '404': problem('Jogo não encontrado (NOT_FOUND)'),
        ...keyErrors,
      },
    },
  },
  '/v1/chat/rooms/{fixtureId}/stream': {
    get: {
      summary: 'Mensagens da sala em lotes (SSE)',
      description:
        'Server-Sent Events. Um evento `chat.batch` por lote, com `id:` = `<época>-<lote>` e ' +
        '`data: {"batch_id", "messages": [ChatMessage]}`; nunca uma mensagem por vez. Modo multidão (#979): com a ' +
        'sala muito cheia, o lote traz `crowd: true`, `omitted` (quantas ficaram de fora) e só uma seleção (até ~15 ' +
        'mensagens, variedade de autores); o resto fica no GET, e a tela deve avisar que mostra uma seleção. Ao abrir vem `chat.state` ' +
        '(`{state, reason?}`; `read_only_peak` com `reason: peak` quando a faixa de conexões do cliente estourou) e ' +
        '`ready` com `last_event_id`. Reconexão: header `Last-Event-ID` (ou `?last_event_id=`) reenvia os lotes ' +
        'perdidos do histórico curto; se não dá para emendar (buraco fora do histórico, numeração recomeçada), vem ' +
        '`chat.reset` e o cliente relê a sala pelo GET. Reações (#967): `chat.reactions` uma vez por segundo, ' +
        '`{delta, total}` (na abertura, o total com `snapshot: true`); use o maior `total` visto por reação. Enquetes ' +
        'da sala (#984): `chat.polls` na abertura (`{polls: [CommunityPoll], snapshot: true}`, as 5 mais novas) e ' +
        '`chat.poll` (`{poll: CommunityPoll}`) quando uma enquete é lançada, fechada ou recebe voto (resultado ' +
        'agregado, no máximo uma vez por segundo; também quando fecha pelo prazo); troque a enquete pelo `id` (o ' +
        'stream já descarta leitura mais velha: fechada não reabre, aberta não perde voto). No stream `my_option_id` vem sempre ' +
        '`null`: o voto do torcedor vem na resposta do voto e em `GET /v1/polls/{id}`. `access_revoked` antes de fechar quando a chave ou o módulo ' +
        'deixam de valer. No navegador use um cliente SSE sobre `fetch` com a chave publicável no header (a chave ' +
        'nunca vai na URL); máximo de 20 streams por chave publicável e IP (429). Exige o módulo `live_chat`.',
      tags: [TAG],
      requestParams: {
        path: ChatRoomParams,
        query: z.object({
          last_event_id: z.string().optional().meta({ description: 'Mesmo valor do header Last-Event-ID.' }),
        }),
        header: z.object({ 'last-event-id': z.string().optional() }),
      },
      responses: {
        '200': {
          description: 'Stream SSE (text/event-stream)',
          content: { 'text/event-stream': { schema: z.string() } },
        },
        '404': problem('Jogo não encontrado (NOT_FOUND)'),
        ...keyErrors,
        '429': problem('Limite de streams por chave publicável e IP (RATE_LIMITED)'),
        '503': problem('Limite de conexões da instância (DEGRADED), com Retry-After'),
      },
    },
  },
  '/v1/chat/config': {
    get: {
      summary: 'Padrão do cliente para as salas',
      tags: [TAG],
      security: [{ galaxieKey: [] }],
      responses: { '200': { description: 'OK', content: json(ChatConfig) }, ...keyErrors },
    },
    put: {
      summary: 'Muda o padrão do cliente para as salas',
      description:
        'Janela de abertura e encerramento, modo lento e rigor, dentro do teto da Galaxie. `null` volta ao padrão ' +
        'da Galaxie. Chave secreta.',
      tags: [TAG],
      requestBody: { content: json(ChatConfigBody) },
      responses: {
        '200': { description: 'OK', content: json(ChatConfig) },
        '400': problem('Campo inválido (INVALID_PARAMS)'),
        ...keyErrors,
      },
    },
  },
};
