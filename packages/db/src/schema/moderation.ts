/**
 * Fila única da moderação (#953, B8), no schema `engage`. As regras ficam em `@galaxie/engage` (`moderation-queue`).
 *
 * - `moderation_case`: a fila. Denúncia, conteúdo segurado pelo filtro (B7), sugestão da Cosmos e apelação, um caso
 *   aberto por conteúdo. Guarda o conteúdo original até o relógio de conteúdo removido da ficha do país (D5).
 * - `moderation_report`: cada denúncia; um torcedor denuncia o mesmo conteúdo uma vez só.
 * - `fan_block`: bloqueio de torcedor a torcedor (Apple 1.2, Google Play).
 * - `moderation_sanction`: a Escada aplicada a um Perfil (ou estendida à Conta).
 * - `moderation_appeal`: uma apelação por punição e etapa.
 * - `moderation_audit`: registro imutável. Um gatilho recusa UPDATE, DELETE e TRUNCATE; só o expurgo por relógio
 *   (`engage.moderation_purge = on` na transação, e só o que venceu) e a exclusão do torcedor
 *   (`engage.moderation_erasure = on`, só apagar o conteúdo) passam.
 */
import { sql } from 'drizzle-orm';
import {
  type PgTableExtraConfigValue,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, pkUuidV7, updatedAt } from './_shared.js';
import { tenant } from './api.js';
import { engage } from './engage.js';
import { fanAccount, fanProfile } from './fan.js';

const tenantRef = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenant.id, { onDelete: 'cascade' });

const inList = (col: unknown, list: readonly string[]) =>
  sql`${col} in (${sql.raw(list.map((v) => `'${v}'`).join(', '))})`;

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const MODERATION_TARGETS = [
  'message',
  'comment',
  'post',
  'profile',
  'community_name',
  'league_name',
  'behavior',
] as const;
export const MODERATION_REASONS = [
  'hate',
  'harassment',
  'threat',
  'sexual',
  'spam',
  'betting',
  'personal_data',
  'other',
  'underage',
] as const;
export const MODERATION_SOURCES = ['report', 'filter', 'cosmos', 'appeal'] as const;
export const MODERATION_CASE_STATUSES = ['open', 'resolved', 'dismissed'] as const;
export const MODERATION_MODULES = ['chat', 'communities', 'gamification', 'shopping', 'profile'] as const;
export const MODERATION_LEVELS = ['warning', 'mute', 'suspension', 'expulsion', 'ban'] as const;
export const MODERATION_SCOPES = ['place', 'community', 'tenant'] as const;
export const MODERATION_DECIDERS = ['person', 'cosmos', 'galaxie', 'system'] as const;
export const MODERATION_APPEAL_STATUSES = ['pending', 'upheld', 'overturned'] as const;

export const moderationCase = engage.table(
  'moderation_case',
  {
    id: pkUuidV7(),
    tenantId: tenantRef(),
    source: text('source').notNull(),
    targetType: text('target_type').notNull(),
    /** Id do conteúdo no módulo (mensagem, post...) ou do Perfil. */
    targetId: text('target_id').notNull(),
    /** Autor do conteúdo (ou o Perfil denunciado). */
    targetProfileId: uuid('target_profile_id'),
    module: text('module').notNull(),
    room: text('room'),
    community: text('community'),
    reasons: text('reasons')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    severity: integer('severity').notNull(),
    reportCount: integer('report_count').notNull().default(0),
    status: text('status').notNull().default('open'),
    /** Oculto até a revisão (N denúncias ou filtro). */
    hiddenAt: ts('hidden_at'),
    /** Conteúdo original, para a revisão e a auditoria. Sai no relógio de conteúdo removido. */
    content: text('content'),
    contentPurgeAt: ts('content_purge_at'),
    /** O que o filtro ou a Cosmos disseram (categorias, nota). Nunca dado pessoal. */
    detail: jsonb('detail').$type<Record<string, unknown>>(),
    /** Apelação: a punição apelada. */
    sanctionId: uuid('sanction_id'),
    resolvedAt: ts('resolved_at'),
    resolvedBy: text('resolved_by'),
    /** Relógio de decisões: o caso resolvido sai do banco depois disso. */
    purgeAt: ts('purge_at'),
    /** Suspeita de abuso infantil (#1289): a denúncia às autoridades é obrigatória antes de fechar o caso. */
    childSafety: boolean('child_safety').notNull().default(false),
    /**
     * Guarda legal (#1289): até aqui nada do caso sai, nem pelo relógio nem por pedido de exclusão do titular. Começa na
     * suspeita (preservação) e conta da denúncia, pelo `legalHoldDays` da ficha do país.
     */
    legalHoldUntil: ts('legal_hold_until'),
    authorityReportedAt: ts('authority_reported_at'),
    /** `user:<id>` ou `galaxie:<id>`: só o admin do cliente e a equipe Galaxie denunciam. */
    authorityReportedBy: text('authority_reported_by'),
    /** Protocolo ou número da denúncia no órgão (opcional). */
    authorityReference: text('authority_reference'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t): PgTableExtraConfigValue[] => [
    uniqueIndex('moderation_case_tenant_id_uq').on(t.tenantId, t.id),
    foreignKey({
      name: 'moderation_case_target_profile_fk',
      columns: [t.tenantId, t.targetProfileId],
      foreignColumns: [fanProfile.tenantId, fanProfile.id],
    }).onDelete('cascade'),
    // apelação: o caso sai com a punição apelada
    foreignKey({
      name: 'moderation_case_sanction_fk',
      columns: [t.tenantId, t.sanctionId],
      foreignColumns: [moderationSanction.tenantId, moderationSanction.id],
    }).onDelete('cascade'),
    // um caso aberto por conteúdo: a denúncia, o filtro e a Cosmos somam no mesmo
    uniqueIndex('moderation_case_open_target_uq')
      .on(t.tenantId, t.targetType, t.targetId)
      .where(sql`${t.status} = 'open' and ${t.source} <> 'appeal'`),
    index('moderation_case_queue_idx').on(t.tenantId, t.status, t.severity.desc(), t.createdAt),
    // casos de uma sala (relatório de fim de jogo do chat, filtro da fila por sala) sem varrer os do cliente (#1655)
    index('moderation_case_room_idx')
      .on(t.tenantId, t.room)
      .where(sql`${t.room} is not null`),
    // denúncias recebidas por um Perfil (resumo do painel do responsável, #1111) sem varrer os casos do cliente
    index('moderation_case_target_profile_idx')
      .on(t.tenantId, t.targetProfileId)
      .where(sql`${t.targetProfileId} is not null`),
    index('moderation_case_purge_idx').on(t.purgeAt),
    // relatório de transparência do mês (#1707): casos abertos no período, sem ler o histórico do cliente
    index('moderation_case_created_idx').on(t.tenantId, t.createdAt),
    check('moderation_case_source', inList(t.source, MODERATION_SOURCES)),
    check('moderation_case_target', inList(t.targetType, MODERATION_TARGETS)),
    check('moderation_case_module', inList(t.module, MODERATION_MODULES)),
    check('moderation_case_status', inList(t.status, MODERATION_CASE_STATUSES)),
    check('moderation_case_target_id', sql`length(${t.targetId}) between 1 and 200`),
    check('moderation_case_content', sql`${t.content} is null or length(${t.content}) <= 10000`),
    check('moderation_case_appeal', sql`(${t.source} = 'appeal') = (${t.sanctionId} is not null)`),
    check(
      'moderation_case_authority_ref',
      sql`${t.authorityReference} is null or length(${t.authorityReference}) between 1 and 200`,
    ),
    check(
      'moderation_case_authority_report',
      sql`(${t.authorityReportedAt} is null) = (${t.authorityReportedBy} is null)`,
    ),
  ],
);

export const moderationReport = engage.table(
  'moderation_report',
  {
    id: pkUuidV7(),
    tenantId: tenantRef(),
    caseId: uuid('case_id').notNull(),
    reporterProfileId: uuid('reporter_profile_id').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    reason: text('reason').notNull(),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: 'moderation_report_case_fk',
      columns: [t.tenantId, t.caseId],
      foreignColumns: [moderationCase.tenantId, moderationCase.id],
    }).onDelete('cascade'),
    // uma denúncia por torcedor em cada caso (caso dispensado e denunciado de novo abre outro caso); serve também a
    // busca por (tenant_id, case_id), que tinha índice próprio até a 0304 (#2100)
    uniqueIndex('moderation_report_once_uq').on(t.tenantId, t.caseId, t.reporterProfileId),
    foreignKey({
      name: 'moderation_report_reporter_fk',
      columns: [t.tenantId, t.reporterProfileId],
      foreignColumns: [fanProfile.tenantId, fanProfile.id],
    }).onDelete('cascade'),
    index('moderation_report_reporter_idx').on(t.tenantId, t.reporterProfileId, t.createdAt),
    // relatório de transparência do mês (#1707)
    index('moderation_report_created_idx').on(t.tenantId, t.createdAt),
    check('moderation_report_reason', inList(t.reason, MODERATION_REASONS)),
    check('moderation_report_note', sql`${t.note} is null or length(${t.note}) <= 500`),
    // a mesma lista do moderation_case (#2102)
    check('moderation_report_target', inList(t.targetType, MODERATION_TARGETS)),
  ],
);

export const fanBlock = engage.table(
  'fan_block',
  {
    tenantId: tenantRef(),
    blockerProfileId: uuid('blocker_profile_id').notNull(),
    blockedProfileId: uuid('blocked_profile_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'fan_block_pkey', columns: [t.tenantId, t.blockerProfileId, t.blockedProfileId] }),
    foreignKey({
      name: 'fan_block_blocker_fk',
      columns: [t.tenantId, t.blockerProfileId],
      foreignColumns: [fanProfile.tenantId, fanProfile.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fan_block_blocked_fk',
      columns: [t.tenantId, t.blockedProfileId],
      foreignColumns: [fanProfile.tenantId, fanProfile.id],
    }).onDelete('cascade'),
    index('fan_block_blocked_idx').on(t.tenantId, t.blockedProfileId),
    check('fan_block_self', sql`${t.blockerProfileId} <> ${t.blockedProfileId}`),
  ],
);

export const moderationSanction = engage.table(
  'moderation_sanction',
  {
    id: pkUuidV7(),
    tenantId: tenantRef(),
    profileId: uuid('profile_id').notNull(),
    /** Estendida à Conta (abuso continuou em outro Perfil): vale para todos os Perfis da Conta. */
    accountId: uuid('account_id'),
    level: text('level').notNull(),
    /** Silêncio oculto. */
    hidden: boolean('hidden').notNull().default(false),
    scope: text('scope').notNull(),
    scopeId: text('scope_id'),
    reason: text('reason').notNull(),
    caseId: uuid('case_id'),
    decidedBy: text('decided_by').notNull(),
    decidedByKind: text('decided_by_kind').notNull(),
    startsAt: ts('starts_at').notNull().defaultNow(),
    endsAt: ts('ends_at'),
    revokedAt: ts('revoked_at'),
    revokedBy: text('revoked_by'),
    purgeAt: ts('purge_at').notNull(),
    createdAt: createdAt(),
  },
  (t): PgTableExtraConfigValue[] => [
    uniqueIndex('moderation_sanction_tenant_id_uq').on(t.tenantId, t.id),
    foreignKey({
      name: 'moderation_sanction_profile_fk',
      columns: [t.tenantId, t.profileId],
      foreignColumns: [fanProfile.tenantId, fanProfile.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'moderation_sanction_account_fk',
      columns: [t.tenantId, t.accountId],
      foreignColumns: [fanAccount.tenantId, fanAccount.id],
    }).onDelete('cascade'),
    // o expurgo não apaga caso que uma punição ainda usa
    foreignKey({
      name: 'moderation_sanction_case_fk',
      columns: [t.tenantId, t.caseId],
      foreignColumns: [moderationCase.tenantId, moderationCase.id],
    }),
    index('moderation_sanction_profile_idx').on(t.tenantId, t.profileId),
    // relatório de transparência do mês (#1707)
    index('moderation_sanction_created_idx').on(t.tenantId, t.createdAt),
    index('moderation_sanction_account_idx')
      .on(t.tenantId, t.accountId)
      .where(sql`${t.accountId} is not null`),
    check('moderation_sanction_level', inList(t.level, MODERATION_LEVELS)),
    check('moderation_sanction_scope', inList(t.scope, MODERATION_SCOPES)),
    check('moderation_sanction_decider', inList(t.decidedByKind, MODERATION_DECIDERS)),
    check(
      'moderation_sanction_hidden',
      sql`not ${t.hidden} or (${t.level} = 'mute' and ${t.endsAt} is not null)`,
    ),
    check('moderation_sanction_hidden_person', sql`not ${t.hidden} or ${t.decidedByKind} = 'person'`),
    check('moderation_sanction_reason', sql`length(${t.reason}) between 1 and 500`),
    check('moderation_sanction_dates', sql`${t.endsAt} is null or ${t.endsAt} > ${t.startsAt}`),
    // a poda procura a punição do caso (#2101)
    index('moderation_sanction_case_idx')
      .on(t.tenantId, t.caseId)
      .where(sql`${t.caseId} is not null`),
  ],
);

export const moderationAppeal = engage.table(
  'moderation_appeal',
  {
    id: pkUuidV7(),
    tenantId: tenantRef(),
    sanctionId: uuid('sanction_id').notNull(),
    stage: smallint('stage').notNull(),
    statement: text('statement'),
    status: text('status').notNull().default('pending'),
    /** `team` (equipe do cliente) ou `galaxie` (fila de segunda apelação da Galaxie). */
    route: text('route').notNull(),
    dueAt: ts('due_at').notNull(),
    caseId: uuid('case_id'),
    decidedBy: text('decided_by'),
    decidedByKind: text('decided_by_kind'),
    decidedAt: ts('decided_at'),
    decisionNote: text('decision_note'),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: 'moderation_appeal_sanction_fk',
      columns: [t.tenantId, t.sanctionId],
      foreignColumns: [moderationSanction.tenantId, moderationSanction.id],
    }).onDelete('cascade'),
    uniqueIndex('moderation_appeal_stage_uq').on(t.tenantId, t.sanctionId, t.stage),
    foreignKey({
      name: 'moderation_appeal_case_fk',
      columns: [t.tenantId, t.caseId],
      foreignColumns: [moderationCase.tenantId, moderationCase.id],
    }).onDelete('cascade'),
    // relatório de transparência do mês (#1707): apelações abertas e julgadas no período
    index('moderation_appeal_created_idx').on(t.tenantId, t.createdAt),
    index('moderation_appeal_decided_idx')
      .on(t.tenantId, t.decidedAt)
      .where(sql`${t.decidedAt} is not null`),
    index('moderation_appeal_galaxie_idx')
      .on(t.dueAt)
      .where(sql`${t.route} = 'galaxie' and ${t.status} = 'pending'`),
    check('moderation_appeal_stage', sql`${t.stage} in (1, 2)`),
    check('moderation_appeal_status', inList(t.status, MODERATION_APPEAL_STATUSES)),
    check('moderation_appeal_route', sql`${t.route} in ('team', 'galaxie')`),
    check(
      'moderation_appeal_second_person',
      sql`${t.stage} = 1 or ${t.decidedByKind} is distinct from 'cosmos'`,
    ),
    check('moderation_appeal_statement', sql`${t.statement} is null or length(${t.statement}) <= 1000`),
    check(
      'moderation_appeal_decided',
      sql`(${t.status} = 'pending') = (${t.decidedAt} is null) and (${t.status} = 'pending') = (${t.decidedBy} is null)`,
    ),
    check(
      'moderation_appeal_decision_note',
      sql`${t.decisionNote} is null or length(${t.decisionNote}) <= 2000`,
    ),
  ],
);

/**
 * Nota interna da equipe do cliente sobre um torcedor (ficha do usuário, #973). O torcedor não vê. Só recebe linhas
 * novas: corrigir é escrever outra nota. Sai no relógio de decisões da ficha do país, como a auditoria.
 */
export const moderationNote = engage.table(
  'moderation_note',
  {
    id: pkUuidV7(),
    tenantId: tenantRef(),
    profileId: uuid('profile_id').notNull(),
    body: text('body').notNull(),
    /** `user:<id>` ou `galaxie:<id>`, como na auditoria. */
    author: text('author').notNull(),
    purgeAt: ts('purge_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: 'moderation_note_profile_fk',
      columns: [t.tenantId, t.profileId],
      foreignColumns: [fanProfile.tenantId, fanProfile.id],
    }).onDelete('cascade'),
    index('moderation_note_profile_idx').on(t.tenantId, t.profileId, t.createdAt),
    index('moderation_note_purge_idx').on(t.purgeAt),
    check('moderation_note_body_len', sql`length(${t.body}) between 1 and 1000`),
  ],
);

export const moderationAudit = engage.table(
  'moderation_audit',
  {
    id: pkUuidV7(),
    tenantId: tenantRef(),
    /** `user:<id>`, `cosmos`, `galaxie:<id>`, `fan:<perfil>` ou `system`. */
    actor: text('actor').notNull(),
    actorKind: text('actor_kind').notNull(),
    /** `report`, `hide`, `sanction`, `revoke`, `appeal`, `appeal.decide`, `case.resolve`, `case.dismiss`... */
    action: text('action').notNull(),
    subjectProfileId: uuid('subject_profile_id'),
    caseId: uuid('case_id'),
    sanctionId: uuid('sanction_id'),
    appealId: uuid('appeal_id'),
    reason: text('reason'),
    /** Régua vigente na hora (limite de ocultar, ficha do país, versão das listas). */
    rules: jsonb('rules').$type<Record<string, unknown>>(),
    /** Conteúdo original. Sai no relógio de conteúdo removido ou na exclusão do torcedor. */
    content: text('content'),
    contentPurgeAt: ts('content_purge_at'),
    /** Relógio de decisões: a linha sai depois disso. */
    purgeAt: ts('purge_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('moderation_audit_tenant_idx').on(t.tenantId, t.createdAt),
    index('moderation_audit_subject_idx').on(t.tenantId, t.subjectProfileId),
    index('moderation_audit_purge_idx').on(t.purgeAt),
    check('moderation_audit_actor_kind', inList(t.actorKind, [...MODERATION_DECIDERS, 'fan'])),
    check('moderation_audit_action', sql`length(${t.action}) between 1 and 40`),
  ],
);
