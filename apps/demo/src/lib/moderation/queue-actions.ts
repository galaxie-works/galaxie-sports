'use server';

/**
 * Decisões da equipe na fila de revisão (#999): publicar, remover, desfazer a decisão automática, silenciar,
 * suspender e banir. O tenant e o cargo saem da sessão, nunca do navegador; cada decisão confere o cargo (#1019) na
 * sala ou comunidade do caso, e tudo entra na auditoria da base com os relógios da ficha do país (D5).
 */
import { withStaffAudit } from '@/lib/client/staff';
import {
  applySanction,
  auditFanEvent,
  automaticSanctionsOf,
  closeCase,
  freezeAgeByDecision,
  requestAgeProof,
  flagChildSafety,
  readCase,
  reportToAuthorities,
  undoDecision,
  type ModerationActor,
} from '@galaxie/db/moderation-queue';
import {
  SANCTION_LEVELS,
  SANCTION_SCOPE,
  STRICT_LEGAL_RULES,
  checkSanction,
  legalHoldUntil,
  sanctionAction,
  type SanctionLevel,
} from '@galaxie/engage';

import { builderDb } from '@/lib/builder/store';
import { allowed, canSomewhere, placeOf } from '@/lib/client/permissions';
import { readClientContext } from '@/lib/client/session';
import { getDictionary } from '@/lib/i18n/dictionary';
import { getRequestLocale } from '@/lib/i18n/server';

import { clocksFor, NoPolicyError, policyFor } from './clocks';
import { loadDecisions, type DecisionItem } from './queue-data';
import {
  MUTE_HOURS,
  SUSPEND_DAYS,
  decisionAction,
  isQueueDecision,
  pickHistoryFilters,
  type QueueDecision,
} from './queue-utils';

export interface QueueActionResult {
  ok: boolean;
  error?: string;
}

class NotAdultError extends Error {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOTE_MAX = 500;
const isSanctionLevel = (v: string): v is SanctionLevel => (SANCTION_LEVELS as readonly string[]).includes(v);

async function session() {
  const [ctx, locale] = await Promise.all([readClientContext(), getRequestLocale()]);
  const T = getDictionary(locale).moderation.queue.errors;
  if (!ctx?.tenant || !ctx.actor) return { error: T.forbidden } as const;
  const actor: ModerationActor =
    ctx.actor.kind === 'galaxie_staff'
      ? { id: `galaxie:${ctx.userId}`, kind: 'galaxie' }
      : { id: `user:${ctx.userId}`, kind: 'person' };
  return { ctx: { ...ctx, tenant: ctx.tenant }, actor, T } as const;
}

export const decideCase = withStaffAudit(
  'moderation.case.decide',
  async function decideCase(input: {
    caseId: string;
    decision: QueueDecision;
    /** Silenciar (horas) e suspender (dias). */
    duration?: number;
    note?: string;
  }): Promise<QueueActionResult> {
    const s = await session();
    if ('error' in s) return { ok: false, error: s.error };
    const { ctx, actor, T } = s;
    if (!UUID.test(input.caseId) || !isQueueDecision(input.decision)) return { ok: false, error: T.invalid };
    const note = typeof input.note === 'string' ? input.note.trim().slice(0, NOTE_MAX) || null : null;
    const db = builderDb();
    const c = await readCase(db, ctx.tenant.id, input.caseId);
    if (!c) return { ok: false, error: T.notFound };

    const hours =
      input.decision === 'mute'
        ? (MUTE_HOURS as readonly number[]).includes(input.duration ?? -1)
          ? input.duration!
          : null
        : input.decision === 'suspend'
          ? (SUSPEND_DAYS as readonly number[]).includes(input.duration ?? -1)
            ? input.duration! * 24
            : null
          : 0;
    if (hours === null) return { ok: false, error: T.invalid };

    // o cargo vale no lugar do caso (escopo do moderador) e, no silêncio, com o teto de duração do cargo
    const gate = allowed(ctx, decisionAction(input.decision), {
      ...placeOf(c),
      ...(input.decision === 'mute' ? { durationSec: hours * 3600 } : {}),
    });
    if (!gate.ok) return { ok: false, error: T.role };

    const now = new Date();
    let clocks;
    try {
      clocks = await clocksFor(ctx.tenant.id, c.targetProfileId, now);
    } catch (err) {
      if (err instanceof NoPolicyError) return { ok: false, error: T.noPolicy };
      console.error('[moderation] relógios do caso falharam', err);
      return { ok: false, error: T.generic };
    }

    // abuso infantil: a denúncia às autoridades é obrigatória antes de fechar ou desfazer (#1289)
    if (c.childSafety && !c.authorityReportedAt) return { ok: false, error: T.reportFirst };
    try {
      if (input.decision === 'undo') {
        // desfazer revoga as punições da Cosmos: quem desfaz precisa poder aplicar cada uma (cargo, lugar e duração)
        for (const s of await automaticSanctionsOf(db, ctx.tenant.id, c.id, now)) {
          const level = isSanctionLevel(s.level) ? s.level : 'ban';
          const left = s.endsAt ? Math.ceil((s.endsAt.getTime() - now.getTime()) / 1000) : undefined;
          const ok = allowed(ctx, sanctionAction(level, s.hidden), {
            ...placeOf(c),
            ...(left !== undefined ? { durationSec: left } : {}),
          }).ok;
          if (!ok) return { ok: false, error: T.role };
        }
        const r = await undoDecision(db, { tenantId: ctx.tenant.id, caseId: c.id, actor, note, clocks, now });
        return r.ok
          ? { ok: true }
          : {
              ok: false,
              error:
                r.reason === 'not_found'
                  ? T.notFound
                  : r.reason === 'legal_hold'
                    ? T.legalHold
                    : T.notAutomatic,
            };
      }
      if (c.status !== 'open') return { ok: false, error: T.closed };
      if (c.source === 'appeal') return { ok: false, error: T.appeal };
      if (input.decision === 'approve') {
        const done = await closeCase(db, {
          tenantId: ctx.tenant.id,
          caseId: c.id,
          status: 'dismissed',
          actor,
          reason: 'queue.approve',
          note,
          clocks,
          now,
        });
        return done ? { ok: true } : { ok: false, error: T.closed };
      }
      if (input.decision === 'age_proof' || input.decision === 'age_freeze') {
        // denúncia de idade (#1376): só a pessoa da equipe decide; nada mudou na conta até aqui
        if (!c.targetProfileId || !c.reasons.includes('underage')) return { ok: false, error: T.invalid };
        const profileId = c.targetProfileId;
        const decision = input.decision;
        const result = await db
          .transaction(async (tx) => {
            const ok = await closeCase(tx, {
              tenantId: ctx.tenant.id,
              caseId: c.id,
              status: 'resolved',
              actor,
              reason: `queue.${decision}`,
              note,
              clocks,
              now,
            });
            if (!ok) return 'closed' as const;
            const changed =
              decision === 'age_freeze'
                ? await freezeAgeByDecision(tx, { tenantId: ctx.tenant.id, profileId, now })
                : await requestAgeProof(tx, { tenantId: ctx.tenant.id, profileId, now });
            // já não é adulto: a decisão não vale (a transação volta e o caso segue aberto)
            if (!changed) throw new NotAdultError();
            await auditFanEvent(tx, {
              tenantId: ctx.tenant.id,
              actor,
              action: decision === 'age_freeze' ? 'age.frozen' : 'age.proof_requested',
              clocks,
              subjectProfileId: profileId,
              reason: 'age.reported',
              rules: { caseId: c.id },
            });
            return 'ok' as const;
          })
          .catch((err: unknown) => {
            if (err instanceof NotAdultError) return 'not_adult' as const;
            throw err;
          });
        if (result === 'closed') return { ok: false, error: T.closed };
        if (result === 'not_adult') return { ok: false, error: T.notAdult };
        return { ok: true };
      }
      let sanction: Parameters<typeof applySanction>[1] | null = null;
      if (input.decision !== 'remove') {
        if (!c.targetProfileId) return { ok: false, error: T.noAuthor };
        const level =
          input.decision === 'mute' ? 'mute' : input.decision === 'suspend' ? 'suspension' : 'ban';
        const scope = SANCTION_SCOPE[level];
        const place = c.room ?? c.community;
        if (scope === 'place' && !place) return { ok: false, error: T.noPlace };
        const endsAt = level === 'ban' ? null : new Date(now.getTime() + hours * 3600_000);
        const problems = checkSanction(
          {
            level,
            hidden: false,
            decidedBy: 'person',
            endsAt: endsAt?.getTime() ?? null,
            scopeId: scope === 'place' ? place : null,
          },
          { now: now.getTime(), hiddenEnabled: false, policy: null },
        );
        if (problems.length) return { ok: false, error: T.invalid };
        sanction = {
          tenantId: ctx.tenant.id,
          profileId: c.targetProfileId,
          accountId: null,
          level,
          hidden: false,
          scope,
          scopeId: scope === 'place' ? place : null,
          // código fixo (a categoria do caso): a auditoria não muda depois, e a nota livre fica com o caso
          reason: c.reasons[0] ?? `queue.${input.decision}`,
          caseId: c.id,
          actor,
          endsAt,
          clocks,
          rules: { from: 'queue' },
          now,
        };
      }
      // fecha primeiro: se outra pessoa decidiu antes, ninguém é punido duas vezes nem num caso já arquivado.
      // Uma transação só: se a punição falhar, o caso volta aberto e a decisão pode ser repetida
      const closed = await db.transaction(async (tx) => {
        const ok = await closeCase(tx, {
          tenantId: ctx.tenant.id,
          caseId: c.id,
          status: 'resolved',
          actor,
          reason: `queue.${input.decision}`,
          note,
          clocks,
          hide: true,
          now,
        });
        if (ok && sanction) await applySanction(tx, sanction);
        return ok;
      });
      if (!closed) return { ok: false, error: T.closed };
      return { ok: true };
    } catch (err) {
      console.error('[moderação] decisão da fila falhou', { tenantId: ctx.tenant.id, caseId: c.id, err });
      return { ok: false, error: T.generic };
    }
  },
);

/** Fim da guarda legal a partir de `from`: o prazo da ficha do país do autor; sem ficha, o mais longo (365 dias). */
async function holdFrom(tenantId: string, profileId: string | null, from: Date): Promise<Date> {
  const policy = await policyFor(tenantId, profileId).catch(() => null);
  return new Date(legalHoldUntil(policy ?? STRICT_LEGAL_RULES, from.getTime()));
}

/**
 * Suspeita de abuso infantil (#1289): tira o conteúdo do ar, preserva (guarda legal desde já) e trava o caso até a
 * denúncia às autoridades. Quem tira conteúdo do ar no lugar do caso marca.
 */
export const flagChildSafetyAction = withStaffAudit(
  'moderation.case.child-safety',
  async function flagChildSafetyAction(input: { caseId: string }): Promise<QueueActionResult> {
    const s = await session();
    if ('error' in s) return { ok: false, error: s.error };
    const { ctx, actor, T } = s;
    if (!UUID.test(input.caseId)) return { ok: false, error: T.invalid };
    const db = builderDb();
    const c = await readCase(db, ctx.tenant.id, input.caseId);
    if (!c) return { ok: false, error: T.notFound };
    if (!allowed(ctx, 'moderation.hide', placeOf(c)).ok) return { ok: false, error: T.role };
    if (c.childSafety) return { ok: false, error: T.alreadyFlagged };
    const now = new Date();
    let clocks;
    try {
      clocks = await clocksFor(ctx.tenant.id, c.targetProfileId, now);
    } catch (err) {
      if (err instanceof NoPolicyError) return { ok: false, error: T.noPolicy };
      console.error('[moderation] relógios do caso falharam', err);
      return { ok: false, error: T.generic };
    }
    const holdUntil = await holdFrom(ctx.tenant.id, c.targetProfileId, now);
    const ok = await db.transaction((tx) =>
      flagChildSafety(tx, { tenantId: ctx.tenant.id, caseId: c.id, actor, holdUntil, clocks, now }),
    );
    return ok ? { ok: true } : { ok: false, error: T.closed };
  },
);

/**
 * Registra a denúncia às autoridades (#1289). Só o admin do cliente (o cargo que bane, `moderation.ban`) e a equipe
 * Galaxie denunciam. A guarda legal conta da denúncia.
 */
export const reportAuthoritiesAction = withStaffAudit(
  'moderation.case.report-authorities',
  async function reportAuthoritiesAction(input: {
    caseId: string;
    reference?: string;
  }): Promise<QueueActionResult> {
    const s = await session();
    if ('error' in s) return { ok: false, error: s.error };
    const { ctx, actor, T } = s;
    if (!UUID.test(input.caseId)) return { ok: false, error: T.invalid };
    const reference =
      typeof input.reference === 'string' ? input.reference.trim().slice(0, 200) || null : null;
    const db = builderDb();
    const c = await readCase(db, ctx.tenant.id, input.caseId);
    if (!c) return { ok: false, error: T.notFound };
    if (c.source === 'appeal') return { ok: false, error: T.appeal };
    if (actor.kind !== 'galaxie' && !allowed(ctx, 'moderation.ban', placeOf(c)).ok)
      return { ok: false, error: T.reportRole };
    const now = new Date();
    let clocks;
    try {
      clocks = await clocksFor(ctx.tenant.id, c.targetProfileId, now);
    } catch (err) {
      if (err instanceof NoPolicyError) return { ok: false, error: T.noPolicy };
      console.error('[moderation] relógios do caso falharam', err);
      return { ok: false, error: T.generic };
    }
    const holdUntil = await holdFrom(ctx.tenant.id, c.targetProfileId, now);
    const ok = await db.transaction((tx) =>
      reportToAuthorities(tx, {
        tenantId: ctx.tenant.id,
        caseId: c.id,
        actor,
        reference,
        holdUntil,
        clocks,
        now,
      }),
    );
    return ok ? { ok: true } : { ok: false, error: T.alreadyReported };
  },
);

/** Próxima página do histórico, com os mesmos filtros (só os da lista fechada). Sem o cargo, nada volta. */
export async function moreDecisions(input: {
  before: string;
  module?: string;
  category?: string;
  action?: string;
  actorKind?: string;
}): Promise<{ items: DecisionItem[]; next: string | null } | null> {
  const s = await session();
  if ('error' in s) return null;
  if (!canSomewhere(s.ctx, 'audit.view') || !UUID.test(input.before)) return null;
  const page = await loadDecisions(s.ctx.tenant.id, { before: input.before, ...pickHistoryFilters(input) });
  // membro com escopo: só as decisões da sala ou comunidade dele
  return {
    ...page,
    items: page.items
      .filter((d) => allowed(s.ctx, 'audit.view', placeOf(d)).ok)
      .map((d) => ({ ...d, undoable: d.undoable && allowed(s.ctx, 'moderation.hide', placeOf(d)).ok })),
  };
}
