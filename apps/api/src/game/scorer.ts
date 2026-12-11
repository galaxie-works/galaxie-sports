/**
 * Pontuador do Palpite (#942, arquitetura 03 "Do Palpite ao Ranking"). Roda no processo da API, como o jogo do chat:
 *
 * - **Provisório:** ouve o tempo real (`ChangeStream`); a cada placar ou estado, no máximo uma rodada a cada
 *   `throttleMs` por jogo, recalcula os Palpites do jogo com o `@galaxie/game-rules` e grava em lote só o que mudou.
 *   Acerto que deixou de ser (gol anulado pelo VAR, placar corrigido) sai em `game.prediction.reverted`; nenhum Ponto
 *   é estornado, porque o extrato só recebe o definitivo.
 * - **Definitivo:** uma varredura a cada minuto fecha os Palpites dos jogos encerrados há mais que a janela de
 *   correção (`correctionWindowMs`, contada da última mudança do jogo). Cada Palpite fecha uma vez só, mesmo com
 *   várias réplicas: soma no Ranking do mês e do ano (no fuso do país, mês em que o jogo começou), credita na
 *   carteira pelo id do Palpite (idempotente) e sai em `game.prediction.scored`. Jogo cancelado ou abandonado anula
 *   os Palpites, sem Pontos.
 * - **Prazo:** jogo remarcado leva o prazo dos Palpites abertos junto; prazo vencido fecha a troca.
 */
import type { RealtimeChange } from '@galaxie/contracts';
import {
  activeAchievements,
  addPeriodPoints,
  recordParticipation,
  pollVoteCandidates,
  triviaAnswerCandidates,
  watchedCandidates,
  momentCandidates,
  momentMatch,
  momentPresence,
  markMomentCounted,
  profileEventContext,
  whereEvent,
  applyAchievementProgress,
  creditPoints,
  event,
  eventsWithPendingPredictions,
  finalizePrediction,
  gameProgram,
  gameRuleVersion,
  lockPredictions,
  pendingPredictions,
  publishWebhookEvent,
  writeProvisional,
  type Database,
  type GameActiveAchievement,
  type GamePendingPrediction,
  type GameWhereEvent,
  type GameMomentMatch,
  type GameMatchedAchievement,
  type GameProgressStep,
  breakAchievementStreak,
  reconcileCollections,
  teamGamesBetween,
  finishedEventsBetween,
  EVENTS_BETWEEN_CAP,
} from '@galaxie/db';
import {
  DEFAULT_POINTS_SCALE,
  cappedParticipationPoints,
  entryAppliesTo,
  watchedEnough,
  WATCHED_MIN_FRACTION,
  outcomeFromScore,
  ruleMatches,
  MOMENT_SPORTS,
  momentMatches,
  type FootballMatch,
  type MomentRule,
  periodKeys,
  scorePrediction,
  type AchievementRule,
  type MatchOutcome,
  type PointsScale,
  type PredictionValue,
  type CountContext,
  distinctKeys,
  parseCount,
  streakAdvance,
  streakMark,
  streakScopeMatches,
  whereMatches,
  footballStatsFromDetail,
} from '@galaxie/game-rules';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { fanTenantAccess, type FanTenantAccess } from '../engage/fan-tenant.js';
import type { LiveRanking } from './live-ranking.js';
import { resolveProgram } from './program.js';

const TOPICS = new Set(['event.score_changed', 'event.status_changed', 'event.incident_added']);
const NOT_STARTED = new Set(['scheduled', 'postponed']);
const FINISHED = new Set(['finished']);
const VOIDED = new Set(['cancelled', 'abandoned']);

/**
 * Alguma Conquista candidata tem filtro `where` (#1279) ou contagem distinct/streak (#1280)? Só então o contexto do
 * jogo e do torcedor é lido.
 */
const needsWhere = (list: readonly GameActiveAchievement[]) =>
  list.some((a) => {
    const rule = a.rule as { where?: unknown; count?: unknown };
    return rule.where !== undefined || rule.count !== undefined;
  });

/** Só as Conquistas desta entrada: regra de outra entrada nunca casa, então não deve pedir contexto. */
const ofInput = (list: readonly GameActiveAchievement[], input: string) =>
  list.filter((a) => (a.rule as { input?: unknown }).input === input);

/** Alguma regra filtra pelo time do coração? Só então o favorito do torcedor é lido. */
const needsFavorite = (list: readonly GameActiveAchievement[]) =>
  list.some((a) => {
    const where = (a.rule as { where?: unknown }).where;
    return !!where && typeof where === 'object' && 'favorite_playing' in where;
  });

/** Contexto do `where` e da contagem: o jogo (lido uma vez por varredura), o time do coração e o fuso (do torcedor, #1286, ou do programa). */
async function whereContext(
  db: Pick<Database, 'execute'>,
  cache: Map<string, GameWhereEvent | null>,
  eventId: string,
  favoriteTeamId: string | null,
  timeZone: string,
): Promise<CountContext | undefined> {
  if (!cache.has(eventId)) cache.set(eventId, await whereEvent(db, eventId));
  const ev = cache.get(eventId);
  return ev ? { ...ev, eventId, favoriteTeamId, timeZone } : undefined;
}

/**
 * Como a Conquista anda nesta entrada (#1280), ou null quando o jogo não serve à contagem dela (sem a chave do
 * `distinct`, sem rodada numerada para a sequência de rodadas, sem contexto do jogo): aí a Conquista não conta.
 */
function progressStep(
  db: Pick<Database, 'execute'>,
  a: GameActiveAchievement,
  ctx: CountContext | undefined,
  closedAt?: Date,
): GameProgressStep | null {
  const count = parseCount((a.rule as { count?: unknown }).count);
  if (!count) return null;
  if (count.mode === 'each') return { mode: 'each' };
  if (!ctx) return null;
  if (count.mode === 'distinct') {
    const keys = distinctKeys(count.key, ctx);
    return keys.length ? { mode: 'distinct', keys } : null;
  }
  const mark = streakMark(count.unit, ctx, closedAt);
  if (!mark) return null;
  return {
    mode: 'streak',
    advance: async (prev) => {
      // jogos seguidos do time do coração: jogo encerrado no meio que não contou zera a sequência
      const missed =
        count.unit === 'game' && prev.len > 0 && prev.last !== null && ctx.favoriteTeamId !== null
          ? (await teamGamesBetween(db, {
              teamId: ctx.favoriteTeamId,
              sport: ctx.sport,
              after: new Date(prev.last),
              before: ctx.startsAt,
            })) > 0
          : false;
      return streakAdvance(count.unit, prev, mark, missed || (await eventMissed(db, a, ctx, prev)));
    },
  };
}

/**
 * Sequência de eventos (`unit: event`, #1284): algum evento já começado do mesmo esporte entre a marca anterior e
 * este, no alcance do `where` da regra, ficou sem contar? Intervalo com mais eventos que o teto conta como quebra.
 */
async function eventMissed(
  db: Pick<Database, 'execute'>,
  a: GameActiveAchievement,
  ctx: CountContext,
  prev: { len: number; last: string | null },
): Promise<boolean> {
  const count = parseCount((a.rule as { count?: unknown }).count);
  if (count?.mode !== 'streak' || count.unit !== 'event' || prev.len === 0 || prev.last === null)
    return false;
  const where = (a.rule as { where?: Record<string, unknown> }).where;
  const competitionIds = Array.isArray(where?.competition) ? (where.competition as string[]) : undefined;
  // marca `ISO|id` (streakMark): só os eventos estritamente entre o contado por último e este, na ordem (início, id);
  // os do mesmo horário que vêm antes do último já foram contados (ou ficaram para trás antes dele)
  const [lastAt, lastId] = prev.last.split('|');
  const between = await finishedEventsBetween(db, {
    sport: ctx.sport,
    after: new Date(lastAt!),
    before: ctx.startsAt,
    ...(lastId ? { afterId: lastId } : {}),
    ...(ctx.eventId ? { beforeId: ctx.eventId } : {}),
    ...(competitionIds ? { competitionIds } : {}),
  });
  if (between.length > EVENTS_BETWEEN_CAP) return true;
  return between.some((ev) =>
    whereMatches(where, { ...ev, favoriteTeamId: ctx.favoriteTeamId, timeZone: ctx.timeZone }),
  );
}

/** Alguma Conquista de momento lê um complemento do fornecedor que o jogo ainda não tem? */
export function waitsForComplement(
  candidates: readonly GameActiveAchievement[],
  match: FootballMatch,
): boolean {
  return candidates.some((a) => {
    switch ((a.rule as { fact?: string }).fact) {
      case 'fight.result':
        return !match.fight?.wonType;
      case 'race.result':
        return !match.participants.some((x) => typeof x.position === 'number');
      case 'football.team_stat':
      case 'football.player_stat':
        return !match.footballStats;
      default:
        return false;
    }
  });
}

/** O jogo do banco com a estatística do futebol já em números por lado (#1284). */
function withFootballStats(m: GameMomentMatch | null): FootballMatch | null {
  if (!m) return null;
  const { footballDetail, ...rest } = m;
  return {
    ...rest,
    footballStats: footballDetail
      ? footballStatsFromDetail(footballDetail.detail, {
          home: footballDetail.home,
          away: footballDetail.away,
        })
      : null,
  };
}

/** As Conquistas que casaram, cada uma com o jeito de andar o progresso; tira as que o jogo não serve. */
function withProgress(
  db: Pick<Database, 'execute'>,
  matched: readonly GameActiveAchievement[],
  ctx: CountContext | undefined,
  closedAt?: Date,
): GameMatchedAchievement[] {
  const out: GameMatchedAchievement[] = [];
  for (const a of matched) {
    const progress = progressStep(db, a, ctx, closedAt);
    if (progress) out.push({ ...a, progress });
  }
  return out;
}

type Logger = { warn(obj: object, msg?: string): void; info?(obj: object, msg?: string): void };

export interface GameScorerOptions {
  logger?: Logger;
  now?: () => number;
  /** Intervalo mínimo entre rodadas provisórias do mesmo jogo. Padrão 15 s. */
  throttleMs?: number;
  /** Espera depois da última mudança do jogo encerrado antes do definitivo. Padrão 30 min. */
  correctionWindowMs?: number;
  /** Ranking provisório ao vivo no Valkey (#1371); sem ele, só o definitivo. */
  liveRanking?: LiveRanking;
  /** Quem decide se o cliente tem a Gamificação (direitos do acordo e estado). Padrão: o do banco (#2409). */
  access?: FanTenantAccess;
}

interface EventRow {
  id: string;
  sport: string;
  startsAt: Date;
  status: string;
  score: { home: number | null; away: number | null } | null;
  updatedAt: Date;
}

/** O Palpite gravado (corpo da API, camelCase) para o formato das regras. */
export function predictionValue(stored: Record<string, unknown>): PredictionValue {
  return stored as unknown as PredictionValue;
}

export class GameScorer {
  private readonly lastRun = new Map<string, number>();
  private readonly running = new Map<string, { pending: boolean }>();
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly db: Database,
    private readonly options: GameScorerOptions = {},
  ) {}

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }
  private get throttleMs() {
    return this.options.throttleMs ?? 15_000;
  }
  private get windowMs() {
    return this.options.correctionWindowMs ?? 30 * 60_000;
  }

  /** Ouvinte do `ChangeStream`: nunca lança (falha vira log). */
  handle = (change: RealtimeChange): void => {
    if (!TOPICS.has(change.topic) || !change.event_id) return;
    this.schedule(change.event_id);
  };

  /** No máximo uma rodada por `throttleMs` por jogo; a mudança que chega no meio ganha uma rodada no fim. */
  private schedule(eventId: string): void {
    if (this.timers.has(eventId)) return;
    const wait = Math.max(0, (this.lastRun.get(eventId) ?? 0) + this.throttleMs - this.now());
    const timer = setTimeout(() => {
      this.timers.delete(eventId);
      this.lastRun.set(eventId, this.now());
      if (this.lastRun.size > 5_000) this.lastRun.clear();
      void this.run(eventId).catch((err: unknown) =>
        this.options.logger?.warn({ err, event: eventId }, 'gamificação: pontuação provisória falhou'),
      );
    }, wait);
    timer.unref();
    this.timers.set(eventId, timer);
  }

  private async run(eventId: string): Promise<void> {
    const state = this.running.get(eventId);
    if (state) {
      state.pending = true;
      return;
    }
    const s = { pending: true };
    this.running.set(eventId, s);
    try {
      while (s.pending) {
        s.pending = false;
        await this.reconcile(eventId);
      }
    } finally {
      this.running.delete(eventId);
    }
  }

  private async loadEvent(eventId: string): Promise<EventRow | null> {
    const [row] = await this.db
      .select({
        id: event.id,
        sport: event.sport,
        startsAt: event.startsAt,
        status: event.status,
        score: event.score,
        updatedAt: event.updatedAt,
      })
      .from(event)
      .where(eq(event.id, eventId));
    return (row as EventRow | undefined) ?? null;
  }

  /** Escala de Pontos de cada versão de regra dos Palpites (o que já foi feito pontua pela regra da época). */
  private async scales(rows: readonly GamePendingPrediction[]): Promise<Map<string, PointsScale>> {
    const out = new Map<string, PointsScale>();
    const keys = [...new Set(rows.map((r) => `${r.tenantId}|${r.programCountry}|${r.ruleVersion}`))];
    for (const key of keys) {
      const [tenantId, country, version] = key.split('|') as [string, string, string];
      const [rule] = await this.db
        .select({ rules: gameRuleVersion.rules })
        .from(gameRuleVersion)
        .where(
          and(
            eq(gameRuleVersion.tenantId, tenantId),
            eq(gameRuleVersion.programCountry, country),
            eq(gameRuleVersion.version, Number(version)),
          ),
        );
      const scale = (rule?.rules as { scale?: Partial<PointsScale> } | undefined)?.scale;
      out.set(key, { ...DEFAULT_POINTS_SCALE, ...scale });
    }
    return out;
  }

  private score(
    rows: readonly GamePendingPrediction[],
    outcome: MatchOutcome,
    scales: Map<string, PointsScale>,
  ) {
    return rows.map((r) => {
      const scale = scales.get(`${r.tenantId}|${r.programCountry}|${r.ruleVersion}`) ?? DEFAULT_POINTS_SCALE;
      return { row: r, ...scorePrediction(predictionValue(r.value), outcome, scale) };
    });
  }

  /** Rodada provisória de um jogo. */
  async reconcile(eventId: string): Promise<void> {
    const ev = await this.loadEvent(eventId);
    if (!ev) return;
    // remarcado: o prazo acompanha; começou: fecha a troca
    await lockPredictions(this.db, ev.id);
    if (NOT_STARTED.has(ev.status)) return;
    const outcome = outcomeFromScore(ev.score);
    if (!outcome) return;
    const rows = await pendingPredictions(this.db, ev.id);
    if (rows.length === 0) return;
    const scored = this.score(rows, outcome, await this.scales(rows));
    const changed = await writeProvisional(
      this.db,
      scored.map((s) => ({ tenantId: s.row.tenantId, id: s.row.id, points: s.points, fullHit: s.fullHit })),
    );
    const byId = new Map(rows.map((r) => [`${r.tenantId}|${r.id}`, r]));
    // todos os Perfis do jogo, não só os que mudaram: a varredura roda esta rodada a cada minuto nos jogos em andamento,
    // então uma escrita perdida no Ranking ao vivo (reconstrução de outra réplica no meio) se corrige em até 1 min
    await this.refreshLive(ev, rows);
    for (const c of changed) {
      if (!(c.before > 0 && c.after === 0)) continue;
      const r = byId.get(`${c.tenantId}|${c.id}`)!;
      await publishWebhookEvent(this.db, {
        tenantId: r.tenantId,
        topic: 'game.prediction.reverted',
        data: {
          profile_id: r.profileId,
          program_country: r.programCountry,
          event_id: r.eventId,
          kind: r.kind,
        },
      });
    }
  }

  /** Varredura: prazos vencidos, provisório dos jogos em andamento e definitivo dos encerrados. */
  async sweep(): Promise<{
    finalized: number;
    voided: number;
    watched: number;
    polls: number;
    trivia: number;
    moments: number;
    collections: number;
  }> {
    await lockPredictions(this.db);
    let finalized = 0;
    let voided = 0;
    for (const eventId of await eventsWithPendingPredictions(this.db)) {
      const ev = await this.loadEvent(eventId);
      if (!ev) continue;
      if (VOIDED.has(ev.status)) {
        voided += await this.finalize(ev, null);
      } else if (FINISHED.has(ev.status) && this.now() - ev.updatedAt.getTime() >= this.windowMs) {
        const outcome = outcomeFromScore(ev.score);
        if (outcome) finalized += await this.finalize(ev, outcome);
      } else if (!NOT_STARTED.has(ev.status)) {
        // o tempo real pode estar desligado: o provisório segue pela varredura
        await this.reconcile(ev.id);
      }
    }
    const watched = await this.sweepWatched();
    const polls = await this.sweepPolls();
    const trivia = await this.sweepTrivia();
    const moments = await this.sweepMoments();
    // Coleções completas que não fecharam (Conquista religada depois, Cartas de antes da 0247) (#1281)
    const collections = await reconcileCollections(this.db);
    // Ranking ao vivo (#1371): reconstrói o que envelheceu (Pontos de participação, Perfil excluído) e apaga o mês que passou
    if (this.options.liveRanking)
      await this.options.liveRanking
        .sweep(this.db)
        .catch((err: unknown) =>
          this.options.logger?.warn({ err }, 'gamificação: varredura do Ranking ao vivo falhou'),
        );
    return { finalized, voided, watched, polls, trivia, moments, collections };
  }

  /**
   * Jogo assistido (decisão de 16/11): presença verificada em pelo menos 2/3 do jogo. Depois da janela de correção,
   * conta uma vez por Perfil e jogo: Pontos de participação (com o teto diário), Ranking do período e a Conquista
   * "Fiel". Olha os jogos encerrados nas últimas 48 h.
   */
  async sweepWatched(): Promise<number> {
    const until = new Date(this.now() - this.windowMs);
    const since = new Date(until.getTime() - 48 * 3_600_000);
    let counted = 0;
    const events = new Map<string, GameWhereEvent | null>();
    for (const c of await watchedCandidates(this.db, {
      since,
      until,
      minFraction: WATCHED_MIN_FRACTION,
      tenantIds: await this.gamifiedTenants(),
    })) {
      // o corte já vem do SQL; a regra pura confere de novo
      if (!watchedEnough(c.presentMs, c.eventMs)) continue;
      try {
        const program = await resolveProgram(this.db, c.tenantId, c.profileCountry);
        const keys = periodKeys(c.startsAt, program.timeZone);
        const day = new Intl.DateTimeFormat('en-CA', {
          timeZone: program.timeZone,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(c.startsAt);
        const scale = await this.programScale(c.tenantId, program.programCountry, program.ruleVersion);
        const done = await this.db.transaction(async (tx) => {
          const key = { tenantId: c.tenantId, programCountry: program.programCountry };
          // o Perfil pode ter sido excluído depois da seleção: trava e confere dentro da transação
          const [alive] = await tx.execute<{ ok: number }>(
            sql`select 1 as ok from fan.profile where tenant_id = ${c.tenantId} and id = ${c.profileId} and deleted_at is null for share`,
          );
          if (!alive) return false;
          const rec = await recordParticipation(tx, {
            ...key,
            profileId: c.profileId,
            day,
            action: 'watched',
            ref: `event:${c.eventId}`,
            points: cappedParticipationPoints('watched', 0, scale),
            dailyCap: scale.dailyParticipationCap,
          });
          if (!rec) return false;
          if (rec.points > 0) {
            const credit = await creditPoints(tx as unknown as Database, {
              ...key,
              profileId: c.profileId,
              amount: rec.points,
              reason: 'presence',
              source: 'gamification',
              sourceEvent: `watched:${c.eventId}`,
              note: 'Jogo assistido',
            });
            if (credit.ok)
              await addPeriodPoints(tx, {
                ...key,
                profileId: c.profileId,
                periods: [keys.month, keys.year],
                points: rec.points,
              });
          }
          const active = ofInput(
            (await activeAchievements(tx, key)).filter((a) => entryAppliesTo(a, c.sport)),
            'participation',
          );
          const context = needsWhere(active)
            ? await whereContext(tx, events, c.eventId, c.favoriteTeamId, c.timeZone ?? program.timeZone)
            : undefined;
          const input = {
            type: 'participation' as const,
            action: 'watched' as const,
            sport: c.sport,
            ...(context ? { context } : {}),
          };
          const matched = withProgress(
            tx,
            active.filter((a) => ruleMatches(a.rule as AchievementRule, input)),
            context,
          );
          if (matched.length)
            await applyAchievementProgress(tx, {
              ...key,
              profileId: c.profileId,
              ruleVersion: program.ruleVersion,
              season: keys.year,
              periods: [keys.month, keys.year],
              sourceEvent: `watched:${c.eventId}`,
              matched,
            });
          return true;
        });
        if (done) counted++;
      } catch (err) {
        this.options.logger?.warn({ err, event: c.eventId }, 'gamificação: jogo assistido falhou');
      }
    }
    return counted;
  }

  /**
   * Conquistas de momento (#1277 no futebol, #1278 nos outros esportes): depois da janela de correção, cada Perfil com presença num jogo
   * encerrado é avaliado uma vez (`game.moment_counted`). A regra pura (`momentMatches`) confere o fato pelos lances,
   * o time do coração e a presença (no instante do lance ou 2/3 do jogo). Cada Conquista que conta soma 1, uma vez por
   * jogo, com o Degrau, a Carta e o bônus de sempre, na mesma transação da marca.
   */
  async sweepMoments(): Promise<number> {
    const until = new Date(this.now() - this.windowMs);
    const since = new Date(until.getTime() - 48 * 3_600_000);
    const matches = new Map<string, FootballMatch | null>();
    const events = new Map<string, GameWhereEvent | null>();
    let counted = 0;
    for (const c of await momentCandidates(this.db, {
      since,
      until,
      sports: MOMENT_SPORTS,
      tenantIds: await this.gamifiedTenants(),
    })) {
      try {
        if (!matches.has(c.eventId))
          matches.set(c.eventId, withFootballStats(await momentMatch(this.db, c.eventId)));
        const match = matches.get(c.eventId);
        if (!match) continue;
        const program = await resolveProgram(this.db, c.tenantId, c.profileCountry);
        const key = { tenantId: c.tenantId, programCountry: program.programCountry };
        const candidates = (await activeAchievements(this.db, key)).filter(
          (a) => (a.rule as { input?: string }).input === 'moment' && entryAppliesTo(a, c.sport),
        );
        // o complemento do fornecedor chega depois (o resultado da luta e a classificação da F1 pelo espelho diário,
        // a estatística do futebol pelo espelho baixado depois do apito): sem ele o jogo não é marcado e volta na
        // varredura seguinte, dentro das 48 h
        if (waitsForComplement(candidates, match)) continue;
        const presence = candidates.length
          ? await momentPresence(this.db, {
              tenantId: c.tenantId,
              profileId: c.profileId,
              eventId: c.eventId,
            })
          : [];
        const fan = {
          favoriteTeamId: c.favoriteTeamId,
          favoritePersonId: c.favoritePersonId,
          presence,
          presentMs: c.presentMs,
          eventMs: c.eventMs,
        };
        const context = needsWhere(candidates)
          ? await whereContext(this.db, events, c.eventId, c.favoriteTeamId, c.timeZone ?? program.timeZone)
          : undefined;
        const matched = candidates.filter((a) =>
          momentMatches(a.rule as unknown as MomentRule, match, fan, context),
        );
        const keys = periodKeys(c.startsAt, program.timeZone);
        const done = await this.db.transaction(async (tx) => {
          const [alive] = await tx.execute<{ ok: number }>(
            sql`select 1 as ok from fan.profile where tenant_id = ${c.tenantId} and id = ${c.profileId} and deleted_at is null for share`,
          );
          if (!alive) return false;
          const marked = await markMomentCounted(tx, {
            ...key,
            profileId: c.profileId,
            eventId: c.eventId,
            ruleVersion: program.ruleVersion,
            achievementIds: matched.map((a) => a.id),
          });
          if (!marked) return false;
          if (matched.length)
            await applyAchievementProgress(tx, {
              ...key,
              profileId: c.profileId,
              ruleVersion: program.ruleVersion,
              season: keys.year,
              periods: [keys.month, keys.year],
              sourceEvent: `moment:${c.eventId}`,
              matched,
            });
          return matched.length > 0;
        });
        if (done) counted++;
      } catch (err) {
        this.options.logger?.warn({ err, event: c.eventId }, 'gamificação: Conquistas de momento falharam');
      }
    }
    return counted;
  }

  /**
   * Voto em enquete (#947): conta uma vez por Perfil e enquete, com os Pontos de participação (teto diário), o Ranking
   * do período e a Conquista de enquetes. Olha os votos das últimas 48 h; a enquete das Comunidades não depende da
   * Gamificação, então nada aqui bloqueia o voto.
   */
  async sweepPolls(): Promise<number> {
    const since = new Date(this.now() - 48 * 3_600_000);
    const rows = await pollVoteCandidates(this.db, { since, tenantIds: await this.gamifiedTenants() });
    return this.sweepParticipation(
      'poll',
      rows.map((c) => ({ ...c, at: c.votedAt, ref: `poll:${c.pollId}`, note: 'Voto em enquete' })),
    );
  }

  /**
   * Acerto na trivia (#960): conta uma vez por Perfil e pergunta, com os Pontos de participação (teto diário), o
   * Ranking do período e a Conquista "Conhecedor". Olha os acertos das últimas 48 h; a trivia não depende da
   * Gamificação, então nada aqui bloqueia a resposta.
   */
  async sweepTrivia(): Promise<number> {
    const since = new Date(this.now() - 48 * 3_600_000);
    const rows = await triviaAnswerCandidates(this.db, { since, tenantIds: await this.gamifiedTenants() });
    return this.sweepParticipation(
      'trivia',
      rows.map((c) => ({ ...c, at: c.answeredAt, ref: `trivia:${c.questionId}`, note: 'Acerto na trivia' })),
    );
  }

  /**
   * Os clientes com a Gamificação pelos direitos do acordo e pelo estado (trial vencido fora), não pela coluna do
   * tenant (#2409). Os candidatos são só os clientes em estado com acesso (poucos); a resposta fica na memória curta.
   */
  private async gamifiedTenants(): Promise<string[]> {
    const access = this.options.access ?? fanTenantAccess(this.db);
    const rows = await this.db.execute<{ id: string }>(
      sql`select id from api.tenant where state in ('trial', 'active', 'past_due')`,
    );
    const out: string[] = [];
    for (const r of rows) if (await access.hasModule(r.id, 'gamification')) out.push(r.id);
    return out;
  }

  /** Sinal de participação das Comunidades (enquete, trivia): Pontos com o teto diário, Ranking e Conquista. */
  private async sweepParticipation(
    action: 'poll' | 'trivia',
    candidates: {
      tenantId: string;
      profileId: string;
      profileCountry: string;
      at: Date;
      ref: string;
      note: string;
    }[],
  ): Promise<number> {
    let counted = 0;
    // um programa e uma escala por cliente e país na varredura (o mesmo jogo traz milhares de sinais)
    const programs = new Map<string, ReturnType<typeof resolveProgram>>();
    const scales = new Map<string, Promise<PointsScale>>();
    for (const c of candidates) {
      try {
        const pk = `${c.tenantId}:${c.profileCountry}`;
        if (!programs.has(pk)) programs.set(pk, resolveProgram(this.db, c.tenantId, c.profileCountry));
        const program = await programs.get(pk)!;
        const keys = periodKeys(c.at, program.timeZone);
        const day = new Intl.DateTimeFormat('en-CA', {
          timeZone: program.timeZone,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(c.at);
        const sk = `${c.tenantId}:${program.programCountry}:${program.ruleVersion}`;
        if (!scales.has(sk))
          scales.set(sk, this.programScale(c.tenantId, program.programCountry, program.ruleVersion));
        const scale = await scales.get(sk)!;
        const done = await this.db.transaction(async (tx) => {
          const key = { tenantId: c.tenantId, programCountry: program.programCountry };
          const [alive] = await tx.execute<{ ok: number }>(
            sql`select 1 as ok from fan.profile where tenant_id = ${c.tenantId} and id = ${c.profileId} and deleted_at is null for share`,
          );
          if (!alive) return false;
          const rec = await recordParticipation(tx, {
            ...key,
            profileId: c.profileId,
            day,
            action,
            ref: c.ref,
            points: cappedParticipationPoints(action, 0, scale),
            dailyCap: scale.dailyParticipationCap,
          });
          if (!rec) return false;
          if (rec.points > 0) {
            const credit = await creditPoints(tx as unknown as Database, {
              ...key,
              profileId: c.profileId,
              amount: rec.points,
              reason: action,
              source: 'communities',
              sourceEvent: c.ref,
              note: c.note,
            });
            if (credit.ok)
              await addPeriodPoints(tx, {
                ...key,
                profileId: c.profileId,
                periods: [keys.month, keys.year],
                points: rec.points,
              });
          }
          // a trivia só traz acertos (`triviaAnswerCandidates` filtra `correct`); a regra exige o `correct: true`
          const input = {
            type: 'participation' as const,
            action,
            sport: null,
            ...(action === 'trivia' ? { correct: true } : {}),
          };
          const matched = ofInput(await activeAchievements(tx, key), 'participation').filter(
            (a) => entryAppliesTo(a, null) && ruleMatches(a.rule as AchievementRule, input),
          );
          if (matched.length)
            await applyAchievementProgress(tx, {
              ...key,
              profileId: c.profileId,
              ruleVersion: program.ruleVersion,
              season: keys.year,
              periods: [keys.month, keys.year],
              sourceEvent: c.ref,
              matched,
            });
          return true;
        });
        if (done) counted++;
      } catch (err) {
        this.options.logger?.warn({ err, ref: c.ref }, `gamificação: ${action} falhou`);
      }
    }
    return counted;
  }

  /** Fecha os Palpites do jogo: com o resultado, ou anulados (`outcome` null). Devolve quantos esta réplica fechou. */
  private async finalize(ev: EventRow, outcome: MatchOutcome | null): Promise<number> {
    const rows = await pendingPredictions(this.db, ev.id);
    if (rows.length === 0) return 0;
    const scales = outcome ? await this.scales(rows) : new Map<string, PointsScale>();
    const zones = await this.timeZones(rows);
    const events = new Map<string, GameWhereEvent | null>();
    const cache = new Map<string, Promise<GameActiveAchievement[]>>();
    const achievements = (tenantId: string, programCountry: string) => {
      const k = `${tenantId}|${programCountry}`;
      let p = cache.get(k);
      if (!p) {
        p = activeAchievements(this.db, { tenantId, programCountry });
        cache.set(k, p);
      }
      return p;
    };
    let closed = 0;
    for (const r of rows) {
      const result = outcome
        ? scorePrediction(
            predictionValue(r.value),
            outcome,
            scales.get(`${r.tenantId}|${r.programCountry}|${r.ruleVersion}`) ?? DEFAULT_POINTS_SCALE,
          )
        : { points: 0, fullHit: false, correct: false };
      const keys = periodKeys(ev.startsAt, zones.get(`${r.tenantId}|${r.programCountry}`) ?? 'UTC');
      try {
        const done = await this.db.transaction(async (tx) => {
          const ok = await finalizePrediction(tx, {
            tenantId: r.tenantId,
            programCountry: r.programCountry,
            id: r.id,
            profileId: r.profileId,
            eventId: ev.id,
            ruleVersion: r.ruleVersion,
            points: result.points,
            fullHit: result.fullHit,
            voided: outcome === null,
            periods: [keys.month, keys.year],
          });
          if (!ok || outcome === null) return ok;
          if (result.points > 0) {
            const credit = await creditPoints(tx as unknown as Database, {
              tenantId: r.tenantId,
              profileId: r.profileId,
              programCountry: r.programCountry,
              amount: result.points,
              reason: 'prediction',
              source: 'gamification',
              sourceEvent: `prediction:${r.id}`,
              note: 'Palpite certo',
            });
            if (!credit.ok)
              this.options.logger?.warn(
                { prediction: r.id, error: credit.error },
                'gamificação: crédito recusado',
              );
          }
          // Conquistas da família Palpites (#912): contam só o definitivo
          const active = ofInput(
            (await achievements(r.tenantId, r.programCountry)).filter((a) => entryAppliesTo(a, ev.sport)),
            'prediction',
          );
          // o fuso do torcedor (#1286) vale para a hora e o dia da semana; sem ele, o do programa
          const profileCtx = needsWhere(active)
            ? await profileEventContext(tx, {
                tenantId: r.tenantId,
                profileId: r.profileId,
                startsAt: ev.startsAt,
              })
            : null;
          const context = profileCtx
            ? await whereContext(
                tx,
                events,
                ev.id,
                needsFavorite(active) ? profileCtx.favoriteTeamId : null,
                profileCtx.timeZone ?? zones.get(`${r.tenantId}|${r.programCountry}`) ?? 'UTC',
              )
            : undefined;
          const input = {
            type: 'prediction' as const,
            kind: r.kind,
            correct: result.correct,
            fullHit: result.fullHit,
            sport: ev.sport,
            value: predictionValue(r.value),
            ...(context ? { context } : {}),
          };
          const closedAt = new Date(this.now());
          const hits = active.filter((a) => ruleMatches(a.rule as AchievementRule, input));
          const matched = withProgress(tx, hits, context, closedAt);
          // sequência de acertos (#1280): Palpite no alcance da Conquista que errou zera a sequência
          const broken = active.filter((a) => {
            const count = parseCount((a.rule as { count?: unknown }).count);
            return (
              count?.mode === 'streak' &&
              count.unit === 'prediction' &&
              !hits.includes(a) &&
              streakScopeMatches(a.rule as AchievementRule, input)
            );
          });
          if (broken.length)
            await breakAchievementStreak(tx, {
              tenantId: r.tenantId,
              programCountry: r.programCountry,
              profileId: r.profileId,
              achievementIds: broken.map((a) => a.id),
              mark: closedAt.toISOString(),
              season: keys.year,
            });
          if (matched.length)
            await applyAchievementProgress(tx, {
              tenantId: r.tenantId,
              programCountry: r.programCountry,
              profileId: r.profileId,
              ruleVersion: r.ruleVersion,
              season: keys.year,
              periods: [keys.month, keys.year],
              sourceEvent: `prediction:${r.id}`,
              matched,
            });
          await publishWebhookEvent(tx, {
            tenantId: r.tenantId,
            topic: 'game.prediction.scored',
            data: {
              profile_id: r.profileId,
              program_country: r.programCountry,
              event_id: ev.id,
              kind: r.kind,
              points: result.points,
              full_hit: result.fullHit,
            },
          });
          return true;
        });
        if (done) closed++;
      } catch (err) {
        this.options.logger?.warn({ err, prediction: r.id }, 'gamificação: fechar o Palpite falhou');
      }
    }
    await this.refreshLive(ev, rows);
    return closed;
  }

  /**
   * Regrava no Ranking ao vivo (#1371) os Perfis dos Palpites que mudaram, no mês e no ano em que o jogo começou.
   * Nunca lança: o Ranking ao vivo é reconstruível, e a pontuação não espera por ele.
   */
  private async refreshLive(ev: EventRow, rows: readonly GamePendingPrediction[]): Promise<void> {
    const live = this.options.liveRanking;
    if (!live || rows.length === 0) return;
    try {
      const zones = await this.timeZones(rows);
      const groups = new Map<string, string[]>();
      for (const r of rows) {
        const k = `${r.tenantId}|${r.programCountry}`;
        groups.set(k, [...(groups.get(k) ?? []), r.profileId]);
      }
      for (const [k, profileIds] of groups) {
        const [tenantId, programCountry] = k.split('|') as [string, string];
        const timeZone = zones.get(k) ?? 'UTC';
        const keys = periodKeys(ev.startsAt, timeZone);
        await live.refresh(
          this.db,
          { tenantId, programCountry, timeZone },
          [keys.month, keys.year],
          profileIds,
        );
      }
    } catch (err) {
      this.options.logger?.warn({ err, event: ev.id }, 'gamificação: Ranking ao vivo não atualizou');
    }
  }

  /** Escala de Pontos da versão de regra vigente do programa. */
  private async programScale(
    tenantId: string,
    programCountry: string,
    version: number,
  ): Promise<PointsScale> {
    const [rule] = await this.db
      .select({ rules: gameRuleVersion.rules })
      .from(gameRuleVersion)
      .where(
        and(
          eq(gameRuleVersion.tenantId, tenantId),
          eq(gameRuleVersion.programCountry, programCountry),
          eq(gameRuleVersion.version, version),
        ),
      );
    const scale = (rule?.rules as { scale?: Partial<PointsScale> } | undefined)?.scale;
    return { ...DEFAULT_POINTS_SCALE, ...scale };
  }

  private async timeZones(rows: readonly GamePendingPrediction[]): Promise<Map<string, string>> {
    const tenants = [...new Set(rows.map((r) => r.tenantId))];
    const programs = await this.db
      .select({
        tenantId: gameProgram.tenantId,
        country: gameProgram.programCountry,
        tz: gameProgram.timeZone,
      })
      .from(gameProgram)
      .where(inArray(gameProgram.tenantId, tenants));
    return new Map(programs.map((p) => [`${p.tenantId}|${p.country}`, p.tz]));
  }
}

/** Varredura do pontuador a cada minuto, no processo da API. */
export function startGameSweep(scorer: GameScorer, log: Logger, everyMs = 60_000): () => void {
  let busy = false;
  const run = () => {
    if (busy) return;
    busy = true;
    scorer
      .sweep()
      .then((r) => {
        if (r.finalized || r.voided || r.watched || r.moments)
          log.info?.(r, 'gamificação: Palpites fechados, jogos assistidos e momentos contados');
      })
      .catch((err: unknown) => log.warn({ err }, 'gamificação: varredura do Palpite falhou'))
      .finally(() => {
        busy = false;
      });
  };
  const first = setTimeout(run, Math.floor(15_000 + Math.random() * 30_000));
  first.unref();
  const timer = setInterval(run, everyMs);
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
