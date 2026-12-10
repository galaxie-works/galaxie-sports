/**
 * Pontuação do Palpite de chaveamento (#961). A cada 10 min, olha os bolões em andamento (antecipa a trava se o
 * primeiro jogo foi remarcado para mais cedo) e, nos travados, carrega o
 * chaveamento real da temporada (`loadSeasonBracket`) e, para cada fase decidida por inteiro, soma no chaveamento de
 * cada torcedor os acertos (pelo time) vezes o peso da fase. Com a Gamificação no plano, os Pontos entram na carteira
 * única (motivo `prediction`, origem `communities`) e no Ranking do mês e do ano.
 *
 * Idempotente: o chaveamento guarda os acertos por fase (`hits`), e cada fase só entra quando o número de fases já
 * pontuadas bate; o crédito usa `bracket:<bolão>:<fase>` como evento de origem.
 */
import { eq } from 'drizzle-orm';
import {
  addPeriodPoints,
  advanceBracketLock,
  bracketContestsToScore,
  bracketEntriesToScore,
  bracketHits,
  bracketRoundPoints,
  closeBracketRound,
  competition,
  creditPoints,
  recordBracketRound,
  season,
  type BracketContestRow,
  type Database,
} from '@galaxie/db';
import type { Bracket } from '@galaxie/contracts';
import { periodKeys } from '@galaxie/game-rules';
import { loadSeasonBracket } from '../competitions/bracket-load.js';
import type { AppContext } from '../context.js';
import { resolveProgram } from '../game/program.js';
import { fanTenantAccess } from './fan-tenant.js';

type Log = { warn: (obj: unknown, msg: string) => void; error?: (obj: unknown, msg: string) => void };

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * Vencedores reais das fases do bolão a partir de `from`, enquanto cada fase estiver decidida por inteiro. A 1ª fase
 * do bolão é a fase do chaveamento real com os mesmos confrontos (`slots`); a disputa de 3º lugar fica fora.
 */
export function decidedRounds(
  contest: Pick<BracketContestRow, 'slots' | 'rounds'>,
  bracket: Pick<Bracket, 'rounds'>,
  from: number,
): string[][] {
  const chain = bracket.rounds.filter((r) => r.kind !== 'third_place');
  const wanted = new Set(contest.slots.map(([a, b]) => pairKey(a, b)));
  const start = chain.findIndex(
    (r) =>
      r.ties.length === wanted.size &&
      r.ties.every((t) => t.home && t.away && wanted.has(pairKey(t.home.id, t.away.id))),
  );
  if (start < 0) return [];
  const out: string[][] = [];
  for (let r = from; r < contest.rounds; r++) {
    const round = chain[start + r];
    if (!round || round.ties.length !== contest.slots.length / 2 ** r) break;
    if (!round.ties.every((t) => t.status === 'decided' && t.winner_id)) break;
    out.push(round.ties.map((t) => t.winner_id!));
  }
  return out;
}

/**
 * Quando a 1ª fase do bolão começa de verdade: o horário mais cedo dos jogos dela, ou `now` se algum confronto já
 * saiu de `scheduled`. Null se a fase não aparece no chaveamento.
 */
export function firstRoundStart(
  contest: Pick<BracketContestRow, 'slots'>,
  bracket: Pick<Bracket, 'rounds'>,
  now: Date,
): Date | null {
  const wanted = new Set(contest.slots.map(([a, b]) => pairKey(a, b)));
  const round = bracket.rounds.find(
    (r) =>
      r.kind !== 'third_place' &&
      r.ties.length === wanted.size &&
      r.ties.every((t) => t.home && t.away && wanted.has(pairKey(t.home.id, t.away.id))),
  );
  if (!round) return null;
  if (round.ties.some((t) => t.status !== 'scheduled')) return now;
  const starts = round.ties
    .flatMap((t) => t.legs.map((l) => Date.parse(l.starts_at)))
    .filter(Number.isFinite);
  return starts.length ? new Date(Math.min(...starts)) : null;
}

type BracketTieRef = Bracket['rounds'][number]['ties'][number];

/**
 * A ordem do `/bracket` só segue o chaveamento quando a fase seguinte já tem, no confronto `i`, um time de cada um
 * dos confrontos `2i` e `2i+1`; antes disso ela é por data (#1803). Com um confronto só, não há ordem a seguir.
 * Na rota, a fase aberta ainda não tem fase seguinte montada (senão os confrontos já contam como decididos), então na
 * prática `slots` é obrigatório com mais de um confronto; a checagem fica como guarda.
 */
export function bracketOrderKnown(ties: BracketTieRef[], next: BracketTieRef[] | undefined): boolean {
  if (ties.length <= 1) return true;
  if (!next || next.length * 2 !== ties.length) return false;
  return next.every((n, i) => {
    const ids = new Set([n.home?.id, n.away?.id].filter((id): id is string => !!id));
    return [ties[2 * i], ties[2 * i + 1]].every(
      (t) => !!t && (ids.has(t.home?.id ?? '') || ids.has(t.away?.id ?? '')),
    );
  });
}

export class BracketScorer {
  constructor(
    private readonly ctx: AppContext & { db: Database },
    private readonly log?: Log,
  ) {}

  /** Chaveamentos reais já carregados nesta passada, por temporada (vários clientes com bolão na mesma copa). */
  private brackets = new Map<string, Promise<Bracket>>();

  /** Uma passada: devolve quantos chaveamentos pontuaram alguma fase. */
  async sweep(): Promise<number> {
    this.brackets = new Map();
    let scored = 0;
    let after: BracketContestRow | undefined;
    for (;;) {
      const page = await bracketContestsToScore(this.ctx.db, { after, limit: 200 });
      for (const contest of page) {
        try {
          scored += await this.scoreContest(contest);
        } catch (err) {
          this.log?.warn(
            { err, contest: contest.id },
            'comunidades: pontuar o palpite de chaveamento falhou',
          );
        }
      }
      if (page.length < 200) break;
      after = page[page.length - 1];
    }
    return scored;
  }

  private async scoreContest(contest: BracketContestRow): Promise<number> {
    const db = this.ctx.db;
    const [c] = await db
      .select({ id: competition.id, slug: competition.slug, sport: competition.sport })
      .from(competition)
      .where(eq(competition.id, contest.competitionId));
    const [s] = await db
      .select({ id: season.id, year: season.year, label: season.label })
      .from(season)
      .where(eq(season.id, contest.seasonId));
    if (!c || !s) return 0;
    let load = this.brackets.get(s.id);
    if (!load) {
      load = loadSeasonBracket(this.ctx, { competition: c, season: s }, 'en', 'UTC').then((r) => r.body);
      load.catch(() => this.brackets.delete(s.id));
      this.brackets.set(s.id, load);
    }
    const body = await load;
    const now = this.ctx.now();
    // o primeiro jogo foi antecipado (ou já começou): a trava acompanha, para ninguém trocar com o jogo rolando
    const start = firstRoundStart(contest, body, now);
    if (start && start < contest.locksAt) {
      await advanceBracketLock(db, { tenantId: contest.tenantId, contestId: contest.id, locksAt: start });
    }
    if ((start && start < contest.locksAt ? start : contest.locksAt) > now) return 0;
    const decided = decidedRounds(contest, body, contest.scoredRounds);
    let scored = 0;
    for (const [offset, winners] of decided.entries()) {
      const round = contest.scoredRounds + offset;
      const result = await this.scoreRound(contest, round, winners);
      scored += result.scored;
      // Algum chaveamento falhou: a fase fica aberta e a próxima varredura tenta de novo só os que faltam.
      if (result.failed > 0) break;
      await closeBracketRound(db, {
        tenantId: contest.tenantId,
        contestId: contest.id,
        round,
        winners,
        last: round === contest.rounds - 1,
      });
    }
    return scored;
  }

  private async scoreRound(
    contest: BracketContestRow,
    round: number,
    winners: string[],
  ): Promise<{ scored: number; failed: number }> {
    const db = this.ctx.db;
    const programs = new Map<string, ReturnType<typeof resolveProgram>>();
    const entries = await bracketEntriesToScore(db, {
      tenantId: contest.tenantId,
      contestId: contest.id,
      round,
    });
    const ref = `bracket:${contest.id}:${round + 1}`;
    // os Pontos seguem os direitos do acordo e o estado do cliente, não a coluna do tenant (#2409)
    const gamification = await fanTenantAccess(db).hasModule(contest.tenantId, 'gamification');
    let scored = 0;
    let failed = 0;
    for (const e of entries) {
      const hits = bracketHits(e.picks[round] ?? [], winners);
      const points = hits * bracketRoundPoints(round);
      try {
        const done = await db.transaction(async (tx) => {
          const ok = await recordBracketRound(tx, {
            tenantId: contest.tenantId,
            contestId: contest.id,
            profileId: e.profileId,
            round,
            hits,
            points,
          });
          if (!ok || points === 0 || !gamification) return ok;
          const pk = e.profileCountry;
          if (!programs.has(pk)) programs.set(pk, resolveProgram(db, contest.tenantId, pk));
          const program = await programs.get(pk)!;
          const key = { tenantId: contest.tenantId, programCountry: program.programCountry };
          const credit = await creditPoints(tx as unknown as Database, {
            ...key,
            profileId: e.profileId,
            amount: points,
            reason: 'prediction',
            source: 'communities',
            sourceEvent: ref,
            note: 'Palpite de chaveamento',
          });
          if (credit.ok && !credit.duplicate) {
            const keys = periodKeys(this.ctx.now(), program.timeZone);
            await addPeriodPoints(tx, {
              ...key,
              profileId: e.profileId,
              periods: [keys.month, keys.year],
              points,
            });
          }
          return true;
        });
        if (done) scored++;
      } catch (err) {
        failed++;
        this.log?.warn({ err, contest: contest.id, round }, 'comunidades: pontuar um chaveamento falhou');
      }
    }
    return { scored, failed };
  }
}

/** Varredura de 10 min do Palpite de chaveamento. */
export function startBracketSweep(scorer: BracketScorer, log: Log, everyMs = 10 * 60_000): () => void {
  let busy = false;
  const run = () => {
    if (busy) return;
    busy = true;
    scorer
      .sweep()
      .catch((err: unknown) => log.warn({ err }, 'comunidades: varredura do palpite de chaveamento falhou'))
      .finally(() => {
        busy = false;
      });
  };
  const timer = setInterval(run, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
