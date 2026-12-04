'use server';

/**
 * Enquete na Sala do Jogo pelo painel do cliente (#984): o moderador lança (de um modelo pronto do esporte ou escrita
 * por ele) e fecha a votação. É a enquete do motor das Comunidades (#947), a mesma que o servidor do cliente lança por
 * `POST /v1/polls`: o banco avisa a API no commit e a enquete chega ao stream da sala em até 2 s. Sem dinheiro, odds
 * nem prêmio: o voto só dá Pontos de participação quando o cliente tem a Gamificação.
 *
 * O tenant e o cargo saem da sessão; lançar e fechar pedem o cargo de anfitrião da sala (`chat.host`, #968), e cada
 * ação entra na auditoria da base (#953).
 */
import { closePoll, CommunityPollError, createPoll, listPolls, readPoll } from '@galaxie/db/community-polls';
import { recordModerationDecision, type ModerationActor } from '@galaxie/db/moderation-queue';
import {
  COSMOS_POLL_PREFIX,
  roomPollTemplates,
  screen,
  STAFF_SCREEN_LOCALES,
  type RoomPollTemplate,
} from '@galaxie/engage';

import { pool } from '@/lib/auth/db';
import { builderDb } from '@/lib/builder/store';
import { allowed } from '@/lib/client/permissions';
import { withStaffAudit } from '@/lib/client/staff';
import { readClientContext } from '@/lib/client/session';
import { compiledTenantLists } from '@/lib/engage/moderation-lists';
import { getDictionary } from '@/lib/i18n/dictionary';
import { getRequestLocale } from '@/lib/i18n/server';
import { clocksFor, NoPolicyError } from '@/lib/moderation/clocks';

import { hasLiveChat } from './access';
import { ROOM_HOST_RULE } from './panel-utils';
import { isRoomPollDuration, ROOM_POLL_MAX_OPTIONS, type RoomPollDuration } from './room-poll-utils';

export interface RoomPollOption {
  id: string;
  label: string;
  votes: number;
}

export interface RoomPollView {
  id: string;
  question: string;
  open: boolean;
  closesAt: string | null;
  totalVotes: number;
  createdAt: string;
  /** Lançada pela Cosmos anfitriã (#1828). */
  byCosmos: boolean;
  options: RoomPollOption[];
}

export interface RoomPollsData {
  polls: RoomPollView[];
  templates: RoomPollTemplate[];
}

export interface RoomPollResult {
  ok: boolean;
  error?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fixtureOf = (raw: string): string | null => (UUID.test(raw) ? raw.toLowerCase() : null);

async function session() {
  const [ctx, locale] = await Promise.all([readClientContext(), getRequestLocale()]);
  const T = getDictionary(locale).chatPolls.errors;
  if (!ctx?.tenant || !ctx.actor) return { error: T.forbidden } as const;
  const actor: ModerationActor =
    ctx.actor.kind === 'galaxie_staff'
      ? { id: `galaxie:${ctx.userId}`, kind: 'galaxie' }
      : { id: `user:${ctx.userId}`, kind: 'person' };
  return { ctx: { ...ctx, tenant: ctx.tenant }, actor, locale, T } as const;
}

/** Esporte, times e fim previsto do jogo (a enquete sem prazo fecha 1 h depois dele, como na API). */
async function fixtureFacts(fixtureId: string) {
  const { rows } = await pool.query<{
    sport: string;
    ends_at_expected: Date;
    home: string | null;
    away: string | null;
  }>(
    `select e.sport, e.ends_at_expected,
            (select coalesce(p.short_name, p.name) from core.event_participant ep join core.participant p on p.id = ep.participant_id
              where ep.event_id = e.id and ep.side = 'home' limit 1) as home,
            (select coalesce(p.short_name, p.name) from core.event_participant ep join core.participant p on p.id = ep.participant_id
              where ep.event_id = e.id and ep.side = 'away' limit 1) as away
       from core.event e where e.id = $1 limit 1`,
    [fixtureId],
  );
  return rows[0] ?? null;
}

const view = (p: Awaited<ReturnType<typeof listPolls>>[number], manOfMatch: string): RoomPollView => ({
  id: p.id,
  question: p.question ?? manOfMatch,
  open: p.open,
  closesAt: p.closesAt?.toISOString() ?? null,
  totalVotes: p.totalVotes,
  createdAt: p.createdAt.toISOString(),
  byCosmos: p.autoKind?.startsWith(COSMOS_POLL_PREFIX) ?? false,
  options: p.options.map((o) => ({
    id: o.id,
    label: o.label ?? o.personName ?? o.participantName ?? '?',
    votes: o.votes,
  })),
});

/**
 * Enquetes da sala (as mais novas) e, na abertura, os modelos do esporte do jogo; null sem o cargo ou o módulo. A
 * releitura do painel (a cada 5 s) pede sem os modelos, que não mudam.
 */
export async function roomPollsAction(
  rawFixtureId: string,
  withTemplates = true,
): Promise<RoomPollsData | null> {
  const s = await session();
  const fixtureId = fixtureOf(rawFixtureId);
  if ('error' in s || !fixtureId || !hasLiveChat(s.ctx)) return null;
  if (!allowed(s.ctx, 'moderation.queue.view', { room: fixtureId }).ok) return null;
  const [facts, rows] = await Promise.all([
    withTemplates ? fixtureFacts(fixtureId) : null,
    listPolls(builderDb(), {
      tenantId: s.ctx.tenant.id,
      where: { roomEventId: fixtureId },
      viewerProfileId: null,
      limit: 10,
      now: new Date(),
    }),
  ]);
  const T = getDictionary(s.locale).chatPolls;
  const templates = facts
    ? roomPollTemplates(facts.sport, s.locale, {
        home: facts.home ?? T.home,
        away: facts.away ?? T.away,
      })
    : [];
  return { polls: rows.map((r) => view(r, T.manOfMatch)), templates };
}

/** Texto da equipe: a base de regras (do cliente) recusa o que barraria ou esconderia, em qualquer idioma. */
function refused(text: string, lists: Awaited<ReturnType<typeof compiledTenantLists>>): boolean {
  return STAFF_SCREEN_LOCALES.some(
    (locale) => screen(text, { kind: 'poll_option', locale }, lists).action !== 'allow',
  );
}

/** Lança a enquete na sala. Pergunta de 1 a 200 caracteres, de 2 a 6 opções sem repetir. */
export const launchRoomPollAction = withStaffAudit(
  'chat.poll.launch',
  async function launchRoomPollAction(input: {
    fixtureId: string;
    question: string;
    options: string[];
    duration: RoomPollDuration;
  }): Promise<RoomPollResult> {
    const s = await session();
    if ('error' in s) return { ok: false, error: s.error };
    const { ctx, actor, T } = s;
    const fixtureId = fixtureOf(input.fixtureId);
    if (!fixtureId) return { ok: false, error: T.invalid };
    if (!hasLiveChat(ctx) || !allowed(ctx, ROOM_HOST_RULE, { room: fixtureId }).ok)
      return { ok: false, error: T.role };
    // a ação do servidor recebe o que o navegador mandar: confere o formato antes de usar
    if (typeof input.question !== 'string' || !Array.isArray(input.options))
      return { ok: false, error: T.invalid };
    const question = input.question.trim();
    const options = input.options.map((o) => (typeof o === 'string' ? o.trim() : '')).filter(Boolean);
    if (
      !question ||
      question.length > 200 ||
      options.length < 2 ||
      options.length > ROOM_POLL_MAX_OPTIONS ||
      options.some((o) => o.length > 80) ||
      new Set(options.map((o) => o.toLowerCase())).size !== options.length ||
      !isRoomPollDuration(input.duration)
    )
      return { ok: false, error: T.invalid };
    const lists = await compiledTenantLists(ctx.tenant.id);
    if ([question, ...options].some((t) => refused(t, lists))) return { ok: false, error: T.refused };
    const facts = await fixtureFacts(fixtureId);
    if (!facts) return { ok: false, error: T.notFound };
    let clocks;
    try {
      clocks = await clocksFor(ctx.tenant.id, null);
    } catch (err) {
      if (err instanceof NoPolicyError) return { ok: false, error: T.noPolicy };
      throw err;
    }
    const now = Date.now();
    const closesAt =
      input.duration === 'game'
        ? new Date(new Date(facts.ends_at_expected).getTime() + 3_600_000)
        : new Date(now + input.duration * 60_000);
    if (closesAt.getTime() <= now) return { ok: false, error: T.ended };
    const by = actor.kind === 'galaxie' ? actor.id : `tenant:${actor.id}`;
    const db = builderDb();
    try {
      // a enquete e a auditoria entram juntas (o aviso ao stream sai no commit)
      await db.transaction(async (tx) => {
        const res = await createPoll(tx as unknown as typeof db, {
          tenantId: ctx.tenant.id,
          scope: 'room',
          communityId: null,
          eventId: fixtureId,
          kind: 'free',
          question,
          closesAt,
          createdBy: by,
          options: options.map((label) => ({ label, personId: null, participantId: null })),
        });
        await recordModerationDecision(tx as unknown as typeof db, {
          tenantId: ctx.tenant.id,
          actor,
          action: 'chat.poll.launch',
          clocks,
          reason: 'chat.poll.launch',
          rules: { room: fixtureId, poll: res.id },
        });
      });
    } catch (err) {
      if (err instanceof CommunityPollError) return { ok: false, error: T.invalid };
      throw err;
    }
    return { ok: true };
  },
);

/** Fecha a votação da enquete da sala (o resultado continua à vista). */
export const closeRoomPollAction = withStaffAudit(
  'chat.poll.close',
  async function closeRoomPollAction(input: { fixtureId: string; pollId: string }): Promise<RoomPollResult> {
    const s = await session();
    if ('error' in s) return { ok: false, error: s.error };
    const { ctx, actor, T } = s;
    const fixtureId = fixtureOf(input.fixtureId);
    if (!fixtureId || typeof input.pollId !== 'string' || !UUID.test(input.pollId))
      return { ok: false, error: T.invalid };
    if (!hasLiveChat(ctx) || !allowed(ctx, ROOM_HOST_RULE, { room: fixtureId }).ok)
      return { ok: false, error: T.role };
    const db = builderDb();
    const poll = await readPoll(db, ctx.tenant.id, input.pollId, null, new Date());
    // só a enquete desta sala: o cargo é por sala
    if (!poll || poll.scope !== 'room' || poll.eventId !== fixtureId) return { ok: false, error: T.notFound };
    let clocks;
    try {
      clocks = await clocksFor(ctx.tenant.id, null);
    } catch (err) {
      if (err instanceof NoPolicyError) return { ok: false, error: T.noPolicy };
      throw err;
    }
    const by = actor.kind === 'galaxie' ? actor.id : `tenant:${actor.id}`;
    const closed = await closePoll(db, {
      tenantId: ctx.tenant.id,
      pollId: poll.id,
      actor: by,
      now: new Date(),
    });
    if (closed)
      await recordModerationDecision(db, {
        tenantId: ctx.tenant.id,
        actor,
        action: 'chat.poll.close',
        clocks,
        reason: 'chat.poll.close',
        rules: { room: fixtureId, poll: poll.id },
      });
    return { ok: true };
  },
);
