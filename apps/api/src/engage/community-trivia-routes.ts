/**
 * Trivia (#960), o quiz único da plataforma, na Comunidade e na Sala do Jogo:
 *
 * - `POST /v1/trivia`, `GET /v1/trivia` e `PATCH /v1/trivia/{id}`: o servidor do cliente cria, lista o banco de
 *   perguntas (com os rascunhos e a resposta certa), aprova o rascunho e fecha (chave secreta). Com `community_id`, da
 *   Comunidade (módulo `communities`); sem ele, da Sala do Jogo (módulo `live_chat`), a trivia relâmpago do intervalo;
 * - `GET /v1/trivia/{id}` e `POST /v1/trivia/{id}/answers`: o torcedor lê e responde (`config.age: 'react'`: 13 a 17
 *   joga). Na Comunidade, só membro;
 * - `GET /v1/communities/{id}/trivia` (membro) e `GET /v1/chat/rooms/{jogo}/trivia` (torcedor);
 * - `POST /v1/communities/{id}/trivia/suggestions`: a Cosmos sugere perguntas sobre a Âncora (#956), gravadas como
 *   rascunho para a equipe aprovar, com o gasto na cota da Comunidade (`community:<id>`).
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
  CommunityTriviaSuggestBody,
  PollsQuery,
  RoomPollsParams,
  TriviaParams,
  TriviaStaffQuery,
  type CommunityTrivia,
  type CommunityTriviaAnswerResult,
  type CommunityTriviaList,
  type CommunityTriviaResponse,
  type CommunityTriviaSuggestResult,
} from '@galaxie/contracts';
import {
  DEFAULT_BRAND_VOICE,
  parseModelJson,
  readBrandVoice,
  readCosmosSettings,
  runCosmosTask,
  type TaskDeps,
} from '@galaxie/cosmos';
import { textLanguage } from '@galaxie/cosmos/text-check';
import {
  activeSanctions,
  answerTrivia,
  closeTrivia,
  communityTriviaFacts,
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
import {
  parseSuggestions,
  suggestPrompt,
  TRIVIA_SUGGEST_FUNCTION,
  triviaSuggestMaxOutputTokens,
  type TriviaSuggestion,
} from './trivia-suggest.js';

export interface CommunityTriviaRoutesDeps {
  db: Database | undefined;
  now?: (() => Date) | undefined;
  /** Chamada da Cosmos nas sugestões (testes trocam o cliente do modelo); sem ela, o provedor da função. */
  cosmosTask?: Omit<TaskDeps, 'settings'> | undefined;
}

/** Servidor do cliente: chave do tenant (a rota confere que é a secreta). */
const SECRET = { authenticated: true } as const;
const FAN_READ = { fan: true, age: 'read' } as const;
const FAN_ANSWER = { fan: true, age: 'react', fanBucket: { name: 'trivia', perMinute: 60 } } as const;

const refuse = (refusal: string, detail: string) =>
  new ProblemError(409, 'CONFLICT', 'Answer refused', detail, {
    errors: [{ path: 'refusal', message: refusal }],
  });

/** Campos que toda Âncora tem (nome, tipo, esporte): sozinhos não dão pergunta que se confira. */
const ANCHOR_BASICS = new Set(['type', 'name', 'sport', 'kind', 'competitionType']);

const suggestRefusal = (refusal: string, detail: string) =>
  new ProblemError(409, 'CONFLICT', 'No suggestion', detail, {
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
    throw problems.invalidKey('Use the secret key in the x-galaxie-key header, on your server.');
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
      throw problems.invalidParams([{ path, message: 'text refused by the platform rules' }]);
    return text;
  }

  /** O lugar da pergunta está liberado para o cliente: a Comunidade ativa ou o Chat ao vivo no plano. */
  async function staffPlace(tenant: TenantContext, communityId: string | null) {
    if (communityId) {
      await gate.requireModule(tenant.tenantId);
      const c = await readCommunity(db(), tenant.tenantId, communityId);
      if (!c || c.state !== 'active') throw problems.notFound('Community');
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
    if (!q || !q.aired) throw problems.notFound('Question');
    if (q.scope === 'community') {
      await gate.requireModule(fan.tenantId);
      await gate.activeCommunity(fan.tenantId, q.communityId!, fan.locale);
      const standing = await memberStanding(db(), fan.tenantId, q.communityId!, fan.profileId);
      if (!standing.member) throw refuse('not_member', 'Join the Community to play the trivia.');
    } else if (!(await tenantHasLiveChat(db(), fan.tenantId))) throw problems.moduleNotInPlan('live_chat');
    return q;
  }

  app.post('/v1/trivia', { config: SECRET }, async (request, reply) => {
    const tenant = secretTenant(request);
    const body = parseInput(CommunityTriviaCreateBody, request.body);
    const database = db();
    await staffPlace(tenant, body.community_id ?? null);
    if (!body.community_id && !body.fixture_id)
      throw problems.invalidParams([{ path: 'fixture_id', message: 'required for the Match Room trivia' }]);
    if (body.correct_index >= body.options.length)
      throw problems.invalidParams([{ path: 'correct_index', message: 'must point to one of the options' }]);
    const closesAt = body.closes_at ? new Date(body.closes_at) : null;
    if (closesAt && closesAt.getTime() <= now().getTime())
      throw problems.invalidParams([{ path: 'closes_at', message: 'must be in the future' }]);
    let ev: { id: string; endsAtExpected: Date } | null = null;
    if (body.fixture_id) {
      const [row] = await database
        .select({ id: event.id, endsAtExpected: event.endsAtExpected })
        .from(event)
        .where(eq(event.id, body.fixture_id))
        .limit(1);
      if (!row) throw problems.notFound('Fixture');
      ev = row;
    }
    const question = await cleanText(tenant.tenantId, 'question', body.question);
    const options: string[] = [];
    for (const [i, o] of body.options.entries())
      options.push(await cleanText(tenant.tenantId, `options.${i}`, o));
    if (new Set(options.map((o) => o.toLocaleLowerCase())).size !== options.length)
      throw problems.invalidParams([{ path: 'options', message: 'repeated options' }]);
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

  app.post('/v1/communities/:communityId/trivia/suggestions', { config: SECRET }, async (request, reply) => {
    const tenant = secretTenant(request);
    const { communityId } = parseInput(CommunityParams, request.params);
    const body = parseInput(CommunityTriviaSuggestBody, request.body ?? {});
    const database = db();
    await gate.requireModule(tenant.tenantId);
    const community = await readCommunity(database, tenant.tenantId, communityId);
    if (!community || community.state !== 'active') throw problems.notFound('Community');
    const locale = body.locale ?? tenant.defaultLocale ?? 'pt-BR';
    const lang = textLanguage(locale);
    const facts = await communityTriviaFacts(database, {
      anchorType: community.anchorType,
      anchorId: community.anchorId,
      locale,
      now: now(),
    });
    // só o nome (do esporte, por exemplo) não dá pergunta que se confira
    const anchorDetails = facts !== null && Object.keys(facts.anchor).some((k) => !ANCHOR_BASICS.has(k));
    if (!facts || (!facts.games.length && !anchorDetails))
      throw suggestRefusal('no_facts', 'There is not enough data about this Community yet.');
    const stored = await readBrandVoice(database, tenant.tenantId);
    const voice = stored
      ? { tone: stored.tone, avoid: stored.avoid, length: stored.length }
      : DEFAULT_BRAND_VOICE;
    const prompt = suggestPrompt({ facts, count: body.count, voice, language: lang });
    // cada pergunta passa também pela base de regras do cliente (como a da equipe); a recusada sai do lote
    const lists = await moderation!.forTenant(tenant.tenantId);
    const allowed = (text: string) =>
      ['pt-BR', 'es', 'en'].every(
        (l) => screen(text, { kind: 'poll_option', locale: l }, lists).action === 'allow',
      );
    let rejected = 0;
    const settings = await readCosmosSettings(database);
    const r = await runCosmosTask<TriviaSuggestion[]>(
      database,
      {
        tenantId: tenant.tenantId,
        userId: `tenant:${tenant.keyPrefix}`,
        functionName: TRIVIA_SUGGEST_FUNCTION,
        scope: `community:${community.id}`,
        system: prompt.system,
        message: prompt.message,
        maxOutputTokens: triviaSuggestMaxOutputTokens(body.count),
        metadata: { communityId: community.id, anchorType: community.anchorType, count: body.count, lang },
        evaluate: async (text) => {
          const parsed = parseSuggestions(parseModelJson(text), {
            facts,
            count: body.count,
            avoid: voice.avoid,
            lang,
          });
          if (!parsed) return { usable: false, value: [] };
          const ok = parsed.questions.filter((q) =>
            [q.question, ...q.options, ...(q.explanation ? [q.explanation] : [])].every(allowed),
          );
          rejected = parsed.rejected.length + parsed.questions.length - ok.length;
          return { usable: ok.length > 0, value: ok };
        },
      },
      { ...deps.cosmosTask, settings },
    );
    if (!r.ok) {
      if (r.error === 'rate_limited') throw problems.rateLimited(60);
      if (r.error === 'insufficient')
        throw suggestRefusal('insufficient_credits', 'Not enough Cosmos credits for this Community.');
      if (r.error === 'unreadable')
        throw suggestRefusal(
          'no_suggestion',
          'The Cosmos found no question it could check. Nothing was charged.',
        );
      if (r.error === 'failed' || r.error === 'unavailable')
        throw problems.degraded('The Cosmos is unavailable right now. Nothing was charged.');
      throw suggestRefusal('cosmos_unavailable', 'The Cosmos is turned off or blocked for this account.');
    }
    // os rascunhos entram juntos (a cobrança já foi feita): ou todos, ou nenhum e o log para conciliar
    let created: string[];
    try {
      created = await database.transaction(async (raw) => {
        const tx = raw as unknown as Database;
        const ids: string[] = [];
        for (const q of r.value)
          ids.push(
            (
              await createTrivia(tx, {
                tenantId: tenant.tenantId,
                scope: 'community',
                communityId: community.id,
                eventId: null,
                question: q.question,
                options: q.options,
                correctIndex: q.correctIndex,
                explanation: q.explanation,
                source: 'cosmos',
                draft: true,
                closesAt: null,
                createdBy: 'cosmos',
                now: now(),
              })
            ).id,
          );
        return ids;
      });
    } catch (err) {
      request.log.error(
        { err, tenant: tenant.tenantId, community: community.id, credits: r.charged },
        'trivia: sugestões da Cosmos cobradas e não gravadas',
      );
      throw err;
    }
    const data = [];
    for (const id of created) {
      const q = await readTrivia(database, {
        tenantId: tenant.tenantId,
        questionId: id,
        viewerProfileId: null,
        now: now(),
        reveal: true,
      });
      if (q) data.push(triviaView(q));
    }
    const out: CommunityTriviaSuggestResult = { data, rejected, credits: r.charged };
    return reply.code(201).send(out);
  });

  app.get('/v1/trivia', { config: SECRET }, async (request, reply): Promise<CommunityTriviaList> => {
    const tenant = secretTenant(request);
    const q = parseInput(TriviaStaffQuery, request.query);
    if (!q.community_id === !q.fixture_id)
      throw problems.invalidParams([{ path: 'community_id', message: 'send community_id or fixture_id' }]);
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
      if (!before) throw problems.notFound('Question');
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
          'Question already changed',
          'published' in body ? 'Only a draft can be published.' : 'The question is already closed.',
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
      throw refuse('sanctioned', 'You cannot take part right now. See your sanctions in your Profile.');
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
        if (err.code === 'closed') throw refuse('closed', 'This question is closed.');
        if (err.code === 'duplicate') throw refuse('already_answered', 'You already answered this question.');
        if (err.code === 'bad_option') throw refuse('bad_option', 'This option is not from this question.');
        if (err.code === 'not_found') throw problems.notFound('Question');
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
      if (!standing.member) throw refuse('not_member', 'Join the Community to play the trivia.');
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
