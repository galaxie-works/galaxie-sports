/**
 * Palpite de chaveamento (#961), o bolão individual do mata-mata:
 *
 * - `POST /v1/brackets` e `GET /v1/brackets`: o servidor do cliente abre o bolão da temporada e lista os seus (chave
 *   secreta, módulo `communities`). A 1ª fase sai do chaveamento real (`loadSeasonBracket`), na ordem do `/bracket`
 *   ou na ordem oficial que o cliente mandar (`slots`);
 * - `GET /v1/brackets/{id}` e `PUT /v1/brackets/{id}/entry`: o torcedor lê e preenche o mata-mata inteiro até o
 *   campeão (`config.age: 'react'`: 13 a 17 joga), trocando à vontade até o primeiro jogo.
 *
 * A pontuação de cada fase decidida fica na varredura (`community-bracket-sweep`).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq } from 'drizzle-orm';
import {
  BracketContestParams,
  CommunityBracketCreateBody,
  CommunityBracketEntryBody,
  PollsQuery,
  type CommunityBracketContest,
  type CommunityBracketContestList,
  type CommunityBracketContestResponse,
  type CommunityBracketEntry,
  type CommunityBracketResponse,
} from '@galaxie/contracts';
import {
  activeSanctions,
  bracketRoundPoints,
  bracketRoundsFor,
  CommunityBracketError,
  competition,
  createBracketContest,
  getBracketContest,
  getBracketEntry,
  listBracketContests,
  saveBracketEntry,
  season,
  type BracketContestRow,
  type BracketEntryRow,
} from '@galaxie/db';
import { assertSport, type TenantContext } from '../auth/authenticator.js';
import { loadSeasonBracket } from '../competitions/bracket-load.js';
import type { AppContext } from '../context.js';
import { ProblemError, problems } from '../errors.js';
import { parseInput } from '../util.js';
import { CommunityGate } from './community-routes.js';
import { bracketOrderKnown } from './community-bracket-sweep.js';

export interface CommunityBracketRoutesDeps {
  ctx: AppContext;
  now?: (() => Date) | undefined;
}

const SECRET = { authenticated: true } as const;
const FAN_READ = { fan: true, age: 'read' } as const;
const FAN_PLAY = { fan: true, age: 'react', fanBucket: { name: 'bracket', perMinute: 30 } } as const;

/** Esportes do bolão: futebol e basquete (aceite do #961). */
const BRACKET_SPORTS: ReadonlySet<string> = new Set(['football', 'basketball', 'nba']);

const refuse = (refusal: string, detail: string) =>
  new ProblemError(409, 'CONFLICT', 'Bracket refused', detail, {
    errors: [{ path: 'refusal', message: refusal }],
  });

export function contestView(c: BracketContestRow, now: Date): CommunityBracketContest {
  return {
    id: c.id,
    competition_id: c.competitionId,
    season_id: c.seasonId,
    sport: c.sport,
    slots: c.slots.map(([home_id, away_id]) => ({ home_id, away_id })),
    rounds: c.rounds,
    round_points: Array.from({ length: c.rounds }, (_, r) => bracketRoundPoints(r)),
    locks_at: c.locksAt.toISOString(),
    open: c.locksAt.getTime() > now.getTime(),
    scored_rounds: c.scoredRounds,
    winners: c.winners,
    finished: c.finishedAt !== null,
    created_at: c.createdAt.toISOString(),
  };
}

const entryView = (e: BracketEntryRow): CommunityBracketEntry => ({
  picks: e.picks,
  points: e.points,
  hits: e.hits,
  updated_at: e.updatedAt.toISOString(),
});

function secretTenant(request: FastifyRequest): TenantContext {
  const t = request.tenant!;
  if (t.keyKind !== 'secret' || !t.keyPrefix)
    throw problems.invalidKey('Use the secret key in the x-galaxie-key header, on your server.');
  return t;
}

export async function communityBracketRoutes(
  app: FastifyInstance,
  deps: CommunityBracketRoutesDeps,
): Promise<void> {
  const gate = new CommunityGate(deps.ctx.db);
  const db = () => gate.db();
  const now = () => deps.now?.() ?? new Date();

  app.post('/v1/brackets', { config: SECRET }, async (request, reply) => {
    const tenant = secretTenant(request);
    const body = parseInput(CommunityBracketCreateBody, request.body);
    await gate.requireModule(tenant.tenantId);
    const database = db();
    const [c] = await database
      .select({ id: competition.id, slug: competition.slug, sport: competition.sport })
      .from(competition)
      .where(eq(competition.id, body.competition_id))
      .limit(1);
    if (!c) throw problems.notFound('Competition');
    if (!BRACKET_SPORTS.has(c.sport))
      throw problems.invalidParams([
        { path: 'competition_id', message: 'bracket contests are for football and basketball only' },
      ]);
    assertSport(tenant, c.sport);
    const [s] = await database
      .select({ id: season.id, year: season.year, label: season.label })
      .from(season)
      .where(
        and(
          eq(season.competitionId, c.id),
          body.season === 'current' ? eq(season.current, true) : eq(season.year, Number(body.season)),
        ),
      )
      .orderBy(desc(season.year))
      .limit(1);
    if (!s) throw problems.notFound('Season');

    const { body: bracket } = await loadSeasonBracket(deps.ctx, { competition: c, season: s }, 'en', 'UTC');
    // a 1ª fase do bolão: a primeira fase ainda por começar, com todos os confrontos definidos (a fase preliminar já
    // jogada, como o playoff da Champions, fica fora)
    const first = bracket.rounds.find(
      (r) =>
        r.kind !== 'third_place' &&
        r.ties.length > 0 &&
        r.ties.every((t) => t.home && t.away && t.status === 'scheduled'),
    );
    const ties = first?.ties ?? [];
    if (!ties.length || !bracketRoundsFor(ties.length)) {
      if (bracket.rounds.some((r) => r.ties.some((t) => t.status !== 'scheduled')) && !ties.length)
        throw new ProblemError(
          409,
          'CONFLICT',
          'Knockout already started',
          'The bracket contest opens before the first game.',
        );
      throw problems.invalidParams([
        {
          path: 'competition_id',
          message: 'the knockout round needs every tie defined, in a power of 2',
        },
      ]);
    }
    const pair = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
    let slots: [string, string][] = ties.map((t) => [t.home!.id, t.away!.id]);
    if (body.slots) {
      const real = new Set(slots.map(([a, b]) => pair(a, b)));
      const asked = body.slots.map((x) => pair(x.home_id, x.away_id));
      if (
        asked.length !== real.size ||
        new Set(asked).size !== asked.length ||
        asked.some((k) => !real.has(k))
      )
        throw problems.invalidParams([
          { path: 'slots', message: 'must have the same ties as the first round' },
        ]);
      slots = body.slots.map((x) => [x.home_id, x.away_id]);
    } else {
      // sem `slots`, só vale a ordem do `/bracket` se ela já for a do chaveamento; por data, os pares 2i e 2i+1
      // podem não se cruzar e o palpite de um caminho real seria recusado (#1803)
      const chain = bracket.rounds.filter((r) => r.kind !== 'third_place');
      const next = chain[chain.indexOf(first!) + 1];
      if (!bracketOrderKnown(ties, next?.ties))
        throw problems.invalidParams([
          {
            path: 'slots',
            message: 'required: the next round is not set yet, so send the official bracket order (the draw)',
          },
        ]);
    }
    const starts = ties.flatMap((t) => t.legs.map((l) => Date.parse(l.starts_at))).filter(Number.isFinite);
    const locksAt = new Date(Math.min(...starts));
    if (!starts.length)
      throw new ProblemError(
        409,
        'CONFLICT',
        'Knockout already started',
        'The bracket contest opens before the first game.',
      );
    try {
      const row = await createBracketContest(database, {
        tenantId: tenant.tenantId,
        competitionId: c.id,
        seasonId: s.id,
        sport: c.sport,
        slots,
        locksAt,
        createdBy: `tenant:${tenant.keyPrefix}`,
        now: now(),
      });
      const out: CommunityBracketContestResponse = { data: contestView(row, now()) };
      return reply.code(201).send(out);
    } catch (err) {
      if (err instanceof CommunityBracketError) {
        if (err.code === 'exists')
          throw new ProblemError(
            409,
            'CONFLICT',
            'Bracket contest already exists',
            'There is already a bracket contest for this season.',
          );
        if (err.code === 'started')
          throw new ProblemError(
            409,
            'CONFLICT',
            'Knockout already started',
            'The bracket contest opens before the first game.',
          );
        if (err.code === 'bad_slots')
          throw problems.invalidParams([{ path: 'slots', message: 'repeated ties, or not a power of 2' }]);
      }
      throw err;
    }
  });

  app.get(
    '/v1/brackets',
    { config: SECRET },
    async (request, reply): Promise<CommunityBracketContestList> => {
      const tenant = secretTenant(request);
      const q = parseInput(PollsQuery, request.query);
      await gate.requireModule(tenant.tenantId);
      const rows = await listBracketContests(db(), tenant.tenantId, {
        limit: q.limit,
        ...(q.before ? { before: q.before } : {}),
      });
      reply.header('cache-control', 'no-store');
      return {
        data: rows.map((r) => contestView(r, now())),
        next: rows.length === q.limit ? rows[rows.length - 1]!.id : null,
      };
    },
  );

  /** Bolão que o torcedor pode ver: do cliente dele, com as Comunidades no plano. */
  async function fanContest(fan: { tenantId: string }, contestId: string) {
    await gate.requireModule(fan.tenantId);
    const contest = await getBracketContest(db(), fan.tenantId, contestId);
    if (!contest) throw problems.notFound('Bracket contest');
    return contest;
  }

  app.get(
    '/v1/brackets/:contestId',
    { config: FAN_READ },
    async (request, reply): Promise<CommunityBracketResponse> => {
      const fan = request.fan!;
      const { contestId } = parseInput(BracketContestParams, request.params);
      const contest = await fanContest(fan, contestId);
      const entry = await getBracketEntry(db(), fan.tenantId, contestId, fan.profileId);
      reply.header('cache-control', 'no-store');
      return { data: { contest: contestView(contest, now()), entry: entry ? entryView(entry) : null } };
    },
  );

  app.put(
    '/v1/brackets/:contestId/entry',
    { config: FAN_PLAY },
    async (request): Promise<CommunityBracketResponse> => {
      const fan = request.fan!;
      const { contestId } = parseInput(BracketContestParams, request.params);
      const { picks } = parseInput(CommunityBracketEntryBody, request.body);
      const contest = await fanContest(fan, contestId);
      // suspensão e banimento no cliente barram também o palpite (como o voto); o silêncio só barra texto
      const sanctions = await activeSanctions(db(), {
        tenantId: fan.tenantId,
        profileId: fan.profileId,
        accountId: fan.accountId,
        now: now(),
      });
      if (sanctions.some((x) => x.scope === 'tenant' && (x.level === 'ban' || x.level === 'suspension')))
        throw refuse('sanctioned', 'You cannot take part right now. See your sanctions in your Profile.');
      try {
        const entry = await saveBracketEntry(db(), {
          tenantId: fan.tenantId,
          contestId,
          profileId: fan.profileId,
          picks,
          now: now(),
        });
        return { data: { contest: contestView(contest, now()), entry: entryView(entry) } };
      } catch (err) {
        if (err instanceof CommunityBracketError) {
          if (err.code === 'locked')
            throw refuse('locked', 'The knockout already started: the bracket is locked.');
          if (err.code === 'bad_shape' || err.code === 'bad_pick')
            throw refuse('bad_picks', 'Pick one winner per tie, round by round, up to the champion.');
          if (err.code === 'not_found') throw problems.notFound('Bracket contest');
        }
        throw err;
      }
    },
  );
}
