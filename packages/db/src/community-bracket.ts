/**
 * Palpite de chaveamento (#961): o bolão do mata-mata, um por cliente e temporada. O servidor do cliente abre o bolão
 * com os confrontos da 1ª fase na ordem do chaveamento; o torcedor preenche o mata-mata inteiro (o vencedor de cada
 * confronto, fase a fase, até o campeão) e pode trocar até o primeiro jogo começar. Cada fase decidida pontua os
 * acertos com peso que dobra por fase (`bracketRoundPoints`).
 *
 * O acerto conta pelo time, não pela posição: acertou quem disse que o time venceria um confronto naquela fase. Assim o
 * bolão segue certo mesmo quando o cruzamento real da fase seguinte não é o da ordem mostrada.
 *
 * Aqui ficam as regras puras (validar, pontuar) e a leitura e gravação, sempre filtradas pelo tenant. A varredura que
 * credita os Pontos fica na API (`engage/community-bracket-sweep`).
 */
import { and, desc, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { communityBracketContest, communityBracketEntry } from './schema/community.js';

/** Pontos por acerto na 1ª fase; dobram a cada fase (10, 20, 40, 80…). */
export const BRACKET_BASE_POINTS = 10;
/** Até 64 confrontos na 1ª fase (7 fases). */
export const BRACKET_MAX_ROUNDS = 7;

/** Pontos por acerto na fase `round` (0 = 1ª fase). */
export function bracketRoundPoints(round: number): number {
  return BRACKET_BASE_POINTS * 2 ** round;
}

/** Número de fases a partir dos confrontos da 1ª fase; null se não for potência de 2 (1, 2, 4, 8…). */
export function bracketRoundsFor(slotCount: number): number | null {
  if (!Number.isInteger(slotCount) || slotCount < 1) return null;
  const rounds = Math.log2(slotCount) + 1;
  return Number.isInteger(rounds) && rounds <= BRACKET_MAX_ROUNDS ? rounds : null;
}

export type BracketPicksError = 'bad_shape' | 'bad_pick';

/**
 * Confere o chaveamento do torcedor: `picks[0][i]` é um dos dois do confronto `i` da 1ª fase; `picks[r][i]` é um dos
 * vencedores escolhidos para os confrontos `2i` e `2i+1` da fase anterior.
 */
export function validateBracketPicks(
  slots: readonly (readonly [string, string])[],
  picks: readonly (readonly string[])[],
): BracketPicksError | null {
  const rounds = bracketRoundsFor(slots.length);
  if (!rounds || picks.length !== rounds) return 'bad_shape';
  for (let r = 0; r < rounds; r++) {
    if (picks[r]!.length !== slots.length / 2 ** r) return 'bad_shape';
  }
  for (let i = 0; i < slots.length; i++) {
    if (!slots[i]!.includes(picks[0]![i]!)) return 'bad_pick';
  }
  for (let r = 1; r < rounds; r++) {
    for (let i = 0; i < picks[r]!.length; i++) {
      const pick = picks[r]![i]!;
      if (pick !== picks[r - 1]![2 * i] && pick !== picks[r - 1]![2 * i + 1]) return 'bad_pick';
    }
  }
  return null;
}

/** Acertos na fase: quantos dos escolhidos para vencer naquela fase venceram mesmo (pelo time, não pela posição). */
export function bracketHits(picks: readonly string[], winners: readonly string[]): number {
  const won = new Set(winners);
  return new Set(picks.filter((p) => won.has(p))).size;
}

export interface BracketContestRow {
  tenantId: string;
  id: string;
  competitionId: string;
  seasonId: string;
  sport: string;
  slots: [string, string][];
  rounds: number;
  locksAt: Date;
  scoredRounds: number;
  winners: string[][];
  finishedAt: Date | null;
  createdBy: string;
  createdAt: Date;
}

export interface BracketEntryRow {
  contestId: string;
  profileId: string;
  picks: string[][];
  points: number;
  hits: number[];
  updatedAt: Date;
}

export class CommunityBracketError extends Error {
  constructor(
    readonly code: 'exists' | 'bad_slots' | 'started' | 'locked' | 'not_found' | BracketPicksError,
  ) {
    super(code);
    this.name = 'CommunityBracketError';
  }
}

const contestCols = {
  tenantId: communityBracketContest.tenantId,
  id: communityBracketContest.id,
  competitionId: communityBracketContest.competitionId,
  seasonId: communityBracketContest.seasonId,
  sport: communityBracketContest.sport,
  slots: communityBracketContest.slots,
  rounds: communityBracketContest.rounds,
  locksAt: communityBracketContest.locksAt,
  scoredRounds: communityBracketContest.scoredRounds,
  winners: communityBracketContest.winners,
  finishedAt: communityBracketContest.finishedAt,
  createdBy: communityBracketContest.createdBy,
  createdAt: communityBracketContest.createdAt,
};

const entryCols = {
  contestId: communityBracketEntry.contestId,
  profileId: communityBracketEntry.profileId,
  picks: communityBracketEntry.picks,
  points: communityBracketEntry.points,
  hits: communityBracketEntry.hits,
  updatedAt: communityBracketEntry.updatedAt,
};

/** Abre o bolão da temporada. Um por cliente e temporada (`exists`); não abre com a 1ª fase já começada. */
export async function createBracketContest(
  db: Database,
  input: {
    tenantId: string;
    competitionId: string;
    seasonId: string;
    sport: string;
    slots: [string, string][];
    locksAt: Date;
    createdBy: string;
    now: Date;
  },
): Promise<BracketContestRow> {
  const rounds = bracketRoundsFor(input.slots.length);
  const ids = input.slots.flat();
  if (!rounds || new Set(ids).size !== ids.length) throw new CommunityBracketError('bad_slots');
  if (input.locksAt.getTime() <= input.now.getTime()) throw new CommunityBracketError('started');
  const [row] = await db
    .insert(communityBracketContest)
    .values({
      tenantId: input.tenantId,
      competitionId: input.competitionId,
      seasonId: input.seasonId,
      sport: input.sport,
      slots: input.slots,
      rounds,
      locksAt: input.locksAt,
      createdBy: input.createdBy,
    })
    .onConflictDoNothing()
    .returning(contestCols);
  if (!row) throw new CommunityBracketError('exists');
  return row;
}

export async function getBracketContest(
  db: Pick<Database, 'select'>,
  tenantId: string,
  id: string,
): Promise<BracketContestRow | null> {
  const [row] = await db
    .select(contestCols)
    .from(communityBracketContest)
    .where(and(eq(communityBracketContest.tenantId, tenantId), eq(communityBracketContest.id, id)));
  return row ?? null;
}

/** Bolões do cliente, do mais novo para o mais velho. */
export async function listBracketContests(
  db: Pick<Database, 'select'>,
  tenantId: string,
  page: { limit: number; before?: string },
): Promise<BracketContestRow[]> {
  return db
    .select(contestCols)
    .from(communityBracketContest)
    .where(
      and(
        eq(communityBracketContest.tenantId, tenantId),
        page.before ? lt(communityBracketContest.id, page.before) : undefined,
      ),
    )
    .orderBy(desc(communityBracketContest.id))
    .limit(page.limit);
}

/** Grava (ou troca) o chaveamento do torcedor até o bolão travar. */
export async function saveBracketEntry(
  db: Database,
  input: { tenantId: string; contestId: string; profileId: string; picks: string[][]; now: Date },
): Promise<BracketEntryRow> {
  const contest = await getBracketContest(db, input.tenantId, input.contestId);
  if (!contest) throw new CommunityBracketError('not_found');
  if (contest.locksAt.getTime() <= input.now.getTime()) throw new CommunityBracketError('locked');
  const bad = validateBracketPicks(contest.slots, input.picks);
  if (bad) throw new CommunityBracketError(bad);
  const [row] = await db
    .insert(communityBracketEntry)
    .values({
      tenantId: input.tenantId,
      contestId: input.contestId,
      profileId: input.profileId,
      picks: input.picks,
    })
    .onConflictDoUpdate({
      target: [
        communityBracketEntry.tenantId,
        communityBracketEntry.contestId,
        communityBracketEntry.profileId,
      ],
      set: { picks: input.picks, updatedAt: sql`now()` as never },
      // a trava vale também para quem grava no último segundo
      setWhere: sql`exists (select 1 from community.bracket_contest c
                             where c.tenant_id = ${input.tenantId} and c.id = ${input.contestId}
                               and c.locks_at > ${input.now.toISOString()}::timestamptz)`,
    })
    .returning(entryCols);
  if (!row) throw new CommunityBracketError('locked');
  return row;
}

export async function getBracketEntry(
  db: Pick<Database, 'select'>,
  tenantId: string,
  contestId: string,
  profileId: string,
): Promise<BracketEntryRow | null> {
  const [row] = await db
    .select(entryCols)
    .from(communityBracketEntry)
    .where(
      and(
        eq(communityBracketEntry.tenantId, tenantId),
        eq(communityBracketEntry.contestId, contestId),
        eq(communityBracketEntry.profileId, profileId),
      ),
    );
  return row ?? null;
}

/**
 * Bolões ainda em andamento, de todos os clientes (para a varredura), travados ou não: a varredura também antecipa a
 * trava quando o primeiro jogo muda de horário. Paginado por cursor (`locksAt`, `tenantId`, `id`): a varredura passa
 * por todos, e um bolão parado não segura os mais novos.
 */
export async function bracketContestsToScore(
  db: Pick<Database, 'select'>,
  opts: { limit?: number; after?: Pick<BracketContestRow, 'locksAt' | 'tenantId' | 'id'> | undefined } = {},
): Promise<BracketContestRow[]> {
  const c = communityBracketContest;
  const after = opts.after
    ? sql`(${c.locksAt}, ${c.tenantId}, ${c.id}) > (${opts.after.locksAt}, ${opts.after.tenantId}, ${opts.after.id})`
    : undefined;
  return db
    .select(contestCols)
    .from(c)
    .where(and(isNull(c.finishedAt), after))
    .orderBy(c.locksAt, c.tenantId, c.id)
    .limit(opts.limit ?? 200);
}

export interface BracketScoringEntry {
  profileId: string;
  profileCountry: string;
  picks: string[][];
  /** Fases já pontuadas para este Perfil. */
  scored: number;
  /** O cliente tem a Gamificação: os acertos viram Pontos na carteira e no Ranking. */
  gamification: boolean;
}

/** Chaveamentos do bolão que ainda não pontuaram a fase `round`, de Perfis ativos. */
export async function bracketEntriesToScore(
  db: Pick<Database, 'execute'>,
  input: { tenantId: string; contestId: string; round: number },
): Promise<BracketScoringEntry[]> {
  const rows = await db.execute<{
    profile_id: string;
    country: string;
    picks: string[][];
    scored: number;
    gamification: boolean;
  }>(sql`
    select e.profile_id, p.country, e.picks, jsonb_array_length(e.hits) as scored,
           ('gamification' = any(t.modules) and t.state in ('trial', 'active', 'past_due')) as gamification
      from community.bracket_entry e
      join fan.profile p on p.tenant_id = e.tenant_id and p.id = e.profile_id and p.deleted_at is null
      join api.tenant t on t.id = e.tenant_id
     where e.tenant_id = ${input.tenantId} and e.contest_id = ${input.contestId}
       and jsonb_array_length(e.hits) = ${input.round}
     order by e.profile_id`);
  return rows.map((r) => ({
    profileId: r.profile_id,
    profileCountry: r.country,
    picks: r.picks,
    scored: Number(r.scored),
    gamification: r.gamification,
  }));
}

/**
 * Registra os acertos da fase no chaveamento. Só entra uma vez por fase (o número de fases já pontuadas tem de ser
 * `round`); devolve false se a fase já tinha entrado.
 */
export async function recordBracketRound(
  tx: Pick<Database, 'update'>,
  input: {
    tenantId: string;
    contestId: string;
    profileId: string;
    round: number;
    hits: number;
    points: number;
  },
): Promise<boolean> {
  const rows = await tx
    .update(communityBracketEntry)
    .set({
      hits: sql`${communityBracketEntry.hits} || to_jsonb(${input.hits}::int)`,
      points: sql`${communityBracketEntry.points} + ${input.points}`,
    })
    .where(
      and(
        eq(communityBracketEntry.tenantId, input.tenantId),
        eq(communityBracketEntry.contestId, input.contestId),
        eq(communityBracketEntry.profileId, input.profileId),
        sql`jsonb_array_length(${communityBracketEntry.hits}) = ${input.round}`,
      ),
    )
    .returning({ profileId: communityBracketEntry.profileId });
  return rows.length > 0;
}

/** Fecha a fase do bolão com os vencedores reais; a última fecha o bolão. */
export async function closeBracketRound(
  db: Pick<Database, 'update'>,
  input: { tenantId: string; contestId: string; round: number; winners: string[]; last: boolean },
): Promise<boolean> {
  const rows = await db
    .update(communityBracketContest)
    .set({
      scoredRounds: input.round + 1,
      winners: sql`${communityBracketContest.winners} || jsonb_build_array(${JSON.stringify(input.winners)}::jsonb)`,
      ...(input.last ? { finishedAt: sql`now()` as never } : {}),
    })
    .where(
      and(
        eq(communityBracketContest.tenantId, input.tenantId),
        eq(communityBracketContest.id, input.contestId),
        eq(communityBracketContest.scoredRounds, input.round),
      ),
    )
    .returning({ id: communityBracketContest.id });
  return rows.length > 0;
}

/** Antecipa a trava do bolão (o primeiro jogo foi remarcado para mais cedo ou já começou). Só adianta, nunca adia. */
export async function advanceBracketLock(
  db: Pick<Database, 'update'>,
  input: { tenantId: string; contestId: string; locksAt: Date },
): Promise<boolean> {
  const rows = await db
    .update(communityBracketContest)
    .set({ locksAt: input.locksAt })
    .where(
      and(
        eq(communityBracketContest.tenantId, input.tenantId),
        eq(communityBracketContest.id, input.contestId),
        gt(communityBracketContest.locksAt, input.locksAt),
      ),
    )
    .returning({ id: communityBracketContest.id });
  return rows.length > 0;
}
