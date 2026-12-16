'use server';

/**
 * Ações das Comunidades no painel do cliente (#939). O tenant sai sempre da sessão (`readClientContext`), nunca do
 * navegador. Configurar exige `settings.manage` (#1019); suspender é só da equipe da Galaxie.
 */
import {
  COMMUNITY_SCOPE_KINDS,
  CommunityError,
  CommunityPollError,
  addScopeRule,
  createPoll,
  insertPost,
  listStaffFeed,
  pinPost,
  contentUnderLegalHold,
  setContentVisibility,
  type CommunityPostRow,
  readCommunity,
  createInvite,
  decideJoinRequest,
  publishTerms,
  removeScopeRule,
  setCommunitySuspended,
  updateCommunityConfig,
  type CommunityScopeKind,
  type CommunitySyncResult,
} from '@galaxie/db/community';
import {
  screen,
  STAFF_SCREEN_LOCALES,
  validateCommunityConfig,
  validateCommunityTerms,
} from '@galaxie/engage';
import { revalidateRoute } from '@/lib/revalidate-route';

import { isStaffRole } from '@/lib/auth/roles';
import { communityDb } from '@/lib/client/communities';
import { CommunityPhotoError, preparePostPhoto, publicPhotoUrl } from '@/lib/client/community-photo';
import { compiledTenantLists } from '@/lib/engage/moderation-lists';
import { logoObjectStore } from '@/lib/lineup/object-store';
import { moduleLimits } from '@/lib/client/entitlements';
import { can } from '@/lib/client/permissions';
import { readClientContext } from '@/lib/client/session';
import { withStaffAudit } from '@/lib/client/staff';
import { isUuid } from '@/lib/client/tenants';
import { getDictionary } from '@/lib/i18n/dictionary';
import { getRequestLocale } from '@/lib/i18n/server';

export interface CommunityActionResult {
  ok: boolean;
  error?: string;
  /** Escopo: quantas foram criadas, arquivadas e reativadas, e quantas ficaram de fora pelo teto. */
  sync?: { created: number; archived: number; reactivated: number; overLimit: number };
  /** Convite: o código sai só aqui. */
  code?: string;
}

const PATH = '/client/communities';

async function context(opts: { galaxie?: boolean } = {}) {
  const dict = getDictionary(await getRequestLocale());
  const t = dict.communities;
  const ctx = await readClientContext();
  if (!ctx) return { t, error: dict.client.errors.forbidden } as const;
  if (!ctx.tenant) return { t, error: dict.client.errors.noTenant } as const;
  if (opts.galaxie ? ctx.role !== 'admin' : !can(ctx, 'settings.manage'))
    return { t, error: dict.client.errors.role } as const;
  // a equipe Galaxie configura mesmo com o módulo fora do plano (regra do dono, 19/11)
  if (!isStaffRole(ctx.role) && !ctx.tenant.modules.includes('communities'))
    return { t, error: t.errors.module } as const;
  return {
    t,
    tenantId: ctx.tenant.id,
    actor: isStaffRole(ctx.role) ? `galaxie:${ctx.userId}` : `panel:${ctx.userId}`,
  } as const;
}

type Ctx = Awaited<ReturnType<typeof context>>;

function failure(err: unknown, t: Ctx['t']): CommunityActionResult {
  if (err instanceof CommunityError) return { ok: false, error: t.errors[err.code] };
  console.error('[comunidades] ação do painel falhou', err);
  return { ok: false, error: t.errors.generic };
}

const syncView = (r: CommunitySyncResult) => ({
  created: r.created,
  archived: r.archived,
  reactivated: r.reactivated,
  overLimit: r.overLimit.length,
});

/** Liga uma regra de escopo: as Comunidades nascem na hora, dentro do teto do tenant. */
export const addScopeRuleAction = withStaffAudit(
  'communities.scope.add',
  async (input: { kind: string; target: string }): Promise<CommunityActionResult> => {
    const c = await context();
    if ('error' in c) return { ok: false, error: c.error };
    if (
      !(COMMUNITY_SCOPE_KINDS as readonly string[]).includes(input.kind) ||
      typeof input.target !== 'string'
    )
      return { ok: false, error: c.t.errors.invalid_target };
    try {
      const r = await addScopeRule(communityDb(), {
        tenantId: c.tenantId,
        kind: input.kind as CommunityScopeKind,
        target: input.target.trim().slice(0, 80),
        actor: c.actor,
        limitDef: moduleLimits()['communities.max_communities'],
      });
      revalidateRoute(PATH);
      return { ok: true, sync: syncView(r) };
    } catch (err) {
      return failure(err, c.t);
    }
  },
);

/** Desliga uma regra: as Comunidades que só ela sustentava são arquivadas, sem apagar nada. */
export const removeScopeRuleAction = withStaffAudit(
  'communities.scope.remove',
  async (input: { id: string }): Promise<CommunityActionResult> => {
    const c = await context();
    if ('error' in c) return { ok: false, error: c.error };
    if (!isUuid(input.id)) return { ok: false, error: c.t.errors.not_found };
    try {
      const r = await removeScopeRule(communityDb(), {
        tenantId: c.tenantId,
        ruleId: input.id,
        actor: c.actor,
        limitDef: moduleLimits()['communities.max_communities'],
      });
      revalidateRoute(PATH);
      return { ok: true, sync: syncView(r) };
    } catch (err) {
      return failure(err, c.t);
    }
  },
);

/** Modo de entrada, post de membro, Chat da Comunidade, enquetes do jogo e janela de exibição, com versão otimista. */
export const saveCommunityConfigAction = withStaffAudit(
  'communities.config.save',
  async (input: {
    id: string;
    version: number;
    joinMode?: unknown;
    memberPosts?: unknown;
    chatEnabled?: unknown;
    autoPolls?: unknown;
    memberPhotos?: unknown;
    historyDays?: unknown;
  }): Promise<CommunityActionResult> => {
    const c = await context();
    if ('error' in c) return { ok: false, error: c.error };
    if (!isUuid(input.id) || !Number.isInteger(input.version))
      return { ok: false, error: c.t.errors.not_found };
    const v = validateCommunityConfig({
      joinMode: input.joinMode,
      memberPosts: input.memberPosts,
      chatEnabled: input.chatEnabled,
      autoPolls: input.autoPolls,
      memberPhotos: input.memberPhotos,
      historyDays: input.historyDays,
    });
    if (!v.ok) return { ok: false, error: c.t.errors.invalid };
    try {
      await updateCommunityConfig(communityDb(), {
        tenantId: c.tenantId,
        id: input.id,
        expectedVersion: input.version,
        patch: v.patch,
      });
    } catch (err) {
      return failure(err, c.t);
    }
    revalidateRoute(PATH);
    return { ok: true };
  },
);

/** Publica uma versão nova dos termos (os três idiomas). Os membros aceitam de novo antes de escrever. */
export const publishTermsAction = withStaffAudit(
  'communities.terms.publish',
  async (input: {
    id: string;
    body: { pt?: unknown; es?: unknown; en?: unknown };
  }): Promise<CommunityActionResult> => {
    const c = await context();
    if ('error' in c) return { ok: false, error: c.error };
    if (!isUuid(input.id)) return { ok: false, error: c.t.errors.not_found };
    const v = validateCommunityTerms(input.body);
    if (!v.ok) return { ok: false, error: c.t.errors.terms };
    try {
      await publishTerms(communityDb(), {
        tenantId: c.tenantId,
        communityId: input.id,
        body: v.body,
        actor: c.actor,
      });
    } catch (err) {
      return failure(err, c.t);
    }
    revalidateRoute(PATH);
    return { ok: true };
  },
);

/** Cria um convite (entrada fechada ou para pular a aprovação). O código aparece uma vez. */
export const createInviteAction = withStaffAudit(
  'communities.invite.create',
  async (input: {
    id: string;
    maxUses: number | null;
    days: number | null;
  }): Promise<CommunityActionResult> => {
    const c = await context();
    if ('error' in c) return { ok: false, error: c.error };
    if (!isUuid(input.id)) return { ok: false, error: c.t.errors.not_found };
    const maxUses =
      input.maxUses === null
        ? null
        : Number.isInteger(input.maxUses)
          ? Math.min(Math.max(input.maxUses, 1), 100_000)
          : 1;
    const days =
      input.days === null ? null : Number.isInteger(input.days) ? Math.min(Math.max(input.days, 1), 365) : 7;
    try {
      const inv = await createInvite(communityDb(), {
        tenantId: c.tenantId,
        communityId: input.id,
        actor: c.actor,
        maxUses,
        expiresAt: days === null ? null : new Date(Date.now() + days * 86_400_000),
      });
      return { ok: true, code: inv.code };
    } catch (err) {
      return failure(err, c.t);
    }
  },
);

/** Aprova ou recusa um pedido de entrada. */
export const decideJoinRequestAction = withStaffAudit(
  'communities.request.decide',
  async (input: { id: string; approve: boolean }): Promise<CommunityActionResult> => {
    const c = await context();
    if ('error' in c) return { ok: false, error: c.error };
    if (!isUuid(input.id)) return { ok: false, error: c.t.errors.not_found };
    const ok = await decideJoinRequest(communityDb(), {
      tenantId: c.tenantId,
      requestId: input.id,
      approve: input.approve === true,
      actor: c.actor,
      now: new Date(),
    });
    revalidateRoute(PATH);
    return ok ? { ok: true } : { ok: false, error: c.t.errors.not_found };
  },
);

/** Suspende ou reativa uma Comunidade: só a equipe da Galaxie. */
export const suspendCommunityAction = withStaffAudit(
  'communities.suspend',
  async (input: { id: string; suspended: boolean }): Promise<CommunityActionResult> => {
    const c = await context({ galaxie: true });
    if ('error' in c) return { ok: false, error: c.error };
    if (!isUuid(input.id)) return { ok: false, error: c.t.errors.not_found };
    try {
      await setCommunitySuspended(communityDb(), {
        tenantId: c.tenantId,
        id: input.id,
        suspended: input.suspended === true,
        actor: c.actor,
      });
    } catch (err) {
      return failure(err, c.t);
    }
    revalidateRoute(PATH);
    return { ok: true };
  },
);

/** Teto de opções da enquete criada pelo console (a API aceita até 60, para o craque do jogo). */
const POLL_MAX_OPTIONS = 6;
const POLL_MAX_CHARS = 200;

/**
 * Enquete livre da equipe do cliente no Feed da Comunidade (#947). Pergunta e opções passam pela base de regras nos
 * três idiomas (a equipe escreve em qualquer um); o que barraria ou esconderia volta para reescrever, sem fila.
 */
export const createCommunityPollAction = withStaffAudit(
  'communities.poll.create',
  async (input: {
    id: string;
    question: string;
    options: string[];
    days: number | null;
  }): Promise<CommunityActionResult> => {
    const c = await context();
    if ('error' in c) return { ok: false, error: c.error };
    if (!isUuid(input.id)) return { ok: false, error: c.t.errors.not_found };
    const question = typeof input.question === 'string' ? input.question.trim() : '';
    const options = Array.isArray(input.options)
      ? input.options.map((o) => (typeof o === 'string' ? o.trim() : '')).filter(Boolean)
      : [];
    const days = input.days;
    if (
      !question ||
      question.length > POLL_MAX_CHARS ||
      options.length < 2 ||
      options.length > POLL_MAX_OPTIONS ||
      options.some((o) => o.length > POLL_MAX_CHARS) ||
      new Set(options.map((o) => o.toLowerCase())).size !== options.length ||
      (days !== null && (!Number.isInteger(days) || days < 1 || days > 365))
    )
      return { ok: false, error: c.t.errors.invalid };
    try {
      const db = communityDb();
      const community = await readCommunity(db, c.tenantId, input.id);
      if (!community || community.state !== 'active') return { ok: false, error: c.t.errors.not_found };
      const lists = await compiledTenantLists(c.tenantId);
      const refused = [question, ...options].some((text) =>
        STAFF_SCREEN_LOCALES.some(
          (locale) => screen(text, { kind: 'poll_option', locale }, lists).action !== 'allow',
        ),
      );
      if (refused) return { ok: false, error: c.t.poll.refused };
      await createPoll(db, {
        tenantId: c.tenantId,
        scope: 'community',
        communityId: community.id,
        eventId: null,
        kind: 'free',
        question,
        closesAt: days === null ? null : new Date(Date.now() + days * 86_400_000),
        createdBy: c.actor,
        options: options.map((label) => ({ label, personId: null, participantId: null })),
      });
      revalidateRoute(PATH);
      return { ok: true };
    } catch (err) {
      if (err instanceof CommunityPollError) return { ok: false, error: c.t.errors.invalid };
      return failure(err, c.t);
    }
  },
);

// ---------------------------------------------------------------- Feed no console (#946)

/** O post como o console mostra: o texto do post automático sai no idioma da tela. */
export interface StaffPostView {
  id: string;
  author: 'member' | 'staff' | 'system';
  nickname: string | null;
  body: string | null;
  photoUrl: string | null;
  /** Foto de membro: o estado na moderação de imagem (null = foto da equipe ou sem foto). */
  photoStatus: string | null;
  attachmentType: string | null;
  visibility: string;
  pinned: boolean;
  likes: number;
  comments: number;
  createdAt: string;
}

const STAFF_POST_MAX_CHARS = 5000;
/** Guarda do post da equipe e do sistema: o teto da janela de exibição (o post de torcedor segue a ficha do país). */
const STAFF_POST_KEEP_DAYS = 730;
const ATTACHMENT_TYPES = { event: 'event', team: 'participant', person: 'person' } as const;

function staffPostView(
  p: CommunityPostRow & { memberPhoto: { url: string; status: string } | null },
  locale: string,
): StaffPostView {
  const auto = (p.data?.text ?? null) as Record<string, string> | null;
  return {
    id: p.id,
    author: p.author,
    nickname: p.nickname,
    body: p.body ?? auto?.[locale] ?? auto?.['pt-BR'] ?? null,
    photoUrl: p.memberPhoto?.url ?? p.photoUrl,
    photoStatus: p.memberPhoto?.status ?? null,
    attachmentType: p.attachmentType,
    visibility: p.visibility,
    pinned: p.pinned,
    likes: p.likes,
    comments: p.comments,
    createdAt: p.createdAt.toISOString(),
  };
}

/** Os últimos posts da Comunidade, em todas as visibilidades, para a equipe. */
export async function loadCommunityFeedAction(input: {
  id: string;
}): Promise<{ ok: boolean; error?: string; posts?: StaffPostView[] }> {
  const c = await context();
  if ('error' in c) return { ok: false, error: c.error };
  if (!isUuid(input.id)) return { ok: false, error: c.t.errors.not_found };
  try {
    const locale = await getRequestLocale();
    const rows = await listStaffFeed(communityDb(), {
      tenantId: c.tenantId,
      communityId: input.id,
      limit: 50,
      now: new Date(),
    });
    return { ok: true, posts: rows.map((p) => staffPostView(p, locale)) };
  } catch (err) {
    return failure(err, c.t);
  }
}

/**
 * Post da equipe no Feed: texto pela base de regras do cliente (nos três idiomas, sem fila: a equipe reescreve), card
 * de jogo, time ou atleta opcional e foto opcional, recodificada sem metadados e gravada no bucket dos assets.
 */
export const createStaffPostAction = withStaffAudit(
  'communities.post.create',
  async (form: FormData): Promise<CommunityActionResult> => {
    const c = await context();
    if ('error' in c) return { ok: false, error: c.error };
    const id = form.get('id');
    const rawBody = form.get('body');
    const attType = form.get('attachmentType');
    const attId = form.get('attachmentId');
    const file = form.get('photo');
    if (typeof id !== 'string' || !isUuid(id)) return { ok: false, error: c.t.errors.not_found };
    const body = typeof rawBody === 'string' ? rawBody.trim() : '';
    if (!body || body.length > STAFF_POST_MAX_CHARS) return { ok: false, error: c.t.errors.invalid };
    let attachment: { type: 'event' | 'participant' | 'person'; id: string } | null = null;
    if (attType || attId) {
      const type = ATTACHMENT_TYPES[attType as keyof typeof ATTACHMENT_TYPES];
      if (!type || typeof attId !== 'string' || !isUuid(attId))
        return { ok: false, error: c.t.errors.invalid_target };
      attachment = { type, id: attId };
    }
    try {
      const db = communityDb();
      const community = await readCommunity(db, c.tenantId, id);
      if (!community || community.state !== 'active') return { ok: false, error: c.t.errors.not_found };
      const lists = await compiledTenantLists(c.tenantId);
      const refused = STAFF_SCREEN_LOCALES.some(
        (locale) => screen(body, { kind: 'wall_post', locale }, lists).action !== 'allow',
      );
      if (refused) return { ok: false, error: c.t.feed.refused };
      let photoUrl: string | null = null;
      if (file instanceof Blob && file.size) {
        const objects = logoObjectStore();
        if (!objects) return { ok: false, error: c.t.feed.storage };
        const photo = await preparePostPhoto(c.tenantId, new Uint8Array(await file.arrayBuffer()));
        photoUrl = publicPhotoUrl(photo.key);
        if (!photoUrl) return { ok: false, error: c.t.feed.storage };
        await objects.put(photo.key, photo.body, photo.contentType, photo.sha256);
      }
      await insertPost(db, {
        tenantId: c.tenantId,
        communityId: community.id,
        author: 'staff',
        profileId: null,
        staffBy: c.actor,
        body,
        attachment,
        photoUrl,
        visibility: 'public',
        flags: [],
        purgeAt: new Date(Date.now() + STAFF_POST_KEEP_DAYS * 86_400_000),
      });
      revalidateRoute(PATH);
      return { ok: true };
    } catch (err) {
      if (err instanceof CommunityPhotoError) return { ok: false, error: c.t.feed[err.code] };
      return failure(err, c.t);
    }
  },
);

/** Fixa ou desafixa (até 3 por Comunidade; o mais antigo sai quando entra o quarto). */
export const pinCommunityPostAction = withStaffAudit(
  'communities.post.pin',
  async (input: { postId: string; pinned: boolean }): Promise<CommunityActionResult> => {
    const c = await context();
    if ('error' in c) return { ok: false, error: c.error };
    if (!isUuid(input.postId) || typeof input.pinned !== 'boolean')
      return { ok: false, error: c.t.errors.not_found };
    try {
      const ok = await pinPost(communityDb(), {
        tenantId: c.tenantId,
        postId: input.postId,
        pinned: input.pinned,
        actor: c.actor,
      });
      return ok ? { ok: true } : { ok: false, error: c.t.errors.not_found };
    } catch (err) {
      return failure(err, c.t);
    }
  },
);

/** Tira do ar ou devolve um post. Nada é apagado (a guarda legal e o expurgo seguem a regra de sempre). */
export const hideCommunityPostAction = withStaffAudit(
  'communities.post.visibility',
  async (input: { postId: string; hidden: boolean }): Promise<CommunityActionResult> => {
    const c = await context();
    if ('error' in c) return { ok: false, error: c.error };
    if (!isUuid(input.postId) || typeof input.hidden !== 'boolean')
      return { ok: false, error: c.t.errors.not_found };
    try {
      const ok = await setContentVisibility(communityDb(), {
        tenantId: c.tenantId,
        kind: 'post',
        id: input.postId,
        visibility: input.hidden ? 'hidden' : 'public',
        actor: c.actor,
      });
      if (ok) return { ok: true };
      // devolver sob guarda legal (#1820): o post existe, só não pode voltar ao ar até a guarda vencer
      const held =
        !input.hidden &&
        (await contentUnderLegalHold(communityDb(), {
          tenantId: c.tenantId,
          kind: 'post',
          id: input.postId,
        }));
      return { ok: false, error: held ? c.t.errors.legal_hold : c.t.errors.post_not_found };
    } catch (err) {
      return failure(err, c.t);
    }
  },
);
