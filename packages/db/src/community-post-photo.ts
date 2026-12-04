/**
 * Foto do post de membro no Feed da Comunidade (#946), na moderação de imagem (#1025), com a mesma regra da foto de
 * perfil (`fan-avatar-public.ts`):
 *
 * Aparece para os outros membros quando nenhum caso da foto a tirou do ar e: a moderação liberou (`visible`), ou a foto
 * estava segurada (`held`) e a equipe já fechou um caso dela sem esconder. `removed` nunca aparece. O autor vê a
 * própria foto enquanto ela está pendente ou segurada (como o texto retido).
 */
import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { Database } from './client.js';
import { communityPost, communityPostPhoto, type CommunityPhotoStatus } from './schema/community.js';
import { moderationCase } from './schema/moderation.js';

const caseOfPhoto = (extra: SQL) => sql`exists (
  select 1 from ${moderationCase}
  where ${moderationCase.tenantId} = ${communityPostPhoto.tenantId}
    and ${moderationCase.targetType} = 'post'
    and ${moderationCase.targetId} = ${communityPostPhoto.ref}::text
    and ${extra}
)`;

/** Condição SQL sobre `community.post_photo`: a foto pode aparecer para os outros membros. */
export function postPhotoPublic(): SQL<boolean> {
  return sql<boolean>`(
    not ${caseOfPhoto(sql`${moderationCase.hiddenAt} is not null`)}
    and (
      ${communityPostPhoto.status} = 'visible'
      or (${communityPostPhoto.status} = 'held' and ${caseOfPhoto(sql`${moderationCase.status} <> 'open'`)})
    )
  )`;
}

/**
 * A URL da foto do post para quem lê: a pública para todos; para o autor, também a pendente e a segurada (sem a que um
 * caso tirou do ar).
 */
export function postPhotoUrlFor(viewerProfileId: string): SQL<string | null> {
  return sql<string | null>`(select case
      when ${postPhotoPublic()} then ${communityPostPhoto.url}
      when ${communityPost.profileId} = ${viewerProfileId}
        and ${communityPostPhoto.status} in ('pending', 'held')
        and not ${caseOfPhoto(sql`${moderationCase.hiddenAt} is not null`)} then ${communityPostPhoto.url}
    end
    from ${communityPostPhoto}
    where ${communityPostPhoto.tenantId} = ${communityPost.tenantId}
      and ${communityPostPhoto.postId} = ${communityPost.id})`;
}

/** A foto do post na visão da equipe (console): a URL e o estado, sem filtro. */
export const postPhotoForStaff = () => sql<{ url: string; status: CommunityPhotoStatus } | null>`(
  select json_build_object('url', ${communityPostPhoto.url}, 'status', ${communityPostPhoto.status})
    from ${communityPostPhoto}
   where ${communityPostPhoto.tenantId} = ${communityPost.tenantId}
     and ${communityPostPhoto.postId} = ${communityPost.id})`;

/** Grava a foto nova do post, pendente da moderação. */
export async function insertPostPhoto(
  db: Database,
  input: { tenantId: string; postId: string; url: string; ref: string; now: Date },
): Promise<void> {
  await db.insert(communityPostPhoto).values({
    tenantId: input.tenantId,
    postId: input.postId,
    url: input.url,
    ref: input.ref,
    status: 'pending',
    checkedAt: input.now,
  });
}

export interface PendingPostPhoto {
  tenantId: string;
  postId: string;
  communityId: string;
  profileId: string;
  url: string;
  ref: string;
}

/** A foto ainda pendente com esta referência (o post não foi apagado no meio). */
export async function pendingPostPhoto(
  db: Database,
  tenantId: string,
  ref: string,
): Promise<PendingPostPhoto | null> {
  const [row] = await db
    .select({
      tenantId: communityPostPhoto.tenantId,
      postId: communityPostPhoto.postId,
      communityId: communityPost.communityId,
      profileId: communityPost.profileId,
      url: communityPostPhoto.url,
      ref: communityPostPhoto.ref,
    })
    .from(communityPostPhoto)
    .innerJoin(
      communityPost,
      and(
        eq(communityPost.tenantId, communityPostPhoto.tenantId),
        eq(communityPost.id, communityPostPhoto.postId),
      ),
    )
    .where(
      and(
        eq(communityPostPhoto.tenantId, tenantId),
        eq(communityPostPhoto.ref, ref),
        eq(communityPostPhoto.status, 'pending'),
      ),
    )
    .limit(1);
  return row && row.profileId ? { ...row, profileId: row.profileId } : null;
}

/** Grava a decisão da moderação se a foto ainda estiver pendente; false quando já foi decidida ou apagada. */
export async function decidePostPhoto(
  db: Database,
  input: { tenantId: string; ref: string; status: 'visible' | 'held'; hash: string; now: Date },
): Promise<boolean> {
  const rows = await db
    .update(communityPostPhoto)
    .set({ status: input.status, hash: input.hash, checkedAt: input.now })
    .where(
      and(
        eq(communityPostPhoto.tenantId, input.tenantId),
        eq(communityPostPhoto.ref, input.ref),
        eq(communityPostPhoto.status, 'pending'),
      ),
    )
    .returning({ postId: communityPostPhoto.postId });
  return rows.length > 0;
}

/** Marca a tentativa (a próxima só depois de `retryMs`). */
export async function touchPostPhoto(db: Database, tenantId: string, ref: string, now: Date): Promise<void> {
  await db
    .update(communityPostPhoto)
    .set({ checkedAt: now })
    .where(and(eq(communityPostPhoto.tenantId, tenantId), eq(communityPostPhoto.ref, ref)));
}

/** Fotos pendentes sem decisão há mais de `olderThan` (o processo caiu, a fila não aceitou o caso, lotado). */
export async function stalePostPhotos(
  db: Database,
  olderThan: Date,
  limit = 50,
): Promise<{ tenantId: string; ref: string; profileId: string | null }[]> {
  return db
    .select({
      tenantId: communityPostPhoto.tenantId,
      ref: communityPostPhoto.ref,
      profileId: communityPost.profileId,
    })
    .from(communityPostPhoto)
    .innerJoin(
      communityPost,
      and(
        eq(communityPost.tenantId, communityPostPhoto.tenantId),
        eq(communityPost.id, communityPostPhoto.postId),
      ),
    )
    .where(
      and(
        eq(communityPostPhoto.status, 'pending'),
        sql`coalesce(${communityPostPhoto.checkedAt}, ${communityPostPhoto.createdAt}) < ${olderThan.toISOString()}::timestamptz`,
      ),
    )
    .orderBy(communityPostPhoto.checkedAt)
    .limit(limit);
}

/**
 * Antes de a retenção apagar casos fechados de foto de post, grava na foto o que eles decidiam: a que aparecia fica
 * `visible`; a que um caso tirou do ar fica `removed`.
 */
export const settlePostPhotosBeforePurge = (purgeable: SQL) => sql`
  update ${communityPostPhoto} set ${sql.identifier('status')} = case
      when ${postPhotoPublic()} then 'visible'
      when ${caseOfPhoto(sql`${moderationCase.hiddenAt} is not null`)} then 'removed'
      else ${communityPostPhoto.status}
    end
  where ${communityPostPhoto.status} in ('visible', 'held')
    and ${caseOfPhoto(purgeable)}`;
