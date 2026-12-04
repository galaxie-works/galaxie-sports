/**
 * Membros de uma Comunidade no console e o Voluntário (#951). O Voluntário é um Perfil de torcedor promovido
 * (`api.tenant_member` com `profile_id`), com o escopo limitado às Comunidades escolhidas (`scope.communities`); a
 * auditoria vai para `api.tenant_member_event` na mesma transação. Quem pode promover é decidido antes, pelo `can()`
 * de `@galaxie/engage` (`members.manage`).
 */
import { and, desc, eq, ilike, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import {
  tenantMember,
  tenantMemberEvent,
  tenantRolePermission,
  type TenantMemberScope,
} from './schema/api.js';
import { communityMembership } from './schema/community.js';
import { fanProfile } from './schema/fan.js';

export interface CommunityMemberRow {
  profileId: string;
  nickname: string | null;
  ageBand: string;
  joinedAt: Date;
  /** Voluntário com esta Comunidade no escopo. */
  volunteer: boolean;
}

/** Membros ativos, do mais recente para o mais antigo; `search` filtra pelo Apelido. */
export async function listCommunityMembers(
  db: Database,
  input: { tenantId: string; communityId: string; search?: string | null; limit: number },
): Promise<CommunityMemberRow[]> {
  const term = input.search?.trim().replace(/[\\%_]/g, (c) => `\\${c}`);
  const rows = await db
    .select({
      profileId: communityMembership.profileId,
      nickname: fanProfile.nickname,
      ageBand: fanProfile.ageBand,
      joinedAt: communityMembership.joinedAt,
      volunteer: sql<boolean>`exists (select 1 from ${tenantMember} tm
        where tm.tenant_id = ${communityMembership.tenantId} and tm.profile_id = ${communityMembership.profileId}
          and tm.role = 'volunteer' and coalesce(tm.scope->'communities', '[]'::jsonb) ? ${input.communityId})`,
    })
    .from(communityMembership)
    .innerJoin(
      fanProfile,
      and(
        eq(fanProfile.tenantId, communityMembership.tenantId),
        eq(fanProfile.id, communityMembership.profileId),
      ),
    )
    .where(
      and(
        eq(communityMembership.tenantId, input.tenantId),
        eq(communityMembership.communityId, input.communityId),
        eq(communityMembership.state, 'active'),
        isNull(fanProfile.deletedAt),
        term ? ilike(fanProfile.nickname, `%${term}%`) : undefined,
      ),
    )
    .orderBy(desc(communityMembership.joinedAt))
    .limit(Math.min(Math.max(input.limit, 1), 200));
  return rows;
}

export class VolunteerError extends Error {
  constructor(readonly code: 'not_member' | 'not_adult' | 'has_role' | 'not_volunteer') {
    super(code);
    this.name = 'VolunteerError';
  }
}

/**
 * Promove o membro a Voluntário nesta Comunidade (ou junta a Comunidade ao escopo de quem já é Voluntário em outra).
 * Só membro ativo e adulto; quem já tem outro cargo no cliente fica como está (`has_role`).
 */
export async function promoteVolunteer(
  db: Database,
  input: { tenantId: string; communityId: string; profileId: string; actor: string },
): Promise<void> {
  await db.transaction(async (tx) => {
    const [m] = await tx
      .select({ nickname: fanProfile.nickname, ageBand: fanProfile.ageBand })
      .from(communityMembership)
      .innerJoin(
        fanProfile,
        and(
          eq(fanProfile.tenantId, communityMembership.tenantId),
          eq(fanProfile.id, communityMembership.profileId),
        ),
      )
      .where(
        and(
          eq(communityMembership.tenantId, input.tenantId),
          eq(communityMembership.communityId, input.communityId),
          eq(communityMembership.profileId, input.profileId),
          eq(communityMembership.state, 'active'),
          isNull(fanProfile.deletedAt),
        ),
      )
      .limit(1);
    if (!m) throw new VolunteerError('not_member');
    if (m.ageBand !== '18plus') throw new VolunteerError('not_adult');
    const [cur] = await tx
      .select({ id: tenantMember.id, role: tenantMember.role, scope: tenantMember.scope })
      .from(tenantMember)
      .where(and(eq(tenantMember.tenantId, input.tenantId), eq(tenantMember.profileId, input.profileId)))
      .for('update')
      .limit(1);
    if (cur && cur.role !== 'volunteer') throw new VolunteerError('has_role');
    const communities = new Set(cur?.scope?.communities ?? []);
    if (cur && communities.has(input.communityId)) return;
    communities.add(input.communityId);
    const scope: TenantMemberScope = { ...(cur?.scope ?? {}), communities: [...communities] };
    let memberId: string;
    if (cur) {
      await tx.update(tenantMember).set({ scope }).where(eq(tenantMember.id, cur.id));
      memberId = cur.id;
    } else {
      const [row] = await tx
        .insert(tenantMember)
        .values({
          tenantId: input.tenantId,
          profileId: input.profileId,
          role: 'volunteer',
          scope,
          invitedBy: input.actor,
          // o Voluntário não tem convite: vale na hora
          acceptedAt: new Date(),
        })
        .returning({ id: tenantMember.id });
      memberId = row!.id;
    }
    await tx.insert(tenantMemberEvent).values({
      tenantId: input.tenantId,
      memberId,
      action: cur ? 'scope_changed' : 'invited',
      actor: input.actor,
      fromRole: cur ? 'volunteer' : null,
      toRole: 'volunteer',
      subject: m.nickname,
    });
  });
}

/** Tira esta Comunidade do escopo do Voluntário; sem Comunidade sobrando, o cargo sai. */
export async function demoteVolunteer(
  db: Database,
  input: { tenantId: string; communityId: string; profileId: string; actor: string },
): Promise<void> {
  await db.transaction(async (tx) => {
    const [cur] = await tx
      .select({ id: tenantMember.id, role: tenantMember.role, scope: tenantMember.scope })
      .from(tenantMember)
      .where(and(eq(tenantMember.tenantId, input.tenantId), eq(tenantMember.profileId, input.profileId)))
      .for('update')
      .limit(1);
    const communities = (cur?.scope?.communities ?? []).filter((id) => id !== input.communityId);
    if (!cur || cur.role !== 'volunteer' || communities.length === (cur.scope?.communities ?? []).length)
      throw new VolunteerError('not_volunteer');
    if (communities.length)
      await tx
        .update(tenantMember)
        .set({ scope: { ...cur.scope, communities } })
        .where(eq(tenantMember.id, cur.id));
    else await tx.delete(tenantMember).where(eq(tenantMember.id, cur.id));
    await tx.insert(tenantMemberEvent).values({
      tenantId: input.tenantId,
      memberId: cur.id,
      action: communities.length ? 'scope_changed' : 'removed',
      actor: input.actor,
      fromRole: 'volunteer',
      toRole: communities.length ? 'volunteer' : null,
      subject: await nicknameOf(tx, input.tenantId, input.profileId),
    });
  });
}

async function nicknameOf(
  tx: Pick<Database, 'select'>,
  tenantId: string,
  profileId: string,
): Promise<string | null> {
  const [p] = await tx
    .select({ nickname: fanProfile.nickname })
    .from(fanProfile)
    .where(and(eq(fanProfile.tenantId, tenantId), eq(fanProfile.id, profileId)))
    .limit(1);
  return p?.nickname ?? null;
}

/**
 * O cargo do torcedor no tenant, para moderar pelo widget (#951): o Voluntário (ou outro cargo dado a um Perfil),
 * com o escopo e as permissões que o Dono mudou da matriz (`api.tenant_role_permission`, só as linhas do cargo).
 * Sem cargo aceito, `null`. A decisão (`check` de `@galaxie/engage`) fica com quem chama.
 */
export async function fanStaffRole(
  db: Database,
  input: { tenantId: string; profileId: string },
): Promise<{
  role: string;
  scope: TenantMemberScope | null;
  permissions: { role: string; action: string; allowed: boolean }[];
} | null> {
  const [member] = await db
    .select({ role: tenantMember.role, scope: tenantMember.scope })
    .from(tenantMember)
    .where(
      and(
        eq(tenantMember.tenantId, input.tenantId),
        eq(tenantMember.profileId, input.profileId),
        isNotNull(tenantMember.acceptedAt),
      ),
    )
    .limit(1);
  if (!member) return null;
  const permissions = await db
    .select({
      role: tenantRolePermission.role,
      action: tenantRolePermission.action,
      allowed: tenantRolePermission.allowed,
    })
    .from(tenantRolePermission)
    .where(
      and(eq(tenantRolePermission.tenantId, input.tenantId), eq(tenantRolePermission.role, member.role)),
    );
  return { role: member.role, scope: member.scope ?? null, permissions };
}
