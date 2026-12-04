'use server';

/**
 * Membros de uma Comunidade no console (#951): aviso, silêncio e Expulsão com escopo da Comunidade, e promover ou
 * rebaixar o Voluntário. O tenant e o cargo saem da sessão; cada ação confere o cargo (#1019) na Comunidade, e a
 * punição entra na auditoria da base com os relógios da ficha do país do torcedor.
 */
import {
  VolunteerError,
  demoteVolunteer,
  listCommunityMembers,
  promoteVolunteer,
  readCommunity,
  removeMember,
} from '@galaxie/db/community';
import { applySanction, type ModerationActor } from '@galaxie/db/moderation-queue';
import { canAssign, checkSanction, sanctionAction, type SanctionLevel } from '@galaxie/engage';

import { isStaffRole } from '@/lib/auth/roles';
import { communityDb } from '@/lib/client/communities';
import { allowed } from '@/lib/client/permissions';
import { readClientContext } from '@/lib/client/session';
import { withStaffAudit } from '@/lib/client/staff';
import { isUuid } from '@/lib/client/tenants';
import { getDictionary } from '@/lib/i18n/dictionary';
import { getRequestLocale } from '@/lib/i18n/server';
import { NoPolicyError, clocksFor } from '@/lib/moderation/clocks';

export interface CommunityMemberView {
  profileId: string;
  nickname: string | null;
  adult: boolean;
  joinedAt: string;
  volunteer: boolean;
}

export interface MemberActionResult {
  ok: boolean;
  error?: string;
  members?: CommunityMemberView[];
}

/** Silêncio na Comunidade, em horas (o Voluntário só até 1 h: o teto do cargo vale no `allowed`). */
const MUTE_HOURS = [1, 6, 24, 72] as const;
export type CommunityMemberAction = 'warn' | 'mute' | 'expel';
const LEVEL: Record<CommunityMemberAction, SanctionLevel> = {
  warn: 'warning',
  mute: 'mute',
  expel: 'expulsion',
};

async function session(communityId: string) {
  const [ctx, locale] = await Promise.all([readClientContext(), getRequestLocale()]);
  const dict = getDictionary(locale);
  const T = dict.communities.members;
  if (!ctx?.tenant || !ctx.actor) return { error: dict.client.errors.forbidden } as const;
  if (!isStaffRole(ctx.role) && !ctx.tenant.modules.includes('communities'))
    return { error: dict.communities.errors.module } as const;
  if (!isUuid(communityId)) return { error: dict.communities.errors.not_found } as const;
  const community = await readCommunity(communityDb(), ctx.tenant.id, communityId);
  if (!community) return { error: dict.communities.errors.not_found } as const;
  const actor: ModerationActor =
    ctx.actor.kind === 'galaxie_staff'
      ? { id: `galaxie:${ctx.userId}`, kind: 'galaxie' }
      : { id: `user:${ctx.userId}`, kind: 'person' };
  const panelActor = isStaffRole(ctx.role) ? `galaxie:${ctx.userId}` : `panel:${ctx.userId}`;
  return {
    ctx: { ...ctx, tenant: ctx.tenant, actor: ctx.actor },
    community,
    actor,
    panelActor,
    T,
    dict,
  } as const;
}

/** Membros ativos da Comunidade (quem vê a fila da Comunidade pode ver). */
export async function loadCommunityMembersAction(input: {
  id: string;
  search?: string;
}): Promise<MemberActionResult> {
  const s = await session(input.id);
  if ('error' in s) return { ok: false, error: s.error };
  if (!allowed(s.ctx, 'moderation.queue.view', { community: s.community.id }).ok)
    return { ok: false, error: s.T.role };
  const rows = await listCommunityMembers(communityDb(), {
    tenantId: s.ctx.tenant.id,
    communityId: s.community.id,
    search: typeof input.search === 'string' ? input.search.slice(0, 40) : null,
    limit: 100,
  });
  return {
    ok: true,
    members: rows.map((r) => ({
      profileId: r.profileId,
      nickname: r.nickname,
      adult: r.ageBand === '18plus',
      joinedAt: r.joinedAt.toISOString(),
      volunteer: r.volunteer,
    })),
  };
}

/** Aviso, silêncio (horas) ou Expulsão desta Comunidade. A Expulsão tira da Comunidade; voltar, só com convite. */
export const communityMemberAction = withStaffAudit(
  'communities.member.sanction',
  async (input: {
    id: string;
    profileId: string;
    action: CommunityMemberAction;
    hours?: number;
  }): Promise<MemberActionResult> => {
    const s = await session(input.id);
    if ('error' in s) return { ok: false, error: s.error };
    const { ctx, community, actor, T } = s;
    const level = LEVEL[input.action];
    if (!level || !isUuid(input.profileId)) return { ok: false, error: T.invalid };
    const hours =
      input.action === 'mute'
        ? (MUTE_HOURS as readonly number[]).includes(input.hours ?? -1)
          ? input.hours!
          : null
        : 0;
    if (hours === null) return { ok: false, error: T.invalid };
    if (
      !allowed(ctx, sanctionAction(level, false), {
        community: community.id,
        ...(level === 'mute' ? { durationSec: hours * 3600 } : {}),
      }).ok
    )
      return { ok: false, error: T.role };
    const db = communityDb();
    const members = await listCommunityMembers(db, {
      tenantId: ctx.tenant.id,
      communityId: community.id,
      limit: 200,
    });
    // só quem é membro desta Comunidade (o moderador de uma Comunidade não pune por id de qualquer torcedor)
    const target = members.find((m) => m.profileId === input.profileId);
    if (!target) return { ok: false, error: T.notMember };
    const now = new Date();
    let clocks;
    try {
      clocks = await clocksFor(ctx.tenant.id, input.profileId, now);
    } catch (err) {
      if (err instanceof NoPolicyError) return { ok: false, error: T.noPolicy };
      throw err;
    }
    const scope = level === 'expulsion' ? 'community' : 'place';
    const endsAt = level === 'mute' ? new Date(now.getTime() + hours * 3_600_000) : null;
    const problems = checkSanction(
      { level, hidden: false, decidedBy: 'person', endsAt: endsAt?.getTime() ?? null, scopeId: community.id },
      { now: now.getTime(), hiddenEnabled: false, policy: null },
    );
    if (problems.length) return { ok: false, error: T.invalid };
    try {
      await applySanction(db, {
        tenantId: ctx.tenant.id,
        profileId: input.profileId,
        accountId: null,
        level,
        hidden: false,
        scope,
        scopeId: community.id,
        reason: `communities.${input.action}`,
        caseId: null,
        actor,
        endsAt,
        clocks,
        rules: { from: 'communities_panel', community: community.id },
        now,
      });
      if (level === 'expulsion') {
        await removeMember(db, {
          tenantId: ctx.tenant.id,
          communityId: community.id,
          profileId: input.profileId,
          actor: s.panelActor,
          now,
        });
        // o Voluntário expulso perde o cargo nesta Comunidade
        if (target.volunteer)
          await demoteVolunteer(db, {
            tenantId: ctx.tenant.id,
            communityId: community.id,
            profileId: input.profileId,
            actor: s.panelActor,
          }).catch(() => undefined);
      }
      return { ok: true };
    } catch (err) {
      console.error('[comunidades] punição falhou', { tenantId: ctx.tenant.id, err });
      return { ok: false, error: T.generic };
    }
  },
);

/** Promove a Voluntário nesta Comunidade ou tira a Comunidade do escopo dele (sem Comunidade, o cargo sai). */
export const volunteerAction = withStaffAudit(
  'communities.member.volunteer',
  async (input: { id: string; profileId: string; promote: boolean }): Promise<MemberActionResult> => {
    const s = await session(input.id);
    if ('error' in s) return { ok: false, error: s.error };
    const { ctx, community, T } = s;
    if (!isUuid(input.profileId) || typeof input.promote !== 'boolean')
      return { ok: false, error: T.invalid };
    if (!canAssign(ctx.actor, ctx.tenant.id, 'volunteer', input.promote ? null : 'volunteer'))
      return { ok: false, error: T.role };
    const args = {
      tenantId: ctx.tenant.id,
      communityId: community.id,
      profileId: input.profileId,
      actor: s.panelActor,
    };
    try {
      if (input.promote) await promoteVolunteer(communityDb(), args);
      else await demoteVolunteer(communityDb(), args);
      return { ok: true };
    } catch (err) {
      if (err instanceof VolunteerError) return { ok: false, error: T.volunteerErrors[err.code] };
      console.error('[comunidades] Voluntário falhou', { tenantId: ctx.tenant.id, err });
      return { ok: false, error: T.generic };
    }
  },
);
