'use server';

/**
 * Membros de uma Comunidade no console (#951): aviso, silêncio (visível ou invisível) e Expulsão com escopo da
 * Comunidade, suspensão e banimento no cliente inteiro (como no painel do chat), e promover ou rebaixar o Voluntário. O tenant e o cargo saem da sessão; cada ação confere o cargo (#1019) na Comunidade, e a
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
import {
  SANCTION_SCOPE,
  canAssign,
  checkSanction,
  retentionDeadlines,
  sanctionAction,
} from '@galaxie/engage';

import { isStaffRole } from '@/lib/auth/roles';
import { communityDb } from '@/lib/client/communities';
import { allowed } from '@/lib/client/permissions';
import { readClientContext } from '@/lib/client/session';
import { withStaffAudit } from '@/lib/client/staff';
import { isUuid } from '@/lib/client/tenants';
import { getDictionary } from '@/lib/i18n/dictionary';
import { getRequestLocale } from '@/lib/i18n/server';
import {
  isCommunityMemberAction,
  memberActionSeconds,
  memberSanctionOf,
  type CommunityMemberAction,
} from '@/lib/client/community-member-utils';
import { policyFor } from '@/lib/moderation/clocks';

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

/**
 * Aviso, silêncio (horas, visível ou invisível) ou Expulsão desta Comunidade; suspensão (dias) ou banimento no cliente
 * inteiro. A Expulsão tira da Comunidade (voltar, só com convite); o banimento não tem prazo (só a apelação desfaz).
 */
export const communityMemberAction = withStaffAudit(
  'communities.member.sanction',
  async (input: {
    id: string;
    profileId: string;
    action: CommunityMemberAction;
    /** Horas (silêncio) ou dias (suspensão). */
    hours?: number;
  }): Promise<MemberActionResult> => {
    const s = await session(input.id);
    if ('error' in s) return { ok: false, error: s.error };
    const { ctx, community, actor, T } = s;
    if (!isCommunityMemberAction(input.action) || !isUuid(input.profileId))
      return { ok: false, error: T.invalid };
    const { level, hidden } = memberSanctionOf(input.action);
    const seconds = memberActionSeconds(input.action, input.hours);
    if (seconds === null) return { ok: false, error: T.invalid };
    // aviso e silêncio no lugar (esta Comunidade), Expulsão na Comunidade, suspensão e banimento no cliente inteiro
    const scope = SANCTION_SCOPE[level];
    // o invisível é outra ação da matriz (`moderation.shadow_mute`); o teto de duração do cargo vale para o silêncio.
    // Suspensão e banimento valem no cliente inteiro: quem tem escopo só de algumas Comunidades não os aplica.
    if (
      !allowed(
        ctx,
        sanctionAction(level, hidden),
        scope === 'tenant'
          ? {}
          : { community: community.id, ...(level === 'mute' ? { durationSec: seconds } : {}) },
      ).ok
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
    // a ficha do país do torcedor decide o silêncio invisível (país que exige aviso de punição não deixa) e os relógios
    const policy = await policyFor(ctx.tenant.id, input.profileId);
    if (!policy) return { ok: false, error: T.noPolicy };
    const deadlines = retentionDeadlines(policy, now.getTime());
    const clocks = {
      contentPurgeAt: new Date(deadlines.contentPurgeAt),
      decisionPurgeAt: new Date(deadlines.decisionPurgeAt),
    };
    const scopeId = scope === 'tenant' ? null : community.id;
    const endsAt = seconds > 0 ? new Date(now.getTime() + seconds * 1000) : null;
    const problems = checkSanction(
      { level, hidden, decidedBy: 'person', endsAt: endsAt?.getTime() ?? null, scopeId },
      // o invisível fica ligado para quem o cargo deixa (conferido acima); a ficha do país ainda pode recusar
      { now: now.getTime(), hiddenEnabled: hidden, policy },
    );
    if (problems.includes('hidden_not_allowed')) return { ok: false, error: T.shadowNotAllowed };
    if (problems.length) return { ok: false, error: T.invalid };
    try {
      await applySanction(db, {
        tenantId: ctx.tenant.id,
        profileId: input.profileId,
        accountId: null,
        level,
        hidden,
        scope,
        scopeId,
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
