/**
 * Identidade do torcedor (#937, arquitetura 01 "Modelo de dados"). O cliente é o controlador e o Galaxie o
 * operador: guardamos só o id que o cliente nos dá (pseudônimo), o Apelido, o avatar, a faixa etária, o país e
 * o idioma. Nunca e-mail, documento, telefone, senha ou data de nascimento.
 *
 * - **Conta** (`account`): a conta do cliente, com o aviso de Titular adulto (`yes`, `no`, `unknown`). O Prêmio
 *   vai para o Titular; sem a informação, fica "pendente com o cliente".
 * - **Perfil** (`profile`): quem palpita, pontua e escreve. Uma Conta pode ter vários Perfis, cada um com a
 *   própria faixa. Um Perfil por cliente, o mesmo em todas as Comunidades.
 * - **Registro de exclusão** (`erasure_log`): ids internos apagados, para repetir a exclusão depois de um
 *   restore de backup. Não guarda o id do cliente nem o Apelido.
 *
 * `tenant_id` abre a chave primária e todos os índices, e o Perfil aponta para a Conta por chave composta
 * `(tenant_id, account_id)`: o banco recusa vínculo entre clientes diferentes, mesmo com bug no código.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  jsonb,
  pgSchema,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, updatedAt } from './_shared.js';
import { tenant } from './api.js';

export const fan = pgSchema('fan');

/** Faixa etária informada pela plataforma do cliente (D1 da revisão dos épicos). */
export const FAN_AGE_BANDS = ['under13', '13_17', '18plus'] as const;
export type FanAgeBand = (typeof FAN_AGE_BANDS)[number];

/**
 * Faixa fina (#1105), para os limites de 14 e 16 anos da ficha por país. A coluna `age_band` guarda a faixa larga
 * (as rotas de hoje leem só ela); `age_band_detail` guarda a fina, null em Perfil gravado antes do #1105.
 */
export const FAN_AGE_BANDS_DETAIL = ['under13', '13', '14_15', '16_17', '18plus'] as const;
export type FanAgeBandDetail = (typeof FAN_AGE_BANDS_DETAIL)[number];

/** Faixa larga da faixa fina. */
export const coarseAgeBand = (band: FanAgeBandDetail): FanAgeBand =>
  band === 'under13' || band === '18plus' ? band : '13_17';

/** Como o cliente comprovou a idade (#1105, #1109): declarada, estimada ou verificada. */
export const FAN_AGE_ASSURANCE = ['self', 'estimated', 'verified'] as const;
export type FanAgeAssurance = (typeof FAN_AGE_ASSURANCE)[number];

/** Autorização do responsável legal (#1105, #1108). */
export const FAN_GUARDIAN_STATUS = ['none', 'pending', 'granted', 'revoked'] as const;
export type FanGuardianStatus = (typeof FAN_GUARDIAN_STATUS)[number];

/** O Titular da Conta é adulto? `unknown` = o cliente não disse (Prêmio fica pendente com o cliente). */
export const FAN_HOLDER_ADULT = ['yes', 'no', 'unknown'] as const;
export type FanHolderAdult = (typeof FAN_HOLDER_ADULT)[number];

/**
 * Campos do Perfil que o torcedor escolhe mostrar ou esconder dos outros torcedores. Os cosméticos (`frame`,
 * `background`, `title`, `showcase`, #1747) aparecem para os outros quando não estão `private`; Perfil de menor fica
 * privado para os outros em tudo (#1107).
 */
export const FAN_VISIBLE_FIELDS = [
  'avatar',
  'favorite_team',
  'level',
  'badges',
  'frame',
  'background',
  'title',
  'showcase',
] as const;
export type FanVisibleField = (typeof FAN_VISIBLE_FIELDS)[number];
export type FanVisibility = Partial<Record<FanVisibleField, 'public' | 'private'>>;

/**
 * Foto de perfil na moderação de imagem (#1025): `pending` (esperando a Cosmos), `visible` (liberada) ou `held`
 * (fora do ar até a equipe decidir). Só o próprio torcedor vê a foto que não está `visible`.
 */
export const FAN_AVATAR_STATUS = ['pending', 'visible', 'held', 'removed'] as const;
export type FanAvatarStatus = (typeof FAN_AVATAR_STATUS)[number];

const fanId = () =>
  uuid('id')
    .notNull()
    .default(sql`public.uuid_generate_v7()`);

const tenantRef = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenant.id, { onDelete: 'cascade' });

export const fanAccount = fan.table(
  'account',
  {
    tenantId: tenantRef(),
    id: fanId(),
    /** Id da Conta no sistema do cliente (pseudônimo; nunca e-mail ou documento). */
    externalAccountId: text('external_account_id').notNull(),
    holderAdult: text('holder_adult').$type<FanHolderAdult>().notNull().default('unknown'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'account_pkey', columns: [t.tenantId, t.id] }),
    uniqueIndex('account_external_uq').on(t.tenantId, t.externalAccountId),
    check('account_holder_adult', sql`${t.holderAdult} in ('yes', 'no', 'unknown')`),
    check('account_external_len', sql`length(${t.externalAccountId}) between 1 and 128`),
  ],
);

export const fanProfile = fan.table(
  'profile',
  {
    tenantId: tenantRef(),
    id: fanId(),
    accountId: uuid('account_id').notNull(),
    /** Id do Perfil no sistema do cliente; null depois da exclusão. */
    externalProfileId: text('external_profile_id'),
    /** Apelido; null depois da exclusão. */
    nickname: text('nickname'),
    avatarUrl: text('avatar_url'),
    /** Estado da foto na moderação de imagem; null = sem foto, ou foto gravada antes do #1025 (ainda não vista). */
    avatarStatus: text('avatar_status').$type<FanAvatarStatus>(),
    /** Id da foto na moderação (o alvo do caso na fila); muda a cada foto nova. */
    avatarRef: text('avatar_ref'),
    /** sha256 da imagem que recebeu a decisão: a mesma imagem numa URL nova herda a decisão. */
    avatarHash: text('avatar_hash'),
    /** Quando a foto entrou em `pending` ou recebeu a decisão. */
    avatarCheckedAt: timestamp('avatar_checked_at', { withTimezone: true }),
    ageBand: text('age_band').$type<FanAgeBand>().notNull(),
    /** Faixa fina (#1105); null = Perfil gravado antes, só com a faixa larga. */
    ageBandDetail: text('age_band_detail').$type<FanAgeBandDetail>(),
    /** Comprovação da idade declarada pelo cliente; sem o bloco no pedido, `self`. */
    ageAssurance: text('age_assurance').$type<FanAgeAssurance>().notNull().default('self'),
    ageAssuranceAt: timestamp('age_assurance_at', { withTimezone: true }),
    /** Quem estimou ou verificou (nome do fornecedor, nunca o resultado nem o documento). */
    ageAssuranceProvider: text('age_assurance_provider'),
    guardianStatus: text('guardian_status').$type<FanGuardianStatus>().notNull().default('none'),
    /** Id da autorização guardada no Galaxie (#1108); sem ele, a prova é do cliente (contrato B11). */
    guardianConsentId: text('guardian_consent_id'),
    /**
     * Recursos que o responsável autorizou no fluxo da Galaxie (#1108): `read`, `predict`, `earnPoints`, `ranking`.
     * null = autorização sem lista (declarada pelo cliente, que cobre o que a faixa permite) ou sem autorização.
     */
    guardianFeatures: text('guardian_features').array(),
    /**
     * Limite de uso por dia, em minutos, que o responsável escolheu no painel (#1111). Só com a autorização da Galaxie;
     * nasce com `GUARDIAN_DAILY_MINUTES_DEFAULT` (2 h, decisão do Wagner em 03/12/2026). null = sem limite.
     */
    guardianDailyMinutes: smallint('guardian_daily_minutes'),
    /** A conta do menor está vinculada à do responsável no sistema do cliente. */
    guardianLinked: boolean('guardian_linked').notNull().default(false),
    /**
     * Faixa desceu de `18plus` para menor: as ações de adulto ficam congeladas e o caso vai para a fila de
     * moderação. Só a correção da faixa (#1110) libera.
     */
    ageFrozenAt: timestamp('age_frozen_at', { withTimezone: true }),
    /**
     * A equipe do cliente pediu comprovação de idade por denúncia (#1376): sem comprovação feita depois disso em 7 dias
     * (`AGE_PROOF_DAYS`), a faixa congela. null = nada pedido.
     */
    ageProofRequestedAt: timestamp('age_proof_requested_at', { withTimezone: true }),
    /** ISO 3166-1 alfa-2, maiúsculo. */
    country: text('country').notNull(),
    locale: text('locale').notNull(),
    /** Time do coração (`core.participant.id`), sem chave estrangeira: o espelho reorganiza o que é dele. */
    favoriteTeamId: uuid('favorite_team_id'),
    /**
     * Quando o time do coração atual foi escolhido (null = antes de existir a coluna). A Gamificação ignora o time
     * escolhido depois do início do jogo, para ninguém trocar de time e ganhar o lance que já aconteceu (#1277).
     */
    favoriteTeamSince: timestamp('favorite_team_since', { withTimezone: true }),
    /**
     * O time do coração anterior e quando ele foi escolhido, guardados na troca. A varredura de momentos roda depois
     * do jogo: quem trocou de time entre o início do jogo e a varredura ainda conta os lances pelo time que valia no
     * início (#1277).
     */
    favoriteTeamPrevId: uuid('favorite_team_prev_id'),
    favoriteTeamPrevSince: timestamp('favorite_team_prev_since', { withTimezone: true }),
    /**
     * Piloto ou lutador do coração (#1286), `core.participant.id` de `kind` `driver` ou `fighter`, sem chave
     * estrangeira como o time. Escolhido depois do início da corrida ou da luta, não vale para ela.
     */
    favoritePersonId: uuid('favorite_person_id'),
    favoritePersonSince: timestamp('favorite_person_since', { withTimezone: true }),
    /**
     * Fuso do torcedor (IANA, #1286), vindo do token do cliente ou do app. Quando presente, `where.local_hour` e
     * `weekday` usam ele no lugar do fuso do programa.
     */
    timeZone: text('time_zone'),
    visibility: jsonb('visibility').$type<FanVisibility>().notNull().default({}),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'profile_pkey', columns: [t.tenantId, t.id] }),
    foreignKey({
      name: 'profile_account_fk',
      columns: [t.tenantId, t.accountId],
      foreignColumns: [fanAccount.tenantId, fanAccount.id],
    }).onDelete('cascade'),
    uniqueIndex('profile_external_uq')
      .on(t.tenantId, t.accountId, t.externalProfileId)
      .where(sql`${t.externalProfileId} is not null`),
    index('profile_account_idx').on(t.tenantId, t.accountId),
    // a varredura de hora em hora dos pedidos de comprovação de idade (dueAgeProofs, #1754): só quem tem pedido
    index('profile_age_proof_idx')
      .on(t.ageProofRequestedAt, t.id)
      .where(sql`${t.ageProofRequestedAt} is not null and ${t.deletedAt} is null`),
    check('profile_age_band', sql`${t.ageBand} in ('under13', '13_17', '18plus')`),
    check('profile_country', sql`${t.country} ~ '^[A-Z]{2}$'`),
    check(
      'profile_time_zone',
      sql`${t.timeZone} is null or (${t.timeZone} ~ '^[A-Za-z]+(/[A-Za-z0-9_+-]+){0,2}$' and length(${t.timeZone}) <= 64)`,
    ),
    check(
      'profile_avatar_status',
      sql`${t.avatarStatus} is null or ${t.avatarStatus} in ('pending', 'visible', 'held', 'removed')`,
    ),
    check(
      'profile_age_band_detail',
      sql`${t.ageBandDetail} is null or ${t.ageBandDetail} in ('under13', '13', '14_15', '16_17', '18plus')`,
    ),
    check('profile_age_assurance', sql`${t.ageAssurance} in ('self', 'estimated', 'verified')`),
    check(
      'profile_age_assurance_provider',
      sql`${t.ageAssuranceProvider} is null or length(${t.ageAssuranceProvider}) between 1 and 64`,
    ),
    check('profile_guardian_status', sql`${t.guardianStatus} in ('none', 'pending', 'granted', 'revoked')`),
    check(
      'profile_guardian_consent',
      sql`${t.guardianConsentId} is null or length(${t.guardianConsentId}) between 1 and 128`,
    ),
    // a lista só existe com a autorização concedida, e sempre com `read` (#1108)
    check(
      'profile_guardian_features',
      sql`${t.guardianFeatures} is null or (guardian_status = 'granted' and 'read' = any(guardian_features) and guardian_features <@ array['read', 'predict', 'earnPoints', 'ranking']::text[])`,
    ),
    check(
      'profile_guardian_daily_minutes',
      sql`${t.guardianDailyMinutes} is null or ${t.guardianDailyMinutes} between 15 and 1440`,
    ),
    // excluído não guarda nada que identifique; ativo sempre tem o id do cliente
    check(
      'profile_erased',
      sql`(${t.deletedAt} is null and ${t.externalProfileId} is not null) or (${t.deletedAt} is not null and ${t.externalProfileId} is null and ${t.nickname} is null and ${t.avatarUrl} is null)`,
    ),
  ],
);

export const fanErasureLog = fan.table(
  'erasure_log',
  {
    tenantId: tenantRef(),
    id: fanId(),
    profileId: uuid('profile_id').notNull(),
    accountId: uuid('account_id').notNull(),
    /** Quem pediu: `key:<prefixo da chave secreta>` ou `galaxie:<id>`. */
    requestedBy: text('requested_by').notNull(),
    erasedAt: timestamp('erased_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'erasure_log_pkey', columns: [t.tenantId, t.id] }),
    index('erasure_log_profile_idx').on(t.tenantId, t.profileId),
  ],
);

/**
 * Carteira de pontos (#938, B6). Uma por Perfil e **programa** (cliente + país). Duas grandezas separadas:
 *
 * - **Pontos**: só sobem (Palpites, Conquistas, presença, enquete, trivia) e definem Nível e Ranking. Só caem por
 *   estorno do evento que os deu (gol anulado, palpite recalculado).
 * - **Saldo**: o que se pode gastar na Vitrine opcional. Sobe junto com os Pontos; trocar gasta só o Saldo, nunca
 *   os Pontos nem o Ranking.
 *
 * Compra e clique na loja nunca creditam: a origem `shopping` é recusada pelo banco. Pontos não se compram, não se
 * transferem entre torcedores e não viram dinheiro. O valor do ponto, a validade e o resgate são da Gamificação
 * (#928); aqui ficam só a carteira, o extrato e o serviço `credit`/`debit`/`revert` (`@galaxie/db/fan-wallet`).
 */
export const FAN_POINTS_REASONS = [
  'prediction',
  'achievement',
  'presence',
  'poll',
  'trivia',
  'adjustment',
  'redeem',
  'revert',
] as const;
export type FanPointsReason = (typeof FAN_POINTS_REASONS)[number];

/** Módulos que creditam pontos. `shopping` fica de fora de propósito (compra nunca dá ponto). */
export const FAN_POINTS_SOURCES = [
  'live_chat',
  'communities',
  'gamification',
  'cosmos_ai',
  'galaxie',
] as const;
export type FanPointsSource = (typeof FAN_POINTS_SOURCES)[number];

const inList = (col: unknown, list: readonly string[]) =>
  sql.raw(`${String(col)} in (${list.map((v) => `'${v}'`).join(', ')})`);

/**
 * Saldo (#1632): `fan.wallet.balance`, `fan.points_ledger.balance_delta` e `balance_after` já saíram do schema e esperam
 * o DROP do PR `contrair` do #1733 (`pending-drops.txt`), para nenhum insert da versão no ar nomear coluna que some
 * (#1928). As CHECKs que citam essas colunas continuam no banco até lá: o schema as repete pelo nome, com o mesmo
 * texto, e elas saem junto com as colunas.
 */
const WALLET_BALANCE = sql.raw('"fan"."wallet"."balance"');
const LEDGER_BALANCE_DELTA = sql.raw('"fan"."points_ledger"."balance_delta"');
const LEDGER_BALANCE_AFTER = sql.raw('"fan"."points_ledger"."balance_after"');

export const fanWallet = fan.table(
  'wallet',
  {
    tenantId: tenantRef(),
    profileId: uuid('profile_id').notNull(),
    /** País do programa (ISO 3166-1 alfa-2): Pontos e Ranking são por cliente e país. */
    programCountry: text('program_country').notNull(),
    points: bigint('points', { mode: 'number' }).notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'wallet_pkey', columns: [t.tenantId, t.profileId, t.programCountry] }),
    foreignKey({
      name: 'wallet_profile_fk',
      columns: [t.tenantId, t.profileId],
      foreignColumns: [fanProfile.tenantId, fanProfile.id],
    }).onDelete('cascade'),
    check('wallet_country', sql`${t.programCountry} ~ '^[A-Z]{2}$'`),
    check('wallet_points_nonneg', sql`${t.points} >= 0`),
    check('wallet_balance_nonneg', sql`${WALLET_BALANCE} >= 0`),
  ],
);

export const fanPointsLedger = fan.table(
  'points_ledger',
  {
    tenantId: tenantRef(),
    id: fanId(),
    profileId: uuid('profile_id').notNull(),
    programCountry: text('program_country').notNull(),
    reason: text('reason').$type<FanPointsReason>().notNull(),
    /** Módulo que lançou. */
    source: text('source').$type<FanPointsSource>().notNull(),
    /** Id do evento de origem no módulo (palpite, conquista, janela de presença). Chave de idempotência. */
    sourceEvent: text('source_event').notNull(),
    /** Lançamento que este estorna (só em `revert`). */
    revertsId: uuid('reverts_id'),
    pointsDelta: bigint('points_delta', { mode: 'number' }).notNull(),
    pointsAfter: bigint('points_after', { mode: 'number' }).notNull(),
    /** Texto curto para o extrato, sem dado pessoal. */
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'points_ledger_pkey', columns: [t.tenantId, t.id] }),
    foreignKey({
      name: 'points_ledger_wallet_fk',
      columns: [t.tenantId, t.profileId, t.programCountry],
      foreignColumns: [fanWallet.tenantId, fanWallet.profileId, fanWallet.programCountry],
    }).onDelete('cascade'),
    // o mesmo evento do mesmo módulo nunca lança duas vezes no mesmo programa do Perfil (reprocessar não duplica)
    uniqueIndex('points_ledger_event_uq')
      .on(t.tenantId, t.profileId, t.programCountry, t.source, t.sourceEvent, t.reason)
      .where(sql`${t.revertsId} is null`),
    // cada lançamento é estornado uma vez só
    uniqueIndex('points_ledger_revert_uq')
      .on(t.tenantId, t.revertsId)
      .where(sql`${t.revertsId} is not null`),
    // extrato da carteira em ordem; único para o estorno poder apontar um lançamento da mesma carteira
    uniqueIndex('points_ledger_wallet_uq').on(t.tenantId, t.profileId, t.programCountry, t.id),
    // antifraude da Gamificação (#934): os créditos recentes, sem varrer o extrato inteiro
    index('points_ledger_game_recent_idx')
      .on(t.createdAt)
      .where(sql`${t.source} = 'gamification' and ${t.pointsDelta} > 0`),
    // estorno aponta um lançamento da mesma carteira (mesmo cliente, Perfil e programa)
    foreignKey({
      name: 'points_ledger_reverts_fk',
      columns: [t.tenantId, t.profileId, t.programCountry, t.revertsId],
      foreignColumns: [t.tenantId, t.profileId, t.programCountry, t.id],
    }).onDelete('cascade'),
    check('points_ledger_reason', inList('reason', FAN_POINTS_REASONS)),
    check('points_ledger_source', inList('source', FAN_POINTS_SOURCES)),
    check('points_ledger_nonzero', sql`${t.pointsDelta} <> 0 or ${LEDGER_BALANCE_DELTA} <> 0`),
    // Pontos só caem por estorno; o resgate gasta só o Saldo
    check(
      'points_ledger_shape',
      sql`(${t.reason} = 'revert' and ${t.revertsId} is not null and ${t.pointsDelta} <= 0 and ${LEDGER_BALANCE_DELTA} <= 0)
        or (${t.reason} = 'redeem' and ${t.revertsId} is null and ${t.pointsDelta} = 0 and ${LEDGER_BALANCE_DELTA} < 0)
        or (${t.reason} not in ('revert', 'redeem') and ${t.revertsId} is null and ${t.pointsDelta} > 0 and ${LEDGER_BALANCE_DELTA} = ${t.pointsDelta})`,
    ),
    check('points_ledger_after_nonneg', sql`${t.pointsAfter} >= 0 and ${LEDGER_BALANCE_AFTER} >= 0`),
    check('points_ledger_event_len', sql`length(${t.sourceEvent}) between 1 and 200`),
    check('points_ledger_note_len', sql`${t.note} is null or length(${t.note}) <= 200`),
  ],
);

/**
 * Estorno que chegou antes do crédito (fila fora de ordem, VAR anulou antes de o módulo creditar): o crédito desse
 * evento que chegar depois é recusado. Sai junto na exclusão do Perfil.
 */
export const fanPointsRevokedEvent = fan.table(
  'points_revoked_event',
  {
    tenantId: tenantRef(),
    profileId: uuid('profile_id').notNull(),
    programCountry: text('program_country').notNull(),
    source: text('source').$type<FanPointsSource>().notNull(),
    sourceEvent: text('source_event').notNull(),
    reason: text('reason').$type<FanPointsReason>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({
      name: 'points_revoked_event_pkey',
      columns: [t.tenantId, t.profileId, t.programCountry, t.source, t.sourceEvent, t.reason],
    }),
    foreignKey({
      name: 'points_revoked_event_profile_fk',
      columns: [t.tenantId, t.profileId],
      foreignColumns: [fanProfile.tenantId, fanProfile.id],
    }).onDelete('cascade'),
    check('points_revoked_event_len', sql`length(${t.sourceEvent}) between 1 and 200`),
    check('points_revoked_event_source', inList('source', FAN_POINTS_SOURCES)),
    // só motivo de crédito: resgate e estorno não têm crédito a recusar
    check(
      'points_revoked_event_reason',
      inList(
        'reason',
        FAN_POINTS_REASONS.filter((r) => r !== 'redeem' && r !== 'revert'),
      ),
    ),
  ],
);

/**
 * Verificação de idade feita pela Galaxie (#1109, módulo `age_verification`, cobrado por verificação). O torcedor
 * passa pelo fluxo do provedor (Didit primeiro): estimativa pelo rosto e, na zona de dúvida, documento. A decisão
 * chega por webhook e vira a comprovação do Perfil (`age_assurance`).
 *
 * Só metadados: nunca imagem, documento, data de nascimento nem a idade estimada. O resultado é a faixa (`result_band`).
 * Decidida a sessão, pedimos ao provedor que apague os dados dela (`purged_at`).
 */
export const AGE_VERIFICATION_PROVIDERS = ['didit'] as const;
export type AgeVerificationProvider = (typeof AGE_VERIFICATION_PROVIDERS)[number];

/** Estado da sessão: `pending` até o provedor decidir; `review` = o provedor mandou para revisão manual dele. */
export const AGE_VERIFICATION_STATUSES = [
  'pending',
  'approved',
  'declined',
  'review',
  'abandoned',
  'expired',
] as const;
export type AgeVerificationStatus = (typeof AGE_VERIFICATION_STATUSES)[number];

/** Por onde a decisão saiu: só a estimativa do rosto ou com o documento. É o que define a cobrança. */
export const AGE_VERIFICATION_PATHS = ['estimate', 'document'] as const;
export type AgeVerificationPath = (typeof AGE_VERIFICATION_PATHS)[number];
/**
 * Caminho que a pessoa escolheu ao abrir (#1842): `adaptive` (estimativa pelo rosto, documento na zona de dúvida) ou
 * `document` (só documento, sem biometria facial: quem recusa o rosto também se verifica, LGPD art. 11).
 */
export const AGE_VERIFICATION_WORKFLOWS = ['adaptive', 'document'] as const;
export type AgeVerificationWorkflow = (typeof AGE_VERIFICATION_WORKFLOWS)[number];

export const fanAgeVerification = fan.table(
  'age_verification',
  {
    tenantId: tenantRef(),
    id: fanId(),
    profileId: uuid('profile_id').notNull(),
    /**
     * Estimativa da idade do responsável legal (#1108), não do torcedor: o Perfil é o do adolescente (de quem é o
     * pedido) e a decisão aprovada marca o pedido, nunca o Perfil. Cobrada do cliente como as outras (`age_verification`).
     */
    guardianRequestId: uuid('guardian_request_id'),
    provider: text('provider').$type<AgeVerificationProvider>().notNull(),
    /** Id da sessão no provedor. */
    providerSessionId: text('provider_session_id').notNull(),
    status: text('status').$type<AgeVerificationStatus>().notNull().default('pending'),
    path: text('path').$type<AgeVerificationPath>(),
    workflow: text('workflow').$type<AgeVerificationWorkflow>().notNull().default('adaptive'),
    /** Faixa que a decisão comprova: `18plus` quando aprovada; a de menor quando o documento recusou; senão null. */
    resultBand: text('result_band').$type<FanAgeBandDetail>(),
    /** Último evento do provedor aplicado (idempotência do webhook). */
    lastEventId: text('last_event_id'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    /** Medida para a cobrança (uma vez por sessão). */
    meteredAt: timestamp('metered_at', { withTimezone: true }),
    /** Dados apagados no provedor. */
    purgedAt: timestamp('purged_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'age_verification_pkey', columns: [t.tenantId, t.id] }),
    foreignKey({
      name: 'age_verification_profile_fk',
      columns: [t.tenantId, t.profileId],
      foreignColumns: [fanProfile.tenantId, fanProfile.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'age_verification_guardian_request_fk',
      columns: [t.tenantId, t.guardianRequestId],
      foreignColumns: [fanGuardianRequest.tenantId, fanGuardianRequest.id],
    }).onDelete('cascade'),
    uniqueIndex('age_verification_provider_session_uq').on(t.provider, t.providerSessionId),
    index('age_verification_guardian_request_idx')
      .on(t.tenantId, t.guardianRequestId, t.createdAt)
      .where(sql`${t.guardianRequestId} is not null`),
    index('age_verification_profile_idx').on(t.tenantId, t.profileId, t.createdAt),
    // fila do apagamento no provedor: decididas e ainda não apagadas
    index('age_verification_purge_idx')
      .on(t.decidedAt)
      .where(sql`${t.purgedAt} is null and ${t.decidedAt} is not null`),
    check('age_verification_provider', inList('provider', AGE_VERIFICATION_PROVIDERS)),
    check('age_verification_status', inList('status', AGE_VERIFICATION_STATUSES)),
    check('age_verification_path', sql`path is null or ${inList('path', AGE_VERIFICATION_PATHS)}`),
    check('age_verification_workflow', inList('workflow', AGE_VERIFICATION_WORKFLOWS)),
    check(
      'age_verification_result_band',
      sql`result_band is null or ${inList('result_band', FAN_AGE_BANDS_DETAIL)}`,
    ),
    check('age_verification_session_len', sql`length(${t.providerSessionId}) between 1 and 128`),
    check(
      'age_verification_event_len',
      sql`last_event_id is null or length(last_event_id) between 1 and 128`,
    ),
    // aprovada sempre diz a faixa; pendente nunca tem decisão
    check(
      'age_verification_decided',
      sql`(status = 'pending' and decided_at is null) or (status <> 'pending' and decided_at is not null)`,
    ),
    // aprovada = adulto comprovado (a idade mínima do workflow é 18)
    check(
      'age_verification_approved_band',
      sql`status <> 'approved' or (result_band is not null and result_band = '18plus')`,
    ),
  ],
);

/**
 * Autorização do responsável legal pelo fluxo hospedado da Galaxie (#1108, épico #1103).
 *
 * - **Pedido** (`guardian_request`): o adolescente informa o e-mail do responsável; o Galaxie manda o link de uso
 *   único e guarda só o hash do link e um HMAC do e-mail (para os limites contra abuso e para a prova). O e-mail em
 *   claro nunca é gravado. O pedido expira em 7 dias.
 * - **Prova** (`guardian_consent`): só inserção (um gatilho recusa UPDATE). Guarda a versão do texto mostrado, os
 *   recursos autorizados, o método de confirmação do responsável, o HMAC do contato, a manifestação do menor quando a
 *   ficha pede para ouvi-lo, e a data. Revogação, exportação e prazo de guarda: #1112.
 */
export const GUARDIAN_REQUEST_STATUSES = ['pending', 'granted', 'denied', 'expired'] as const;
export type GuardianRequestStatus = (typeof GUARDIAN_REQUEST_STATUSES)[number];
export const GUARDIAN_CONSENT_METHODS = ['self_declared', 'estimated'] as const;
export type GuardianConsentMethod = (typeof GUARDIAN_CONSENT_METHODS)[number];
/** Manifestação do menor (Colômbia e LATAM, `hearMinor`). */
export interface GuardianMinorVoice {
  wants: 'yes' | 'unsure';
  note: string | null;
}

export const fanGuardianRequest = fan.table(
  'guardian_request',
  {
    tenantId: tenantRef(),
    id: fanId(),
    profileId: uuid('profile_id').notNull(),
    /** País do Perfil no pedido (a ficha que valeu). */
    country: text('country').notNull(),
    /** Idioma da página e do e-mail ao responsável. */
    locale: text('locale').notNull(),
    /** sha256 do segredo do link (o segredo só existe no e-mail). */
    tokenHash: text('token_hash').notNull(),
    /** HMAC-SHA256 do e-mail normalizado do responsável. */
    contactHash: text('contact_hash').notNull(),
    method: text('method').$type<GuardianConsentMethod>().notNull(),
    minorVoice: jsonb('minor_voice').$type<GuardianMinorVoice>(),
    status: text('status').$type<GuardianRequestStatus>().notNull().default('pending'),
    /** A prova, quando o responsável autorizou. */
    consentId: uuid('consent_id'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /**
     * Idade do responsável confirmada pela estimativa da Galaxie (`galaxie:didit`) onde a ficha pede `estimated`. Só
     * depois disso o link autoriza; o método confirmado vai para a prova.
     */
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    verifiedMethod: text('verified_method').$type<'estimated' | 'verified'>(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'guardian_request_pkey', columns: [t.tenantId, t.id] }),
    foreignKey({
      name: 'guardian_request_profile_fk',
      columns: [t.tenantId, t.profileId],
      foreignColumns: [fanProfile.tenantId, fanProfile.id],
    }).onDelete('cascade'),
    uniqueIndex('guardian_request_token_uq').on(t.tokenHash),
    index('guardian_request_profile_idx').on(t.tenantId, t.profileId, t.createdAt),
    index('guardian_request_contact_idx').on(t.tenantId, t.contactHash, t.createdAt),
    index('guardian_request_created_idx').on(t.tenantId, t.createdAt),
    // varredura da expiração
    index('guardian_request_pending_idx')
      .on(t.expiresAt)
      .where(sql`${t.status} = 'pending'`),
    check('guardian_request_status', inList('status', GUARDIAN_REQUEST_STATUSES)),
    check(
      'guardian_request_verified',
      sql`(verified_at is null and verified_method is null) or (verified_at is not null and verified_method in ('estimated', 'verified'))`,
    ),
    check('guardian_request_method', inList('method', GUARDIAN_CONSENT_METHODS)),
    check('guardian_request_country', sql`${t.country} ~ '^[A-Z]{2}$'`),
    check('guardian_request_locale', sql`length(${t.locale}) between 2 and 16`),
    check('guardian_request_token_hash', sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
    check('guardian_request_contact_hash', sql`${t.contactHash} ~ '^[0-9a-f]{64}$'`),
    check(
      'guardian_request_decided',
      sql`(status = 'pending' and decided_at is null) or (status <> 'pending' and decided_at is not null)`,
    ),
    check(
      'guardian_request_consent',
      sql`(status = 'granted' and consent_id is not null) or (status <> 'granted' and consent_id is null)`,
    ),
  ],
);

export const fanGuardianConsent = fan.table(
  'guardian_consent',
  {
    tenantId: tenantRef(),
    /** O `consentId` (no Perfil, com o prefixo `galaxie:`). */
    id: fanId(),
    profileId: uuid('profile_id').notNull(),
    requestId: uuid('request_id').notNull(),
    country: text('country').notNull(),
    locale: text('locale').notNull(),
    /** Versão do texto mostrado ao responsável. */
    textVersion: text('text_version').notNull(),
    features: text('features').array().notNull(),
    method: text('method').$type<GuardianConsentMethod>().notNull(),
    /** Quem estimou a idade do responsável (`galaxie:didit`); null na autodeclaração. */
    methodProvider: text('method_provider'),
    contactHash: text('contact_hash').notNull(),
    minorVoice: jsonb('minor_voice').$type<GuardianMinorVoice>(),
    grantedAt: timestamp('granted_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'guardian_consent_pkey', columns: [t.tenantId, t.id] }),
    foreignKey({
      name: 'guardian_consent_profile_fk',
      columns: [t.tenantId, t.profileId],
      foreignColumns: [fanProfile.tenantId, fanProfile.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'guardian_consent_request_fk',
      columns: [t.tenantId, t.requestId],
      foreignColumns: [fanGuardianRequest.tenantId, fanGuardianRequest.id],
      // sem cascata: apagar o pedido direto não leva a prova junto. `no action` confere no fim do comando, então a
      // exclusão do Perfil ou do cliente (que apaga os dois em cascata) continua passando
    }),
    uniqueIndex('guardian_consent_request_uq').on(t.tenantId, t.requestId),
    index('guardian_consent_profile_idx').on(t.tenantId, t.profileId, t.grantedAt),
    check('guardian_consent_method', inList('method', GUARDIAN_CONSENT_METHODS)),
    check('guardian_consent_country', sql`${t.country} ~ '^[A-Z]{2}$'`),
    check('guardian_consent_text_version', sql`length(${t.textVersion}) between 1 and 64`),
    check('guardian_consent_contact_hash', sql`${t.contactHash} ~ '^[0-9a-f]{64}$'`),
    check(
      'guardian_consent_features',
      sql`'read' = any(features) and features <@ array['read', 'predict', 'earnPoints', 'ranking']::text[]`,
    ),
    check(
      'guardian_consent_provider',
      sql`(method = 'self_declared' and method_provider is null) or (method <> 'self_declared' and method_provider is not null and length(method_provider) between 1 and 64)`,
    ),
  ],
);

/** Quem revogou a autorização do responsável (#1112). */
export const GUARDIAN_REVOKERS = ['guardian', 'client', 'fan'] as const;
export type GuardianRevoker = (typeof GUARDIAN_REVOKERS)[number];

/**
 * Revogação da autorização do responsável dada pelo fluxo da Galaxie (#1112): um registro novo, nunca uma mudança na
 * prova (`fan.guardian_consent`). Só inserção, como a prova; uma por autorização. O acesso cai na hora (o Perfil volta
 * a `revoked`) e o histórico de concessão e revogação fica junto da prova pelo mesmo prazo.
 */
export const fanGuardianRevocation = fan.table(
  'guardian_revocation',
  {
    tenantId: tenantRef(),
    id: fanId(),
    profileId: uuid('profile_id').notNull(),
    consentId: uuid('consent_id').notNull(),
    /** `guardian` (link do e-mail), `client` (token com `guardian.status = revoked`) ou `fan` (já não precisa). */
    revokedBy: text('revoked_by').$type<GuardianRevoker>().notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'guardian_revocation_pkey', columns: [t.tenantId, t.id] }),
    foreignKey({
      name: 'guardian_revocation_profile_fk',
      columns: [t.tenantId, t.profileId],
      foreignColumns: [fanProfile.tenantId, fanProfile.id],
    }).onDelete('cascade'),
    // sem cascata, como a prova: só some com o Perfil ou o cliente
    foreignKey({
      name: 'guardian_revocation_consent_fk',
      columns: [t.tenantId, t.consentId],
      foreignColumns: [fanGuardianConsent.tenantId, fanGuardianConsent.id],
    }),
    uniqueIndex('guardian_revocation_consent_uq').on(t.tenantId, t.consentId),
    index('guardian_revocation_profile_idx').on(t.tenantId, t.profileId, t.revokedAt),
    check('guardian_revocation_by', inList('revoked_by', GUARDIAN_REVOKERS)),
  ],
);

/**
 * Cada ajuste do responsável no painel (#1111): os recursos e o limite diário que passaram a valer, ligados à
 * autorização. Só inserção, como a prova: o histórico mostra o que valia em cada momento. O Perfil guarda o atual.
 */
export const fanGuardianSetting = fan.table(
  'guardian_setting',
  {
    tenantId: tenantRef(),
    id: fanId(),
    profileId: uuid('profile_id').notNull(),
    consentId: uuid('consent_id').notNull(),
    features: text('features').array().notNull(),
    dailyMinutes: smallint('daily_minutes'),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'guardian_setting_pkey', columns: [t.tenantId, t.id] }),
    foreignKey({
      name: 'guardian_setting_profile_fk',
      columns: [t.tenantId, t.profileId],
      foreignColumns: [fanProfile.tenantId, fanProfile.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'guardian_setting_consent_fk',
      columns: [t.tenantId, t.consentId],
      foreignColumns: [fanGuardianConsent.tenantId, fanGuardianConsent.id],
    }),
    index('guardian_setting_consent_idx').on(t.tenantId, t.consentId, t.changedAt),
    check(
      'guardian_setting_features',
      sql`'read' = any(features) and features <@ array['read', 'predict', 'earnPoints', 'ranking']::text[]`,
    ),
    check(
      'guardian_setting_daily_minutes',
      sql`${t.dailyMinutes} is null or ${t.dailyMinutes} between 15 and 1440`,
    ),
  ],
);
