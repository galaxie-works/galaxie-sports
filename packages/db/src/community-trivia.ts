/**
 * Trivia (#960): o banco de perguntas da Comunidade e da Sala do Jogo, dono único do quiz da plataforma. Uma resposta
 * por Perfil e pergunta, sem trocar. Acertar dá Pontos de participação e conta para a Conquista "Conhecedor" pela
 * Gamificação, que varre os acertos recentes (`triviaAnswerCandidates`); sem ela, a trivia funciona igual.
 *
 * A pergunta sugerida pela Cosmos nasce como rascunho e só vai ao ar quando a equipe aprova (`publishTrivia`). A
 * resposta certa nunca sai para quem ainda não respondeu uma pergunta aberta.
 *
 * As regras (quem responde, o texto) ficam nas rotas e em `@galaxie/engage`; aqui a leitura e a gravação, sempre
 * filtradas pelo tenant.
 */
import { and, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import {
  communityTriviaAnswer,
  communityTriviaQuestion,
  type CommunityTriviaScope,
  type CommunityTriviaSource,
  type CommunityTriviaStatus,
} from './schema/community.js';

export interface TriviaRow {
  id: string;
  scope: CommunityTriviaScope;
  communityId: string | null;
  eventId: string | null;
  question: string;
  options: string[];
  source: CommunityTriviaSource;
  status: CommunityTriviaStatus;
  createdBy: string;
  publishedAt: Date | null;
  closesAt: Date | null;
  closedAt: Date | null;
  createdAt: Date;
  /** Foi ao ar alguma vez (o rascunho descartado nunca vai): o torcedor só vê estas. */
  aired: boolean;
  /** No ar e aceitando respostas agora. */
  open: boolean;
  totalAnswers: number;
  correctAnswers: number;
  /** Opção que o torcedor escolheu (null se não respondeu ou sem torcedor). */
  myOptionIndex: number | null;
  /**
   * Opção certa e explicação: só para quem já respondeu, depois de fechada, ou na leitura da equipe (`reveal`). null
   * enquanto o torcedor ainda pode responder.
   */
  correctIndex: number | null;
  explanation: string | null;
}

export class CommunityTriviaError extends Error {
  constructor(readonly code: 'not_found' | 'closed' | 'bad_option' | 'duplicate' | 'not_draft') {
    super(code);
    this.name = 'CommunityTriviaError';
  }
}

type QuestionRow = typeof communityTriviaQuestion.$inferSelect;

const isOpen = (q: Pick<QuestionRow, 'status' | 'closedAt' | 'closesAt'>, now: Date) =>
  q.status === 'published' &&
  q.closedAt === null &&
  (q.closesAt === null || q.closesAt.getTime() > now.getTime());

/** Cria a pergunta. Da equipe, vai ao ar na hora; da Cosmos (ou com `draft`), fica esperando a aprovação. */
export async function createTrivia(
  db: Database,
  input: {
    tenantId: string;
    scope: CommunityTriviaScope;
    communityId: string | null;
    eventId: string | null;
    question: string;
    options: string[];
    correctIndex: number;
    explanation: string | null;
    source: CommunityTriviaSource;
    draft: boolean;
    closesAt: Date | null;
    createdBy: string;
    now: Date;
  },
): Promise<{ id: string; status: CommunityTriviaStatus }> {
  if (input.options.length < 2 || input.options.length > 4) throw new CommunityTriviaError('bad_option');
  if (
    !Number.isInteger(input.correctIndex) ||
    input.correctIndex < 0 ||
    input.correctIndex >= input.options.length
  )
    throw new CommunityTriviaError('bad_option');
  const draft = input.draft || input.source === 'cosmos';
  const [row] = await db
    .insert(communityTriviaQuestion)
    .values({
      tenantId: input.tenantId,
      scope: input.scope,
      communityId: input.scope === 'community' ? input.communityId : null,
      eventId: input.eventId,
      question: input.question,
      options: input.options,
      correctIndex: input.correctIndex,
      explanation: input.explanation,
      source: input.source,
      status: draft ? 'draft' : 'published',
      createdBy: input.createdBy,
      publishedBy: draft ? null : input.createdBy,
      publishedAt: draft ? null : input.now,
      closesAt: input.closesAt,
      createdAt: input.now,
    })
    .returning({ id: communityTriviaQuestion.id, status: communityTriviaQuestion.status });
  return row!;
}

/** Aprova o rascunho (a sugestão da Cosmos): vai ao ar agora. `false` se não é rascunho deste tenant. */
export async function publishTrivia(
  db: Database,
  input: { tenantId: string; questionId: string; actor: string; now: Date },
): Promise<boolean> {
  const rows = await db
    .update(communityTriviaQuestion)
    .set({ status: 'published', publishedAt: input.now, publishedBy: input.actor })
    .where(
      and(
        eq(communityTriviaQuestion.tenantId, input.tenantId),
        eq(communityTriviaQuestion.id, input.questionId),
        eq(communityTriviaQuestion.status, 'draft'),
      ),
    )
    .returning({ id: communityTriviaQuestion.id });
  return rows.length > 0;
}

/**
 * Fecha a pergunta (a resposta certa passa a sair para todos). Rascunho fechado é descartado: some da lista do
 * torcedor e nunca vai ao ar. `false` se já estava fechada.
 */
export async function closeTrivia(
  db: Database,
  input: { tenantId: string; questionId: string; actor: string; now: Date },
): Promise<boolean> {
  const rows = await db
    .update(communityTriviaQuestion)
    .set({
      status: 'closed',
      closedAt: input.now,
      closedBy: input.actor,
      // o rascunho descartado nunca foi ao ar, mas a regra "fora do rascunho tem data de publicação" vale
      publishedAt: sql`coalesce(${communityTriviaQuestion.publishedAt}, ${input.now.toISOString()}::timestamptz)`,
    })
    .where(
      and(
        eq(communityTriviaQuestion.tenantId, input.tenantId),
        eq(communityTriviaQuestion.id, input.questionId),
        isNull(communityTriviaQuestion.closedAt),
      ),
    )
    .returning({ id: communityTriviaQuestion.id });
  return rows.length > 0;
}

/** Perguntas com a contagem e a resposta do torcedor. `reveal` (equipe) mostra a certa sempre. */
async function hydrate(
  db: Database,
  tenantId: string,
  rows: QuestionRow[],
  viewerProfileId: string | null,
  now: Date,
  reveal: boolean,
): Promise<TriviaRow[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const counts = await db.execute<{ question_id: string; total: number; correct: number }>(sql`
    select a.question_id::text as question_id, count(*)::int as total, count(*) filter (where a.correct)::int as correct
      from community.trivia_answer a
      join fan.profile p on p.tenant_id = a.tenant_id and p.id = a.profile_id and p.deleted_at is null
     where a.tenant_id = ${tenantId} and a.question_id in (${sql.join(
       ids.map((id) => sql`${id}::uuid`),
       sql`, `,
     )})
     group by a.question_id`);
  const count = new Map(counts.map((c) => [c.question_id, c]));
  const mine = viewerProfileId
    ? await db
        .select({
          questionId: communityTriviaAnswer.questionId,
          optionIndex: communityTriviaAnswer.optionIndex,
        })
        .from(communityTriviaAnswer)
        .where(
          and(
            eq(communityTriviaAnswer.tenantId, tenantId),
            eq(communityTriviaAnswer.profileId, viewerProfileId),
            inArray(communityTriviaAnswer.questionId, ids),
          ),
        )
    : [];
  const myAnswer = new Map(mine.map((m) => [m.questionId, m.optionIndex]));
  return rows.map((q) => {
    const open = isOpen(q, now);
    const my = myAnswer.get(q.id) ?? null;
    const show = reveal || my !== null || (q.publishedBy !== null && !open);
    return {
      id: q.id,
      scope: q.scope,
      communityId: q.communityId,
      eventId: q.eventId,
      question: q.question,
      options: q.options,
      source: q.source,
      status: q.status,
      createdBy: q.createdBy,
      publishedAt: q.publishedAt,
      closesAt: q.closesAt,
      closedAt: q.closedAt,
      createdAt: q.createdAt,
      aired: q.publishedBy !== null,
      open,
      totalAnswers: count.get(q.id)?.total ?? 0,
      correctAnswers: count.get(q.id)?.correct ?? 0,
      myOptionIndex: my,
      correctIndex: show ? q.correctIndex : null,
      explanation: show ? q.explanation : null,
    };
  });
}

export async function readTrivia(
  db: Database,
  input: {
    tenantId: string;
    questionId: string;
    viewerProfileId: string | null;
    now: Date;
    reveal?: boolean;
  },
): Promise<TriviaRow | null> {
  const rows = await db
    .select()
    .from(communityTriviaQuestion)
    .where(
      and(
        eq(communityTriviaQuestion.tenantId, input.tenantId),
        eq(communityTriviaQuestion.id, input.questionId),
      ),
    )
    .limit(1);
  return (
    (await hydrate(db, input.tenantId, rows, input.viewerProfileId, input.now, input.reveal ?? false))[0] ??
    null
  );
}

/**
 * Perguntas de uma Comunidade ou da Sala do Jogo, da mais nova para a mais velha. O torcedor vê só as que foram ao ar
 * (`includeDrafts` é da equipe, com a resposta certa sempre).
 */
export async function listTrivia(
  db: Database,
  input: {
    tenantId: string;
    where: { communityId: string } | { roomEventId: string };
    viewerProfileId: string | null;
    includeDrafts?: boolean;
    before?: string | null;
    limit: number;
    now: Date;
  },
): Promise<TriviaRow[]> {
  const place =
    'communityId' in input.where
      ? and(
          eq(communityTriviaQuestion.scope, 'community'),
          eq(communityTriviaQuestion.communityId, input.where.communityId),
        )
      : and(
          eq(communityTriviaQuestion.scope, 'room'),
          eq(communityTriviaQuestion.eventId, input.where.roomEventId),
        );
  const staff = input.includeDrafts ?? false;
  const rows = await db
    .select()
    .from(communityTriviaQuestion)
    .where(
      and(
        eq(communityTriviaQuestion.tenantId, input.tenantId),
        place,
        // o torcedor não vê rascunho nem o rascunho descartado (fechado sem nunca ter ido ao ar)
        staff ? undefined : sql`${communityTriviaQuestion.publishedBy} is not null`,
        input.before ? lt(communityTriviaQuestion.id, input.before) : undefined,
      ),
    )
    .orderBy(desc(communityTriviaQuestion.id))
    .limit(Math.min(Math.max(input.limit, 1), 50));
  return hydrate(db, input.tenantId, rows, input.viewerProfileId, input.now, staff);
}

/**
 * Resposta do torcedor: uma por pergunta, sem trocar. A pergunta tem de estar no ar e aberta. Devolve se acertou, a
 * certa e a explicação.
 */
export async function answerTrivia(
  db: Database,
  input: { tenantId: string; questionId: string; profileId: string; optionIndex: number; now: Date },
): Promise<{ correct: boolean; correctIndex: number; explanation: string | null }> {
  return db.transaction(async (tx) => {
    const [q] = await tx
      .select()
      .from(communityTriviaQuestion)
      .where(
        and(
          eq(communityTriviaQuestion.tenantId, input.tenantId),
          eq(communityTriviaQuestion.id, input.questionId),
        ),
      )
      .for('share');
    if (!q || q.publishedBy === null) throw new CommunityTriviaError('not_found');
    if (!isOpen(q, input.now)) throw new CommunityTriviaError('closed');
    if (
      !Number.isInteger(input.optionIndex) ||
      input.optionIndex < 0 ||
      input.optionIndex >= q.options.length
    )
      throw new CommunityTriviaError('bad_option');
    const correct = input.optionIndex === q.correctIndex;
    const rows = await tx
      .insert(communityTriviaAnswer)
      .values({
        tenantId: input.tenantId,
        questionId: input.questionId,
        profileId: input.profileId,
        optionIndex: input.optionIndex,
        correct,
        createdAt: input.now,
      })
      .onConflictDoNothing()
      .returning({ id: communityTriviaAnswer.profileId });
    if (!rows.length) throw new CommunityTriviaError('duplicate');
    return { correct, correctIndex: q.correctIndex, explanation: q.explanation };
  });
}

export interface TriviaAnswerCandidate {
  tenantId: string;
  profileId: string;
  profileCountry: string;
  questionId: string;
  answeredAt: Date;
}

/**
 * Acertos recentes ainda sem Pontos (o sinal `participation/trivia` da Gamificação, #960 → Conquista "Conhecedor"):
 * só de cliente com a Gamificação ligada e de Perfil ativo de 13 anos ou mais. Já contado = linha em
 * `game.participation_daily` com `trivia:<pergunta>`.
 */
export async function triviaAnswerCandidates(
  db: Pick<Database, 'execute'>,
  window: {
    since: Date;
    limit?: number;
    /**
     * Os clientes com a Gamificação pelos direitos do acordo e pelo estado (a API decide, #2409). Sem a lista, vale a
     * coluna `api.tenant.modules`; lista vazia não devolve nada.
     */
    tenantIds?: readonly string[];
  },
): Promise<TriviaAnswerCandidate[]> {
  if (window.tenantIds && !window.tenantIds.length) return [];
  const allowed = window.tenantIds
    ? sql`a.tenant_id = any(array[${sql.join(
        window.tenantIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )}]::uuid[])`
    : sql`'gamification' = any(t.modules)`;
  const rows = await db.execute<{
    tenant_id: string;
    profile_id: string;
    country: string;
    question_id: string;
    created_at: string | Date;
  }>(sql`
    select a.tenant_id, a.profile_id, p.country, a.question_id, a.created_at
      from community.trivia_answer a
      join fan.profile p on p.tenant_id = a.tenant_id and p.id = a.profile_id
                        and p.deleted_at is null and p.age_band <> 'under13'
      join api.tenant t on t.id = a.tenant_id and ${allowed}
                       and t.state in ('trial', 'active', 'past_due')
     where a.correct and a.created_at >= ${window.since.toISOString()}::timestamptz
       and not exists (
         select 1 from game.participation_daily pd
          where pd.tenant_id = a.tenant_id and pd.profile_id = a.profile_id
            and pd.action = 'trivia' and pd.ref = 'trivia:' || a.question_id::text)
     order by a.created_at
     limit ${window.limit ?? 2000}`);
  return rows.map((r) => ({
    tenantId: r.tenant_id,
    profileId: r.profile_id,
    profileCountry: r.country,
    questionId: r.question_id,
    answeredAt: new Date(r.created_at),
  }));
}
