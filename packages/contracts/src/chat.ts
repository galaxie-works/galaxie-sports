import * as z from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { Problem } from './common.js';
import { PublicFrameField, PublicTitleField } from './cosmetic-badge.js';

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
      .meta({ description: 'Team involved in the play, with its crest.' }),
    player: z.string().nullable(),
    score: z.object({ home: z.number().int(), away: z.number().int() }).nullable(),
    cancelled: z
      .boolean()
      .meta({ description: 'Goal disallowed by VAR: the message stays, marked as disallowed.' }),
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
  fixtureId: z.uuid().meta({ description: 'Match ID (the same as in /v1/events/{id}).' }),
});
export type ChatRoomParams = z.infer<typeof ChatRoomParams>;

export const ChatAuthor = z
  .object({
    profile_id: z.uuid().meta({ description: 'Opaque Profile ID (never your own user ID).' }),
    nickname: z.string().nullable(),
    avatar_url: z.string().nullable().meta({ description: 'null when the fan hides their avatar.' }),
    frame: PublicFrameField,
    title: PublicTitleField,
  })
  .meta({ id: 'ChatAuthor' });

export const ChatMessage = z
  .object({
    id: z.uuid(),
    body: z.string(),
    author: ChatAuthor,
    created_at: z.string(),
    released: z.literal(true).optional().meta({
      description:
        'Only in the room stream: the message was held and moderation released it later. `created_at` is still the original send time.',
    }),
  })
  .meta({ id: 'ChatMessage' });
export type ChatMessage = z.infer<typeof ChatMessage>;

export const ChatRoomSettings = z
  .object({
    slow_mode_seconds: z
      .number()
      .int()
      .meta({ description: 'Seconds between messages from the same fan; 0 = no limit.' }),
    strictness: z.enum(CHAT_STRICTNESS_VALUES),
    max_chars: z.number().int(),
  })
  .meta({ id: 'ChatRoomSettings' });

export const CHAT_REACTION_VALUES = ['fire', 'clap', 'shock', 'laugh', 'angry', 'ball'] as const;

/**
 * Destaque do anfitrião (#968): recado curto da equipe do cliente no topo da sala, com o selo de anfitrião e o nome
 * da marca. Não se denuncia nem se responde.
 */
export const ChatHighlight = z
  .object({
    id: z.uuid(),
    body: z.string(),
    host_label: z
      .string()
      .meta({ description: "Shown with the host badge: your brand name, never a staff member's." }),
    minute: z
      .number()
      .int()
      .nullable()
      .meta({ description: 'Match minute of the latest play when it was posted; null before kickoff.' }),
    created_at: z.string(),
  })
  .meta({ id: 'ChatHighlight' });
export type ChatHighlight = z.infer<typeof ChatHighlight>;

const HIGHLIGHTS_DESCRIPTION =
  'Host highlights, newest first (up to 5): show the first one at the top of the room with the host badge. ' +
  'Replace the list, like the `chat.highlights` stream event.';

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
          '`false`: the reaction was discarded without an error (over the per-second limit, or the ' +
          'counter is temporarily unavailable).',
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
            "Where the sponsorship was set up: the match room, the competition or all of the client's rooms.",
        }),
        sponsor: z.object({
          id: z.uuid(),
          name: z.string(),
          link_url: z.string().nullable(),
          logo_light_url: z.string().nullable().meta({ description: 'Logo for light backgrounds.' }),
          logo_dark_url: z.string().nullable().meta({ description: 'Logo for dark backgrounds.' }),
        }),
        pinned_text: z
          .string()
          .nullable()
          .meta({ description: "Sponsor's pinned message at the top of the room (up to 200 characters)." }),
        brand_color: z
          .string()
          .nullable()
          .meta({ description: "Brand color, `#rrggbb`, for the sponsor's banner." }),
      })
      .nullable()
      .meta({ description: '`null`: no sponsorship this fan can see in this room right now.' }),
  })
  .meta({ id: 'ChatSponsor' });
export type ChatSponsor = z.infer<typeof ChatSponsor>;

export const ChatRoom = z
  .object({
    data: z.object({
      room_id: z.uuid().nullable().meta({
        description: 'null until someone writes or you adjust the room (reading does not create the room).',
      }),
      fixture_id: z.uuid(),
      state: z.enum(CHAT_ROOM_STATES).meta({
        description:
          '`scheduled`: not open yet; `open`: open; `frozen`: frozen by moderation (read-only); ' +
          '`read_only_peak`: read-only for new arrivals, plan peak exceeded; `closed`: closed ' +
          '(read-only).',
      }),
      opens_at: z.string(),
      closes_at: z.string(),
      settings: ChatRoomSettings,
      messages: z.array(ChatMessage).meta({ description: 'Latest messages, oldest first.' }),
      pinned: ChatMessage.nullable().meta({
        description: 'Message pinned at the top by your moderators; null when there is none.',
      }),
      reactions: ChatReactionCounts.meta({ description: 'Total reactions to the match in this room.' }),
      highlights: z.array(ChatHighlight).meta({ description: HIGHLIGHTS_DESCRIPTION }),
      game_messages: z.array(ChatGameMessage).meta({
        description: 'The match inside the chat, only with the types you enabled, oldest first.',
      }),
      feed_url: z
        .string()
        .optional()
        .meta({
          description:
            "Path of the room's cacheable feed, with the tenant in the URL: signed-out readers and TVs read it " +
            'every 2 s instead of the stream.',
        }),
    }),
  })
  .meta({ id: 'ChatRoom' });
export type ChatRoom = z.infer<typeof ChatRoom>;

export const ChatFeedQuery = z
  .strictObject({
    tenant: z.uuid().meta({
      description: "The room's tenant: the same as the key's (the room's feed_url already includes it).",
    }),
  })
  .meta({ id: 'ChatFeedQuery' });
export type ChatFeedQuery = z.infer<typeof ChatFeedQuery>;

export const ChatFeedBatch = z
  .object({
    id: z
      .string()
      .meta({ description: "`<epoch>-<batch>`, the same `id:` as the stream's `chat.batch` event." }),
    crowd: z.boolean().optional().meta({ description: 'Crowd mode: the batch is a selection.' }),
    omitted: z.number().int().optional().meta({ description: 'In crowd mode: how many were left out.' }),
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
          'The latest batches of the room (up to 8 s), oldest first. The client applies those numbered higher ' +
          'than the last one it saw; a different epoch or a gap before the first one: reload the room with the GET.',
      }),
      removed: z.array(z.uuid()).meta({
        description:
          'Room messages taken down (moderation or deleted profile) among the newest: the client removes them from ' +
          "the screen, as with the stream's `chat.removed`. The batches already come without them.",
      }),
      // CommunityPoll (community-polls.ts) importa communities.ts, que importa este arquivo: o ciclo fica de fora
      polls: z.array(z.looseObject({ id: z.uuid() })).meta({
        description:
          "Room polls in the `CommunityPoll` format, the 5 newest, without anyone's vote " +
          '(`my_option_id` null): replace the list, like the `chat.polls` sent when the stream opens.',
      }),
      reactions: ChatReactionCounts,
      highlights: z.array(ChatHighlight).meta({ description: HIGHLIGHTS_DESCRIPTION }),
      game_messages: z
        .array(ChatGameMessage)
        .meta({ description: 'The whole list of the match in the chat (replace it).' }),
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
        .meta({ description: 'Guidelines version; a new version requires acceptance again.' }),
      accepted_version: z.number().int().nullable().meta({
        description: 'Latest version the fan accepted; null if never accepted.',
      }),
      title: z.string(),
      intro: z.string(),
      not_allowed_title: z.string(),
      not_allowed: z.array(z.string()),
      who_writes: z.string(),
      consequences: z.string(),
      report: z.string(),
      accept: z.string().meta({ description: 'Text of the accept button.' }),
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
      .meta({ description: 'The version the fan read (the one from `GET /v1/chat/guidelines`).' }),
  })
  .meta({ id: 'ChatGuidelinesAcceptBody' });
export type ChatGuidelinesAcceptBody = z.infer<typeof ChatGuidelinesAcceptBody>;

export const ChatMessageBody = z
  .strictObject({
    body: z
      .string()
      .meta({ description: 'Text and emoji. The maximum length comes from `settings.max_chars`.' }),
  })
  .meta({ id: 'ChatMessageBody' });
export type ChatMessageBody = z.infer<typeof ChatMessageBody>;

export const ChatMessageResponse = z
  .object({
    data: ChatMessage.extend({
      status: z.enum(['published', 'held']).meta({
        description:
          "`published`: goes into the room's next batch. `held`: only the author sees it (moderation " +
          'decides). The author needs no special handling: the message appears to them in both cases.',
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
          'Match message types in the rooms; `null` = all. An empty list turns the match feed off in ' +
          'the chat.',
      }),
    floodMaxPerMinute: z.number().int().min(3).max(60).nullable().optional().meta({
      description: 'Anti-flood: messages per fan within 60 s before blocking; `null` = Galaxie default (10).',
    }),
    floodBlockSeconds: z.number().int().min(30).max(1800).nullable().optional().meta({
      description:
        'Anti-flood: seconds without sending after exceeding the limit; `null` = Galaxie default (180).',
    }),
    autoPolls: z
      .boolean()
      .nullable()
      .optional()
      .meta({
        description:
          'Automatic match polls in the rooms ("who scores first?" before the match and the player of the match ' +
          'at the end); `false` turns them off, `null` restores the default (on).',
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
      auto_polls: z.boolean().meta({ description: 'Automatic match polls in the rooms.' }),
      custom: z
        .array(z.string())
        .meta({ description: 'Fields with your own value (the rest use the defaults).' }),
    }),
  })
  .meta({ id: 'ChatConfig' });
export type ChatConfig = z.infer<typeof ChatConfig>;

const problem = (description: string) => ({
  description,
  content: { 'application/problem+json': { schema: Problem } },
});
const json = (schema: z.ZodType) => ({ 'application/json': { schema } });
const TAG = 'Live chat';
const fanAuth = [{ galaxieFanToken: [] }];
const keyErrors = {
  '401': problem('Missing or invalid key (INVALID_KEY)'),
  '403': problem(
    '`live_chat` module not in your plan (MODULE_NOT_IN_PLAN) or publishable key used outside reads ' +
      '(PUBLISHABLE_KEY_NOT_ALLOWED)',
  ),
  '429': problem('Rate limit reached (RATE_LIMITED)'),
};
/** Ajustes que valem para as salas no ar: a chave de teste também fica de fora (#2015). */
const liveWriteErrors = {
  ...keyErrors,
  '403': problem(
    '`live_chat` module not in your plan (MODULE_NOT_IN_PLAN), publishable key used outside reads ' +
      '(PUBLISHABLE_KEY_NOT_ALLOWED) or test key on a live setting (LIVE_KEY_REQUIRED)',
  ),
};

/** Paths do Chat ao vivo para o documento OpenAPI. */
export const chatPaths: ZodOpenApiPathsObject = {
  '/v1/chat/rooms/{fixtureId}': {
    get: {
      summary: 'Match room state and latest messages',
      description:
        'Creates the room on the first access to the match. Reading does not require login: in the ' +
        'browser, use the publishable key. The room opens before kickoff and closes after the final ' +
        'whistle, according to your window. Messages from deleted Profiles and messages held by ' +
        'moderation are not shown. Requires the `live_chat` module.',
      tags: [TAG],
      requestParams: { path: ChatRoomParams },
      responses: {
        '200': { description: 'OK', content: json(ChatRoom) },
        '404': problem('Match not found (NOT_FOUND)'),
        ...keyErrors,
      },
    },
    patch: {
      summary: 'Freeze, reopen or adjust a room',
      description:
        'Called by your server, with the secret key. Freezing makes the room read-only until it is ' +
        'reopened. Slow mode and strictness apply only to this room; `null` reverts to your default. ' +
        'Live secret key only: test keys get 403 LIVE_KEY_REQUIRED.',
      tags: [TAG],
      requestParams: { path: ChatRoomParams },
      requestBody: { content: json(ChatRoomPatchBody) },
      responses: {
        '200': { description: 'Room adjusted', content: json(ChatRoom) },
        '400': problem('Invalid field (INVALID_PARAMS)'),
        '404': problem('Match not found (NOT_FOUND)'),
        ...liveWriteErrors,
      },
    },
  },
  '/v1/chat/rooms/{fixtureId}/sponsor': {
    get: {
      summary: 'Room sponsorship for signed-out visitors',
      description:
        "Sponsor's banner, pinned message and brand color. The most specific sponsorship applies: the room, " +
        "then the competition, then all of the client's rooms. Without sign-in, the ad follows the strictest rule: " +
        "as a minor, in the client's main country (alcoholic drinks are not shown; advertising to minors only " +
        'where the country policy allows it). With sign-in, use `/sponsor/me`. Requires the `live_chat` module.',
      tags: [TAG],
      requestParams: { path: ChatRoomParams },
      responses: {
        '200': { description: 'OK', content: json(ChatSponsor) },
        '404': problem('Match not found (NOT_FOUND)'),
        ...keyErrors,
      },
    },
  },
  '/v1/chat/rooms/{fixtureId}/sponsor/me': {
    get: {
      summary: 'Room sponsorship for the fan',
      description:
        "Same as `/sponsor`, based on the age band and country of the token's fan. Alcoholic drinks only for " +
        'those 18 and over; minors only where the country policy allows advertising to minors.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: ChatRoomParams },
      responses: {
        '200': { description: 'OK', content: json(ChatSponsor) },
        '401': problem('Missing, invalid or expired token, or token of a deleted Profile (INVALID_KEY)'),
        '403': problem('Age band (FAN_AGE_RESTRICTED) or module not in your plan (MODULE_NOT_IN_PLAN)'),
        '404': problem('Match not found (NOT_FOUND)'),
      },
    },
  },
  '/v1/chat/guidelines': {
    get: {
      summary: 'Chat guidelines',
      description:
        "The rules the fan accepts before their first message, in the token's language, with the current " +
        'version and the last one they accepted. Without acceptance of the current version, sending ' +
        'returns 409 with reason `guidelines`.',
      tags: [TAG],
      security: fanAuth,
      responses: {
        '200': { description: 'Guidelines', content: json(ChatGuidelines) },
        '401': problem('Missing, invalid or expired token, or token of a deleted Profile (INVALID_KEY)'),
        '403': problem('Age band (FAN_AGE_RESTRICTED) or module not in your plan (MODULE_NOT_IN_PLAN)'),
      },
    },
  },
  '/v1/chat/guidelines/accept': {
    post: {
      summary: 'Accept the chat guidelines',
      description:
        'Records acceptance of the version read, with a timestamp. A version other than the current ' +
        'one: 409 (read again and accept).',
      tags: [TAG],
      security: fanAuth,
      requestBody: { content: json(ChatGuidelinesAcceptBody) },
      responses: {
        '204': { description: 'Acceptance recorded' },
        '400': problem('Invalid body (INVALID_PARAMS)'),
        '401': problem('Missing, invalid or expired token, or token of a deleted Profile (INVALID_KEY)'),
        '403': problem('Age band (FAN_AGE_RESTRICTED) or module not in your plan (MODULE_NOT_IN_PLAN)'),
        '409': problem(
          'The version changed; read the guidelines again (CONFLICT). `errors[path=version]` carries ' +
            'the current version',
        ),
      },
    },
  },
  '/v1/chat/rooms/{fixtureId}/reactions': {
    post: {
      summary: 'React to the match',
      description:
        'Six fixed reactions. A reaction is not a message: it adds to a counter and is sent aggregated ' +
        "every second over SSE (`chat.reactions` with the second's `delta` and the match `total`). Since " +
        'it is not text, fans aged 13 to 17 can react too (age gate `react`). Above 5 per second per ' +
        'fan, the reaction is discarded without an error (`accepted: false`). Room not open yet or ' +
        'closed, or fan banned or suspended on your platform: 409 (a frozen room still accepts ' +
        'reactions).',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: ChatRoomParams },
      requestBody: { content: json(ChatReactionBody) },
      responses: {
        '202': { description: 'Received', content: json(ChatReactionResponse) },
        '400': problem('Unknown reaction (INVALID_PARAMS)'),
        '401': problem('Missing, invalid or expired token, or token of a deleted Profile (INVALID_KEY)'),
        '403': problem('Age band (FAN_AGE_RESTRICTED) or module not in your plan (MODULE_NOT_IN_PLAN)'),
        '404': problem('Match not found (NOT_FOUND)'),
        '409': problem('Room not open yet or closed, or fan banned or suspended on your platform (CONFLICT)'),
      },
    },
  },
  '/v1/chat/rooms/{fixtureId}/messages': {
    post: {
      summary: 'Send a message',
      description:
        'Only `18plus` fans can write; `13_17` fans can read and react (403 FAN_AGE_RESTRICTED). The ' +
        "message goes through the moderation rules before entering the room's batch. A frozen, closed, " +
        'not yet open, or peak read-only room returns 409; the reason is in `errors` (`path: refusal`, ' +
        'with the refusal code). Slow mode: 429 with Retry-After. Anti-flood (too many messages within ' +
        '60 s, or the same message repeated): 429 with Retry-After and `refusal: flood`.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: ChatRoomParams },
      requestBody: { content: json(ChatMessageBody) },
      responses: {
        '201': { description: 'Message accepted', content: json(ChatMessageResponse) },
        '400': problem('Empty message, too long, or rejected by the rules (INVALID_PARAMS)'),
        '401': problem('Missing, invalid or expired token, or token of a deleted Profile (INVALID_KEY)'),
        '403': problem('Age band (FAN_AGE_RESTRICTED) or module not in your plan (MODULE_NOT_IN_PLAN)'),
        '404': problem('Match not found (NOT_FOUND)'),
        '409': problem(
          'Room closed for sending or active sanction (CONFLICT; reason in `errors`). Also `refusal: ' +
            'guidelines`: guidelines not accepted; custom integrations call `GET /v1/chat/guidelines` ' +
            'and `POST /v1/chat/guidelines/accept`',
        ),
        '429': problem('Slow mode, anti-flood or per-fan limit (RATE_LIMITED)'),
        '503': problem('Country policy not configured for your account (DEGRADED)'),
      },
    },
  },
  '/v1/chat/rooms/{fixtureId}/feed': {
    get: {
      summary: 'Cacheable room feed (signed-out readers and TV)',
      description:
        'The latest batches of the room, its state, reactions and the match in the chat, in a public response ' +
        'cached for 2 s (`cache-control: public, max-age=2`) and open to any origin (only what the room already ' +
        'shows everyone; nothing about the reader). The tenant goes in the URL so the cache key is per client; the ' +
        "room's `feed_url` comes ready to use. Writers stay on the stream. Requires the `live_chat` module.",
      tags: [TAG],
      requestParams: { path: ChatRoomParams, query: ChatFeedQuery },
      responses: {
        '200': { description: 'OK', content: json(ChatFeed) },
        '404': problem('Match not found (NOT_FOUND)'),
        ...keyErrors,
      },
    },
  },
  '/v1/chat/rooms/{fixtureId}/stream': {
    get: {
      summary: 'Room messages in batches (SSE)',
      description:
        'Server-Sent Events. One `chat.batch` event per batch, with `id:` = `<epoch>-<batch>` and `data: ' +
        '{"batch_id", "messages": [ChatMessage]}`; never one message at a time. Crowd mode: when the room is very busy, the batch carries ' +
        '`crowd: true`, `omitted` (how many were left out) and only a selection (up to ~15 messages, from a ' +
        'variety of authors); the rest stays in the GET, and the screen should say it shows a selection. On open you get ' +
        '`chat.state` (`{state, reason?}`; `read_only_peak` with `reason: peak` when your connection ' +
        'tier is exceeded) and `ready` with `last_event_id`. Reconnection: the `Last-Event-ID` header ' +
        '(or `?last_event_id=`) resends the batches missed from the short history; if they cannot be ' +
        'stitched together (gap beyond the history, numbering restarted), you get `chat.reset` and the ' +
        'client reloads the room with the GET. Reactions: `chat.reactions` once per second, `{delta, ' +
        'total}` (on open, the total with `snapshot: true`); use the highest `total` seen per reaction. ' +
        'Room polls: `chat.polls` on open (`{polls: [CommunityPoll], snapshot: true}`, the 5 newest) and ' +
        '`chat.poll` (`{poll: CommunityPoll}`) when a poll is launched, closed or receives a vote ' +
        '(aggregated result, at most once per second; also when it closes at its deadline); replace the ' +
        'poll by `id` (the stream already drops stale reads: a closed poll never reopens, an open one ' +
        "never loses votes). In the stream `my_option_id` is always `null`: the fan's own vote comes in " +
        'the vote response and in `GET /v1/polls/{id}`. Host highlights: `chat.highlights` ' +
        '(`{highlights: [ChatHighlight]}`, newest first, up to 5; on open with `snapshot: true`) whenever ' +
        'the host posts or takes one down; replace the list. `access_revoked` before closing when the key or ' +
        'module stops being valid. In the browser, use an SSE client over `fetch` with the publishable ' +
        'key in the header (the key never goes in the URL); at most 20 streams per publishable key and ' +
        'IP (429). Requires the `live_chat` module.',
      tags: [TAG],
      requestParams: {
        path: ChatRoomParams,
        query: z.object({
          last_event_id: z
            .string()
            .optional()
            .meta({ description: 'Same value as the Last-Event-ID header.' }),
        }),
        header: z.object({ 'last-event-id': z.string().optional() }),
      },
      responses: {
        '200': {
          description: 'SSE stream (text/event-stream)',
          content: { 'text/event-stream': { schema: z.string() } },
        },
        '404': problem('Match not found (NOT_FOUND)'),
        ...keyErrors,
        '429': problem('Stream limit per publishable key and IP (RATE_LIMITED)'),
        '503': problem('Instance connection limit (DEGRADED), with Retry-After'),
      },
    },
  },
  '/v1/chat/config': {
    get: {
      summary: 'Your default room settings',
      tags: [TAG],
      security: [{ galaxieKey: [] }],
      responses: { '200': { description: 'OK', content: json(ChatConfig) }, ...keyErrors },
    },
    put: {
      summary: 'Change your default room settings',
      description:
        'Opening and closing window, slow mode and strictness, within the Galaxie limits. `null` reverts ' +
        'to the Galaxie default. Live secret key: test keys get 403 LIVE_KEY_REQUIRED.',
      tags: [TAG],
      requestBody: { content: json(ChatConfigBody) },
      responses: {
        '200': { description: 'OK', content: json(ChatConfig) },
        '400': problem('Invalid field (INVALID_PARAMS)'),
        ...liveWriteErrors,
      },
    },
  },
};
