/**
 * Palpite individual e Ranking da Gamificação (#942), com o token `gft_` do torcedor:
 *
 * - `GET /v1/predictions/open?event_id=`: prazo, tipos, Piso e os Palpites do torcedor no jogo.
 * - `PUT /v1/predictions/{eventId}`: grava ou troca até o prazo (relógio do banco). Grátis, sem compra.
 * - `GET /v1/rankings/{period}` e `.../me`: Ranking único do cliente no país, pelos Pontos definitivos.
 * - Para o servidor do cliente (chave secreta, #913): `GET /v1/fans/{conta}/profiles/{perfil}/game` (Pontos, Nível,
 *   Conquistas e Cartas de um Perfil pelos ids do sistema dele) e `GET /v1/game/rankings/{period}?country=`.
 * - `GET /v1/achievements`: o Catálogo ativo do programa, para a estante mostrar também as bloqueadas (#919).
 * - Vitrine e Perfil público (#1747): `GET /v1/fans/me/showcase`, `PUT /v1/fans/me/profile/showcase` e
 *   `GET /v1/fans/profiles/{id}` (cosméticos equipados, com a privacidade campo a campo).
 *
 * - Pick'em semanal (#972): `GET /v1/pickem/{competitionId}` (jogos da semana com as escolhas do torcedor e o chute do
 *   desempate) e `.../standings` (tabela da semana). As escolhas são Palpites comuns, gravados pelo PUT acima.
 *
 * Esportes: futebol, basquete (e NBA), futebol americano e beisebol. Menor de 13 fica fora (portão de idade da rota,
 * capacidade `predict`); 13 a 17 palpita e pontua.
 */
import { AGE_MIN_PARTICIPATE } from '@galaxie/engage';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  PickemParams,
  PickemQuery,
  PickemStandingsQuery,
  type PickemStandings,
  type PickemWeek,
  PredictionEventParams,
  PredictionOpenQuery,
  PredictionsBody,
  RankingParams,
  RankingQuery,
  MyRankingQuery,
  AchievementCatalogQuery,
  AchievementEarnersParams,
  GameFanParams,
  GameRankingServerQuery,
  AchievementEarnersQuery,
  CampaignParams,
  CampaignRegulationQuery,
  FanCollectionsQuery,
  FanCosmeticsQuery,
  FanEquipCosmeticsBody,
  FanShowcaseBody,
  PublicProfileParams,
  type FanPublicProfile,
  type FanShowcase,
  type FanCosmetics,
  type FanEquippedCosmetics,
  type AchievementCatalog,
  type CampaignRegulation,
  type Campaigns,
  type FanPrizes,
  type AchievementEarners,
  type FanAchievements,
  type FanCards,
  type FanCollections,
  type FanGameSummary,
  type MyRanking,
  type OpenPredictions,
  type PredictionInput,
  type PredictionView,
  type Ranking,
  type SavedPredictions,
} from '@galaxie/contracts';
import {
  activeAchievements,
  readAchievementEarners,
  event,
  listPublicCampaigns,
  readCampaignRegulation,
  readFanPrizes,
  WebhookSecretBox,
  readFanAchievements,
  readFanCards,
  readFanCollections,
  readFanCosmetics,
  equipCosmetics,
  CosmeticNotOwnedError,
  readPublicBadges,
  readPublicProfile,
  readShowcase,
  setShowcase,
  showcaseRef,
  ShowcaseError,
  type GameShowcase,
  type GamePublicShowcase,
  levelForPoints,
  peakPoints,
  readWallets,
  readMyRanking,
  readPickemGames,
  readPickemPicks,
  readPickemStandings,
  readRankingNicknames,
  readPredictions,
  competition,
  readProgramCatalog,
  readRanking,
  savePredictions,
  type Database,
  type GamePredictionRow,
} from '@galaxie/db';
import {
  PICKEM_NO_TIEBREAK_STATUSES,
  PICKEM_SPORTS,
  PICKEM_TIEBREAK_SUBJECT,
  PICKEM_WEEK_TIME_ZONES,
  PREDICTION_SPORTS,
  countryTimeZone,
  pickemWeekByKey,
  pickemWeekOf,
  shiftPickemWeek,
  winnerOf,
  type PickemWeek as PickemWeekRange,
  predictionSubject,
  allowsDraw,
  quantityFloors,
  winnerPicks,
  validatePrediction,
  type PredictionValue,
} from '@galaxie/game-rules';
import { eq } from 'drizzle-orm';
import { problems } from '../errors.js';
import { cardArt, parseInput } from '../util.js';
import { findFanByExternal, readFan } from '../engage/fans.js';
import { policyForFan } from '../engage/moderation-routes.js';
import { fanTenantAccess } from '../engage/fan-tenant.js';
import { programCountryFor, resolveProgram, tenantHasGamification } from './program.js';
import type { LiveRanking } from './live-ranking.js';

/** Jogo que aceita Palpite enquanto não começa. */
const PREDICTABLE_STATUSES = new Set(['scheduled', 'postponed']);

export interface GameRoutesDeps {
  db: Database | undefined;
  now?: (() => Date) | undefined;
  /** Cofre dos códigos de Prêmio (a KEK dos webhooks); padrão: lido do ambiente. */
  secrets?: WebhookSecretBox | undefined;
  /** ASSETS_PUBLIC_BASE_URL: a arte das Cartas (#1838) sai daí; sem ela, `art` vem null. */
  assetsBaseUrl?: string | undefined;
  /** Ranking provisório ao vivo no Valkey (#1371); sem ele, `live=true` responde o definitivo. */
  liveRanking?: LiveRanking | undefined;
}

/** O Palpite no formato da API (camelCase do corpo) para o das regras e de volta. */
function toRules(p: PredictionInput): PredictionValue {
  return p.kind === 'quantity' ? { kind: 'quantity', subject: p.subject, atLeast: p.atLeast } : p;
}

function view(row: GamePredictionRow): PredictionView {
  return {
    kind: row.kind,
    value: row.value as PredictionInput,
    state: row.state,
    points: row.finalPoints ?? row.provisionalPoints,
    full_hit: row.fullHit,
  };
}

/**
 * Chave secreta do servidor do cliente (não vale a publicável nem o token do torcedor), com a Gamificação no que a
 * chave alcança: o escopo da chave e o acordo comercial já estão em `request.tenant.modules`.
 */
function secretTenantId(request: FastifyRequest): string {
  const t = request.tenant;
  if (!t || t.keyKind !== 'secret' || !t.keyPrefix)
    throw problems.invalidKey('Use the secret key in the x-galaxie-key header, on your server.');
  if (!t.modules.includes('gamification')) throw problems.moduleNotInPlan('gamification');
  return t.tenantId;
}

type AchievementRows = Awaited<ReturnType<typeof readFanAchievements>>;
type ActiveRows = Awaited<ReturnType<typeof activeAchievements>>;
type CardRows = Awaited<ReturnType<typeof readFanCards>>;

function achievementsView(
  rows: AchievementRows,
  active: ActiveRows,
): FanAchievements['data']['achievements'] {
  const thresholds = new Map(active.map((a) => [a.id, a.thresholds]));
  const endsAt = new Map(active.map((a) => [a.id, a.endsAt]));
  return rows.map((r) => ({
    achievement_id: r.achievementId,
    season: r.season,
    count: r.count,
    steps: r.steps,
    next_threshold: thresholds.get(r.achievementId)?.[r.steps] ?? null,
    rarity: r.rarity,
    // desligamento agendado pelo cliente (#1726): o torcedor vê até quando conta
    ends_at: endsAt.get(r.achievementId)?.toISOString() ?? null,
  }));
}

function cardsView(cards: CardRows, assetsBaseUrl: string | undefined): FanCards['data']['cards'] {
  return cards.map((c) => ({
    card_key: c.cardKey,
    achievement_id: c.achievementId,
    season: c.season,
    step: c.step,
    granted_at: c.grantedAt.toISOString(),
    rarity: c.rarity,
    collection_id: c.collectionId,
    art: cardArt(assetsBaseUrl, c.art),
  }));
}

/** `current-month` e `current-year` viram o período no fuso do programa (a virada do mês vale lá, não no navegador). */
export function resolveRankingPeriod(period: string, timeZone: string, now: Date): string {
  if (period !== 'current-month' && period !== 'current-year') return period;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(now);
  const year = parts.find((p) => p.type === 'year')!.value;
  const month = parts.find((p) => p.type === 'month')!.value;
  return period === 'current-year' ? year : `${year}-${month}`;
}

export async function gameRoutes(app: FastifyInstance, deps: GameRoutesDeps): Promise<void> {
  const db = () => {
    if (!deps.db) throw problems.degraded('Database not configured.');
    return deps.db;
  };
  const now = () => deps.now?.() ?? new Date();
  let secrets: WebhookSecretBox | null | undefined = deps.secrets;
  const box = () => {
    if (secrets === undefined) {
      try {
        secrets = WebhookSecretBox.fromEnv();
      } catch {
        secrets = null;
      }
    }
    return secrets;
  };

  /** Torcedor com o módulo ligado e o Perfil ativo; devolve o programa (cliente + país). */
  async function fanProgram(tenantId: string, profileId: string) {
    if (!(await tenantHasGamification(db(), tenantId))) throw problems.moduleNotInPlan('gamification');
    const profile = await readFan(db(), tenantId, profileId);
    if (!profile) throw problems.invalidFanToken('Profile deleted.');
    return resolveProgram(db(), tenantId, profile.country);
  }

  /** Falha do Valkey no Ranking ao vivo: responde o definitivo, com log. */
  const liveFailed = (err: unknown): null => {
    app.log.warn({ err }, 'gamificação: Ranking ao vivo indisponível, respondendo o definitivo');
    return null;
  };

  /**
   * Ranking ao vivo (#1371) no formato do `readRanking`: tira o Perfil excluído depois da última reconstrução e aplica a
   * regra do apelido. null = sem Ranking ao vivo (sem Valkey, período que não é o atual ou falha): vale o definitivo.
   */
  async function readLive(
    program: { tenantId: string; programCountry: string; timeZone: string },
    period: string,
    limit: number,
    viewerProfileId: string,
  ) {
    if (!deps.liveRanking) return null;
    const top = await deps.liveRanking.top(db(), program, period, limit).catch(liveFailed);
    if (!top) return null;
    const names = await readRankingNicknames(db(), {
      tenantId: program.tenantId,
      profileIds: top.map((t) => t.profileId),
      viewerProfileId,
    });
    return top
      .filter((t) => names.has(t.profileId))
      .slice(0, limit)
      .map((t, i) => ({ position: i + 1, nickname: names.get(t.profileId) ?? null, ...t }));
  }

  /** Palpite e pick'em só nos esportes do plano do cliente do torcedor (#2499): fora deles, 403 como na chave. */
  async function assertFanSport(tenantId: string, sport: string) {
    if (!(await fanTenantAccess(db()).sportAllowed(tenantId, sport))) throw problems.sportNotInPlan(sport);
  }

  async function predictableEvent(tenantId: string, eventId: string) {
    const [row] = await db()
      .select({ sport: event.sport, startsAt: event.startsAt, status: event.status })
      .from(event)
      .where(eq(event.id, eventId));
    if (!row || !PREDICTION_SPORTS.includes(row.sport)) throw problems.notFound('Game with Prediction');
    await assertFanSport(tenantId, row.sport);
    return row;
  }

  app.get('/v1/predictions/open', { config: { fan: true, age: 'predict' } }, async (request, reply) => {
    const fan = request.fan!;
    const { event_id: eventId } = parseInput(PredictionOpenQuery, request.query);
    const program = await fanProgram(fan.tenantId, fan.profileId);
    const ev = await predictableEvent(fan.tenantId, eventId);
    const floors = quantityFloors(ev.sport);
    const rows = await readPredictions(db(), { ...program, profileId: fan.profileId, eventId });
    const at = now();
    reply.header('cache-control', 'no-store');
    const out: OpenPredictions = {
      data: {
        event_id: eventId,
        sport: ev.sport,
        lock_at: ev.startsAt.toISOString(),
        open: PREDICTABLE_STATUSES.has(ev.status) && at < ev.startsAt,
        kinds: Object.keys(floors).length ? ['exact_score', 'winner', 'quantity'] : ['exact_score', 'winner'],
        winner_picks: [...winnerPicks(ev.sport)],
        floors: { ...floors },
        predictions: rows.map(view),
        server_time: at.toISOString(),
      },
    };
    return out;
  });

  app.put('/v1/predictions/:eventId', { config: { fan: true, age: 'predict' } }, async (request, reply) => {
    const fan = request.fan!;
    const { eventId } = parseInput(PredictionEventParams, request.params);
    const body = parseInput(PredictionsBody, request.body);
    const program = await fanProgram(fan.tenantId, fan.profileId);
    const ev = await predictableEvent(fan.tenantId, eventId);
    if (!PREDICTABLE_STATUSES.has(ev.status))
      throw problems.conflict('The Prediction deadline is over: the game has started.');

    const floors = quantityFloors(ev.sport);
    const seen = new Set<string>();
    const errors: { path: string; message: string }[] = [];
    body.predictions.forEach((p, i) => {
      const value = toRules(p);
      const key = `${p.kind}:${predictionSubject(value)}`;
      if (seen.has(key))
        errors.push({ path: `predictions.${i}`, message: 'Duplicate prediction in the same request.' });
      seen.add(key);
      const rejection = validatePrediction(value, {
        now: now(),
        lockAt: ev.startsAt,
        floors,
        allowsDraw: allowsDraw(ev.sport),
      });
      if (rejection === 'locked') return;
      if (rejection === 'below_floor')
        errors.push({
          path: `predictions.${i}.atLeast`,
          message: `Below the floor (${floors[predictionSubject(value)]}).`,
        });
      else if (rejection === 'unknown_subject')
        errors.push({
          path: `predictions.${i}.subject`,
          message: 'This sport has no quantity prediction for this subject.',
        });
      else if (rejection === 'draw_not_allowed')
        errors.push({ path: `predictions.${i}`, message: 'Games in this sport never end in a draw.' });
      else if (rejection === 'invalid_value')
        errors.push({ path: `predictions.${i}`, message: 'Invalid prediction.' });
    });
    if (errors.length) throw problems.invalidParams(errors);

    const saved = await savePredictions(db(), {
      ...program,
      profileId: fan.profileId,
      eventId,
      lockAt: ev.startsAt,
      items: body.predictions.map((p) => ({
        kind: p.kind,
        subject: predictionSubject(toRules(p)),
        value: p as Record<string, unknown>,
      })),
    });
    if (!saved.ok) throw problems.conflict('The Prediction deadline is over: the game has started.');
    reply.header('cache-control', 'no-store');
    const out: SavedPredictions = { data: { event_id: eventId, predictions: saved.rows.map(view) } };
    return out;
  });

  // ─── Pick'em semanal (#972) ───

  /** Liga com pick'em e a semana pedida (ou a atual) no fuso do programa. */
  async function pickemScope(tenantId: string, competitionId: string, weekKey: string | undefined) {
    const [comp] = await db()
      .select({ id: competition.id, sport: competition.sport })
      .from(competition)
      .where(eq(competition.id, competitionId));
    if (!comp || !PICKEM_SPORTS.includes(comp.sport))
      throw problems.notFound("Competition with weekly pick'em");
    await assertFanSport(tenantId, comp.sport);
    // a semana é a da liga (fuso dela), igual para torcedores de qualquer país
    const timeZone = PICKEM_WEEK_TIME_ZONES[comp.sport]!;
    const week = weekKey ? pickemWeekByKey(weekKey, timeZone) : pickemWeekOf(now(), timeZone);
    if (!week)
      throw problems.invalidParams([{ path: 'week', message: 'The week starts on a Tuesday (YYYY-MM-DD).' }]);
    return { sport: comp.sport, week, timeZone };
  }

  /** Jogo do desempate: o último da semana que ainda chega ao total (adiado, suspenso ou abandonado não). */
  const tiebreakGame = <G extends { status: string }>(games: readonly G[]): G | null =>
    games.findLast((g) => !PICKEM_NO_TIEBREAK_STATUSES.includes(g.status)) ?? null;

  const weekView = (w: PickemWeekRange) => ({
    key: w.key,
    starts_at: w.startsAt.toISOString(),
    ends_at: w.endsAt.toISOString(),
    previous: shiftPickemWeek(w.key, -1),
    next: shiftPickemWeek(w.key, 1),
  });

  const finalTotal = (g: { status: string; score: { home: number | null; away: number | null } | null }) =>
    g.status === 'finished' && g.score && g.score.home !== null && g.score.away !== null
      ? { home: g.score.home, away: g.score.away }
      : null;

  app.get('/v1/pickem/:competitionId', { config: { fan: true, age: 'predict' } }, async (request, reply) => {
    const fan = request.fan!;
    const { competitionId } = parseInput(PickemParams, request.params);
    const { week: weekKey } = parseInput(PickemQuery, request.query);
    const program = await fanProgram(fan.tenantId, fan.profileId);
    const { sport, week, timeZone } = await pickemScope(fan.tenantId, competitionId, weekKey);
    const games = await readPickemGames(db(), { competitionId, sports: PICKEM_SPORTS, ...week });
    const last = tiebreakGame(games);
    const picks = await readPickemPicks(db(), {
      ...program,
      profileId: fan.profileId,
      eventIds: games.map((g) => g.eventId),
      tiebreakSubject: PICKEM_TIEBREAK_SUBJECT,
    });
    const winnerPick = new Map(
      picks
        .filter((p) => p.kind === 'winner')
        .map((p) => [p.eventId, p.value.pick as 'home' | 'draw' | 'away']),
    );
    const guess = last
      ? picks.find((p) => p.kind === 'quantity' && p.eventId === last.eventId)?.value.atLeast
      : undefined;
    const lastFinal = last ? finalTotal(last) : null;
    const at = now();
    reply.header('cache-control', 'no-store');
    const out: PickemWeek = {
      data: {
        competition_id: competitionId,
        program_country: program.programCountry,
        time_zone: timeZone,
        week: weekView(week),
        games: games.map((g) => {
          const fin = finalTotal(g);
          return {
            event_id: g.eventId,
            starts_at: g.startsAt.toISOString(),
            lock_at: g.startsAt.toISOString(),
            status: g.status,
            open: PREDICTABLE_STATUSES.has(g.status) && at < g.startsAt,
            home: g.home ? { id: g.home.id, name: g.home.name, short_name: g.home.shortName } : null,
            away: g.away ? { id: g.away.id, name: g.away.name, short_name: g.away.shortName } : null,
            score: g.score,
            pick: winnerPick.get(g.eventId) ?? null,
            result: fin ? winnerOf(fin) : null,
            is_tiebreak: g.eventId === last?.eventId,
          };
        }),
        tiebreak: {
          event_id: last?.eventId ?? null,
          subject: 'total_score',
          floor: quantityFloors(sport)[PICKEM_TIEBREAK_SUBJECT] ?? 1,
          guess: typeof guess === 'number' ? guess : null,
          total: lastFinal ? lastFinal.home + lastFinal.away : null,
        },
        server_time: at.toISOString(),
      },
    };
    return out;
  });

  app.get(
    '/v1/pickem/:competitionId/standings',
    { config: { fan: true, age: 'read' } },
    async (request, reply) => {
      const fan = request.fan!;
      const { competitionId } = parseInput(PickemParams, request.params);
      const { week: weekKey, limit } = parseInput(PickemStandingsQuery, request.query);
      const program = await fanProgram(fan.tenantId, fan.profileId);
      const { week } = await pickemScope(fan.tenantId, competitionId, weekKey);
      const games = await readPickemGames(db(), { competitionId, sports: PICKEM_SPORTS, ...week });
      const { rows, me } = await readPickemStandings(db(), {
        ...program,
        eventIds: games.map((g) => g.eventId),
        tiebreakEventId: tiebreakGame(games)?.eventId ?? null,
        tiebreakSubject: PICKEM_TIEBREAK_SUBJECT,
        limit,
        viewerProfileId: fan.profileId,
      });
      const row = (r: (typeof rows)[number]) => ({
        position: r.position,
        profile_id: r.profileId,
        nickname: r.nickname,
        correct: r.correct,
        picks: r.picks,
        tiebreak_guess: r.tiebreakGuess,
        tiebreak_distance: r.tiebreakDistance,
        is_me: r.profileId === fan.profileId,
      });
      reply.header('cache-control', 'private, max-age=30');
      const out: PickemStandings = {
        data: {
          competition_id: competitionId,
          program_country: program.programCountry,
          week: weekView(week),
          standings: rows.map(row),
          me: me ? row(me) : null,
        },
      };
      return out;
    },
  );

  app.get('/v1/rankings/:period', { config: { fan: true, age: 'read' } }, async (request, reply) => {
    const fan = request.fan!;
    const params = parseInput(RankingParams, request.params);
    const { limit, live } = parseInput(RankingQuery, request.query);
    const program = await fanProgram(fan.tenantId, fan.profileId);
    const period = resolveRankingPeriod(params.period, program.timeZone, now());
    const liveRows = live === 'true' ? await readLive(program, period, limit, fan.profileId) : null;
    const rows =
      liveRows ?? (await readRanking(db(), { ...program, period, limit, viewerProfileId: fan.profileId }));
    const badges = await readPublicBadges(
      db(),
      fan.tenantId,
      rows.filter((r) => r.nickname !== null).map((r) => r.profileId),
    );
    reply.header('cache-control', 'private, max-age=30');
    const out: Ranking = {
      data: {
        period,
        program_country: program.programCountry,
        provisional: liveRows !== null,
        entries: rows.map((r) => ({
          position: r.position,
          profile_id: r.profileId,
          nickname: r.nickname,
          points: r.points,
          full_hits: r.fullHits,
          frame: badges.get(r.profileId)?.frame ?? null,
          title: badges.get(r.profileId)?.title ?? null,
          is_me: r.profileId === fan.profileId,
        })),
      },
    };
    return out;
  });

  app.get('/v1/rankings/:period/me', { config: { fan: true, age: 'read' } }, async (request, reply) => {
    const fan = request.fan!;
    const params = parseInput(RankingParams, request.params);
    const { live } = parseInput(MyRankingQuery, request.query);
    const program = await fanProgram(fan.tenantId, fan.profileId);
    const period = resolveRankingPeriod(params.period, program.timeZone, now());
    const liveMe =
      live === 'true' && deps.liveRanking
        ? await deps.liveRanking.mine(db(), program, period, fan.profileId).catch(liveFailed)
        : null;
    const me = liveMe ?? (await readMyRanking(db(), { ...program, period, profileId: fan.profileId }));
    reply.header('cache-control', 'no-store');
    const out: MyRanking = {
      data: {
        period,
        program_country: program.programCountry,
        position: me.position,
        points: me.points,
        full_hits: me.fullHits,
        provisional: liveMe !== null,
      },
    };
    return out;
  });

  app.get('/v1/fans/me/achievements', { config: { fan: true, age: 'read' } }, async (request, reply) => {
    const fan = request.fan!;
    const program = await fanProgram(fan.tenantId, fan.profileId);
    const [rows, active] = await Promise.all([
      readFanAchievements(db(), { ...program, profileId: fan.profileId }),
      activeAchievements(db(), program),
    ]);
    reply.header('cache-control', 'no-store');
    const out: FanAchievements = {
      data: { program_country: program.programCountry, achievements: achievementsView(rows, active) },
    };
    return out;
  });

  app.get('/v1/fans/me/cards', { config: { fan: true, age: 'read' } }, async (request, reply) => {
    const fan = request.fan!;
    const program = await fanProgram(fan.tenantId, fan.profileId);
    const cards = await readFanCards(db(), { ...program, profileId: fan.profileId });
    reply.header('cache-control', 'no-store');
    const out: FanCards = {
      data: { program_country: program.programCountry, cards: cardsView(cards, deps.assetsBaseUrl) },
    };
    return out;
  });

  app.get('/v1/fans/me/collections', { config: { fan: true, age: 'read' } }, async (request, reply) => {
    const fan = request.fan!;
    const { sport } = parseInput(FanCollectionsQuery, request.query);
    const program = await fanProgram(fan.tenantId, fan.profileId);
    const rows = await readFanCollections(db(), {
      ...program,
      profileId: fan.profileId,
      ...(sport ? { sport } : {}),
    });
    reply.header('cache-control', 'no-store');
    const out: FanCollections = {
      data: {
        program_country: program.programCountry,
        collections: rows.map((c) => ({
          collection_id: c.collectionId,
          sport: c.sport,
          name: c.name,
          description: c.description,
          unlock: c.unlock,
          cards_total: c.cardsTotal,
          cards_owned: c.cardsOwned,
          completable: c.completable,
          completed_at: c.completedAt?.toISOString() ?? null,
          cards: c.cards.map((k) => ({
            card_key: k.cardKey,
            rarity: k.rarity,
            owned: k.owned,
            available: k.available,
            // a arte só vai para a Carta que o torcedor tem: a que falta não se revela antes (#1838)
            art: k.owned ? cardArt(deps.assetsBaseUrl, k.art) : null,
          })),
        })),
      },
    };
    return out;
  });

  app.get('/v1/fans/me/cosmetics', { config: { fan: true, age: 'read' } }, async (request, reply) => {
    const fan = request.fan!;
    const { kind } = parseInput(FanCosmeticsQuery, request.query);
    const program = await fanProgram(fan.tenantId, fan.profileId);
    const locker = await readFanCosmetics(db(), {
      ...program,
      profileId: fan.profileId,
      ...(kind ? { kind } : {}),
    });
    reply.header('cache-control', 'no-store');
    const out: FanCosmetics = {
      data: {
        program_country: program.programCountry,
        equipped: locker.equipped,
        cosmetics: locker.cosmetics,
      },
    };
    return out;
  });

  // equipar não publica nada novo: 13 a 17 anos ganham e usam cosmético (D1 do #904)
  app.put('/v1/fans/me/profile/cosmetics', { config: { fan: true, age: 'read' } }, async (request, reply) => {
    const fan = request.fan!;
    const body = parseInput(FanEquipCosmeticsBody, request.body);
    const program = await fanProgram(fan.tenantId, fan.profileId);
    let equipped;
    try {
      equipped = await equipCosmetics(db(), { ...program, profileId: fan.profileId }, body);
    } catch (err) {
      if (err instanceof CosmeticNotOwnedError)
        throw problems.conflict(
          err.reason === 'locked'
            ? `The cosmetic ${err.cosmeticId} is still locked for this Profile.`
            : err.reason === 'wrong_kind'
              ? `The cosmetic ${err.cosmeticId} does not fit this slot.`
              : `Unknown cosmetic ${err.cosmeticId}.`,
        );
      throw err;
    }
    reply.header('cache-control', 'no-store');
    const out: FanEquippedCosmetics = { data: { program_country: program.programCountry, equipped } };
    return out;
  });

  app.get('/v1/fans/me/showcase', { config: { fan: true, age: 'read' } }, async (request, reply) => {
    const fan = request.fan!;
    const program = await fanProgram(fan.tenantId, fan.profileId);
    const showcase = await readShowcase(db(), { ...program, profileId: fan.profileId });
    reply.header('cache-control', 'no-store');
    const out: FanShowcase = { data: { program_country: program.programCountry, ...showcaseView(showcase) } };
    return out;
  });

  // arrumar a Vitrine não publica nada novo: 13 a 17 anos arrumam, e os outros não veem (#1107)
  app.put('/v1/fans/me/profile/showcase', { config: { fan: true, age: 'read' } }, async (request, reply) => {
    const fan = request.fan!;
    const body = parseInput(FanShowcaseBody, request.body);
    const program = await fanProgram(fan.tenantId, fan.profileId);
    let showcase;
    try {
      showcase = await setShowcase(db(), { ...program, profileId: fan.profileId }, body.showcase);
    } catch (err) {
      if (err instanceof ShowcaseError)
        throw problems.conflict(
          err.reason === 'too_many'
            ? 'More pieces than the showcase slots of this Level.'
            : err.reason === 'duplicate'
              ? `The piece ${err.ref} is repeated.`
              : `The piece ${err.ref} is not owned by this Profile.`,
        );
      throw err;
    }
    reply.header('cache-control', 'no-store');
    const out: FanShowcase = { data: { program_country: program.programCountry, ...showcaseView(showcase) } };
    return out;
  });

  app.get('/v1/fans/profiles/:profileId', { config: { fan: true, age: 'read' } }, async (request, reply) => {
    const fan = request.fan!;
    const { profileId } = parseInput(PublicProfileParams, request.params);
    if (!(await tenantHasGamification(db(), fan.tenantId))) throw problems.moduleNotInPlan('gamification');
    const target = await readFan(db(), fan.tenantId, profileId);
    if (!target) throw problems.notFound('Profile');
    const program = await resolveProgram(db(), fan.tenantId, target.country);
    const profile = await readPublicProfile(db(), {
      ...program,
      profileId,
      self: profileId === fan.profileId,
    });
    if (!profile) throw problems.notFound('Profile');
    reply.header('cache-control', 'private, max-age=30');
    const out: FanPublicProfile = {
      data: {
        profile_id: profile.profileId,
        nickname: profile.nickname,
        frame: profile.frame,
        background: profile.background,
        title: profile.title,
        showcase: profile.showcase ? showcaseView(profile.showcase) : null,
      },
    };
    return out;
  });

  // ─── servidor do cliente (chave secreta) ───

  app.get(
    '/v1/fans/:externalAccountId/profiles/:externalProfileId/game',
    { config: { authenticated: true } },
    async (request, reply) => {
      const tenantId = secretTenantId(request);
      const params = parseInput(GameFanParams, request.params);
      const fan = await findFanByExternal(db(), { tenantId, ...params });
      if (!fan) throw problems.notFound('Profile');
      // menor de 13 fica fora da Gamificação, também na leitura pelo servidor
      if (fan.ageBand === 'under13') throw problems.fanAgeRestricted(`Profile under ${AGE_MIN_PARTICIPATE}.`);
      const program = await resolveProgram(db(), tenantId, fan.country);
      const key = { ...program, profileId: fan.profileId };
      const [rows, active, cards, wallets] = await Promise.all([
        readFanAchievements(db(), key),
        activeAchievements(db(), program),
        readFanCards(db(), key),
        readWallets(db(), tenantId, fan.profileId),
      ]);
      const wallet = wallets.find((w) => w.programCountry === program.programCountry);
      const level = await levelForPoints(
        db(),
        Math.max(wallet?.points ?? 0, await peakPoints(db(), { ...program, profileId: fan.profileId })),
      );
      reply.header('cache-control', 'no-store');
      const out: FanGameSummary = {
        data: {
          profile_id: fan.profileId,
          program_country: program.programCountry,
          points: wallet?.points ?? 0,
          level: { level: level.level, min_points: level.minPoints, next_min_points: level.nextMinPoints },
          achievements: achievementsView(rows, active),
          cards: cardsView(cards, deps.assetsBaseUrl),
        },
      };
      return out;
    },
  );

  app.get('/v1/game/rankings/:period', { config: { authenticated: true } }, async (request, reply) => {
    const tenantId = secretTenantId(request);
    const params = parseInput(RankingParams, request.params);
    const { limit, country } = parseInput(GameRankingServerQuery, request.query);
    const period = resolveRankingPeriod(params.period, countryTimeZone(country), now());
    // só os países em que o cliente opera (o programa de outro país não existe para ele)
    if ((await programCountryFor(db(), tenantId, country)) !== country)
      throw problems.notFound('Program in the country');
    const rows = await readRanking(db(), { tenantId, programCountry: country, period, limit });
    const badges = await readPublicBadges(
      db(),
      tenantId,
      rows.filter((r) => r.nickname !== null).map((r) => r.profileId),
    );
    reply.header('cache-control', 'private, max-age=30');
    const out: Ranking = {
      data: {
        period,
        program_country: country,
        provisional: false,
        entries: rows.map((r) => ({
          position: r.position,
          profile_id: r.profileId,
          nickname: r.nickname,
          points: r.points,
          full_hits: r.fullHits,
          frame: badges.get(r.profileId)?.frame ?? null,
          title: badges.get(r.profileId)?.title ?? null,
        })),
      },
    };
    return out;
  });

  app.get('/v1/achievements', { config: { fan: true, age: 'read' } }, async (request, reply) => {
    const fan = request.fan!;
    const { sport } = parseInput(AchievementCatalogQuery, request.query);
    const program = await fanProgram(fan.tenantId, fan.profileId);
    const rows = await readProgramCatalog(db(), { ...program, sport });
    reply.header('cache-control', 'private, max-age=300');
    const out: AchievementCatalog = {
      data: {
        program_country: program.programCountry,
        achievements: rows.map((a) => ({
          id: a.id,
          sport: a.sport,
          category: a.category as AchievementCatalog['data']['achievements'][number]['category'],
          family: a.family,
          stepped: a.stepped,
          seasonal: a.seasonal,
          name: a.name,
          description: a.description,
          steps: a.steps.map((s) => ({ step: s.step, threshold: s.threshold, card_key: s.cardKey })),
          ends_at: a.endsAt?.toISOString() ?? null,
        })),
      },
    };
    return out;
  });

  app.get(
    '/v1/achievements/:achievementId/earners',
    { config: { fan: true, age: 'read' } },
    async (request, reply) => {
      const fan = request.fan!;
      const { achievementId } = parseInput(AchievementEarnersParams, request.params);
      const { season, limit } = parseInput(AchievementEarnersQuery, request.query);
      const program = await fanProgram(fan.tenantId, fan.profileId);
      const res = await readAchievementEarners(db(), { ...program, achievementId, season, limit });
      reply.header('cache-control', 'private, max-age=60');
      const out: AchievementEarners = {
        data: {
          achievement_id: achievementId,
          season,
          total: res.total,
          earners: res.earners.map((e) => ({
            profile_id: e.profileId,
            nickname: e.nickname,
            avatar_url: e.avatarUrl,
            step: e.step,
            is_me: e.profileId === fan.profileId,
          })),
        },
      };
      return out;
    },
  );

  // ─── Campanha e Prêmios (#941, #945) ───

  app.get('/v1/campaigns', { config: { fan: true, age: 'read' } }, async (request, reply) => {
    const fan = request.fan!;
    const program = await fanProgram(fan.tenantId, fan.profileId);
    const [rows, policy] = await Promise.all([
      listPublicCampaigns(db(), program),
      policyForFan(db(), fan.tenantId, program.programCountry),
    ]);
    // a ficha do país pode esconder o valor de referência na vitrine; o regulamento continua com ele (#1884)
    const showValue = policy?.prizeCampaign.showValueToFan !== false;
    reply.header('cache-control', 'private, max-age=60');
    const out: Campaigns = {
      data: {
        program_country: program.programCountry,
        time_zone: countryTimeZone(program.programCountry),
        campaigns: rows.map((c) => ({
          id: c.id,
          status: c.status as 'published' | 'closed',
          basis: c.basis,
          period: c.period,
          starts_at: c.startsAt?.toISOString() ?? null,
          ends_at: c.endsAt?.toISOString() ?? null,
          title: c.title,
          description: c.description,
          currency: c.currency,
          sponsor_id: c.sponsorId,
          competition_id: c.competitionId,
          prizes: c.prizes.map((p) => ({
            id: p.id,
            kind: p.kind,
            name: p.name,
            description: p.description,
            unit_value: showValue ? p.unitValue : null,
            trigger: p.trigger,
            rank_from: p.rankFrom,
            rank_to: p.rankTo,
            level: p.level,
            achievement_id: p.achievementId,
            step: p.step,
            quantity: p.quantity,
          })),
        })),
      },
    };
    return out;
  });

  app.get(
    '/v1/campaigns/:campaignId/regulation',
    { config: { fan: true, age: 'read' } },
    async (request, reply) => {
      const fan = request.fan!;
      const { campaignId } = parseInput(CampaignParams, request.params);
      const { locale } = parseInput(CampaignRegulationQuery, request.query);
      const program = await fanProgram(fan.tenantId, fan.profileId);
      const r = await readCampaignRegulation(db(), { ...program, campaignId, locale });
      if (!r) throw problems.notFound('Campanha');
      reply.header('cache-control', 'private, max-age=300');
      const out: CampaignRegulation = {
        data: { campaign_id: campaignId, version: r.version, locale: r.locale, body: r.body },
      };
      return out;
    },
  );

  app.get('/v1/fans/me/prizes', { config: { fan: true, age: 'read' } }, async (request, reply) => {
    const fan = request.fan!;
    const program = await fanProgram(fan.tenantId, fan.profileId);
    const rows = await readFanPrizes(db(), box(), { ...program, profileId: fan.profileId });
    reply.header('cache-control', 'no-store');
    const out: FanPrizes = {
      data: {
        program_country: program.programCountry,
        prizes: rows.map((r) => ({
          award_id: r.awardId,
          campaign_id: r.campaignId,
          campaign_title: r.campaignTitle,
          prize_id: r.prizeId,
          kind: r.kind,
          name: r.name,
          status: r.status,
          position: r.position,
          awarded_at: r.awardedAt.toISOString(),
          code: r.code,
        })),
      },
    };
    return out;
  });
}

function showcaseView(s: GameShowcase): ReturnType<typeof showcaseItems> & { level: number; slots: number };
function showcaseView(
  s: GamePublicShowcase,
): ReturnType<typeof showcaseItems> & { level: number | null; slots: number | null };
function showcaseView(s: GamePublicShowcase) {
  return { level: s.level, slots: s.slots, ...showcaseItems(s) };
}

function showcaseItems(s: GamePublicShowcase) {
  return {
    custom: s.custom,
    items: s.items.map((i) => ({
      kind: i.kind,
      id: i.id,
      ref: showcaseRef(i.kind, i.id),
      name: i.name,
      step: i.step,
      at: i.at.toISOString(),
    })),
  };
}
