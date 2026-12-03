/**
 * Trivia (#960), o quiz único da plataforma, na Comunidade e na Sala do Jogo:
 *
 * - `POST /v1/trivia`, `GET /v1/trivia` e `PATCH /v1/trivia/{id}`: o servidor do cliente cria, lista o banco de
 *   perguntas (com os rascunhos e a resposta certa), aprova o rascunho e fecha (chave secreta). Com `community_id`, da
 *   Comunidade (módulo `communities`); sem ele, da Sala do Jogo (módulo `live_chat`), a trivia relâmpago do intervalo;
 * - `GET /v1/trivia/{id}` e `POST /v1/trivia/{id}/answers`: o torcedor lê e responde (`config.age: 'react'`: 13 a 17
 *   joga). Na Comunidade, só membro;
 * - `GET /v1/communities/{id}/trivia` (membro) e `GET /v1/chat/rooms/{jogo}/trivia` (torcedor).
 *
 * Pergunta, opções e explicação passam pela base de regras (#969). Os Pontos do acerto e a Conquista "Conhecedor"
 * vêm da Gamificação, que varre os acertos (`GameScorer.sweepTrivia`); sem ela, a trivia funciona igual.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  CommunityParams,
  CommunityTriviaAnswerBody,
  CommunityTriviaCreateBody,
  CommunityTriviaPatchBody,
  PollsQuery,
  RoomPollsParams,
  TriviaParams,
  TriviaStaffQuery,
  type CommunityTrivia,
  type CommunityTriviaAnswerResult,
  type CommunityTriviaList,
  type CommunityTriviaResponse,
} from '@galaxie/contracts';
import {
  activeSanctions,
  answerTrivia,
  closeTrivia,
  CommunityTriviaError,
  createTrivia,
  event,
  listTrivia,
  memberStanding,
  publishTrivia,
  readCommunity,
  readTrivia,
  type Database,
  type TriviaRow,
} from '@galaxie/db';
import { screen } from '@galaxie/engage';
import { eq } from 'drizzle-orm';
import { requireModule, type TenantContext } from '../auth/authenticator.js';
import { tenantHasLiveChat } from '../chat/rooms.js';
import { ProblemError, problems } from '../errors.js';
import { parseInput } from '../util.js';
import { CommunityGate } from './community-routes.js';
import { ModerationLists } from './moderation.js';

export interface CommunityTriviaRoutesDeps {
  db: Database | undefined;
  now?: (() => Date) | undefined;
}

/** Servidor do cliente: chave do tenant (a rota confere que é a secreta). */
const SECRET = { authenticated: true } as const;
const FAN_READ = { fan: true, age: 'read' } as const;
const FAN_ANSWER = { fan: true, age: 'react', fanBucket: { name: 'trivia', perMinute: 60 } } as const;

const refuse = (refusal: string, detail: string) =>
  new ProblemError(409, 'CONFLICT', 'Resposta recusada', detail, {
    errors: [{ path: 'refusal', message: refusal }],
  });

export function triviaView(q: TriviaRow): CommunityTrivia {
  return {
    id: q.id,
    scope: q.scope,
    community_id: q.communityId,
    fixture_id: q.eventId,
    question: q.question,
    options: q.options,
    source: q.source,
    status: q.status,
    open: q.open,
    closes_at: q.closesAt?.toISOString() ?? null,
    total_answers: q.totalAnswers,
    correct_answers: q.correctAnswers,
    my_option_index: q.myOptionIndex,
    correct_index: q.correctIndex,
    explanation: q.explanation,
    created_at: q.createdAt.toISOString(),
  };
}

/** Chave secreta (servidor do cliente). */
function secretTenant(request: FastifyRequest): TenantContext {
  const t = request.tenant!;
  if (t.keyKind !== 'secret' || !t.keyPrefix)
    throw problems.invalidKey('Use a chave secreta no header x-galaxie-key, no seu servidor.');
  return t;
}

export async function communityTriviaRoutes(
  app: FastifyInstance,
  deps: CommunityTriviaRoutesDeps,
): Promise<void> {
  const gate = new CommunityGate(deps.db);
  const db = () => gate.db();
  const now = () => deps.now?.() ?? new Date();
  const moderation = deps.db ? new ModerationLists(deps.db) : null;

  /** Texto da equipe: a base de regras recusa o que barraria ou esconderia (sem fila: a equipe reescreve). */
  async function cleanText(tenantId: string, path: string, raw: string): Promise<string> {
    const text = raw.trim();
    const lists = await moderation!.forTenant(tenantId);
    const refused = ['pt-BR', 'es', 'en'].some(
      (locale) => screen(text, { kind: 'poll_option', locale }, lists).action !== 'allow',
    );
    if (refused || !text)
      throw problems.invalidParams([{ path, message: 'texto recusado pelas regras da plataforma' }]);
    return text;
  }

  /** O lugar da pergunta está liberado para o cliente: a Comunidade ativa ou o Chat ao vivo no plano. */
  async function staffPlace(tenant: TenantContext, communityId: string | null) {
    if (communityId) {
      await gate.requireModule(tenant.tenantId);
      const c = await readCommunity(db(), tenant.tenantId, communityId);
      if (!c || c.state !== 'active') throw problems.notFound('Comunidade');
    } else requireModule(tenant, 'live_chat');
  }

  /** Pergunta que o torcedor pode ler e responder: no ar; na Comunidade, membro ativo; na Sala, cliente com o Chat. */
  async function fanTrivia(fan: { tenantId: string; profileId: string; locale: string }, questionId: string) {
    const q = await readTrivia(db(), {
      tenantId: fan.tenantId,
      questionId,
      viewerProfileId: fan.profileId,
      now: now(),
    });
    if (!q || !q.aired) throw problems.notFound('Pergunta');
    if (q.scope === 'community') {
      await gate.requireModule(fan.tenantId);
      await gate.activeCommunity(fan.tenantId, q.communityId!, fan.locale);
      const standing = await memberStanding(db(), fan.tenantId, q.communityId!, fan.profileId);
      if (!standing.member) throw refuse('not_member', 'Entre na Comunidade para jogar a trivia.');
    } else if (!(await tenantHasLiveChat(db(), fan.tenantId))) throw problems.moduleNotInPlan('live_chat');
    return q;
  }

  app.post('/v1/trivia', { config: SECRET }, async (request, reply) => {
    const tenant = secretTenant(request);
    const body = parseInput(CommunityTriviaCreateBody, request.body);
    const database = db();
    await staffPlace(tenant, body.community_id ?? null);
    if (!body.community_id && !body.fixture_id)
      throw problems.invalidParams([
        { path: 'fixture_id', message: 'obrigatório na trivia da Sala do Jogo' },
      ]);
    if (body.correct_index >= body.options.length)
      throw problems.invalidParams([{ path: 'correct_index', message: 'precisa apontar uma das opções' }]);
    const closesAt = body.closes_at ? new Date(body.closes_at) : null;
    if (closesAt && closesAt.getTime() <= now().getTime())
      throw problems.invalidParams([{ path: 'closes_at', message: 'precisa ser no futuro' }]);
    let ev: { id: string; endsAtExpected: Date } | null = null;
    if (body.fixture_id) {
      const [row] = await database
        .select({ id: event.id, endsAtExpected: event.endsAtExpected })
        .from(event)
        .where(eq(event.id, body.fixture_id))
        .limit(1);
      if (!row) throw problems.notFound('Jogo');
      ev = row;
    }
    const question = await cleanText(tenant.tenantId, 'question', body.question);
    const options: string[] = [];
    for (const [i, o] of body.options.entries())
      options.push(await cleanText(tenant.tenantId, `options.${i}`, o));
    if (new Set(options.map((o) => o.toLocaleLowerCase())).size !== options.length)
      throw problems.invalidParams([{ path: 'options', message: 'opções repetidas' }]);
    const explanation = body.explanation
      ? await cleanText(tenant.tenantId, 'explanation', body.explanation)
      : null;
    const created = await createTrivia(database, {
      tenantId: tenant.tenantId,
      scope: body.community_id ? 'community' : 'room',
      communityId: body.community_id ?? null,
      eventId: ev?.id ?? null,
      question,
      options,
      correctIndex: body.correct_index,
      explanation,
      source: 'staff',
      draft: body.draft,
      // relâmpago da Sala sem prazo fecha 1 h depois do fim previsto do jogo (a sala também fecha)
      closesAt:
        closesAt ?? (!body.community_id && ev ? new Date(ev.endsAtExpected.getTime() + 3_600_000) : null),
      createdBy: `tenant:${tenant.keyPrefix}`,
      now: now(),
    });
    const q = await readTrivia(database, {
      tenantId: tenant.tenantId,
      questionId: created.id,
      viewerProfileId: null,
      now: now(),
      reveal: true,
    });
    const out: CommunityTriviaResponse = { data: triviaView(q!) };
    return reply.code(201).send(out);
  });

  app.get('/v1/trivia', { config: SECRET }, async (request, reply): Promise<CommunityTriviaList> => {
    const tenant = secretTenant(request);
    const q = parseInput(TriviaStaffQuery, request.query);
    if (!q.community_id === !q.fixture_id)
      throw problems.invalidParams([{ path: 'community_id', message: 'informe community_id ou fixture_id' }]);
    await staffPlace(tenant, q.community_id ?? null);
    const rows = await listTrivia(db(), {
      tenantId: tenant.tenantId,
      where: q.community_id ? { communityId: q.community_id } : { roomEventId: q.fixture_id! },
      viewerProfileId: null,
      includeDrafts: true,
      before: q.before ?? null,
      limit: q.limit,
      now: now(),
    });
    reply.header('cache-control', 'no-store');
    return { data: rows.map(triviaView), next: rows.length === q.limit ? rows[rows.length - 1]!.id : null };
  });

  app.patch(
    '/v1/trivia/:questionId',
    { config: SECRET },
    async (request): Promise<CommunityTriviaResponse> => {
      const tenant = secretTenant(request);
      const { questionId } = parseInput(TriviaParams, request.params);
      const body = parseInput(CommunityTriviaPatchBody, request.body);
      const read = () =>
        readTrivia(db(), {
          tenantId: tenant.tenantId,
          questionId,
          viewerProfileId: null,
          now: now(),
          reveal: true,
        });
      const before = await read();
      if (!before) throw problems.notFound('Pergunta');
      const input = {
        tenantId: tenant.tenantId,
        questionId,
        actor: `tenant:${tenant.keyPrefix}`,
        now: now(),
      };
      const changed = 'published' in body ? await publishTrivia(db(), input) : await closeTrivia(db(), input);
      if (!changed)
        throw new ProblemError(
          409,
          'CONFLICT',
          'Pergunta já mudou',
          'published' in body ? 'Só o rascunho pode ir ao ar.' : 'A pergunta já está fechada.',
        );
      return { data: triviaView((await read())!) };
    },
  );

  app.get(
    '/v1/trivia/:questionId',
    { config: FAN_READ },
    async (request, reply): Promise<CommunityTriviaResponse> => {
      const fan = request.fan!;
      const { questionId } = parseInput(TriviaParams, request.params);
      const q = await fanTrivia(fan, questionId);
      reply.header('x-robots-tag', 'noindex, nofollow');
      return { data: triviaView(q) };
    },
  );

  app.post('/v1/trivia/:questionId/answers', { config: FAN_ANSWER }, async (request, reply) => {
    const fan = request.fan!;
    const { questionId } = parseInput(TriviaParams, request.params);
    const { option_index } = parseInput(CommunityTriviaAnswerBody, request.body);
    await fanTrivia(fan, questionId);
    // suspensão e banimento no cliente barram também a resposta (como o voto); o silêncio só barra texto
    const sanctions = await activeSanctions(db(), {
      tenantId: fan.tenantId,
      profileId: fan.profileId,
      accountId: fan.accountId,
      now: now(),
    });
    if (sanctions.some((x) => x.scope === 'tenant' && (x.level === 'ban' || x.level === 'suspension')))
      throw refuse('sanctioned', 'Você não pode participar agora. Veja suas punições no seu Perfil.');
    let result: Awaited<ReturnType<typeof answerTrivia>>;
    try {
      result = await answerTrivia(db(), {
        tenantId: fan.tenantId,
        questionId,
        profileId: fan.profileId,
        optionIndex: option_index,
        now: now(),
      });
    } catch (err) {
      if (err instanceof CommunityTriviaError) {
        if (err.code === 'closed') throw refuse('closed', 'Esta pergunta já fechou.');
        if (err.code === 'duplicate') throw refuse('already_answered', 'Você já respondeu esta pergunta.');
        if (err.code === 'bad_option') throw refuse('bad_option', 'Essa opção não é desta pergunta.');
        if (err.code === 'not_found') throw problems.notFound('Pergunta');
      }
      throw err;
    }
    const after = await readTrivia(db(), {
      tenantId: fan.tenantId,
      questionId,
      viewerProfileId: fan.profileId,
      now: now(),
    });
    const out: CommunityTriviaAnswerResult = {
      data: {
        correct: result.correct,
        correct_index: result.correctIndex,
        explanation: result.explanation,
        question: triviaView(after!),
      },
    };
    return reply.code(201).send(out);
  });

  app.get(
    '/v1/communities/:communityId/trivia',
    { config: FAN_READ },
    async (request, reply): Promise<CommunityTriviaList> => {
      const fan = request.fan!;
      const { communityId } = parseInput(CommunityParams, request.params);
      const q = parseInput(PollsQuery, request.query);
      await gate.requireModule(fan.tenantId);
      await gate.activeCommunity(fan.tenantId, communityId, fan.locale);
      const standing = await memberStanding(db(), fan.tenantId, communityId, fan.profileId);
      if (!standing.member) throw refuse('not_member', 'Entre na Comunidade para jogar a trivia.');
      const rows = await listTrivia(db(), {
        tenantId: fan.tenantId,
        where: { communityId },
        viewerProfileId: fan.profileId,
        before: q.before ?? null,
        limit: q.limit,
        now: now(),
      });
      reply.header('x-robots-tag', 'noindex, nofollow');
      return { data: rows.map(triviaView), next: rows.length === q.limit ? rows[rows.length - 1]!.id : null };
    },
  );

  app.get(
    '/v1/chat/rooms/:fixtureId/trivia',
    { config: FAN_READ },
    async (request, reply): Promise<CommunityTriviaList> => {
      const fan = request.fan!;
      const { fixtureId } = parseInput(RoomPollsParams, request.params);
      const q = parseInput(PollsQuery, request.query);
      if (!(await tenantHasLiveChat(db(), fan.tenantId))) throw problems.moduleNotInPlan('live_chat');
      const rows = await listTrivia(db(), {
        tenantId: fan.tenantId,
        where: { roomEventId: fixtureId },
        viewerProfileId: fan.profileId,
        before: q.before ?? null,
        limit: q.limit,
        now: now(),
      });
      reply.header('cache-control', 'no-store').header('x-robots-tag', 'noindex, nofollow');
      return { data: rows.map(triviaView), next: rows.length === q.limit ? rows[rows.length - 1]!.id : null };
    },
  );
}
