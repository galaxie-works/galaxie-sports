/**
 * Gamificação (épico #904, #905; arquitetura 03), schema `game`. Tudo o que é do programa tem a chave
 * `(tenant_id, program_country)`: a economia é separada por cliente **e** por país-alvo (decisão de 07/11), e o banco
 * recusa vínculo entre programas diferentes por chave composta, mesmo com bug no código.
 *
 * O Perfil vem da base (`fan.profile`, #937) e os Pontos da carteira da base (`fan.wallet` e `fan.points_ledger`,
 * #938): aqui não há outro perfil nem outro extrato. Ficam o programa, as regras versionadas, o Palpite, a soma por
 * período do Ranking, o Catálogo de Conquistas da Galaxie, o que o cliente ligou, o progresso, os Degraus e Cartas
 * concedidos, o sinal real de participação, o registro de auditoria e os alertas antifraude.
 *
 * - **Regras versionadas** (`rule_version`): toda mudança cria versão nova; Palpite, Degrau, Carta e auditoria
 *   guardam a versão da época, e mudança nunca reescreve o que já foi ganho.
 * - **Auditoria** (`audit_log`): só acréscimo. A API tem só INSERT nela (roles.ts); quem ganhou o quê, por qual
 *   evento e com qual versão, para responder a órgão de defesa do consumidor. Na exclusão do torcedor, o registro
 *   fica com o id interno do Perfil, que já não liga a ninguém (o Perfil perde o id do cliente e o Apelido).
 * - **Nenhuma compra entra**: não há tipo de entrada, coluna nem gatilho de compra ou de clique do Shopping.
 *
 * O jogo (`core.event`) e o time ficam sem chave estrangeira: o espelho reorganiza o que é dele.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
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
import { asset } from './core.js';
import { sponsor } from './engage.js';
import { fanAccount, fanProfile } from './fan.js';

export const game = pgSchema('game');

export const GAME_PROGRAM_STATUS = ['active', 'paused'] as const;
export type GameProgramStatus = (typeof GAME_PROGRAM_STATUS)[number];

/** Tipos de Palpite (`@galaxie/game-rules`, prediction.ts). */
export const GAME_PREDICTION_KINDS = ['exact_score', 'winner', 'quantity'] as const;
export type GamePredictionKind = (typeof GAME_PREDICTION_KINDS)[number];

/**
 * Estado do Palpite: `open` (aceita mudança até o `lock_at`), `locked` (o jogo começou, pontuação provisória),
 * `final` (Pontos definitivos no extrato), `void` (jogo cancelado ou adiado sem nova data, pela regra do programa).
 */
export const GAME_PREDICTION_STATES = ['open', 'locked', 'final', 'void'] as const;
export type GamePredictionState = (typeof GAME_PREDICTION_STATES)[number];

/** Categoria da Conquista no Catálogo (revisão de produto de 08/11). */
export const GAME_ACHIEVEMENT_CATEGORIES = ['participation', 'hit', 'moment', 'consumption'] as const;
/**
 * Por que a Conquista do Catálogo está desligada (#910): `engine` (o motor ainda não conta a regra), `data` (falta o
 * dado ou a conferência contra jogos reais) ou `curation` (a Galaxie desligou em Ajustes). Só a de `curation` liga
 * pela tela; as outras, só por migration do importador.
 */
export const GAME_INACTIVE_SOURCES = ['engine', 'data', 'curation'] as const;
export type GameInactiveSource = (typeof GAME_INACTIVE_SOURCES)[number];
export type GameAchievementCategory = (typeof GAME_ACHIEVEMENT_CATEGORIES)[number];

/** Sinal real de participação. Compra e clique do Shopping não existem aqui, de propósito. */
export const GAME_PARTICIPATION_ACTIONS = ['poll', 'trivia', 'watched', 'consumption'] as const;
export type GameParticipationAction = (typeof GAME_PARTICIPATION_ACTIONS)[number];

/** O que o registro de auditoria registra. */
export const GAME_AUDIT_KINDS = [
  'prediction.placed',
  'prediction.scored',
  'prediction.reverted',
  'prediction.voided',
  'participation.counted',
  'achievement.step_reached',
  'achievement.completed',
  'card.granted',
  'level.reached',
  'program.rules_changed',
  'program.achievement_changed',
  'fraud.flagged',
  'collection.completed',
] as const;
export type GameAuditKind = (typeof GAME_AUDIT_KINDS)[number];

/** Textos nos três idiomas. */
export type GameI18n = Partial<Record<'pt' | 'es' | 'en', string>>;

const inList = (col: string, list: readonly string[]) =>
  sql.raw(`${col} in (${list.map((v) => `'${v}'`).join(', ')})`);

const gameId = () =>
  uuid('id')
    .notNull()
    .default(sql`public.uuid_generate_v7()`);

const tenantRef = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenant.id, { onDelete: 'cascade' });

const programCountry = () => text('program_country').notNull();

/** Programa: cliente + país, com a versão de regra vigente. */
export const gameProgram = game.table(
  'program',
  {
    tenantId: tenantRef(),
    programCountry: programCountry(),
    status: text('status').$type<GameProgramStatus>().notNull().default('active'),
    /** Versão vigente em `rule_version`. */
    ruleVersion: integer('rule_version').notNull().default(1),
    /** Fuso do país para o mês do Ranking (o jogo conta no mês em que começou). */
    timeZone: text('time_zone').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'program_pkey', columns: [t.tenantId, t.programCountry] }),
    check('program_country', sql`${t.programCountry} ~ '^[A-Z]{2}$'`),
    check('program_status', inList('status', GAME_PROGRAM_STATUS)),
    check('program_rule_version', sql`${t.ruleVersion} >= 1`),
  ],
);

/**
 * Regras do programa, uma linha por versão (escala de Pontos da Galaxie da época + o que o programa acrescentou).
 * Linha nova a cada mudança; a antiga nunca muda.
 */
export const gameRuleVersion = game.table(
  'rule_version',
  {
    tenantId: tenantRef(),
    programCountry: programCountry(),
    version: integer('version').notNull(),
    /** Escala de Pontos (`PointsScale` do `@galaxie/game-rules`) e regras do programa. */
    rules: jsonb('rules').$type<Record<string, unknown>>().notNull(),
    effectiveFrom: timestamp('effective_from', { withTimezone: true }).notNull().defaultNow(),
    /** Quem mudou: `galaxie:<id>`, `tenant:<prefixo>` ou `system`. */
    changedBy: text('changed_by').notNull(),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'rule_version_pkey', columns: [t.tenantId, t.programCountry, t.version] }),
    foreignKey({
      name: 'rule_version_program_fk',
      columns: [t.tenantId, t.programCountry],
      foreignColumns: [gameProgram.tenantId, gameProgram.programCountry],
    }).onDelete('cascade'),
    check('rule_version_positive', sql`${t.version} >= 1`),
    check('rule_version_note_len', sql`${t.note} is null or length(${t.note}) <= 500`),
  ],
);

/**
 * Palpite individual (#942). Um por Perfil, jogo, tipo e assunto (o assunto só existe no Palpite de quantidade).
 * `lock_at` sai do horário do jogo pelo relógio do servidor. Durante o jogo a pontuação fica em
 * `provisional_points`; o extrato só recebe o definitivo, e o gol anulado pelo VAR muda só o provisório.
 */
export const gamePrediction = game.table(
  'prediction',
  {
    tenantId: tenantRef(),
    id: gameId(),
    programCountry: programCountry(),
    profileId: uuid('profile_id').notNull(),
    /** `core.event.id`, sem chave estrangeira. */
    eventId: uuid('event_id').notNull(),
    kind: text('kind').$type<GamePredictionKind>().notNull(),
    /** Assunto do Palpite de quantidade (`goals`, `corners`...); vazio nos outros tipos. */
    subject: text('subject').notNull().default(''),
    /** O Palpite (`PredictionValue` do `@galaxie/game-rules`). */
    value: jsonb('value').$type<Record<string, unknown>>().notNull(),
    lockAt: timestamp('lock_at', { withTimezone: true }).notNull(),
    state: text('state').$type<GamePredictionState>().notNull().default('open'),
    provisionalPoints: integer('provisional_points').notNull().default(0),
    finalPoints: integer('final_points'),
    fullHit: boolean('full_hit').notNull().default(false),
    /** Versão da regra quando o Palpite foi feito: é ela que pontua. */
    ruleVersion: integer('rule_version').notNull(),
    scoredAt: timestamp('scored_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'prediction_pkey', columns: [t.tenantId, t.id] }),
    foreignKey({
      name: 'prediction_profile_fk',
      columns: [t.tenantId, t.profileId],
      foreignColumns: [fanProfile.tenantId, fanProfile.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'prediction_program_fk',
      columns: [t.tenantId, t.programCountry],
      foreignColumns: [gameProgram.tenantId, gameProgram.programCountry],
    }).onDelete('cascade'),
    // a regra da época existe: o que foi feito ou ganho pontua pela versão que guarda
    foreignKey({
      name: 'prediction_rule_version_fk',
      columns: [t.tenantId, t.programCountry, t.ruleVersion],
      foreignColumns: [gameRuleVersion.tenantId, gameRuleVersion.programCountry, gameRuleVersion.version],
    }).onDelete('cascade'),
    uniqueIndex('prediction_profile_event_uq').on(
      t.tenantId,
      t.programCountry,
      t.profileId,
      t.eventId,
      t.kind,
      t.subject,
    ),
    // pontuação em lote por evento: UPDATE ... FROM por cliente, país e jogo
    index('prediction_event_idx').on(t.tenantId, t.programCountry, t.eventId, t.state),
    // fechar os Palpites do jogo que começou, em todos os clientes
    index('prediction_lock_idx').on(t.eventId, t.state, t.lockAt),
    // antifraude (#934): os Palpites da última hora, sem varrer a tabela
    index('prediction_created_idx').on(t.createdAt),
    check('prediction_kind', inList('kind', GAME_PREDICTION_KINDS)),
    check('prediction_state', inList('state', GAME_PREDICTION_STATES)),
    check(
      'prediction_subject',
      sql`(${t.kind} = 'quantity' and length(${t.subject}) between 1 and 40) or (${t.kind} <> 'quantity' and ${t.subject} = '')`,
    ),
    check(
      'prediction_points_nonneg',
      sql`${t.provisionalPoints} >= 0 and (${t.finalPoints} is null or ${t.finalPoints} >= 0)`,
    ),
    check('prediction_final_shape', sql`(${t.state} = 'final') = (${t.finalPoints} is not null)`),
  ],
);

/**
 * Pontos do Perfil por período (mês `AAAA-MM` e ano `AAAA`), base do Ranking. O Valkey guarda o sorted set, que é
 * reconstruível daqui. `reached_at` = quando chegou ao total atual (desempate).
 */
export const gamePeriodPoints = game.table(
  'period_points',
  {
    tenantId: tenantRef(),
    programCountry: programCountry(),
    period: text('period').notNull(),
    profileId: uuid('profile_id').notNull(),
    points: bigint('points', { mode: 'number' }).notNull().default(0),
    fullHits: integer('full_hits').notNull().default(0),
    reachedAt: timestamp('reached_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({
      name: 'period_points_pkey',
      columns: [t.tenantId, t.programCountry, t.period, t.profileId],
    }),
    foreignKey({
      name: 'period_points_profile_fk',
      columns: [t.tenantId, t.profileId],
      foreignColumns: [fanProfile.tenantId, fanProfile.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'period_points_program_fk',
      columns: [t.tenantId, t.programCountry],
      foreignColumns: [gameProgram.tenantId, gameProgram.programCountry],
    }).onDelete('cascade'),
    index('period_points_rank_idx').on(
      t.tenantId,
      t.programCountry,
      t.period,
      sql`${t.points} desc`,
      sql`${t.fullHits} desc`,
      t.reachedAt,
    ),
    // apagar o torcedor (#2087): a PK tem o período antes do Perfil, e sem este índice o DELETE varre o cliente
    index('period_points_profile_idx').on(t.tenantId, t.profileId),
    check('period_points_period', sql`${t.period} ~ '^[0-9]{4}(-(0[1-9]|1[0-2]))?$'`),
    check('period_points_nonneg', sql`${t.points} >= 0 and ${t.fullHits} >= 0`),
  ],
);

/** Nível do torcedor por Pontos acumulados. Da Galaxie, igual para todos; o cliente pode prender um Prêmio a ele. */
export const gameLevelDef = game.table(
  'level_def',
  {
    level: smallint('level').primaryKey(),
    minPoints: bigint('min_points', { mode: 'number' }).notNull(),
    name: jsonb('name').$type<GameI18n>().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('level_def_min_points_uq').on(t.minPoints),
    check('level_def_level', sql`${t.level} >= 1`),
    check('level_def_min_points', sql`${t.minPoints} >= 0`),
  ],
);

/**
 * Catálogo de Conquistas publicado pela Galaxie (global). `sport` null = comum a todos os esportes. `rule` é a regra
 * declarativa que o motor (#908) lê. `active` desliga a Conquista quando o dado do esporte não permite, com o motivo.
 */
export const gameCatalogAchievement = game.table(
  'catalog_achievement',
  {
    /** Slug estável (`loyalty.watched`, `football.stoppage_time_goal`). */
    id: text('id').primaryKey(),
    sport: text('sport'),
    category: text('category').$type<GameAchievementCategory>().notNull(),
    /** Família (Fidelidade, Palpites, Explorador...), para agrupar na estante. */
    family: text('family').notNull(),
    /** Coleção de Cartas a que a Conquista pertence (`common.predictions`), do Catálogo (#1275, #1281). */
    collection: text('collection'),
    rule: jsonb('rule').$type<Record<string, unknown>>().notNull(),
    /** Caminhos do contrato de dados que a regra lê (`docs/gamificacao/catalogo/regras/contrato-dados.md`). */
    requiresData: text('requires_data')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Conquista de momento não tem Degrau: é única. */
    stepped: boolean('stepped').notNull().default(true),
    /** Versão sazonal além da vitalícia. */
    seasonal: boolean('seasonal').notNull().default(false),
    active: boolean('active').notNull().default(true),
    inactiveReason: text('inactive_reason'),
    inactiveSource: text('inactive_source').$type<GameInactiveSource>(),
    name: jsonb('name').$type<GameI18n>().notNull(),
    description: jsonb('description').$type<GameI18n>().notNull().default({}),
    /** A Galaxie curou em Ajustes (#910): o importador não sobrescreve texto nem liga a Conquista. */
    curatedAt: timestamp('curated_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('catalog_achievement_sport_idx').on(t.sport, t.active),
    check(
      'catalog_achievement_inactive_source',
      sql`${t.inactiveSource} is null or ${t.inactiveSource} in ('engine', 'data', 'curation')`,
    ),
    check('catalog_achievement_id', sql`${t.id} ~ '^[a-z0-9_]+(\\.[a-z0-9_]+)+$' and length(${t.id}) <= 80`),
    check('catalog_achievement_category', inList('category', GAME_ACHIEVEMENT_CATEGORIES)),
    check('catalog_achievement_inactive', sql`${t.active} or ${t.inactiveReason} is not null`),
    // Conquista ligada não tem origem de inativa (#2103; a 0275 corrigiu as que a 0246 e a 0249 deixaram)
    check('catalog_achievement_active_source', sql`not ${t.active} or ${t.inactiveSource} is null`),
  ],
);

/** Degraus de cada Conquista do Catálogo (1 a 5; a de momento tem só o 1), com o bônus e a Carta de cada um. */
export const gameCatalogStep = game.table(
  'catalog_step',
  {
    achievementId: text('achievement_id')
      .notNull()
      .references(() => gameCatalogAchievement.id, { onDelete: 'cascade' }),
    step: smallint('step').notNull(),
    threshold: integer('threshold').notNull(),
    /** Bônus de Pontos do Degrau (Conquista de acerto dá bônus; a de participação não, já pontuou nas ações). */
    bonusPoints: integer('bonus_points').notNull().default(0),
    /** Carta que o Degrau dá (chave da arte), se der. */
    cardKey: text('card_key'),
    /** A Galaxie mudou o limite em Ajustes (#910): o importador não sobrescreve. */
    curatedAt: timestamp('curated_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'catalog_step_pkey', columns: [t.achievementId, t.step] }),
    check('catalog_step_step', sql`${t.step} between 1 and 5`),
    check('catalog_step_threshold', sql`${t.threshold} >= 1`),
    check('catalog_step_bonus', sql`${t.bonusPoints} >= 0`),
  ],
);

/**
 * Histórico da curadoria do Catálogo em Ajustes (#910), só acréscimo: quem mudou, quando, o porquê e o antes e o
 * depois do que mudou (texto, ligada ou o limite de um Degrau). O importador não escreve aqui (é migration).
 */
export const gameCatalogRevision = game.table(
  'catalog_revision',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    achievementId: text('achievement_id')
      .notNull()
      .references(() => gameCatalogAchievement.id, { onDelete: 'restrict' }),
    /** Degrau do limite mudado; null = mudança na Conquista. */
    step: smallint('step'),
    /** `galaxie:<id do usuário>`. */
    actor: text('actor').notNull(),
    reason: text('reason').notNull(),
    before: jsonb('before').$type<Record<string, unknown>>().notNull(),
    after: jsonb('after').$type<Record<string, unknown>>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('catalog_revision_achievement_idx').on(t.achievementId, t.createdAt),
    index('catalog_revision_recent_idx').on(t.createdAt),
    check('catalog_revision_step', sql`${t.step} is null or ${t.step} between 1 and 5`),
    check('catalog_revision_reason_len', sql`length(${t.reason}) between 3 and 500`),
    check('catalog_revision_actor_len', sql`length(${t.actor}) between 1 and 200`),
  ],
);

/**
 * O que o programa ligou do Catálogo, com limites ajustados, e as Conquistas próprias do cliente (`custom`, com a
 * definição em `definition` e arte de um conjunto pronto).
 */
export const gameProgramAchievement = game.table(
  'program_achievement',
  {
    tenantId: tenantRef(),
    programCountry: programCountry(),
    achievementId: text('achievement_id').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    /**
     * Desligamento agendado pelo cliente (#1726): a Conquista segue valendo até esta data, com aviso ao torcedor, e
     * sai do ar sozinha depois dela. Vale de fato `enabled and (disable_at is null or disable_at > now())`.
     */
    disableAt: timestamp('disable_at', { withTimezone: true }),
    /** Limites dos Degraus ajustados pelo cliente; null = os do Catálogo. */
    thresholds: integer('thresholds').array(),
    custom: boolean('custom').notNull().default(false),
    /** Definição da Conquista própria do cliente (mesmo formato do Catálogo). */
    definition: jsonb('definition').$type<Record<string, unknown>>(),
    ruleVersion: integer('rule_version').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({
      name: 'program_achievement_pkey',
      columns: [t.tenantId, t.programCountry, t.achievementId],
    }),
    foreignKey({
      name: 'program_achievement_program_fk',
      columns: [t.tenantId, t.programCountry],
      foreignColumns: [gameProgram.tenantId, gameProgram.programCountry],
    }).onDelete('cascade'),
    // a regra da época existe: o que foi feito ou ganho pontua pela versão que guarda
    foreignKey({
      name: 'program_achievement_rule_version_fk',
      columns: [t.tenantId, t.programCountry, t.ruleVersion],
      foreignColumns: [gameRuleVersion.tenantId, gameRuleVersion.programCountry, gameRuleVersion.version],
    }).onDelete('cascade'),
    check('program_achievement_custom', sql`${t.custom} = (${t.definition} is not null)`),
    check(
      'program_achievement_thresholds',
      sql`${t.thresholds} is null or (cardinality(${t.thresholds}) between 1 and 5)`,
    ),
  ],
);

/** Contagem por Perfil, Conquista e temporada (`all` = vitalícia; `2026` = a da temporada). */
export const gameAchievementProgress = game.table(
  'achievement_progress',
  {
    tenantId: tenantRef(),
    programCountry: programCountry(),
    profileId: uuid('profile_id').notNull(),
    achievementId: text('achievement_id').notNull(),
    season: text('season').notNull().default('all'),
    count: integer('count').notNull().default(0),
    /** `count.streak` (#1280): tamanho da sequência atual (o `count` acompanha) e a última unidade contada. */
    streakLen: integer('streak_len').notNull().default(0),
    streakLast: text('streak_last'),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({
      name: 'achievement_progress_pkey',
      columns: [t.tenantId, t.programCountry, t.profileId, t.achievementId, t.season],
    }),
    foreignKey({
      name: 'achievement_progress_profile_fk',
      columns: [t.tenantId, t.profileId],
      foreignColumns: [fanProfile.tenantId, fanProfile.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'achievement_progress_program_fk',
      columns: [t.tenantId, t.programCountry],
      foreignColumns: [gameProgram.tenantId, gameProgram.programCountry],
    }).onDelete('cascade'),
    // raridade automática ("3% dos torcedores têm")
    index('achievement_progress_rarity_idx').on(t.tenantId, t.programCountry, t.achievementId, t.season),
    check(
      'achievement_progress_season',
      sql`${t.season} = 'all' or ${t.season} ~ '^[0-9]{4}(-[0-9]{2,4})?$'`,
    ),
    check('achievement_progress_count', sql`${t.count} >= 0`),
  ],
);

/**
 * `count.distinct` (#1280): as chaves já vistas por Perfil, Conquista e temporada (a competição, o mês, o time...). O
 * `count` do progresso é o tamanho deste conjunto.
 */
export const gameAchievementProgressKey = game.table(
  'achievement_progress_key',
  {
    tenantId: tenantRef(),
    programCountry: programCountry(),
    profileId: uuid('profile_id').notNull(),
    achievementId: text('achievement_id').notNull(),
    season: text('season').notNull(),
    key: text('key').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({
      name: 'achievement_progress_key_pkey',
      columns: [t.tenantId, t.programCountry, t.profileId, t.achievementId, t.season, t.key],
    }),
    foreignKey({
      name: 'achievement_progress_key_profile_fk',
      columns: [t.tenantId, t.profileId],
      foreignColumns: [fanProfile.tenantId, fanProfile.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'achievement_progress_key_program_fk',
      columns: [t.tenantId, t.programCountry],
      foreignColumns: [gameProgram.tenantId, gameProgram.programCountry],
    }).onDelete('cascade'),
  ],
);

/** Degrau concluído: um por Perfil, Conquista, temporada e Degrau. Guarda a versão da regra da época. */
export const gameStepGrant = game.table(
  'step_grant',
  {
    tenantId: tenantRef(),
    programCountry: programCountry(),
    profileId: uuid('profile_id').notNull(),
    achievementId: text('achievement_id').notNull(),
    season: text('season').notNull().default('all'),
    step: smallint('step').notNull(),
    /** Limite vigente quando o Degrau saiu. */
    threshold: integer('threshold').notNull(),
    bonusPoints: integer('bonus_points').notNull().default(0),
    ruleVersion: integer('rule_version').notNull(),
    /** Evento que fechou o Degrau (Palpite, janela de presença, voto...). */
    sourceEvent: text('source_event').notNull(),
    grantedAt: timestamp('granted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({
      name: 'step_grant_pkey',
      columns: [t.tenantId, t.programCountry, t.profileId, t.achievementId, t.season, t.step],
    }),
    foreignKey({
      name: 'step_grant_profile_fk',
      columns: [t.tenantId, t.profileId],
      foreignColumns: [fanProfile.tenantId, fanProfile.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'step_grant_program_fk',
      columns: [t.tenantId, t.programCountry],
      foreignColumns: [gameProgram.tenantId, gameProgram.programCountry],
    }).onDelete('cascade'),
    // a regra da época existe: o que foi feito ou ganho pontua pela versão que guarda
    foreignKey({
      name: 'step_grant_rule_version_fk',
      columns: [t.tenantId, t.programCountry, t.ruleVersion],
      foreignColumns: [gameRuleVersion.tenantId, gameRuleVersion.programCountry, gameRuleVersion.version],
    }).onDelete('cascade'),
    index('step_grant_recent_idx').on(t.tenantId, t.programCountry, t.profileId, t.grantedAt),
    // contagem por Degrau da curadoria do Catálogo e trava com o motor (#1719)
    index('step_grant_achievement_step_idx').on(t.achievementId, t.step),
    check('step_grant_step', sql`${t.step} between 1 and 5`),
    check('step_grant_source_len', sql`length(${t.sourceEvent}) between 1 and 200`),
  ],
);

/** Carta: uma certa por Degrau, sem sorteio e sem troca. Única por Perfil e Carta. */
export const gameCardGrant = game.table(
  'card_grant',
  {
    tenantId: tenantRef(),
    id: gameId(),
    programCountry: programCountry(),
    profileId: uuid('profile_id').notNull(),
    cardKey: text('card_key').notNull(),
    achievementId: text('achievement_id').notNull(),
    season: text('season').notNull().default('all'),
    step: smallint('step').notNull(),
    ruleVersion: integer('rule_version').notNull(),
    grantedAt: timestamp('granted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'card_grant_pkey', columns: [t.tenantId, t.id] }),
    foreignKey({
      name: 'card_grant_profile_fk',
      columns: [t.tenantId, t.profileId],
      foreignColumns: [fanProfile.tenantId, fanProfile.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'card_grant_program_fk',
      columns: [t.tenantId, t.programCountry],
      foreignColumns: [gameProgram.tenantId, gameProgram.programCountry],
    }).onDelete('cascade'),
    // a regra da época existe: o que foi feito ou ganho pontua pela versão que guarda
    foreignKey({
      name: 'card_grant_rule_version_fk',
      columns: [t.tenantId, t.programCountry, t.ruleVersion],
      foreignColumns: [gameRuleVersion.tenantId, gameRuleVersion.programCountry, gameRuleVersion.version],
    }).onDelete('cascade'),
    uniqueIndex('card_grant_profile_card_uq').on(
      t.tenantId,
      t.programCountry,
      t.profileId,
      t.cardKey,
      t.season,
    ),
    // tiragem conhecida ("1.204 existem")
    index('card_grant_card_idx').on(t.tenantId, t.programCountry, t.cardKey),
    check('card_grant_step', sql`${t.step} between 1 and 5`),
  ],
);

export const GAME_CARD_RARITIES = ['common', 'special', 'rare', 'historic', 'legendary'] as const;
export type GameCardRarity = (typeof GAME_CARD_RARITIES)[number];

export const GAME_COSMETIC_KINDS = ['frame', 'background', 'title'] as const;
export type GameCosmeticKind = (typeof GAME_COSMETIC_KINDS)[number];

/**
 * Coleção de Cartas do Catálogo (#1281), global como o Catálogo de Conquistas. Completar destrava um cosmético
 * (moldura, fundo ou título) e nada mais: sem troca, sem limite, sem fabricação.
 */
export const gameCatalogCollection = game.table(
  'catalog_collection',
  {
    /** Slug estável (`afl.comebacks`). */
    id: text('id').primaryKey(),
    /** null = comum a todos os esportes. */
    sport: text('sport'),
    name: jsonb('name').$type<GameI18n>().notNull(),
    description: jsonb('description').$type<GameI18n>().notNull().default({}),
    unlockKind: text('unlock_kind').$type<GameCosmeticKind>().notNull(),
    /** Id do cosmético no Catálogo (`title.last_quarter_hero`); a tabela de cosméticos vem no #1282. */
    unlockId: text('unlock_id').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('catalog_collection_id', sql`${t.id} ~ '^[a-z0-9_]+(\\.[a-z0-9_]+)+$' and length(${t.id}) <= 80`),
    check('catalog_collection_unlock_kind', inList('unlock_kind', GAME_COSMETIC_KINDS)),
    check('catalog_collection_unlock_id', sql`length(${t.unlockId}) between 1 and 120`),
  ],
);

/** As Cartas de cada Coleção, com a raridade e os textos do Catálogo. Cada Carta está numa Coleção só. */
export const gameCatalogCollectionCard = game.table(
  'catalog_collection_card',
  {
    cardKey: text('card_key').primaryKey(),
    collectionId: text('collection_id')
      .notNull()
      .references(() => gameCatalogCollection.id, { onDelete: 'cascade' }),
    rarity: text('rarity').$type<GameCardRarity>().notNull(),
    name: jsonb('name').$type<GameI18n>().notNull(),
    flavor: jsonb('flavor').$type<GameI18n>().notNull().default({}),
    /**
     * Arte da Carta (#1838): `core.asset` de tipo `game_card`, com o PNG mestre e o WebP em 600, 300 e 120 px de
     * largura em `variants`. Null enquanto a Carta não tem arte (a interface mostra o placeholder da raridade).
     */
    artAssetId: uuid('art_asset_id').references(() => asset.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('catalog_collection_card_collection_idx').on(t.collectionId),
    check('catalog_collection_card_rarity', inList('rarity', GAME_CARD_RARITIES)),
  ],
);

/**
 * Coleção completa por Perfil (#1281): uma vez só, com o cosmético que ela destrava. Fecha quando o Perfil tem todas
 * as Cartas e todas as Conquistas delas estão ligadas no programa.
 */
export const gameCollectionCompleted = game.table(
  'collection_completed',
  {
    tenantId: tenantRef(),
    programCountry: programCountry(),
    profileId: uuid('profile_id').notNull(),
    collectionId: text('collection_id').notNull(),
    unlockKind: text('unlock_kind').$type<GameCosmeticKind>().notNull(),
    unlockId: text('unlock_id').notNull(),
    ruleVersion: integer('rule_version').notNull(),
    sourceEvent: text('source_event'),
    completedAt: timestamp('completed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({
      name: 'collection_completed_pkey',
      columns: [t.tenantId, t.programCountry, t.profileId, t.collectionId],
    }),
    foreignKey({
      name: 'collection_completed_profile_fk',
      columns: [t.tenantId, t.profileId],
      foreignColumns: [fanProfile.tenantId, fanProfile.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'collection_completed_program_fk',
      columns: [t.tenantId, t.programCountry],
      foreignColumns: [gameProgram.tenantId, gameProgram.programCountry],
    }).onDelete('cascade'),
    foreignKey({
      name: 'collection_completed_rule_version_fk',
      columns: [t.tenantId, t.programCountry, t.ruleVersion],
      foreignColumns: [gameRuleVersion.tenantId, gameRuleVersion.programCountry, gameRuleVersion.version],
    }).onDelete('cascade'),
    check('collection_completed_unlock_kind', inList('unlock_kind', GAME_COSMETIC_KINDS)),
  ],
);

/** Como um cosmético se destrava (#1282): Nível alcançado, Coleção completa ou Degrau de uma Conquista. */
export const GAME_COSMETIC_UNLOCKS = ['level', 'collection', 'achievement'] as const;
export type GameCosmeticUnlock = (typeof GAME_COSMETIC_UNLOCKS)[number];

/**
 * Cosméticos do Perfil público (#1282), importados de `docs/gamificacao/catalogo/cosmeticos/`: molduras, fundos e
 * títulos. Tudo se ganha, nada se compra. `unlock_ref` é o Nível (em texto), o id da Coleção ou o id da Conquista; com
 * Conquista, `unlock_step` diz o Degrau. Os Níveis nomeados ficam em `level_def`.
 */
export const gameCatalogCosmetic = game.table(
  'catalog_cosmetic',
  {
    id: text('id').primaryKey(),
    kind: text('kind').$type<GameCosmeticKind>().notNull(),
    name: jsonb('name').$type<GameI18n>().notNull(),
    unlockKind: text('unlock_kind').$type<GameCosmeticUnlock>().notNull(),
    unlockRef: text('unlock_ref').notNull(),
    unlockStep: smallint('unlock_step'),
    /** Moldura animada no Perfil; chat, Ranking e `prefers-reduced-motion` usam a versão estática. */
    animated: boolean('animated').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'catalog_cosmetic_id',
      sql`${t.id} ~ '^(frame|background|title)[.][a-z0-9_.]+$' and length(${t.id}) <= 80`,
    ),
    check('catalog_cosmetic_kind', inList('kind', GAME_COSMETIC_KINDS)),
    check('catalog_cosmetic_id_kind', sql`split_part(${t.id}, '.', 1) = ${t.kind}`),
    check('catalog_cosmetic_unlock_kind', inList('unlock_kind', GAME_COSMETIC_UNLOCKS)),
    check(
      'catalog_cosmetic_unlock_step',
      sql`(${t.unlockKind} = 'achievement') = (${t.unlockStep} is not null) and coalesce(${t.unlockStep}, 1) between 1 and 5`,
    ),
    check('catalog_cosmetic_level', sql`${t.unlockKind} <> 'level' or ${t.unlockRef} ~ '^([1-9]|10)$'`),
  ],
);

/** Até quantas peças a Vitrine do Perfil mostra (#1747): 3 no Nível 1, 9 no Nível 10. */
export const GAME_SHOWCASE_MAX = 9;

/**
 * O que o torcedor equipou no Perfil (#1282): uma moldura, um fundo e um título, cada um opcional. Só se equipa o que
 * o Perfil destravou no programa; quem confere é quem grava (`equipCosmetics`).
 *
 * `showcase` é a Vitrine na ordem que o torcedor arrumou (#1747): `achievement:<id>` ou `collection:<id>`. Null quer
 * dizer que ele nunca mexeu, e a Vitrine se enche sozinha com o mais recente.
 */
export const gameCosmeticEquip = game.table(
  'cosmetic_equip',
  {
    tenantId: tenantRef(),
    programCountry: programCountry(),
    profileId: uuid('profile_id').notNull(),
    frameId: text('frame_id').references(() => gameCatalogCosmetic.id, { onDelete: 'set null' }),
    backgroundId: text('background_id').references(() => gameCatalogCosmetic.id, { onDelete: 'set null' }),
    titleId: text('title_id').references(() => gameCatalogCosmetic.id, { onDelete: 'set null' }),
    showcase: text('showcase').array(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'cosmetic_equip_pkey', columns: [t.tenantId, t.programCountry, t.profileId] }),
    foreignKey({
      name: 'cosmetic_equip_profile_fk',
      columns: [t.tenantId, t.profileId],
      foreignColumns: [fanProfile.tenantId, fanProfile.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'cosmetic_equip_program_fk',
      columns: [t.tenantId, t.programCountry],
      foreignColumns: [gameProgram.tenantId, gameProgram.programCountry],
    }).onDelete('cascade'),
    check('cosmetic_equip_frame', sql`${t.frameId} is null or ${t.frameId} like 'frame.%'`),
    check(
      'cosmetic_equip_background',
      sql`${t.backgroundId} is null or ${t.backgroundId} like 'background.%'`,
    ),
    check('cosmetic_equip_title', sql`${t.titleId} is null or ${t.titleId} like 'title.%'`),
    check(
      'cosmetic_equip_showcase',
      sql`${t.showcase} is null or (cardinality(${t.showcase}) <= ${sql.raw(String(GAME_SHOWCASE_MAX))}
        and array_position(${t.showcase}, null) is null)`,
    ),
  ],
);

/**
 * Sinal real de participação: conta uma vez por partida (`ref` = o jogo, a enquete, a trivia) e por dia, no fuso do
 * país. `points` já vem cortado pelo teto diário: passou do teto, conta para a Conquista mas não dá Pontos.
 */
export const gameParticipationDaily = game.table(
  'participation_daily',
  {
    tenantId: tenantRef(),
    programCountry: programCountry(),
    profileId: uuid('profile_id').notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    action: text('action').$type<GameParticipationAction>().notNull(),
    ref: text('ref').notNull(),
    points: integer('points').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({
      name: 'participation_daily_pkey',
      columns: [t.tenantId, t.programCountry, t.profileId, t.action, t.ref],
    }),
    foreignKey({
      name: 'participation_daily_profile_fk',
      columns: [t.tenantId, t.profileId],
      foreignColumns: [fanProfile.tenantId, fanProfile.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'participation_daily_program_fk',
      columns: [t.tenantId, t.programCountry],
      foreignColumns: [gameProgram.tenantId, gameProgram.programCountry],
    }).onDelete('cascade'),
    // soma do dia para o teto
    index('participation_daily_day_idx').on(t.tenantId, t.programCountry, t.profileId, t.day),
    // "já contou?" sem o país do programa (as varreduras de enquete das Comunidades, #947, e do jogo assistido)
    index('participation_daily_ref_idx').on(t.tenantId, t.profileId, t.action, t.ref),
    // retenção (#2090, data-retention): os dias velhos saem em lotes sem varrer a tabela
    index('participation_daily_retention_idx').on(t.day),
    check('participation_daily_action', inList('action', GAME_PARTICIPATION_ACTIONS)),
    check('participation_daily_points', sql`${t.points} >= 0`),
    check('participation_daily_ref_len', sql`length(${t.ref}) between 1 and 200`),
  ],
);

/**
 * Conquistas de momento (#1277): cada Perfil e jogo encerrado é avaliado uma vez só, depois da janela de correção.
 * A linha marca a avaliação (mesmo sem nada concedido) e guarda quais Conquistas contaram: assim uma Conquista de
 * momento conta no máximo uma vez por Perfil e jogo, e a varredura não reavalia o mesmo jogo a cada minuto.
 */
export const gameMomentCounted = game.table(
  'moment_counted',
  {
    tenantId: tenantRef(),
    programCountry: programCountry(),
    profileId: uuid('profile_id').notNull(),
    /** `core.event.id`, sem chave estrangeira. */
    eventId: uuid('event_id').notNull(),
    achievementIds: text('achievement_ids')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    ruleVersion: integer('rule_version').notNull(),
    countedAt: timestamp('counted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({
      name: 'moment_counted_pkey',
      columns: [t.tenantId, t.programCountry, t.profileId, t.eventId],
    }),
    foreignKey({
      name: 'moment_counted_profile_fk',
      columns: [t.tenantId, t.profileId],
      foreignColumns: [fanProfile.tenantId, fanProfile.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'moment_counted_program_fk',
      columns: [t.tenantId, t.programCountry],
      foreignColumns: [gameProgram.tenantId, gameProgram.programCountry],
    }).onDelete('cascade'),
    // "já avaliou?" sem o país do programa, como no jogo assistido
    index('moment_counted_event_idx').on(t.tenantId, t.profileId, t.eventId),
    // retenção (#2090, data-retention)
    index('moment_counted_retention_idx').on(t.countedAt),
  ],
);

/**
 * Registro de auditoria, só acréscimo. Sem chave estrangeira para o Perfil: o registro sobrevive à exclusão do
 * torcedor com o id interno, que não liga a ninguém depois dela.
 */
export const gameAuditLog = game.table(
  'audit_log',
  {
    tenantId: tenantRef(),
    id: gameId(),
    programCountry: programCountry(),
    profileId: uuid('profile_id'),
    kind: text('kind').$type<GameAuditKind>().notNull(),
    /** O que foi concedido ou mudou (id do Palpite, Conquista e Degrau, Carta...). */
    subject: text('subject').notNull(),
    /** Evento de origem (jogo, Palpite, janela de presença). */
    sourceEvent: text('source_event'),
    ruleVersion: integer('rule_version'),
    detail: jsonb('detail').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'audit_log_pkey', columns: [t.tenantId, t.id] }),
    index('audit_log_program_idx').on(t.tenantId, t.programCountry, t.createdAt),
    index('audit_log_profile_idx').on(t.tenantId, t.profileId, t.createdAt),
    // retenção de 5 anos (#2090, data-retention)
    index('audit_log_retention_idx').on(t.createdAt),
    check('audit_log_kind', inList('kind', GAME_AUDIT_KINDS)),
    check('audit_log_subject_len', sql`length(${t.subject}) between 1 and 200`),
  ],
);

/** Alerta antifraude (Palpites em bloco, sinais por Conta). Só alerta: nada é barrado sem revisão humana. */
export const gameFraudSignal = game.table(
  'fraud_signal',
  {
    tenantId: tenantRef(),
    id: gameId(),
    programCountry: programCountry(),
    /** Conta (`fan.account.id`) ou Perfil sob alerta. */
    accountId: uuid('account_id'),
    profileId: uuid('profile_id'),
    kind: text('kind').notNull(),
    detail: jsonb('detail').$type<Record<string, unknown>>().notNull().default({}),
    /** `open` até a equipe revisar. */
    status: text('status').notNull().default('open'),
    reviewedBy: text('reviewed_by'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    /** Mesma suspeita, mesmo dia: um alerta só (`tipo:alvo:dia`). Nulo nos alertas antigos. */
    dedupeKey: text('dedupe_key'),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'fraud_signal_pkey', columns: [t.tenantId, t.id] }),
    uniqueIndex('fraud_signal_dedupe_uq').on(t.tenantId, t.dedupeKey),
    index('fraud_signal_open_idx').on(t.tenantId, t.programCountry, t.status, t.createdAt),
    check('fraud_signal_status', sql`${t.status} in ('open', 'dismissed', 'confirmed')`),
    check('fraud_signal_target', sql`${t.accountId} is not null or ${t.profileId} is not null`),
    check(
      'fraud_signal_kind',
      sql`${t.kind} in ('prediction_burst', 'simultaneous_presence', 'new_profiles_burst')`,
    ),
  ],
);

/**
 * Perfil congelado na Gamificação do programa (#934, decisão do Wagner de 19/11): quando a equipe (do cliente ou da
 * Galaxie) confirma um alerta antifraude, o Perfil deixa de ganhar Pontos, Conquistas e Cartas novas no programa até
 * alguém liberar. O que ele já tem fica. Liberar apaga a linha; o registro de auditoria guarda as duas pontas.
 */
export const gameProfileFreeze = game.table(
  'profile_freeze',
  {
    tenantId: tenantRef(),
    programCountry: programCountry(),
    profileId: uuid('profile_id').notNull(),
    /** Alerta que levou ao congelamento (nulo quando foi direto, sem alerta). */
    signalId: uuid('signal_id'),
    /** Quem congelou: `panel:<usuário>` (cliente) ou `galaxie:<usuário>` (equipe). */
    frozenBy: text('frozen_by').notNull(),
    reason: text('reason'),
    frozenAt: timestamp('frozen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'profile_freeze_pkey', columns: [t.tenantId, t.programCountry, t.profileId] }),
    foreignKey({
      name: 'profile_freeze_profile_fk',
      columns: [t.tenantId, t.profileId],
      foreignColumns: [fanProfile.tenantId, fanProfile.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'profile_freeze_program_fk',
      columns: [t.tenantId, t.programCountry],
      foreignColumns: [gameProgram.tenantId, gameProgram.programCountry],
    }).onDelete('cascade'),
    check('profile_freeze_reason_len', sql`${t.reason} is null or length(${t.reason}) <= 500`),
  ],
);

/**
 * Campanha do cliente (#941, #945; arquitetura 03): Prêmios sobre o Ranking mensal ou anual do programa, ou sobre
 * Conquistas e Nível. Sem recorte por campeonato e sem ranking próprio: o Ranking é o único do programa. Não existe
 * entrada paga nem sorteio no modelo de dados, e o desempate nunca é por sorte.
 *
 * Estados: `draft` (montando), `published` (visível ao torcedor; com Prêmio, só depois da classificação jurídica
 * que a ficha do país pede), `closed` (fechamento congelado e Prêmios atribuídos), `cancelled`.
 */
export const GAME_CAMPAIGN_STATUS = ['draft', 'published', 'closed', 'cancelled'] as const;
export type GameCampaignStatus = (typeof GAME_CAMPAIGN_STATUS)[number];

/** Sobre o que a Campanha premia: Ranking do mês, do ano, ou gatilhos de Conquista e Nível. */
export const GAME_CAMPAIGN_BASIS = ['ranking_month', 'ranking_year', 'achievements'] as const;
export type GameCampaignBasis = (typeof GAME_CAMPAIGN_BASIS)[number];

export const gameCampaign = game.table(
  'campaign',
  {
    tenantId: tenantRef(),
    id: gameId(),
    programCountry: programCountry(),
    status: text('status').$type<GameCampaignStatus>().notNull().default('draft'),
    basis: text('basis').$type<GameCampaignBasis>().notNull(),
    /** Período do Ranking (`AAAA-MM` ou `AAAA`); nulo na Campanha de Conquistas. */
    period: text('period'),
    /**
     * Liga da Campanha de Ranking (#1962, `core.competition.id`, sem chave estrangeira): o Ranking dela conta só os
     * Palpites dos jogos dessa liga no período. Nula = Ranking do programa inteiro.
     */
    competitionId: uuid('competition_id'),
    /** Janela da Campanha de Conquistas (nas de Ranking, o período manda). */
    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    title: jsonb('title').$type<GameI18n>().notNull(),
    description: jsonb('description').$type<GameI18n>().notNull().default({}),
    /** Patrocinador do cadastro único do cliente (#1021), que já recusa casa de aposta. */
    sponsorId: uuid('sponsor_id'),
    /** Moeda do valor dos Prêmios (ISO 4217), a do país do programa. */
    currency: text('currency').notNull(),
    /** Classificação jurídica marcada pelo cliente antes de publicar (a ficha do país diz se é obrigatória). */
    legalClassification: text('legal_classification'),
    legalClassifiedBy: text('legal_classified_by'),
    legalClassifiedAt: timestamp('legal_classified_at', { withTimezone: true }),
    /** O cliente declarou ser o organizador da promoção (contrato). */
    organizerAccepted: boolean('organizer_accepted').notNull().default(false),
    /** Versão de regra do programa na publicação. */
    ruleVersion: integer('rule_version'),
    createdBy: text('created_by').notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    publishedBy: text('published_by'),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'campaign_pkey', columns: [t.tenantId, t.id] }),
    foreignKey({
      name: 'campaign_program_fk',
      columns: [t.tenantId, t.programCountry],
      foreignColumns: [gameProgram.tenantId, gameProgram.programCountry],
    }).onDelete('cascade'),
    // patrocinador do mesmo cliente (chave composta); o cadastro arquiva, nunca apaga
    foreignKey({
      name: 'campaign_sponsor_fk',
      columns: [t.tenantId, t.sponsorId],
      foreignColumns: [sponsor.tenantId, sponsor.id],
    }),
    index('campaign_program_idx').on(t.tenantId, t.programCountry, t.status),
    check('campaign_status', inList('status', GAME_CAMPAIGN_STATUS)),
    check('campaign_basis', inList('basis', GAME_CAMPAIGN_BASIS)),
    check(
      'campaign_period_shape',
      sql`(${t.basis} = 'ranking_month' and ${t.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
        or (${t.basis} = 'ranking_year' and ${t.period} ~ '^[0-9]{4}$')
        or (${t.basis} = 'achievements' and ${t.period} is null and ${t.startsAt} is not null and ${t.endsAt} > ${t.startsAt})`,
    ),
    check('campaign_currency', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check(
      'campaign_legal_len',
      sql`${t.legalClassification} is null or length(${t.legalClassification}) between 1 and 200`,
    ),
    check(
      'campaign_published_shape',
      sql`${t.status} in ('draft', 'cancelled') or (${t.publishedAt} is not null and ${t.publishedBy} is not null)`,
    ),
  ],
);

/** Tipo do Prêmio. Quem entrega é o cliente; nós só avisamos (webhook) e mostramos o código ao Perfil 18+. */
export const GAME_PRIZE_KINDS = ['physical', 'coupon', 'ticket', 'experience', 'badge'] as const;
export type GamePrizeKind = (typeof GAME_PRIZE_KINDS)[number];

/** Gatilho do Prêmio: faixa de posições no Ranking, Nível, ou Degrau de uma Conquista (que é também a Carta). */
export const GAME_PRIZE_TRIGGERS = ['rank', 'level', 'achievement_step'] as const;
export type GamePrizeTrigger = (typeof GAME_PRIZE_TRIGGERS)[number];

export const gamePrize = game.table(
  'prize',
  {
    tenantId: tenantRef(),
    id: gameId(),
    campaignId: uuid('campaign_id').notNull(),
    kind: text('kind').$type<GamePrizeKind>().notNull(),
    name: jsonb('name').$type<GameI18n>().notNull(),
    description: jsonb('description').$type<GameI18n>().notNull().default({}),
    /** Valor de referência por unidade, na moeda da Campanha (teto da ficha do país). */
    unitValue: numeric('unit_value', { precision: 12, scale: 2 }),
    trigger: text('trigger').$type<GamePrizeTrigger>().notNull(),
    rankFrom: integer('rank_from'),
    rankTo: integer('rank_to'),
    level: smallint('level'),
    achievementId: text('achievement_id'),
    step: smallint('step'),
    /** Unidades disponíveis nos gatilhos de Conquista e Nível, por ordem de chegada (nunca sorteio). Nulo = sem fim. */
    quantity: integer('quantity'),
    // "display_seq": o teste de schema barra nome de coluna com "order" (compra) no schema game
    sortOrder: smallint('display_seq').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'prize_pkey', columns: [t.tenantId, t.id] }),
    foreignKey({
      name: 'prize_campaign_fk',
      columns: [t.tenantId, t.campaignId],
      foreignColumns: [gameCampaign.tenantId, gameCampaign.id],
    }).onDelete('cascade'),
    index('prize_campaign_idx').on(t.tenantId, t.campaignId, t.sortOrder),
    check('prize_kind', inList('kind', GAME_PRIZE_KINDS)),
    check('prize_trigger', inList('trigger', GAME_PRIZE_TRIGGERS)),
    check(
      'prize_trigger_shape',
      sql`(${t.trigger} = 'rank' and ${t.rankFrom} >= 1 and ${t.rankTo} >= ${t.rankFrom} and ${t.rankTo} <= 1000
           and ${t.level} is null and ${t.achievementId} is null and ${t.step} is null and ${t.quantity} is null)
        or (${t.trigger} = 'level' and ${t.level} >= 1 and ${t.rankFrom} is null and ${t.rankTo} is null
           and ${t.achievementId} is null and ${t.step} is null)
        or (${t.trigger} = 'achievement_step' and ${t.achievementId} is not null and ${t.step} between 1 and 5
           and ${t.rankFrom} is null and ${t.rankTo} is null and ${t.level} is null)`,
    ),
    check('prize_unit_value', sql`${t.unitValue} is null or ${t.unitValue} >= 0`),
    check('prize_quantity', sql`${t.quantity} is null or ${t.quantity} >= 1`),
  ],
);

/**
 * Códigos de um lote do Prêmio (cupom, ingresso). Cifrados com o cofre de segredo dos webhooks; só aparecem no app
 * para um Perfil 18+ da Conta vencedora. `award_id` liga o código ao Prêmio atribuído, um por vez.
 */
export const gamePrizeCode = game.table(
  'prize_code',
  {
    tenantId: tenantRef(),
    id: gameId(),
    prizeId: uuid('prize_id').notNull(),
    codeCipher: text('code_cipher').notNull(),
    awardId: uuid('award_id'),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'prize_code_pkey', columns: [t.tenantId, t.id] }),
    foreignKey({
      name: 'prize_code_prize_fk',
      columns: [t.tenantId, t.prizeId],
      foreignColumns: [gamePrize.tenantId, gamePrize.id],
    }).onDelete('cascade'),
    uniqueIndex('prize_code_award_uq').on(t.tenantId, t.awardId),
    index('prize_code_free_idx')
      .on(t.tenantId, t.prizeId)
      .where(sql`${t.awardId} is null`),
  ],
);

/**
 * Fechamento congelado do Ranking da Campanha: a posição de cada Perfil no fim do período. Não muda depois de
 * gravado (correção tardia entra no período aberto, P10).
 */
export const gameRankingSnapshot = game.table(
  'ranking_snapshot',
  {
    tenantId: tenantRef(),
    campaignId: uuid('campaign_id').notNull(),
    position: integer('position').notNull(),
    profileId: uuid('profile_id').notNull(),
    accountId: uuid('account_id').notNull(),
    points: bigint('points', { mode: 'number' }).notNull(),
    fullHits: integer('full_hits').notNull(),
    reachedAt: timestamp('reached_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'ranking_snapshot_pkey', columns: [t.tenantId, t.campaignId, t.position] }),
    foreignKey({
      name: 'ranking_snapshot_campaign_fk',
      columns: [t.tenantId, t.campaignId],
      foreignColumns: [gameCampaign.tenantId, gameCampaign.id],
    }).onDelete('cascade'),
    uniqueIndex('ranking_snapshot_profile_uq').on(t.tenantId, t.campaignId, t.profileId),
    check('ranking_snapshot_position', sql`${t.position} >= 1`),
  ],
);

/**
 * Estado do Prêmio atribuído: `awarded` (Titular adulto, aguardando entrega do cliente), `pending_client` (sem
 * informação sobre o Titular: o cliente resolve), `delivered` (o cliente marcou a entrega), `skipped_minor_holder`
 * (Titular menor: no Ranking, o Prêmio passa ao próximo colocado com Titular adulto).
 */
export const GAME_PRIZE_AWARD_STATUS = [
  'awarded',
  'pending_client',
  'delivered',
  'skipped_minor_holder',
] as const;
export type GamePrizeAwardStatus = (typeof GAME_PRIZE_AWARD_STATUS)[number];

/** Prêmio atribuído a uma Conta. O Perfil pontua; o Titular recebe. Uma Conta leva no máximo um Prêmio por Campanha de Ranking e um por gatilho. */
export const gamePrizeAward = game.table(
  'prize_award',
  {
    tenantId: tenantRef(),
    id: gameId(),
    campaignId: uuid('campaign_id').notNull(),
    prizeId: uuid('prize_id').notNull(),
    programCountry: programCountry(),
    accountId: uuid('account_id').notNull(),
    /** Perfil que pontuou (ou ganhou a Conquista). */
    profileId: uuid('profile_id').notNull(),
    /** Posição no fechamento (só no Ranking). */
    position: integer('position'),
    status: text('status').$type<GamePrizeAwardStatus>().notNull(),
    /** Ranking: igual ao `campaign_id` (uma por Conta na Campanha); gatilho: o `prize_id` (uma por Conta no Prêmio). */
    uniqueScope: uuid('unique_scope').notNull(),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    deliveredBy: text('delivered_by'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'prize_award_pkey', columns: [t.tenantId, t.id] }),
    foreignKey({
      name: 'prize_award_prize_fk',
      columns: [t.tenantId, t.prizeId],
      foreignColumns: [gamePrize.tenantId, gamePrize.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'prize_award_campaign_fk',
      columns: [t.tenantId, t.campaignId],
      foreignColumns: [gameCampaign.tenantId, gameCampaign.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'prize_award_account_fk',
      columns: [t.tenantId, t.accountId],
      foreignColumns: [fanAccount.tenantId, fanAccount.id],
    }).onDelete('cascade'),
    uniqueIndex('prize_award_scope_account_uq').on(t.tenantId, t.uniqueScope, t.accountId),
    index('prize_award_campaign_idx').on(t.tenantId, t.campaignId, t.position),
    index('prize_award_account_idx').on(t.tenantId, t.accountId),
    check('prize_award_status', inList('status', GAME_PRIZE_AWARD_STATUS)),
    check('prize_award_delivered_shape', sql`(${t.status} = 'delivered') = (${t.deliveredAt} is not null)`),
  ],
);

/** Regulamento gerado por modelo (grátis), por versão e idioma. Refinar com a Cosmos é opcional e pago (D7). */
export const gameRegulationVersion = game.table(
  'regulation_version',
  {
    tenantId: tenantRef(),
    campaignId: uuid('campaign_id').notNull(),
    version: integer('version').notNull(),
    locale: text('locale').notNull(),
    body: text('body').notNull(),
    /** `template` (modelo da Galaxie) ou `cosmos` (refinado pela Cosmos, a pedido do cliente). */
    source: text('source').notNull().default('template'),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({
      name: 'regulation_version_pkey',
      columns: [t.tenantId, t.campaignId, t.version, t.locale],
    }),
    foreignKey({
      name: 'regulation_version_campaign_fk',
      columns: [t.tenantId, t.campaignId],
      foreignColumns: [gameCampaign.tenantId, gameCampaign.id],
    }).onDelete('cascade'),
    check('regulation_version_locale', sql`${t.locale} in ('pt', 'es', 'en')`),
    check('regulation_version_source', sql`${t.source} in ('template', 'cosmos')`),
    check('regulation_version_positive', sql`${t.version} >= 1`),
    check('regulation_version_body_len', sql`length(${t.body}) between 1 and 60000`),
  ],
);
