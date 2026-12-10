/**
 * Motor de Conquistas, a parte do banco (#908). Aplica uma entrada já aceita pelo `@galaxie/game-rules`
 * (`parseAchievementInput`) às Conquistas ativas do programa: soma o progresso (vitalício e da temporada), concede os
 * Degraus novos (únicos por Perfil, Conquista, temporada e Degrau), a Carta de cada Degrau e o bônus de Pontos, e
 * registra tudo na auditoria e no webhook.
 *
 * Idempotência: quem chama aplica a entrada uma vez só, na mesma transação do fato que a gerou (o Palpite que fecha
 * uma vez só, a participação que entra uma vez por partida). Reprocessar o mesmo fato não chega aqui de novo, e o
 * Degrau e a Carta têm chave única de qualquer forma.
 */
import { and, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { Database } from './client.js';
import { creditPoints } from './fan-wallet.js';
import { awardTriggerPrizes } from './game-campaigns.js';
import { isProfileFrozen } from './game-fraud.js';
import { appendGameAudit, type GameProgramKey } from './game.js';
import { asset, type AssetVariants } from './schema/core.js';
import {
  gameAchievementProgress,
  gameAchievementProgressKey,
  gameCardGrant,
  gameCollectionCompleted,
  gameCatalogAchievement,
  gameCatalogCollectionCard,
  gameCatalogStep,
  gameParticipationDaily,
  gamePeriodPoints,
  gameProgramAchievement,
  gameStepGrant,
  type GameCardRarity,
  type GameCosmeticKind,
  type GameI18n,
} from './schema/game.js';
import { publishWebhookEvent } from './webhooks.js';

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface GameActiveAchievement {
  id: string;
  sport: string | null;
  rule: Record<string, unknown>;
  seasonal: boolean;
  thresholds: number[];
  bonus: number[];
  cards: (string | null)[];
  /** Desligamento agendado pelo cliente (#1726): vale até esta data. */
  endsAt: Date | null;
}

/**
 * Conquistas que contam no programa: as ativas do Catálogo que o cliente não desligou, com os limites ajustados por
 * ele quando houver. Sem linha do cliente, a Conquista ativa do Catálogo vale.
 */
export async function activeAchievements(
  db: Pick<Database, 'select'>,
  key: GameProgramKey,
  /** Só estas Conquistas (a releitura depois da trava, #1719). */
  ids?: readonly string[],
): Promise<GameActiveAchievement[]> {
  if (ids && ids.length === 0) return [];
  const rows = await db
    .select({
      id: gameCatalogAchievement.id,
      sport: gameCatalogAchievement.sport,
      rule: gameCatalogAchievement.rule,
      seasonal: gameCatalogAchievement.seasonal,
      enabled: gameProgramAchievement.enabled,
      disableAt: gameProgramAchievement.disableAt,
      thresholds: gameProgramAchievement.thresholds,
      step: gameCatalogStep.step,
      threshold: gameCatalogStep.threshold,
      bonus: gameCatalogStep.bonusPoints,
      card: gameCatalogStep.cardKey,
    })
    .from(gameCatalogAchievement)
    .innerJoin(gameCatalogStep, eq(gameCatalogStep.achievementId, gameCatalogAchievement.id))
    .leftJoin(
      gameProgramAchievement,
      and(
        eq(gameProgramAchievement.tenantId, key.tenantId),
        eq(gameProgramAchievement.programCountry, key.programCountry),
        eq(gameProgramAchievement.achievementId, gameCatalogAchievement.id),
      ),
    )
    .where(
      ids
        ? and(eq(gameCatalogAchievement.active, true), inArray(gameCatalogAchievement.id, [...ids]))
        : eq(gameCatalogAchievement.active, true),
    )
    .orderBy(gameCatalogAchievement.id, gameCatalogStep.step);
  const out = new Map<string, GameActiveAchievement>();
  const now = Date.now();
  for (const r of rows) {
    // desligada, ou com o desligamento agendado já vencido (#1726)
    if (r.enabled === false || (r.disableAt && r.disableAt.getTime() <= now)) continue;
    let a = out.get(r.id);
    if (!a) {
      a = {
        id: r.id,
        sport: r.sport,
        rule: r.rule,
        seasonal: r.seasonal,
        thresholds: [],
        bonus: [],
        cards: [],
        endsAt: r.disableAt,
      };
      out.set(r.id, a);
    }
    a.thresholds.push(r.thresholds?.[r.step - 1] ?? r.threshold);
    a.bonus.push(r.bonus);
    a.cards.push(r.card);
  }
  return [...out.values()];
}

export interface GameStepReached {
  achievementId: string;
  season: string;
  step: number;
  completed: boolean;
}

/**
 * Como o progresso de uma Conquista anda nesta entrada (#1280). Sem ele, soma 1 (`each`).
 * - `distinct`: soma 1 por chave nova (para o Perfil, a Conquista e a temporada); chave já vista não soma.
 * - `streak`: `advance` recebe a sequência guardada e devolve a nova (null = não muda); o `count` vira o tamanho da
 *   sequência. Degrau já concedido fica.
 */
export type GameProgressStep =
  | { mode: 'each' }
  | { mode: 'distinct'; keys: readonly string[] }
  | {
      mode: 'streak';
      advance: (prev: {
        len: number;
        last: string | null;
      }) => Promise<{ len: number; last: string } | null> | { len: number; last: string } | null;
    };

export type GameMatchedAchievement = GameActiveAchievement & { progress?: GameProgressStep };

type ProgressKey = GameProgramKey & { profileId: string; achievementId: string; season: string };

const progressWhere = (k: ProgressKey) =>
  and(
    eq(gameAchievementProgress.tenantId, k.tenantId),
    eq(gameAchievementProgress.programCountry, k.programCountry),
    eq(gameAchievementProgress.profileId, k.profileId),
    eq(gameAchievementProgress.achievementId, k.achievementId),
    eq(gameAchievementProgress.season, k.season),
  );

/** Novo `count` da Conquista nesta temporada, ou null quando a entrada não muda o progresso. */
async function advanceProgress(tx: Tx, k: ProgressKey, step: GameProgressStep): Promise<number | null> {
  const base = {
    tenantId: k.tenantId,
    programCountry: k.programCountry,
    profileId: k.profileId,
    achievementId: k.achievementId,
    season: k.season,
  };
  const target = [
    gameAchievementProgress.tenantId,
    gameAchievementProgress.programCountry,
    gameAchievementProgress.profileId,
    gameAchievementProgress.achievementId,
    gameAchievementProgress.season,
  ];
  let add = 1;
  if (step.mode === 'distinct') {
    if (!step.keys.length) return null;
    const fresh = await tx
      .insert(gameAchievementProgressKey)
      .values([...new Set(step.keys)].map((key) => ({ ...base, key })))
      .onConflictDoNothing()
      .returning({ key: gameAchievementProgressKey.key });
    if (!fresh.length) return null;
    add = fresh.length;
  }
  if (step.mode === 'streak') {
    await tx
      .insert(gameAchievementProgress)
      .values({ ...base, count: 0 })
      .onConflictDoNothing();
    const [cur] = await tx
      .select({ len: gameAchievementProgress.streakLen, last: gameAchievementProgress.streakLast })
      .from(gameAchievementProgress)
      .where(progressWhere(k))
      .for('update');
    const next = await step.advance({ len: cur?.len ?? 0, last: cur?.last ?? null });
    if (!next) return null;
    await tx
      .update(gameAchievementProgress)
      .set({ count: next.len, streakLen: next.len, streakLast: next.last, updatedAt: sql`now()` as never })
      .where(progressWhere(k));
    return next.len;
  }
  const [row] = await tx
    .insert(gameAchievementProgress)
    .values({ ...base, count: add })
    .onConflictDoUpdate({
      target,
      set: { count: sql`${gameAchievementProgress.count} + ${add}`, updatedAt: sql`now()` as never },
    })
    .returning({ count: gameAchievementProgress.count });
  return row!.count;
}

/**
 * Falhou a unidade da sequência (#1280): Palpite errado no alcance da Conquista. A sequência e o `count` voltam a 0
 * na vitalícia e na temporada do Palpite (as temporadas anteriores ficam como terminaram); Degraus, Cartas e bônus já
 * concedidos ficam.
 */
export async function breakAchievementStreak(
  tx: Tx,
  input: GameProgramKey & {
    profileId: string;
    achievementIds: readonly string[];
    mark: string;
    /** Temporada do Palpite: zera a vitalícia e essa temporada; as anteriores ficam como terminaram. */
    season: string;
  },
): Promise<number> {
  if (!input.achievementIds.length) return 0;
  const rows = await tx
    .update(gameAchievementProgress)
    .set({ count: 0, streakLen: 0, streakLast: input.mark, updatedAt: sql`now()` as never })
    .where(
      and(
        eq(gameAchievementProgress.tenantId, input.tenantId),
        eq(gameAchievementProgress.programCountry, input.programCountry),
        eq(gameAchievementProgress.profileId, input.profileId),
        inArray(gameAchievementProgress.achievementId, [...input.achievementIds]),
        inArray(gameAchievementProgress.season, ['all', input.season]),
        sql`${gameAchievementProgress.streakLen} > 0`,
      ),
    )
    .returning({ id: gameAchievementProgress.achievementId });
  return rows.length;
}

/**
 * Anda o progresso das Conquistas `matched` (1 por padrão; `progress` para distinct e streak) e concede os Degraus
 * novos. `season` = a temporada do jogo (`2026`), usada nas Conquistas sazonais além da vitalícia (`all`).
 */
export async function applyAchievementProgress(
  tx: Tx,
  input: GameProgramKey & {
    profileId: string;
    ruleVersion: number;
    season: string;
    /** Períodos do Ranking (mês e ano) em que o bônus entra. */
    periods: readonly string[];
    sourceEvent: string;
    matched: readonly GameMatchedAchievement[];
  },
): Promise<GameStepReached[]> {
  const reached: GameStepReached[] = [];
  // Perfil congelado pelo antifraude (#934): nem progresso, nem Degrau, nem Carta até alguém liberar
  if (await isProfileFrozen(tx, input)) return reached;
  // Trava com a curadoria (#1719): compartilhada aqui, exclusiva quando a curadoria muda um limite. Em ordem de id,
  // para duas varreduras nunca se travarem. Depois dela os Degraus são relidos: o limite que vale é o de agora, não o
  // da lista lida antes da transação.
  const ids = [...new Set(input.matched.map((a) => a.id))].sort();
  for (const id of ids)
    await tx.execute(sql`select pg_advisory_xact_lock_shared(hashtext('game.achievement'), hashtext(${id}))`);
  const current = new Map((await activeAchievements(tx, input, ids)).map((a) => [a.id, a]));
  for (const m of input.matched) {
    const now = current.get(m.id);
    // desligada ou tirada do Catálogo enquanto esperava a trava: não conta
    if (!now) continue;
    const a = { ...m, thresholds: now.thresholds, bonus: now.bonus, cards: now.cards };
    for (const season of a.seasonal ? ['all', input.season] : ['all']) {
      const count = await advanceProgress(
        tx,
        { ...input, achievementId: a.id, season },
        a.progress ?? { mode: 'each' },
      );
      if (count === null) continue;
      for (let i = 0; i < a.thresholds.length; i++) {
        if (count < a.thresholds[i]!) break;
        const step = i + 1;
        const granted = await tx
          .insert(gameStepGrant)
          .values({
            tenantId: input.tenantId,
            programCountry: input.programCountry,
            profileId: input.profileId,
            achievementId: a.id,
            season,
            step,
            threshold: a.thresholds[i]!,
            bonusPoints: a.bonus[i] ?? 0,
            ruleVersion: input.ruleVersion,
            sourceEvent: input.sourceEvent,
          })
          .onConflictDoNothing()
          .returning({ step: gameStepGrant.step });
        if (granted.length === 0) continue;
        const completed = step === a.thresholds.length;
        reached.push({ achievementId: a.id, season, step, completed });
        const card = a.cards[i];
        let cardNew = false;
        if (card) {
          const inserted = await tx
            .insert(gameCardGrant)
            .values({
              tenantId: input.tenantId,
              programCountry: input.programCountry,
              profileId: input.profileId,
              cardKey: card,
              achievementId: a.id,
              season,
              step,
              ruleVersion: input.ruleVersion,
            })
            .onConflictDoNothing()
            .returning({ cardKey: gameCardGrant.cardKey });
          cardNew = inserted.length > 0;
        }
        const bonus = a.bonus[i] ?? 0;
        // o bônus vem só da versão vitalícia: a sazonal repete o Degrau e não paga duas vezes
        if (bonus > 0 && season === 'all') {
          await creditPoints(tx as unknown as Database, {
            tenantId: input.tenantId,
            profileId: input.profileId,
            programCountry: input.programCountry,
            amount: bonus,
            reason: 'achievement',
            source: 'gamification',
            sourceEvent: `step:${a.id}:${season}:${step}`,
            note: 'Degrau de Conquista',
          });
          // o Ranking soma os Pontos do período, os de Conquista também
          for (const period of input.periods) {
            await tx
              .insert(gamePeriodPoints)
              .values({
                tenantId: input.tenantId,
                programCountry: input.programCountry,
                period,
                profileId: input.profileId,
                points: bonus,
              })
              .onConflictDoUpdate({
                target: [
                  gamePeriodPoints.tenantId,
                  gamePeriodPoints.programCountry,
                  gamePeriodPoints.period,
                  gamePeriodPoints.profileId,
                ],
                set: {
                  points: sql`${gamePeriodPoints.points} + excluded.points`,
                  reachedAt: sql`now()` as never,
                  updatedAt: sql`now()` as never,
                },
              });
          }
        }
        const detail = { achievement_id: a.id, season, step, card_key: card ?? null, bonus_points: bonus };
        await appendGameAudit(tx, {
          tenantId: input.tenantId,
          programCountry: input.programCountry,
          profileId: input.profileId,
          kind: completed ? 'achievement.completed' : 'achievement.step_reached',
          subject: `step:${a.id}:${season}:${step}`,
          sourceEvent: input.sourceEvent,
          ruleVersion: input.ruleVersion,
          detail,
        });
        if (card) {
          await appendGameAudit(tx, {
            tenantId: input.tenantId,
            programCountry: input.programCountry,
            profileId: input.profileId,
            kind: 'card.granted',
            subject: `card:${card}:${season}`,
            sourceEvent: input.sourceEvent,
            ruleVersion: input.ruleVersion,
          });
          await publishWebhookEvent(tx, {
            tenantId: input.tenantId,
            topic: 'game.card.granted',
            data: {
              profile_id: input.profileId,
              program_country: input.programCountry,
              card_key: card,
              achievement_id: a.id,
              season,
              step,
              rule_version: input.ruleVersion,
              source_event: input.sourceEvent,
            },
          });
        }
        // a Carta nova pode fechar a Coleção dela (#1281): o cosmético destrava uma vez só
        if (card && cardNew)
          await completeCollection(tx, {
            tenantId: input.tenantId,
            programCountry: input.programCountry,
            profileId: input.profileId,
            cardKey: card,
            ruleVersion: input.ruleVersion,
            sourceEvent: input.sourceEvent,
          });
        // Prêmio preso ao Degrau (#945): uma vez por Conta em cada Prêmio
        await awardTriggerPrizes(tx, {
          tenantId: input.tenantId,
          programCountry: input.programCountry,
          profileId: input.profileId,
          trigger: 'achievement_step',
          achievementId: a.id,
          step,
        });
        await publishWebhookEvent(tx, {
          tenantId: input.tenantId,
          topic: 'game.achievement.step_reached',
          data: {
            profile_id: input.profileId,
            program_country: input.programCountry,
            achievement_id: a.id,
            season,
            step,
            completed,
            card_key: card ?? null,
            rule_version: input.ruleVersion,
            source_event: input.sourceEvent,
          },
        });
      }
    }
  }
  return reached;
}

/**
 * Fecha a Coleção da Carta (#1281) quando o Perfil tem todas as Cartas dela e todas as Conquistas dessas Cartas estão
 * ligadas no programa (no Catálogo e não desligadas pelo cliente). Coleção com Carta de Conquista inativa não fecha.
 * Grava `game.collection_completed` uma vez só (a própria linha é o registro: versão de regra, evento de origem e
 * data), registra a auditoria `collection.completed` (#1746) e publica o webhook `game.collection.completed`. Devolve a
 * Coleção fechada agora, ou null.
 */
export async function completeCollection(
  tx: Tx,
  input: GameProgramKey & {
    profileId: string;
    cardKey: string;
    ruleVersion: number;
    sourceEvent: string;
  },
): Promise<{ collectionId: string; unlockKind: string; unlockId: string } | null> {
  const [col] = await tx.execute<{
    id: string;
    unlock_kind: string;
    unlock_id: string;
    total: number;
    owned: number;
    completable: boolean;
  }>(sql`
    select c.id, c.unlock_kind, c.unlock_id, count(*)::int as total,
           count(*) filter (where exists (
             select 1 from game.card_grant g
              where g.tenant_id = ${input.tenantId} and g.program_country = ${input.programCountry}
                and g.profile_id = ${input.profileId} and g.card_key = k.card_key))::int as owned,
           bool_and(coalesce(a.active, false) and (coalesce(pa.enabled, true) and (pa.disable_at is null or pa.disable_at > now()))) as completable
      from game.catalog_collection_card k
      join game.catalog_collection c on c.id = k.collection_id
      left join lateral (select s.achievement_id from game.catalog_step s where s.card_key = k.card_key limit 1) s on true
      left join game.catalog_achievement a on a.id = s.achievement_id
      left join game.program_achievement pa
        on pa.tenant_id = ${input.tenantId} and pa.program_country = ${input.programCountry}
       and pa.achievement_id = s.achievement_id
     where k.collection_id = (select collection_id from game.catalog_collection_card where card_key = ${input.cardKey})
     group by c.id, c.unlock_kind, c.unlock_id`);
  if (!col || !col.completable || col.owned < col.total) return null;
  const done = await tx
    .insert(gameCollectionCompleted)
    .values({
      tenantId: input.tenantId,
      programCountry: input.programCountry,
      profileId: input.profileId,
      collectionId: col.id,
      unlockKind: col.unlock_kind as GameCosmeticKind,
      unlockId: col.unlock_id,
      ruleVersion: input.ruleVersion,
      sourceEvent: input.sourceEvent,
    })
    .onConflictDoNothing()
    .returning({ collectionId: gameCollectionCompleted.collectionId });
  if (done.length === 0) return null;
  const unlock = { kind: col.unlock_kind, id: col.unlock_id };
  await appendGameAudit(tx, {
    tenantId: input.tenantId,
    programCountry: input.programCountry,
    profileId: input.profileId,
    kind: 'collection.completed',
    subject: `collection:${col.id}`,
    sourceEvent: input.sourceEvent,
    ruleVersion: input.ruleVersion,
    detail: { collection_id: col.id, cards: col.total, unlock },
  });
  await publishWebhookEvent(tx, {
    tenantId: input.tenantId,
    topic: 'game.collection.completed',
    data: {
      profile_id: input.profileId,
      program_country: input.programCountry,
      collection_id: col.id,
      cards: col.total,
      unlock,
      rule_version: input.ruleVersion,
      source_event: input.sourceEvent,
    },
  });
  return { collectionId: col.id, unlockKind: col.unlock_kind, unlockId: col.unlock_id };
}

/**
 * Fecha as Coleções que já podiam ter fechado e não fecharam (#1281): o Perfil tem todas as Cartas, mas uma Conquista
 * estava desligada quando a última chegou (o cliente ou a curadoria religou depois), ou as Cartas vieram antes da 0247.
 * Cada uma fecha na sua transação, pela versão de regra vigente do programa. Devolve quantas fecharam.
 */
export async function reconcileCollections(db: Database, opts: { limit?: number } = {}): Promise<number> {
  const rows = await db.execute<{
    tenant_id: string;
    program_country: string;
    profile_id: string;
    collection_id: string;
    card_key: string;
    rule_version: number;
  }>(sql`
    with owned as (
      select g.tenant_id, g.program_country, g.profile_id, k.collection_id,
             count(distinct g.card_key)::int as n, min(g.card_key) as card_key
        from game.card_grant g
        join game.catalog_collection_card k on k.card_key = g.card_key
       group by 1, 2, 3, 4
    ), sizes as (
      select collection_id, count(*)::int as n from game.catalog_collection_card group by 1
    )
    select o.tenant_id, o.program_country, o.profile_id, o.collection_id, o.card_key, p.rule_version
      from owned o
      join sizes z on z.collection_id = o.collection_id and z.n = o.n
      join game.program p on p.tenant_id = o.tenant_id and p.program_country = o.program_country
     where not exists (select 1 from game.collection_completed c
                        where c.tenant_id = o.tenant_id and c.program_country = o.program_country
                          and c.profile_id = o.profile_id and c.collection_id = o.collection_id)
       -- Coleção com Conquista desligada no programa ainda não fecha
       and not exists (
         select 1 from game.catalog_collection_card k
         left join lateral (select s.achievement_id from game.catalog_step s where s.card_key = k.card_key limit 1) s on true
         left join game.catalog_achievement a on a.id = s.achievement_id
         left join game.program_achievement pa
           on pa.tenant_id = o.tenant_id and pa.program_country = o.program_country and pa.achievement_id = s.achievement_id
          where k.collection_id = o.collection_id
            and not (coalesce(a.active, false) and (coalesce(pa.enabled, true) and (pa.disable_at is null or pa.disable_at > now()))))
     order by o.tenant_id, o.program_country, o.profile_id, o.collection_id
     limit ${opts.limit ?? 500}`);
  let closed = 0;
  for (const r of rows) {
    const done = await db.transaction(async (tx) => {
      const [alive] = await tx.execute<{ ok: number }>(
        sql`select 1 as ok from fan.profile where tenant_id = ${r.tenant_id} and id = ${r.profile_id} and deleted_at is null for share`,
      );
      if (!alive) return null;
      return completeCollection(tx, {
        tenantId: r.tenant_id,
        programCountry: r.program_country,
        profileId: r.profile_id,
        cardKey: r.card_key,
        ruleVersion: r.rule_version,
        sourceEvent: `collection:${r.collection_id}`,
      });
    });
    if (done) closed++;
  }
  return closed;
}

export interface GameAchievementView {
  achievementId: string;
  season: string;
  count: number;
  steps: number;
  rarity: number | null;
}

/** A raridade do programa muda devagar: é recalculada no máximo a cada 10 min por réplica da API. */
const RARITY_TTL_MS = 10 * 60_000;
const RARITY_CACHE_MAX = 500;
const rarityCache = new Map<string, { at: number; profiles: number; holders: Map<string, number> }>();

/**
 * Raridade do programa (#919, P1 da fila): quantos Perfis têm o primeiro Degrau de cada Conquista e temporada, e
 * quantos Perfis têm algum progresso. Duas leituras agregadas por programa, guardadas em memória por 10 min, em vez
 * de contar o programa inteiro a cada leitura da estante.
 */
export async function programRarity(
  db: Pick<Database, 'execute'>,
  key: GameProgramKey,
  now = Date.now(),
): Promise<{ profiles: number; holders: Map<string, number> }> {
  const cacheKey = `${key.tenantId}|${key.programCountry}`;
  const hit = rarityCache.get(cacheKey);
  if (hit && now - hit.at < RARITY_TTL_MS) return hit;
  const [total] = await db.execute<{ n: string }>(sql`
    select count(distinct profile_id) as n from game.achievement_progress
     where tenant_id = ${key.tenantId} and program_country = ${key.programCountry}`);
  const rows = await db.execute<{ achievement_id: string; season: string; n: string }>(sql`
    select achievement_id, season, count(*) as n from game.step_grant
     where tenant_id = ${key.tenantId} and program_country = ${key.programCountry} and step = 1
     group by achievement_id, season`);
  const value = {
    at: now,
    profiles: Number(total?.n ?? 0),
    holders: new Map(rows.map((r) => [`${r.achievement_id}|${r.season}`, Number(r.n)])),
  };
  if (rarityCache.size >= RARITY_CACHE_MAX) rarityCache.clear();
  rarityCache.set(cacheKey, value);
  return value;
}

/** Esquece a raridade guardada (testes). */
export function clearRarityCache(): void {
  rarityCache.clear();
}

/**
 * Estante do torcedor: progresso por Conquista e temporada e os Degraus alcançados (só as linhas dele, pela chave
 * primária), com a raridade do programa (`programRarity`, guardada por 10 min).
 */
export async function readFanAchievements(
  db: Pick<Database, 'execute'>,
  key: GameProgramKey & { profileId: string },
): Promise<GameAchievementView[]> {
  const [rows, rarity] = await Promise.all([
    db.execute<{ achievement_id: string; season: string; count: number; steps: number }>(sql`
      select p.achievement_id, p.season, p.count,
             (select count(*)::int from game.step_grant g
               where g.tenant_id = p.tenant_id and g.program_country = p.program_country
                 and g.profile_id = p.profile_id and g.achievement_id = p.achievement_id and g.season = p.season)
               as steps
        from game.achievement_progress p
       where p.tenant_id = ${key.tenantId} and p.program_country = ${key.programCountry}
         and p.profile_id = ${key.profileId}
       order by p.achievement_id, p.season`),
    programRarity(db, key),
  ]);
  return rows.map((r) => ({
    achievementId: r.achievement_id,
    season: r.season,
    count: r.count,
    steps: r.steps,
    rarity:
      rarity.profiles > 0
        ? (rarity.holders.get(`${r.achievement_id}|${r.season}`) ?? 0) / rarity.profiles
        : null,
  }));
}

/** Cartas do torcedor no programa. */
export async function readFanCards(
  db: Pick<Database, 'select'>,
  key: GameProgramKey & { profileId: string },
): Promise<
  {
    cardKey: string;
    achievementId: string;
    season: string;
    step: number;
    grantedAt: Date;
    /** Do Catálogo (#1281); null na Carta fora das Coleções (Conquista própria do cliente). */
    rarity: GameCardRarity | null;
    collectionId: string | null;
    /** Arte da Carta (#1838): `variants` do `core.asset`; null sem arte. */
    art: AssetVariants | null;
  }[]
> {
  return db
    .select({
      cardKey: gameCardGrant.cardKey,
      achievementId: gameCardGrant.achievementId,
      season: gameCardGrant.season,
      step: gameCardGrant.step,
      grantedAt: gameCardGrant.grantedAt,
      rarity: gameCatalogCollectionCard.rarity,
      collectionId: gameCatalogCollectionCard.collectionId,
      art: asset.variants,
    })
    .from(gameCardGrant)
    .leftJoin(gameCatalogCollectionCard, eq(gameCatalogCollectionCard.cardKey, gameCardGrant.cardKey))
    .leftJoin(asset, eq(asset.id, gameCatalogCollectionCard.artAssetId))
    .where(
      and(
        eq(gameCardGrant.tenantId, key.tenantId),
        eq(gameCardGrant.programCountry, key.programCountry),
        eq(gameCardGrant.profileId, key.profileId),
      ),
    )
    .orderBy(gameCardGrant.grantedAt);
}

export interface GameCollectionView {
  collectionId: string;
  sport: string | null;
  name: GameI18n;
  description: GameI18n;
  unlock: { kind: GameCosmeticKind; id: string };
  cardsTotal: number;
  cardsOwned: number;
  /** Todas as Conquistas das Cartas estão ligadas no programa; senão a Coleção não fecha. */
  completable: boolean;
  completedAt: Date | null;
  /** `available: false` = Carta de Conquista desligada, mostrada em silhueta. */
  cards: {
    cardKey: string;
    rarity: GameCardRarity;
    owned: boolean;
    available: boolean;
    /** Arte da Carta (#1838); null sem arte. */
    art: AssetVariants | null;
  }[];
}

/** Estante de Coleções do torcedor (#1281): cada Coleção com as Cartas, as que ele tem e se ela pode fechar. */
export async function readFanCollections(
  db: Pick<Database, 'execute'>,
  key: GameProgramKey & { profileId: string; sport?: string },
): Promise<GameCollectionView[]> {
  const bySport = key.sport ? sql`and (c.sport = ${key.sport} or c.sport is null)` : sql``;
  const rows = await db.execute<{
    id: string;
    sport: string | null;
    name: GameI18n;
    description: GameI18n;
    unlock_kind: GameCosmeticKind;
    unlock_id: string;
    completed_at: string | Date | null;
    card_key: string;
    rarity: GameCardRarity;
    owned: boolean;
    available: boolean;
    art: AssetVariants | null;
  }>(sql`
    select c.id, c.sport, c.name, c.description, c.unlock_kind, c.unlock_id, done.completed_at,
           k.card_key, k.rarity, art.variants as art,
           exists (select 1 from game.card_grant g
                    where g.tenant_id = ${key.tenantId} and g.program_country = ${key.programCountry}
                      and g.profile_id = ${key.profileId} and g.card_key = k.card_key) as owned,
           coalesce(a.active, false) and (coalesce(pa.enabled, true) and (pa.disable_at is null or pa.disable_at > now())) as available
      from game.catalog_collection c
      join game.catalog_collection_card k on k.collection_id = c.id
      left join core.asset art on art.id = k.art_asset_id
      left join lateral (select s.achievement_id from game.catalog_step s where s.card_key = k.card_key limit 1) s on true
      left join game.catalog_achievement a on a.id = s.achievement_id
      left join game.program_achievement pa
        on pa.tenant_id = ${key.tenantId} and pa.program_country = ${key.programCountry}
       and pa.achievement_id = s.achievement_id
      left join game.collection_completed done
        on done.tenant_id = ${key.tenantId} and done.program_country = ${key.programCountry}
       and done.profile_id = ${key.profileId} and done.collection_id = c.id
     where true ${bySport}
     order by c.id, k.card_key`);
  const out = new Map<string, GameCollectionView>();
  for (const r of rows) {
    let v = out.get(r.id);
    if (!v) {
      v = {
        collectionId: r.id,
        sport: r.sport,
        name: r.name,
        description: r.description,
        unlock: { kind: r.unlock_kind, id: r.unlock_id },
        cardsTotal: 0,
        cardsOwned: 0,
        completable: true,
        completedAt: r.completed_at ? new Date(r.completed_at) : null,
        cards: [],
      };
      out.set(r.id, v);
    }
    v.cardsTotal++;
    if (r.owned) v.cardsOwned++;
    if (!r.available) v.completable = false;
    v.cards.push({
      cardKey: r.card_key,
      rarity: r.rarity,
      owned: r.owned,
      available: r.available,
      art: r.art,
    });
  }
  return [...out.values()];
}

/** Soma Pontos no Ranking dos períodos (mês e ano). */
export async function addPeriodPoints(
  tx: Pick<Database, 'insert'>,
  key: GameProgramKey & { profileId: string; periods: readonly string[]; points: number; fullHits?: number },
): Promise<void> {
  if (key.points <= 0) return;
  for (const period of key.periods) {
    await tx
      .insert(gamePeriodPoints)
      .values({
        tenantId: key.tenantId,
        programCountry: key.programCountry,
        period,
        profileId: key.profileId,
        points: key.points,
        fullHits: key.fullHits ?? 0,
      })
      .onConflictDoUpdate({
        target: [
          gamePeriodPoints.tenantId,
          gamePeriodPoints.programCountry,
          gamePeriodPoints.period,
          gamePeriodPoints.profileId,
        ],
        set: {
          points: sql`${gamePeriodPoints.points} + excluded.points`,
          fullHits: sql`${gamePeriodPoints.fullHits} + excluded.full_hits`,
          reachedAt: sql`now()` as never,
          updatedAt: sql`now()` as never,
        },
      });
  }
}

/**
 * Sinal real de participação: entra uma vez por ação e referência (a partida, a enquete). Os Pontos são cortados pelo
 * teto diário (`dailyCap`), somando o que o Perfil já ganhou no dia em participação. Devolve null se já tinha entrado.
 */
export async function recordParticipation(
  tx: Pick<Database, 'select' | 'insert' | 'update' | 'delete' | 'execute'>,
  key: GameProgramKey & {
    profileId: string;
    day: string;
    action: 'watched' | 'poll' | 'trivia' | 'consumption';
    ref: string;
    points: number;
    dailyCap: number;
  },
): Promise<{ points: number } | null> {
  // trava o dia do Perfil: duas ações ao mesmo tempo não passam juntas do teto
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`game.participation:${key.tenantId}:${key.programCountry}:${key.profileId}:${key.day}`}, 0))`,
  );
  const [today] = await tx.execute<{ n: number }>(sql`
    select coalesce(sum(points), 0)::int as n from game.participation_daily
     where tenant_id = ${key.tenantId} and program_country = ${key.programCountry}
       and profile_id = ${key.profileId} and day = ${key.day}::date`);
  const points = Math.max(0, Math.min(key.points, key.dailyCap - (today?.n ?? 0)));
  const inserted = await tx
    .insert(gameParticipationDaily)
    .values({
      tenantId: key.tenantId,
      programCountry: key.programCountry,
      profileId: key.profileId,
      day: key.day,
      action: key.action,
      ref: key.ref,
      points,
    })
    .onConflictDoNothing()
    .returning({ points: gameParticipationDaily.points });
  if (!inserted.length) return null;
  await appendGameAudit(tx, {
    tenantId: key.tenantId,
    programCountry: key.programCountry,
    profileId: key.profileId,
    kind: 'participation.counted',
    subject: `${key.action}:${key.ref}`,
    sourceEvent: key.ref,
    detail: { points, day: key.day },
  });
  return { points };
}

export interface GameWatchedCandidate {
  tenantId: string;
  profileId: string;
  profileCountry: string;
  eventId: string;
  sport: string;
  startsAt: Date;
  presentMs: number;
  eventMs: number;
  /** Time do coração para este jogo: null se não há, ou se foi escolhido depois do início dele (#1277). */
  favoriteTeamId: string | null;
  /** Piloto ou lutador do coração para este jogo: null se não há, ou se foi escolhido depois do início (#1286). */
  favoritePersonId: string | null;
  /** Fuso do Perfil (#1286): null usa o do programa. */
  timeZone: string | null;
}

/**
 * Time do coração que vale para um jogo que começou em `startsAt`: o escolhido depois do início não vale; quem trocou
 * depois do início (a varredura roda depois do jogo) conta pelo time anterior, se ele já valia no início.
 */
const FAVORITE_FOR_EVENT = (startsAt: SQL) =>
  sql`case when p.favorite_team_since is null or p.favorite_team_since <= ${startsAt}
           then p.favorite_team_id
           when p.favorite_team_prev_since is null or p.favorite_team_prev_since <= ${startsAt}
           then p.favorite_team_prev_id end`;

/** Piloto ou lutador do coração que vale para um evento que começou em `startsAt` (escolhido depois não vale, #1286). */
const FAVORITE_PERSON_FOR_EVENT = (startsAt: SQL) =>
  sql`case when p.favorite_person_since is null or p.favorite_person_since <= ${startsAt}
           then p.favorite_person_id end`;

/** Filtro de cliente das varreduras: a lista que a API decidiu (#2409) ou, sem ela, a coluna do tenant. */
function gamifiedTenantFilter(tenantIds: readonly string[] | undefined): SQL {
  return tenantIds
    ? sql`w.tenant_id = any(array[${sql.join(
        tenantIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )}]::uuid[])`
    : sql`'gamification' = any(t.modules) and (t.state <> 'trial' or t.trial_ends_at is null or t.trial_ends_at > now())`;
}

/**
 * Perfis que assistiram a jogos encerrados entre `since` e `until` (a janela de correção), nos clientes com a
 * Gamificação ligada, e que ainda não ganharam o "jogo assistido" daquele jogo.
 *
 * - A duração é a **real**: do primeiro `live` ao `finished` do `core.event_state_log`; sem registro, o horário
 *   oficial e o fim previsto. Vôlei 3x0, luta que acaba no 1º round e jogo atrasado contam certo.
 * - A presença é recortada a esse intervalo, e o corte (`minFraction`) é feito no SQL.
 * - Parte da presença (índice por `last_seen_at`), não do evento: a consulta roda a cada minuto e não pode varrer a
 *   base histórica de jogos.
 */
export async function watchedCandidates(
  db: Pick<Database, 'execute'>,
  window: {
    since: Date;
    until: Date;
    minFraction: number;
    /**
     * Os clientes com a Gamificação pelos direitos do acordo e pelo estado (a API decide, #2409). Sem a lista, vale a
     * coluna `api.tenant.modules`; lista vazia não devolve nada.
     */
    tenantIds?: readonly string[];
  },
): Promise<GameWatchedCandidate[]> {
  if (window.tenantIds && !window.tenantIds.length) return [];
  // a presença de um jogo que terminou em `since` pode ter acabado até 12 h antes (jogo longo, F1 com bandeira vermelha)
  const presenceSince = new Date(window.since.getTime() - 12 * 3_600_000);
  const rows = await db.execute<{
    tenant_id: string;
    profile_id: string;
    country: string;
    event_id: string;
    sport: string;
    starts_at: string | Date;
    present_ms: string;
    event_ms: string;
    favorite_team_id: string | null;
    favorite_person_id: string | null;
    time_zone: string | null;
  }>(sql`
    with recent as (
      select distinct w.event_id from fan.presence_window w
       where w.last_seen_at >= ${presenceSince.toISOString()}::timestamptz
    ), ev as (
      select e.id, e.sport, e.starts_at,
             coalesce((select min(l.occurred_at) from core.event_state_log l
                        where l.event_id = e.id and l.to_status = 'live'), e.starts_at) as real_start,
             coalesce((select max(l.occurred_at) from core.event_state_log l
                        where l.event_id = e.id and l.to_status = 'finished'), e.ends_at_expected) as real_end
        from recent r join core.event e on e.id = r.event_id
       where e.status = 'finished'
    ), done as (
      select * from ev
       where real_end >= ${window.since.toISOString()}::timestamptz
         and real_end <= ${window.until.toISOString()}::timestamptz
         and real_end > real_start
    )
    select w.tenant_id, w.profile_id, p.country, d.id as event_id, d.sport, d.starts_at,
           ${FAVORITE_FOR_EVENT(sql`d.starts_at`)} as favorite_team_id,
           ${FAVORITE_PERSON_FOR_EVENT(sql`d.starts_at`)} as favorite_person_id, p.time_zone,
           sum(greatest(0, extract(epoch from (least(w.last_seen_at, d.real_end) - greatest(w.started_at, d.real_start))) * 1000))::bigint as present_ms,
           (extract(epoch from (d.real_end - d.real_start)) * 1000)::bigint as event_ms
      from done d
      join fan.presence_window w on w.event_id = d.id
      join fan.profile p on p.tenant_id = w.tenant_id and p.id = w.profile_id
                        and p.deleted_at is null and p.age_band <> 'under13'
      join api.tenant t on t.id = w.tenant_id and ${gamifiedTenantFilter(window.tenantIds)}
                       and t.state in ('trial', 'active', 'past_due')
     where not exists (
         select 1 from game.participation_daily pd
          where pd.tenant_id = w.tenant_id and pd.profile_id = w.profile_id
            and pd.action = 'watched' and pd.ref = 'event:' || d.id::text)
     group by w.tenant_id, w.profile_id, p.country, p.favorite_team_id, p.favorite_team_since, p.favorite_team_prev_id,
              p.favorite_team_prev_since, p.favorite_person_id, p.favorite_person_since, p.time_zone, d.id, d.sport,
              d.starts_at, d.real_start, d.real_end
    having sum(greatest(0, extract(epoch from (least(w.last_seen_at, d.real_end) - greatest(w.started_at, d.real_start)))))
           >= ${window.minFraction} * extract(epoch from (d.real_end - d.real_start))
     -- em ordem de jogo: a sequência (#1280) ignora marca mais antiga que a anterior, então o jogo velho vem antes
     order by d.starts_at, d.id, w.tenant_id, w.profile_id`);
  return rows.map((r) => ({
    tenantId: r.tenant_id,
    profileId: r.profile_id,
    profileCountry: r.country,
    eventId: r.event_id,
    sport: r.sport,
    startsAt: new Date(r.starts_at),
    presentMs: Number(r.present_ms),
    eventMs: Number(r.event_ms),
    favoriteTeamId: r.favorite_team_id,
    favoritePersonId: r.favorite_person_id,
    timeZone: r.time_zone,
  }));
}

export interface GameAchievementEarners {
  /** Quantos Perfis do programa têm o primeiro Degrau (todos, inclusive os privados: é só um número). */
  total: number;
  /** Alguns que deixaram as Conquistas visíveis, do Degrau mais alto e mais recente. */
  earners: { profileId: string; nickname: string | null; avatarUrl: string | null; step: number }[];
}

/**
 * "Quem já ganhou" (decisão de 16/11): Perfis do mesmo cliente e país que chegaram ao primeiro Degrau. Só aparece
 * quem é adulto, não está com a faixa congelada e deixou `badges` público; a foto, só com `avatar` público e liberada
 * pela moderação de imagem. Menor nunca aparece (#1107).
 */
export async function readAchievementEarners(
  db: Pick<Database, 'execute'>,
  key: GameProgramKey & { achievementId: string; season: string; limit: number },
): Promise<GameAchievementEarners> {
  const [total] = await db.execute<{ n: string }>(sql`
    select count(*) as n from game.step_grant
     where tenant_id = ${key.tenantId} and program_country = ${key.programCountry}
       and achievement_id = ${key.achievementId} and season = ${key.season} and step = 1`);
  const rows = await db.execute<{
    profile_id: string;
    nickname: string | null;
    avatar_url: string | null;
    step: number;
  }>(sql`
    select g.profile_id, p.nickname,
           case when p.visibility->>'avatar' = 'public' and p.avatar_status = 'visible' then p.avatar_url end as avatar_url,
           max(g.step)::int as step
      from game.step_grant g
      join fan.profile p on p.tenant_id = g.tenant_id and p.id = g.profile_id
     where g.tenant_id = ${key.tenantId} and g.program_country = ${key.programCountry}
       and g.achievement_id = ${key.achievementId} and g.season = ${key.season}
       and p.deleted_at is null and p.age_band = '18plus' and p.age_frozen_at is null
       and p.visibility->>'badges' = 'public'
     group by g.profile_id, p.nickname, p.visibility, p.avatar_status, p.avatar_url
     order by max(g.step) desc, max(g.granted_at) desc
     limit ${key.limit}`);
  return {
    total: Number(total?.n ?? 0),
    earners: rows.map((r) => ({
      profileId: r.profile_id,
      nickname: r.nickname,
      avatarUrl: r.avatar_url,
      step: r.step,
    })),
  };
}

export interface GameCatalogEntry {
  id: string;
  sport: string | null;
  category: string;
  family: string;
  stepped: boolean;
  seasonal: boolean;
  name: Partial<Record<'pt' | 'es' | 'en', string>>;
  description: Partial<Record<'pt' | 'es' | 'en', string>>;
  /** Degraus em ordem, com o limite do programa (o do cliente quando ele ajustou) e a Carta de cada um. */
  steps: { step: number; threshold: number; cardKey: string | null }[];
  /** Desligamento agendado pelo cliente (#1726): vale até esta data. */
  endsAt: Date | null;
}

/**
 * Catálogo ativo do programa (#919, a estante mostra também as bloqueadas): as Conquistas ativas que o cliente não
 * desligou, com nome, descrição e os Degraus. `sport` filtra as do esporte e as comuns a todos (sport nulo).
 */
export async function readProgramCatalog(
  db: Pick<Database, 'select'>,
  key: GameProgramKey & { sport?: string | undefined },
): Promise<GameCatalogEntry[]> {
  const rows = await db
    .select({
      id: gameCatalogAchievement.id,
      sport: gameCatalogAchievement.sport,
      category: gameCatalogAchievement.category,
      family: gameCatalogAchievement.family,
      stepped: gameCatalogAchievement.stepped,
      seasonal: gameCatalogAchievement.seasonal,
      name: gameCatalogAchievement.name,
      description: gameCatalogAchievement.description,
      enabled: gameProgramAchievement.enabled,
      disableAt: gameProgramAchievement.disableAt,
      thresholds: gameProgramAchievement.thresholds,
      step: gameCatalogStep.step,
      threshold: gameCatalogStep.threshold,
      card: gameCatalogStep.cardKey,
    })
    .from(gameCatalogAchievement)
    .innerJoin(gameCatalogStep, eq(gameCatalogStep.achievementId, gameCatalogAchievement.id))
    .leftJoin(
      gameProgramAchievement,
      and(
        eq(gameProgramAchievement.tenantId, key.tenantId),
        eq(gameProgramAchievement.programCountry, key.programCountry),
        eq(gameProgramAchievement.achievementId, gameCatalogAchievement.id),
      ),
    )
    .where(
      and(
        eq(gameCatalogAchievement.active, true),
        key.sport
          ? or(isNull(gameCatalogAchievement.sport), eq(gameCatalogAchievement.sport, key.sport))
          : undefined,
      ),
    )
    .orderBy(gameCatalogAchievement.family, gameCatalogAchievement.id, gameCatalogStep.step);
  const out = new Map<string, GameCatalogEntry>();
  const now = Date.now();
  for (const r of rows) {
    // desligada, ou com o desligamento agendado já vencido (#1726)
    if (r.enabled === false || (r.disableAt && r.disableAt.getTime() <= now)) continue;
    let a = out.get(r.id);
    if (!a) {
      a = {
        id: r.id,
        sport: r.sport,
        category: r.category,
        family: r.family,
        stepped: r.stepped,
        seasonal: r.seasonal,
        name: r.name,
        description: r.description,
        steps: [],
        endsAt: r.disableAt,
      };
      out.set(r.id, a);
    }
    a.steps.push({ step: r.step, threshold: r.thresholds?.[r.step - 1] ?? r.threshold, cardKey: r.card });
  }
  return [...out.values()];
}

export type GameMomentCandidate = GameWatchedCandidate;

/**
 * Perfis com presença em jogos de futebol encerrados entre `since` e `until` (a janela de correção), nos clientes com
 * a Gamificação ligada, que ainda não tiveram as Conquistas de momento avaliadas naquele jogo (#1277). Qualquer
 * presença entra: a Conquista `at_moment` só pede estar lá no instante do lance. A duração real e a presença recortada
 * saem como no jogo assistido, para a presença `game`.
 */
export async function momentCandidates(
  db: Pick<Database, 'execute'>,
  window: {
    since: Date;
    until: Date;
    sports?: readonly string[];
    /**
     * Os clientes com a Gamificação pelos direitos do acordo e pelo estado (a API decide, #2409). Sem a lista, vale a
     * coluna `api.tenant.modules`; lista vazia não devolve nada.
     */
    tenantIds?: readonly string[];
  },
): Promise<GameMomentCandidate[]> {
  if (window.tenantIds && !window.tenantIds.length) return [];
  const presenceSince = new Date(window.since.getTime() - 12 * 3_600_000);
  const sports = window.sports ?? ['football'];
  const rows = await db.execute<{
    tenant_id: string;
    profile_id: string;
    country: string;
    favorite_team_id: string | null;
    favorite_person_id: string | null;
    time_zone: string | null;
    event_id: string;
    sport: string;
    starts_at: string | Date;
    present_ms: string;
    event_ms: string;
  }>(sql`
    with recent as (
      select distinct w.event_id from fan.presence_window w
       where w.last_seen_at >= ${presenceSince.toISOString()}::timestamptz
    ), ev as (
      select e.id, e.sport, e.starts_at,
             coalesce((select min(l.occurred_at) from core.event_state_log l
                        where l.event_id = e.id and l.to_status = 'live'), e.starts_at) as real_start,
             coalesce((select max(l.occurred_at) from core.event_state_log l
                        where l.event_id = e.id and l.to_status = 'finished'), e.ends_at_expected) as real_end
        from recent r join core.event e on e.id = r.event_id
       where e.status = 'finished'
         and e.sport in (${sql.join(
           sports.map((s) => sql`${s}`),
           sql`, `,
         )})
    ), done as (
      select * from ev
       where real_end >= ${window.since.toISOString()}::timestamptz
         and real_end <= ${window.until.toISOString()}::timestamptz
         and real_end > real_start
    )
    select w.tenant_id, w.profile_id, p.country, d.id as event_id, d.sport, d.starts_at,
           -- time do coração escolhido depois do início do jogo não vale para ele (nada de trocar e ganhar o lance);
           -- quem trocou depois do início conta pelo time anterior, se ele já valia no início
           ${FAVORITE_FOR_EVENT(sql`d.starts_at`)} as favorite_team_id,
           ${FAVORITE_PERSON_FOR_EVENT(sql`d.starts_at`)} as favorite_person_id, p.time_zone,
           sum(greatest(0, extract(epoch from (least(w.last_seen_at, d.real_end) - greatest(w.started_at, d.real_start))) * 1000))::bigint as present_ms,
           (extract(epoch from (d.real_end - d.real_start)) * 1000)::bigint as event_ms
      from done d
      join fan.presence_window w on w.event_id = d.id
      join fan.profile p on p.tenant_id = w.tenant_id and p.id = w.profile_id
                        and p.deleted_at is null and p.age_band <> 'under13'
      join api.tenant t on t.id = w.tenant_id and ${gamifiedTenantFilter(window.tenantIds)}
                       and t.state in ('trial', 'active', 'past_due')
     where not exists (
         select 1 from game.moment_counted mc
          where mc.tenant_id = w.tenant_id and mc.profile_id = w.profile_id and mc.event_id = d.id)
     group by w.tenant_id, w.profile_id, p.country, p.favorite_team_id, p.favorite_team_since, p.favorite_team_prev_id,
              p.favorite_team_prev_since, p.favorite_person_id, p.favorite_person_since, p.time_zone, d.id, d.sport,
              d.starts_at, d.real_start, d.real_end`);
  return rows.map((r) => ({
    tenantId: r.tenant_id,
    profileId: r.profile_id,
    profileCountry: r.country,
    favoriteTeamId: r.favorite_team_id,
    favoritePersonId: r.favorite_person_id,
    timeZone: r.time_zone,
    eventId: r.event_id,
    sport: r.sport,
    startsAt: new Date(r.starts_at),
    presentMs: Number(r.present_ms),
    eventMs: Number(r.event_ms),
  }));
}

/** O jogo encerrado como o motor de momento lê (mesmo formato do `FootballMatch` do `@galaxie/game-rules`). */
export interface GameMomentMatch {
  sport: string;
  status: string;
  statusDetail: string | null;
  score: {
    home: number | null;
    away: number | null;
    penalty?: { home: number | null; away: number | null } | null;
  } | null;
  participants: {
    participantId: string;
    side: string;
    position: number | null;
    result: Record<string, unknown> | null;
  }[];
  incidents: {
    sequence: number;
    minute: number | null;
    extra: number | null;
    type: string;
    detail: string | null;
    participantId: string | null;
    personId: string | null;
    shootout: boolean;
  }[];
  stateLog: {
    fromStatus: string | null;
    toStatus: string;
    reason: string;
    statusDetail: string | null;
    occurredAt: Date;
  }[];
  startsAt: Date | null;
  /** MMA: `sport_event_detail.detail.result` (`won_type`, `round`, `minute`), como o fornecedor manda. */
  fight: {
    wonType: string | null;
    round: number | null;
    minute: string | null;
    /**
     * `summary.is_main` (card principal), `summary.category`, os nomes dos lutadores e o nome do card
     * (`core.stage.name`): de onde saem a luta principal e os rounds programados (#1703).
     */
    isMain: boolean | null;
    category: string | null;
    cardName: string | null;
    fighters: (string | null)[];
  } | null;
  /** F1: `sport_event_detail.summary.type` do kind `race` ("1st Practice", "Sprint", "Race"), para `race.result` (#1742). */
  raceSession: string | null;
  /**
   * Futebol (#1284): blocos `statistics` e `players` do espelho (`core.football_fixture.detail`) e os ids dos times
   * no fornecedor (`summary.teams`), crus; o motor converte com `footballStatsFromDetail`. Null sem espelho ou com
   * espelho baixado antes do fim do jogo.
   */
  footballDetail?: {
    detail: { statistics: unknown; players: unknown };
    home: number | null;
    away: number | null;
  } | null;
}

/**
 * O jogo encerrado como o motor de momento lê (#1277, #1278): placar com parciais e `breakdown`, participantes com a
 * classificação e o resultado da F1 (`position`, `result.grid`, `result.pits`), lances, log de estados e, no MMA, o
 * desfecho da luta.
 */
export async function momentMatch(
  db: Pick<Database, 'execute'>,
  eventId: string,
): Promise<GameMomentMatch | null> {
  const [ev] = await db.execute<{
    sport: string;
    status: string;
    status_detail: string | null;
    score: GameMomentMatch['score'];
    starts_at: string | Date | null;
  }>(sql`select sport, status, status_detail, score, starts_at from core.event where id = ${eventId}`);
  if (!ev) return null;
  const participants = await db.execute<{
    participant_id: string;
    side: string;
    position: number | null;
    result: Record<string, unknown> | null;
  }>(
    sql`select participant_id, side, position, result from core.event_participant where event_id = ${eventId}`,
  );
  const [fight] =
    ev.sport === 'mma'
      ? await db.execute<{
          won_type: string | null;
          round: string | null;
          minute: string | null;
          is_main: boolean | null;
          category: string | null;
          card_name: string | null;
          first: string | null;
          second: string | null;
        }>(
          sql`select detail->'result'->>'won_type' as won_type, detail->'result'->>'round' as round,
                     detail->'result'->>'minute' as minute,
                     case jsonb_typeof(summary->'is_main') when 'boolean' then (summary->>'is_main')::boolean end as is_main,
                     summary->>'category' as category,
                     summary->'fighters'->'first'->>'name' as first, summary->'fighters'->'second'->>'name' as second,
                     (select coalesce(s.name->>'en', (select v from jsonb_each_text(s.name) as t(k, v) limit 1))
                        from core.event e join core.stage s on s.id = e.stage_id where e.id = d.event_id) as card_name
                from core.sport_event_detail d where d.event_id = ${eventId} and d.kind = 'fight'`,
        )
      : [];
  const [race] =
    ev.sport === 'formula-1'
      ? await db.execute<{ type: string | null }>(
          sql`select summary->>'type' as type from core.sport_event_detail where event_id = ${eventId} and kind = 'race'`,
        )
      : [];
  const [fixture] =
    ev.sport === 'football'
      ? await db.execute<{ statistics: unknown; players: unknown; home: number | null; away: number | null }>(
          sql`select detail->'statistics' as statistics, detail->'players' as players,
                     (summary->'teams'->'home'->>'id')::int as home, (summary->'teams'->'away'->>'id')::int as away
                from core.football_fixture f
               where f.event_id = ${eventId}
                 -- só o espelho baixado depois do apito final: o do meio do jogo ainda muda (nota, posse)
                 and f.detail_fetched_at >= (select max(l.occurred_at) from core.event_state_log l
                                              where l.event_id = f.event_id and l.to_status = 'finished')`,
        )
      : [];
  const incidents = await db.execute<{
    sequence: number;
    minute: number | null;
    extra: number | null;
    type: string;
    detail: string | null;
    participant_id: string | null;
    person_id: string | null;
    shootout: boolean;
  }>(sql`select sequence, minute, extra, type, detail, participant_id, person_id,
                coalesce(lower(trim(data->>'comments')) = 'penalty shootout', false) as shootout
           from core.event_incident where event_id = ${eventId} order by sequence`);
  const log = await db.execute<{
    from_status: string | null;
    to_status: string;
    reason: string;
    status_detail: string | null;
    occurred_at: string | Date;
  }>(
    sql`select from_status, to_status, reason, payload->>'statusDetail' as status_detail, occurred_at
          from core.event_state_log where event_id = ${eventId} order by occurred_at`,
  );
  return {
    sport: ev.sport,
    status: ev.status,
    statusDetail: ev.status_detail,
    score: ev.score,
    participants: participants.map((p) => ({
      participantId: p.participant_id,
      side: p.side,
      position: p.position,
      result: p.result,
    })),
    incidents: incidents.map((i) => ({
      sequence: i.sequence,
      minute: i.minute,
      extra: i.extra,
      type: i.type,
      detail: i.detail,
      participantId: i.participant_id,
      personId: i.person_id,
      shootout: i.shootout,
    })),
    stateLog: log.map((l) => ({
      fromStatus: l.from_status,
      toStatus: l.to_status,
      reason: l.reason,
      statusDetail: l.status_detail,
      occurredAt: new Date(l.occurred_at),
    })),
    startsAt: ev.starts_at ? new Date(ev.starts_at) : null,
    fight: fight
      ? {
          wonType: fight.won_type,
          round: fight.round != null && /^\d+$/.test(fight.round) ? Number(fight.round) : null,
          minute: fight.minute,
          isMain: fight.is_main,
          category: fight.category,
          cardName: fight.card_name,
          fighters: [fight.first, fight.second],
        }
      : null,
    raceSession: race?.type ?? null,
    footballDetail: fixture
      ? {
          detail: { statistics: fixture.statistics, players: fixture.players },
          home: fixture.home,
          away: fixture.away,
        }
      : null,
  };
}

/** Janelas de presença do Perfil no jogo, para a presença `at_moment`. */
export async function momentPresence(
  db: Pick<Database, 'execute'>,
  key: { tenantId: string; profileId: string; eventId: string },
): Promise<{ startedAt: Date; lastSeenAt: Date }[]> {
  const rows = await db.execute<{ started_at: string | Date; last_seen_at: string | Date }>(
    sql`select started_at, last_seen_at from fan.presence_window
         where tenant_id = ${key.tenantId} and profile_id = ${key.profileId} and event_id = ${key.eventId}
         order by started_at`,
  );
  return rows.map((r) => ({ startedAt: new Date(r.started_at), lastSeenAt: new Date(r.last_seen_at) }));
}

/**
 * Marca o Perfil e o jogo como avaliados, com as Conquistas que contaram. Devolve false se outra réplica já marcou:
 * quem chama desfaz a transação e não aplica nada.
 */
export async function markMomentCounted(
  tx: Pick<Database, 'execute'>,
  key: GameProgramKey & {
    profileId: string;
    eventId: string;
    ruleVersion: number;
    achievementIds: readonly string[];
  },
): Promise<boolean> {
  const ids = key.achievementIds.length
    ? sql`array[${sql.join(
        key.achievementIds.map((i) => sql`${i}`),
        sql`, `,
      )}]::text[]`
    : sql`'{}'::text[]`;
  const rows = await tx.execute<{ ok: number }>(sql`
    insert into game.moment_counted (tenant_id, program_country, profile_id, event_id, achievement_ids, rule_version)
    values (${key.tenantId}, ${key.programCountry}, ${key.profileId}, ${key.eventId}, ${ids}, ${key.ruleVersion})
    on conflict do nothing
    returning 1 as ok`);
  return rows.length > 0;
}

/** O jogo como o filtro `where` das Conquistas lê (#1279). O fuso e o time do coração vêm do programa e do Perfil. */
export interface GameWhereEvent {
  sport: string;
  competitionId: string | null;
  competitionCountry: string | null;
  seasonId: string | null;
  stageOrder: number | null;
  competitionType: string | null;
  stageKind: string | null;
  derby: boolean;
  participants: string[];
  startsAt: Date;
  /** F1: `sport_event_detail.summary.type` do kind `race` ("1st Practice", "Race"), para `where.session` (#1679). */
  session: string | null;
  /** `core.competition.name`, de onde saem `where.gender` e `where.format` (#1703). */
  competitionName: string | null;
}

export async function whereEvent(
  db: Pick<Database, 'execute'>,
  eventId: string,
): Promise<GameWhereEvent | null> {
  const [ev] = await db.execute<{
    sport: string;
    competition_id: string | null;
    competition_country: string | null;
    season_id: string | null;
    stage_order: number | null;
    competition_type: string | null;
    stage_kind: string | null;
    derby: boolean;
    starts_at: string | Date;
    participants: string[] | null;
    session: string | null;
    competition_name: string | null;
  }>(sql`
    select e.sport, e.competition_id, c.country_code as competition_country, s.season_id, s."order" as stage_order,
           c.type::text as competition_type, s.kind as stage_kind, e.derby_id is not null as derby,
           e.starts_at,
           (select array_agg(ep.participant_id::text order by ep.participant_id)
              from core.event_participant ep where ep.event_id = e.id) as participants,
           d.summary->>'type' as session, c.name as competition_name
      from core.event e
      left join core.competition c on c.id = e.competition_id
      left join core.stage s on s.id = e.stage_id
      left join core.sport_event_detail d on d.event_id = e.id and d.kind = 'race'
     where e.id = ${eventId}`);
  if (!ev) return null;
  return {
    sport: ev.sport,
    competitionId: ev.competition_id,
    competitionCountry: ev.competition_country,
    seasonId: ev.season_id,
    stageOrder: ev.stage_order,
    competitionType: ev.competition_type,
    stageKind: ev.stage_kind,
    derby: ev.derby,
    participants: ev.participants ?? [],
    startsAt: new Date(ev.starts_at),
    session: ev.session,
    competitionName: ev.competition_name,
  };
}

/** Teto de eventos lidos por `finishedEventsBetween`; acima disso a sequência de eventos zera (intervalo longo demais). */
export const EVENTS_BETWEEN_CAP = 2000;

/**
 * Eventos já começados do esporte entre dois instantes, com o contexto do `where`,
 * para a sequência `count.streak` com `unit: event` (#1284): evento do alcance da regra que ficou no meio zera a
 * sequência. Entram também os que ainda não encerraram (atrasado, suspenso, ao vivo): quando eles fecharem, a marca
 * deles já é mais antiga e não conta, então só zerar agora evita contar a mais. Dois eventos podem começar no mesmo
 * horário: com `afterId`/`beforeId` o limite é o par (início, id), a mesma ordem da marca `ISO|id`, e o evento do
 * mesmo horário que já entrou na sequência não volta como perdido. `competitionIds` corta antes no banco. Volta no máximo `EVENTS_BETWEEN_CAP` + 1.
 */
export async function finishedEventsBetween(
  db: Pick<Database, 'execute'>,
  input: {
    sport: string;
    after: Date;
    before: Date;
    /** Com o id, o limite é o par (início, id): no mesmo horário só entram os eventos depois (ou antes) dele. */
    afterId?: string;
    beforeId?: string;
    competitionIds?: readonly string[];
  },
): Promise<GameWhereEvent[]> {
  const after = input.after.toISOString();
  const before = input.before.toISOString();
  const lower = input.afterId
    ? sql`(e.starts_at, e.id) > (${after}::timestamptz, ${input.afterId}::uuid)`
    : sql`e.starts_at >= ${after}::timestamptz`;
  const upper = input.beforeId
    ? sql`(e.starts_at, e.id) < (${before}::timestamptz, ${input.beforeId}::uuid)`
    : sql`e.starts_at <= ${before}::timestamptz`;
  const byCompetition = input.competitionIds?.length
    ? sql`and e.competition_id in (${sql.join(
        input.competitionIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`
    : sql``;
  const rows = await db.execute<{
    sport: string;
    competition_id: string | null;
    competition_country: string | null;
    season_id: string | null;
    stage_order: number | null;
    competition_type: string | null;
    stage_kind: string | null;
    derby: boolean;
    starts_at: string | Date;
    participants: string[] | null;
    session: string | null;
    competition_name: string | null;
  }>(sql`
    select e.sport, e.competition_id, c.country_code as competition_country, s.season_id, s."order" as stage_order,
           c.type::text as competition_type, s.kind as stage_kind, e.derby_id is not null as derby,
           e.starts_at,
           (select array_agg(ep.participant_id::text order by ep.participant_id)
              from core.event_participant ep where ep.event_id = e.id) as participants,
           d.summary->>'type' as session, c.name as competition_name
      from core.event e
      left join core.competition c on c.id = e.competition_id
      left join core.stage s on s.id = e.stage_id
      left join core.sport_event_detail d on d.event_id = e.id and d.kind = 'race'
     where e.sport = ${input.sport}
       and e.status not in ('scheduled', 'postponed', 'cancelled', 'abandoned')
       and ${lower}
       and ${upper}
       ${byCompetition}
     order by e.starts_at, e.id
     limit ${EVENTS_BETWEEN_CAP + 1}`);
  return rows.map((ev) => ({
    sport: ev.sport,
    competitionId: ev.competition_id,
    competitionCountry: ev.competition_country,
    seasonId: ev.season_id,
    stageOrder: ev.stage_order,
    competitionType: ev.competition_type,
    stageKind: ev.stage_kind,
    derby: ev.derby,
    participants: ev.participants ?? [],
    startsAt: new Date(ev.starts_at),
    session: ev.session,
    competitionName: ev.competition_name,
  }));
}

/**
 * O que o Perfil leva ao contexto de um jogo que começou em `startsAt`: o time do coração que valia (null sem time ou sem
 * Perfil) e o fuso do torcedor (#1286; null usa o do programa).
 */
export async function profileEventContext(
  db: Pick<Database, 'execute'>,
  key: { tenantId: string; profileId: string; startsAt: Date },
): Promise<{ favoriteTeamId: string | null; timeZone: string | null }> {
  const [row] = await db.execute<{ favorite_team_id: string | null; time_zone: string | null }>(
    sql`select ${FAVORITE_FOR_EVENT(sql`${key.startsAt.toISOString()}::timestamptz`)} as favorite_team_id, p.time_zone
          from fan.profile p where p.tenant_id = ${key.tenantId} and p.id = ${key.profileId}`,
  );
  return { favoriteTeamId: row?.favorite_team_id ?? null, timeZone: row?.time_zone ?? null };
}

/**
 * Jogos encerrados do time entre dois instantes (exclusivos), para a sequência `game` (#1280): algum deles ficou sem
 * contar, então a sequência recomeça. Jogo cancelado ou adiado não entra: não era jogo para assistir.
 */
export async function teamGamesBetween(
  db: Pick<Database, 'execute'>,
  input: { teamId: string; sport: string; after: Date; before: Date },
): Promise<number> {
  const [row] = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from core.event e
     where e.sport = ${input.sport} and e.status = 'finished'
       and e.starts_at > ${input.after.toISOString()}::timestamptz
       and e.starts_at < ${input.before.toISOString()}::timestamptz
       and exists (select 1 from core.event_participant ep where ep.event_id = e.id and ep.participant_id = ${input.teamId})`);
  return row?.n ?? 0;
}
