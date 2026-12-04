/**
 * Chat ao vivo (Sala do Jogo, épico #915, #959), schema `chat`. Uma sala por jogo e por cliente: torcidas de clientes
 * diferentes nunca se misturam. O autor da mensagem é o Perfil da base (`fan.profile`, #937); nada de usuário próprio.
 *
 * - `room`: a sala, criada sob demanda no primeiro acesso ao jogo. O estado guardado é o que a equipe ou o sistema
 *   decidiu (`open`, `frozen`, `read_only_peak`); a janela de abertura e o fim (encerrada) saem do horário do jogo e
 *   da configuração, calculados na leitura (`@galaxie/engage`, `roomState`).
 * - `message`: o texto que passou pela base de regras (#969). `visibility` = `public` (entra no lote para todos),
 *   `shadow` (só o autor vê: abuso ou Silêncio oculto) ou `hidden` (tirada pela moderação). `purge_at` vem do relógio
 *   de conteúdo da ficha do país (#954).
 * - `tenant_config`: o padrão do cliente para as salas (janela, modo lento, rigor, tipos de lance), dentro do teto da
 *   Galaxie.
 * - `game_message`: o jogo dentro do chat (#965), uma linha por lance e por jogo, igual para todos os clientes.
 *
 * `tenant_id` abre a chave primária e todos os índices, e a mensagem aponta para a sala e para o Perfil por chave
 * composta: o banco recusa mensagem de um cliente numa sala de outro, mesmo com bug no código. O jogo
 * (`core.event`) fica sem chave estrangeira: o espelho reorganiza o que é dele.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  inet,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, updatedAt } from './_shared.js';
import { tenant } from './api.js';
import { sponsor } from './engage.js';
import { fanProfile } from './fan.js';

export const chat = pgSchema('chat');

/** Estado gravado da sala. `closed` (encerrada) e `scheduled` (ainda fechada) não ficam aqui: saem do horário. */
export const CHAT_ROOM_STORED_STATES = ['open', 'frozen', 'read_only_peak'] as const;
export type ChatRoomStoredState = (typeof CHAT_ROOM_STORED_STATES)[number];

/** Rigor da sala: `strict` esconde também o palavrão leve (padrão em jogo de risco, clássico). */
export const CHAT_STRICTNESS = ['standard', 'strict'] as const;
export type ChatStrictness = (typeof CHAT_STRICTNESS)[number];

/** O que o torcedor fez na sala que entra no registro de acesso (#975). */
export const CHAT_ACCESS_KINDS = ['message', 'reaction'] as const;
export type ChatAccessKind = (typeof CHAT_ACCESS_KINDS)[number];

/** Pedido de exportação judicial (#975): esperando a Galaxie, entregue ou recusado. */
export const CHAT_LEGAL_EXPORT_STATUSES = ['pending', 'delivered', 'rejected'] as const;
export type ChatLegalExportStatus = (typeof CHAT_LEGAL_EXPORT_STATUSES)[number];

export const CHAT_MESSAGE_VISIBILITY = ['public', 'shadow', 'hidden'] as const;
export type ChatMessageVisibility = (typeof CHAT_MESSAGE_VISIBILITY)[number];

const inList = (col: string, list: readonly string[]) =>
  sql.raw(`${col} in (${list.map((v) => `'${v}'`).join(', ')})`);

const chatId = () =>
  uuid('id')
    .notNull()
    .default(sql`public.uuid_generate_v7()`);

const tenantRef = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenant.id, { onDelete: 'cascade' });

export const chatRoom = chat.table(
  'room',
  {
    tenantId: tenantRef(),
    id: chatId(),
    /** `core.event.id`, sem chave estrangeira. */
    eventId: uuid('event_id').notNull(),
    state: text('state').$type<ChatRoomStoredState>().notNull().default('open'),
    /** Segundos entre mensagens do mesmo torcedor; null = padrão do cliente. 0 desliga. */
    slowModeSeconds: integer('slow_mode_seconds'),
    /** null = padrão do cliente. */
    strictness: text('strictness').$type<ChatStrictness>(),
    /** Quem mudou o estado por último: `tenant:<prefixo>`, `galaxie:<id>`, `system`. */
    stateBy: text('state_by'),
    stateAt: timestamp('state_at', { withTimezone: true }),
    /**
     * Mensagem fixada no topo da sala pelo painel do cliente (#973). Tirar do ar pelo painel desafixa; nos outros
     * caminhos a leitura da sala só mostra a fixada enquanto ela for pública.
     */
    pinnedMessageId: uuid('pinned_message_id'),
    pinnedBy: text('pinned_by'),
    pinnedAt: timestamp('pinned_at', { withTimezone: true }),
    /** Modo escudo (#973): só torcedores antigos escrevem enquanto estiver ligado. */
    shield: boolean('shield').notNull().default(false),
    /** Cosmos como anfitriã nesta sala (#1828); null = segue o padrão do cliente (`tenant_config.cosmos_host`). */
    cosmosHost: boolean('cosmos_host'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'room_pkey', columns: [t.tenantId, t.id] }),
    uniqueIndex('room_event_uq').on(t.tenantId, t.eventId),
    check('room_state', inList('state', CHAT_ROOM_STORED_STATES)),
    check('room_strictness', sql`${t.strictness} is null or ${inList('strictness', CHAT_STRICTNESS)}`),
    check('room_slow_mode', sql`${t.slowModeSeconds} is null or ${t.slowModeSeconds} between 0 and 600`),
  ],
);

export const chatMessage = chat.table(
  'message',
  {
    tenantId: tenantRef(),
    roomId: uuid('room_id').notNull(),
    id: chatId(),
    profileId: uuid('profile_id').notNull(),
    body: text('body').notNull(),
    visibility: text('visibility').$type<ChatMessageVisibility>().notNull().default('public'),
    /** Motivos do filtro (`ScreenReason`) e se foi para a Cosmos/fila humana; sem o texto de novo. */
    flags: text('flags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Relógio de conteúdo da ficha do país (#954): depois disso a mensagem é apagada. */
    purgeAt: timestamp('purge_at', { withTimezone: true }).notNull(),
    /** Guarda legal (#1289): denunciada (ou sob suspeita de abuso infantil), não sai antes disso. */
    legalHoldUntil: timestamp('legal_hold_until', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'message_pkey', columns: [t.tenantId, t.id] }),
    foreignKey({
      name: 'message_room_fk',
      columns: [t.tenantId, t.roomId],
      foreignColumns: [chatRoom.tenantId, chatRoom.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'message_profile_fk',
      columns: [t.tenantId, t.profileId],
      foreignColumns: [fanProfile.tenantId, fanProfile.id],
    }).onDelete('cascade'),
    // últimas mensagens da sala (histórico ao entrar) e a última do torcedor (modo lento)
    index('message_room_idx').on(t.tenantId, t.roomId, t.id),
    // relatório de fim de jogo no painel da sala (#1655): só as seguradas/ocultas, sem percorrer a sala inteira
    index('message_room_held_idx')
      .on(t.tenantId, t.roomId, t.id)
      .where(sql`${t.visibility} <> 'public'`),
    index('message_author_idx').on(t.tenantId, t.roomId, t.profileId, t.createdAt),
    index('message_purge_idx').on(t.purgeAt),
    check('message_visibility', inList('visibility', CHAT_MESSAGE_VISIBILITY)),
    check('message_body_len', sql`length(${t.body}) between 1 and 2000`),
  ],
);

export const chatTenantConfig = chat.table(
  'tenant_config',
  {
    tenantId: uuid('tenant_id')
      .primaryKey()
      .references(() => tenant.id, { onDelete: 'cascade' }),
    /** Minutos antes do início em que a sala abre; null = padrão da Galaxie. */
    openBeforeMinutes: integer('open_before_minutes'),
    /** Minutos depois do fim em que a sala fecha; null = padrão da Galaxie. */
    closeAfterMinutes: integer('close_after_minutes'),
    slowModeSeconds: integer('slow_mode_seconds'),
    strictness: text('strictness').$type<ChatStrictness>(),
    /** Tipos de mensagem do jogo nas salas (#965); null = todos. */
    eventKinds: text('event_kinds').array().$type<ChatGameKind[]>(),
    /** Anti-flood: mensagens por pessoa em 60 s antes do bloqueio; null = padrão da Galaxie. */
    floodMaxPerMinute: integer('flood_max_per_minute'),
    /** Anti-flood: segundos sem poder enviar depois de passar do limite; null = padrão da Galaxie. */
    floodBlockSeconds: integer('flood_block_seconds'),
    /** Enquetes automáticas do jogo nas salas (#947); null = ligadas (padrão). */
    autoPolls: boolean('auto_polls'),
    /** Cosmos como anfitriã das salas (#1828): destaques e enquetes nos lances; null = desligada (padrão). */
    cosmosHost: boolean('cosmos_host'),
    updatedBy: text('updated_by').notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'tenant_config_open',
      sql`${t.openBeforeMinutes} is null or ${t.openBeforeMinutes} between 0 and 1440`,
    ),
    check(
      'tenant_config_close',
      sql`${t.closeAfterMinutes} is null or ${t.closeAfterMinutes} between 0 and 1440`,
    ),
    check('tenant_config_slow', sql`${t.slowModeSeconds} is null or ${t.slowModeSeconds} between 0 and 600`),
    check(
      'tenant_config_flood_max',
      sql`${t.floodMaxPerMinute} is null or ${t.floodMaxPerMinute} between 3 and 60`,
    ),
    check(
      'tenant_config_flood_block',
      sql`${t.floodBlockSeconds} is null or ${t.floodBlockSeconds} between 30 and 1800`,
    ),
    check(
      'tenant_config_strictness',
      sql`${t.strictness} is null or ${inList('strictness', CHAT_STRICTNESS)}`,
    ),
  ],
);

/**
 * Tipos de mensagem do jogo dentro do chat (#965). O cliente escolhe quais entram nas salas dele
 * (`tenant_config.event_kinds`; null = todos).
 */
export const CHAT_GAME_KINDS = ['kickoff', 'goal', 'red_card', 'var', 'half_time', 'full_time'] as const;
export type ChatGameKind = (typeof CHAT_GAME_KINDS)[number];

/** O que a mensagem do jogo mostra; o texto nos três idiomas sai disto (`@galaxie/engage`, `chat-game.ts`). */
export interface ChatGameData {
  minute: number | null;
  extra: number | null;
  /** Detalhe do fornecedor (Normal Goal, Own Goal, Penalty, Red Card, Goal cancelled...). */
  detail: string | null;
  team: { id: string; name: string; crest_url: string | null } | null;
  player: string | null;
  score: { home: number; away: number } | null;
  /** Gol anulado pelo VAR: a mensagem do gol fica, marcada como anulada (não some sem rastro). */
  cancelled?: boolean;
  /** Vermelho por segundo amarelo. */
  secondYellow?: boolean;
}

/**
 * Mensagem do jogo (gol, cartão vermelho, VAR, início, intervalo, fim), uma por lance e por jogo, igual para todos os
 * clientes (não tem dado de torcedor). `source_key` é o lance de origem (`incident:<id>`, `status:<estado>`): duas
 * instâncias que recebem a mesma mudança gravam uma vez só. Não pode ser denunciada nem apagada por moderador; o
 * cliente só escolhe os tipos.
 */
export const chatGameMessage = chat.table(
  'game_message',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`public.uuid_generate_v7()`),
    /** `core.event.id`, sem chave estrangeira. */
    eventId: uuid('event_id').notNull(),
    sourceKey: text('source_key').notNull(),
    kind: text('kind').$type<ChatGameKind>().notNull(),
    data: jsonb('data').$type<ChatGameData>().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('game_message_source_uq').on(t.eventId, t.sourceKey),
    index('game_message_event_idx').on(t.eventId, t.id),
    check('game_message_kind', inList('kind', CHAT_GAME_KINDS)),
  ],
);

/**
 * Resumo da Cosmos anfitriã no intervalo e no fim (#1828 parte 3): a vez de cada sala e momento, tomada ANTES da
 * chamada ao modelo (duas cópias da API que acham o momento novo não cobram duas vezes). `facts_hash` são os fatos que o
 * resumo leu: a correção de um lance muda o hash, o resumo velho sai do ar e a Cosmos escreve outro.
 */
export const chatCosmosSummary = chat.table(
  'cosmos_summary',
  {
    tenantId: tenantRef(),
    /** `core.event.id`, sem chave estrangeira. */
    eventId: uuid('event_id').notNull(),
    /** Chave da mensagem do jogo do momento (`status:...`). */
    sourceKey: text('source_key').notNull(),
    factsHash: text('facts_hash').notNull(),
    claimedAt: timestamp('claimed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: 'cosmos_summary_pkey', columns: [t.tenantId, t.eventId, t.sourceKey] })],
);

/** Um minuto de pico de conversa no relatório de fim de jogo, colado ao lance mais perto (se houve). */
export interface ChatRoomMoment {
  /** Início do minuto (ISO). */
  at: string;
  messages: number;
  play: { kind: ChatGameKind; minute: number | null; extra: number | null; team: string | null } | null;
}

/**
 * Pico da Sala do Jogo (#987): o maior número de pessoas ligadas ao mesmo tempo na sala e quantas conexões entraram
 * só leitura porque a faixa do cliente estourou (D6). Medido no Valkey a cada entrada e gravado de tempos em tempos
 * (só cresce: duas instâncias gravando juntas não perdem nada). Só contagem: nenhum torcedor, sessão ou IP.
 */
export const chatRoomStats = chat.table(
  'room_stats',
  {
    tenantId: tenantRef(),
    /** `core.event.id`, sem chave estrangeira. */
    eventId: uuid('event_id').notNull(),
    peakConnections: integer('peak_connections').notNull().default(0),
    peakAt: timestamp('peak_at', { withTimezone: true }),
    /** Conexões que entraram só leitura pela faixa (cada reconexão conta de novo). */
    overflowConnections: integer('overflow_connections').notNull().default(0),
    firstOverflowAt: timestamp('first_overflow_at', { withTimezone: true }),
    /**
     * Relatório de fim de jogo (#987 parte 2), fechado uma vez quando a sala fecha: o retrato fica mesmo depois que
     * as mensagens saem pelo relógio de conteúdo. Só contagem: nenhuma mensagem nem torcedor.
     */
    reportAt: timestamp('report_at', { withTimezone: true }),
    /** Mensagens que apareceram na sala (públicas) e as que o filtro ou a moderação seguraram. */
    messages: integer('messages'),
    heldMessages: integer('held_messages'),
    /** Pessoas diferentes que escreveram. */
    writers: integer('writers'),
    /** Total de reações do jogo por tipo (null: o contador já tinha expirado quando o relatório fechou). */
    reactions: jsonb('reactions').$type<Partial<Record<string, number>>>(),
    /** Minutos de mais conversa, cada um com o lance do jogo mais perto (até 3). */
    moments: jsonb('moments').$type<ChatRoomMoment[]>(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'room_stats_pkey', columns: [t.tenantId, t.eventId] }),
    index('room_stats_overflow_idx').on(t.tenantId, t.firstOverflowAt),
    check('room_stats_counts', sql`${t.peakConnections} >= 0 and ${t.overflowConnections} >= 0`),
    check(
      'room_stats_report_counts',
      sql`coalesce(${t.messages}, 0) >= 0 and coalesce(${t.heldMessages}, 0) >= 0 and coalesce(${t.writers}, 0) >= 0`,
    ),
  ],
);

/**
 * Onde vale o patrocínio do Chat ao vivo (#985): toda sala do cliente (`tenant`), as salas de uma competição ou uma
 * sala (o jogo). O patrocinador é o do cadastro único do cliente (#1021), que já recusa casa de aposta; aqui só o lugar,
 * o período, a mensagem fixada do patrocinador e a cor da marca. Na sala vale o mais específico (sala, depois
 * competição, depois o cliente inteiro), e quem vê a peça segue `sponsorVisible` (idade, país, bebida).
 */
export const CHAT_SPONSORSHIP_SCOPES = ['tenant', 'competition', 'room'] as const;
export type ChatSponsorshipScope = (typeof CHAT_SPONSORSHIP_SCOPES)[number];

export const chatSponsorship = chat.table(
  'sponsorship',
  {
    tenantId: tenantRef(),
    id: chatId(),
    sponsorId: uuid('sponsor_id').notNull(),
    scope: text('scope').$type<ChatSponsorshipScope>().notNull(),
    /** `core.event.id` na sala de um jogo, sem chave estrangeira (o espelho reorganiza o que é dele). */
    eventId: uuid('event_id'),
    /** `core.competition.id` nas salas de uma competição, sem chave estrangeira. */
    competitionId: uuid('competition_id'),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    /** Mensagem fixada do patrocinador no topo da sala (passa pela base de regras na gravação). */
    pinnedText: text('pinned_text'),
    /** Cor da marca (`#rrggbb`) na faixa do patrocinador. */
    brandColor: text('brand_color'),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'sponsorship_pkey', columns: [t.tenantId, t.id] }),
    foreignKey({
      name: 'sponsorship_sponsor_fk',
      columns: [t.tenantId, t.sponsorId],
      foreignColumns: [sponsor.tenantId, sponsor.id],
    }).onDelete('cascade'),
    index('sponsorship_event_idx').on(t.tenantId, t.eventId),
    index('sponsorship_competition_idx').on(t.tenantId, t.competitionId),
    check('sponsorship_scope', inList('scope', CHAT_SPONSORSHIP_SCOPES)),
    check(
      'sponsorship_target',
      sql`(${t.scope} = 'room' and ${t.eventId} is not null and ${t.competitionId} is null)
        or (${t.scope} = 'competition' and ${t.competitionId} is not null and ${t.eventId} is null)
        or (${t.scope} = 'tenant' and ${t.eventId} is null and ${t.competitionId} is null)`,
    ),
    check(
      'sponsorship_pinned_len',
      sql`${t.pinnedText} is null or length(${t.pinnedText}) between 1 and 200`,
    ),
    check('sponsorship_color', sql`${t.brandColor} is null or ${t.brandColor} ~ '^#[0-9a-fA-F]{6}$'`),
    check(
      'sponsorship_dates',
      sql`${t.endsAt} is null or ${t.startsAt} is null or ${t.endsAt} > ${t.startsAt}`,
    ),
  ],
);

/**
 * Aceite das Diretrizes do chat (#957, item 6.2 do Contrato base): o Torcedor aceita antes da primeira mensagem, e a
 * versão aceita fica registrada. Versão nova pede aceite de novo antes de escrever. Uma linha por Perfil e cliente
 * (a última versão aceita). Sem chave estrangeira para o Perfil, de propósito: a prova do aceite fica mesmo depois de
 * o Perfil ser apagado (decisão do Wagner, 19/11).
 */
export const chatGuidelinesAcceptance = chat.table(
  'guidelines_acceptance',
  {
    tenantId: tenantRef(),
    profileId: uuid('profile_id').notNull(),
    version: integer('version').notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'guidelines_acceptance_pkey', columns: [t.tenantId, t.profileId] }),
    check('guidelines_acceptance_version', sql`${t.version} >= 1`),
  ],
);

/**
 * Registro de acesso do chat (#975, Marco Civil art. 15): quem usou qual sala, quando e de qual IP. É o relógio de
 * acesso da ficha do país (6 meses no Brasil), separado das mensagens (relógio de conteúdo) e das decisões de
 * moderação. Só o torcedor com login gera linha (quem só lê não tem identidade a registrar). Sem chave para o
 * Perfil: o registro fica até o fim do prazo mesmo com o Perfil apagado, e sai só pelo `purge_at` (ou guarda legal).
 * Nunca é público: só a exportação judicial da Galaxie o lê.
 */
export const chatAccessLog = chat.table(
  'access_log',
  {
    tenantId: tenantRef(),
    id: chatId(),
    profileId: uuid('profile_id').notNull(),
    /** O jogo da sala (`core.event`). */
    eventId: uuid('event_id').notNull(),
    kind: text('kind').$type<ChatAccessKind>().notNull(),
    /** A mensagem enviada (`kind = message`). Sem chave: a mensagem sai antes, pelo relógio de conteúdo. */
    messageId: uuid('message_id'),
    ip: inet('ip').notNull(),
    userAgent: text('user_agent'),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    /** Relógio de acesso da ficha do país (`retention.accessLogDays`). */
    purgeAt: timestamp('purge_at', { withTimezone: true }).notNull(),
    /** Guarda por ordem judicial: não sai antes disso. */
    legalHoldUntil: timestamp('legal_hold_until', { withTimezone: true }),
  },
  (t) => [
    primaryKey({ name: 'access_log_pkey', columns: [t.tenantId, t.id] }),
    check('access_log_kind', inList('kind', CHAT_ACCESS_KINDS)),
    check('access_log_user_agent', sql`${t.userAgent} is null or length(${t.userAgent}) <= 512`),
    // exportação por torcedor, em ordem de tempo
    index('access_log_profile_idx').on(t.tenantId, t.profileId, t.at),
    index('access_log_purge_idx').on(t.purgeAt),
  ],
);

/**
 * Pedido de exportação judicial (#975): o Dono do cliente pede, com o número do processo e o órgão, os registros de um
 * torcedor num período; a equipe Galaxie confere, gera o arquivo (mensagens, IPs e horários) e marca entregue, ou
 * recusa. O pedido já preserva o registro de acesso e as mensagens do período até `hold_until` (Marco Civil, art. 15,
 * § 2º). Sai pelo relógio de decisões da ficha (`purge_at`).
 */
export const chatLegalExport = chat.table(
  'legal_export',
  {
    tenantId: tenantRef(),
    id: chatId(),
    profileId: uuid('profile_id').notNull(),
    caseRef: text('case_ref').notNull(),
    authority: text('authority').notNull(),
    periodFrom: timestamp('period_from', { withTimezone: true }).notNull(),
    periodTo: timestamp('period_to', { withTimezone: true }).notNull(),
    note: text('note'),
    /** `user:<id>` do Dono (ou `galaxie:<id>`). */
    requestedBy: text('requested_by').notNull(),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    /** Até quando o registro de acesso e as mensagens do período ficam guardados por causa deste pedido. */
    holdUntil: timestamp('hold_until', { withTimezone: true }).notNull(),
    status: text('status').$type<ChatLegalExportStatus>().notNull().default('pending'),
    decidedBy: text('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionNote: text('decision_note'),
    /** Linhas no arquivo da última geração (a geração em si fica na trilha da equipe). */
    exportedRows: integer('exported_rows'),
    /** Quem tirou o arquivo pela última vez (`galaxie:<id>`) e quando. */
    generatedBy: text('generated_by'),
    generatedAt: timestamp('generated_at', { withTimezone: true }),
    purgeAt: timestamp('purge_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'legal_export_pkey', columns: [t.tenantId, t.id] }),
    check('legal_export_status', inList('status', CHAT_LEGAL_EXPORT_STATUSES)),
    check('legal_export_case_ref', sql`length(${t.caseRef}) between 1 and 120`),
    check('legal_export_authority', sql`length(${t.authority}) between 1 and 200`),
    check('legal_export_note', sql`${t.note} is null or length(${t.note}) <= 1000`),
    check('legal_export_decision_note', sql`${t.decisionNote} is null or length(${t.decisionNote}) <= 1000`),
    check('legal_export_period', sql`${t.periodFrom} < ${t.periodTo}`),
    index('legal_export_status_idx').on(t.status, t.requestedAt),
    index('legal_export_profile_idx').on(t.tenantId, t.profileId, t.requestedAt),
    index('legal_export_purge_idx').on(t.purgeAt),
  ],
);

/**
 * Destaque do anfitrião na Sala do Jogo (#968, watch party): recado curto da equipe do cliente, mostrado no topo da
 * sala com o selo de anfitrião e o nome da marca (o mais novo vale; os anteriores ficam na lista da sala). Quem conduz
 * a sala é o cargo com `chat.host` (quadro de cargos); o torcedor nunca vê a pessoa. Tirar do ar marca `removed_at`;
 * nada é apagado. O texto passa pela base de regras do cliente na gravação, como a enquete.
 */
export const chatRoomHighlight = chat.table(
  'room_highlight',
  {
    tenantId: tenantRef(),
    id: chatId(),
    /** `core.event.id`, sem chave estrangeira. */
    eventId: uuid('event_id').notNull(),
    body: text('body').notNull(),
    /** Como o torcedor vê o anfitrião (o nome da marca na hora da publicação). */
    hostLabel: text('host_label').notNull(),
    /** Minuto do jogo na publicação, quando há lance (sincroniza o destaque com o jogo). */
    minute: integer('minute'),
    /** `user:<id>`, `galaxie:<id>` ou `cosmos` (a Cosmos como anfitriã, #1828). */
    postedBy: text('posted_by').notNull(),
    /**
     * Lance que gerou o destaque da Cosmos (a chave da mensagem do jogo, #1828): um destaque por lance e sala, mesmo
     * com várias cópias da API ouvindo o mesmo lance. null nos destaques da equipe.
     */
    cosmosKey: text('cosmos_key'),
    removedAt: timestamp('removed_at', { withTimezone: true }),
    removedBy: text('removed_by'),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'room_highlight_pkey', columns: [t.tenantId, t.id] }),
    index('room_highlight_event_idx')
      .on(t.tenantId, t.eventId, t.id.desc())
      .where(sql`${t.removedAt} is null`),
    uniqueIndex('room_highlight_cosmos_uq')
      .on(t.tenantId, t.eventId, t.cosmosKey)
      .where(sql`${t.cosmosKey} is not null`),
    check('room_highlight_body_len', sql`length(${t.body}) between 1 and 280`),
    check('room_highlight_label_len', sql`length(${t.hostLabel}) between 1 and 40`),
    check('room_highlight_minute', sql`${t.minute} is null or ${t.minute} between 0 and 200`),
    check('room_highlight_removed', sql`(${t.removedAt} is null) = (${t.removedBy} is null)`),
  ],
);
