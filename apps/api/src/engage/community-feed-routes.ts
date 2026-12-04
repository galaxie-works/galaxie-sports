/**
 * Feed das Comunidades (#946), com o token `gft_`:
 *
 * - `GET /v1/communities/{id}/posts`: o Feed, só para membros (13 a 17 lê);
 * - `POST /v1/communities/{id}/posts`: o membro `18plus` publica, com o post de membro ligado e o Aceite em vigor;
 * - `GET` e `POST /v1/posts/{id}/comments`: comentários (escrever, só `18plus`);
 * - `PUT` e `DELETE /v1/posts/{id}/like`: curtir e descurtir (13 a 17 também curte).
 *
 * O texto passa pela base de regras (#969), que nunca desliga: o abuso fica retido (`held`, só o autor vê), o que a
 * regra barra volta para o autor com aviso. Suspensão e banimento no cliente, e silêncio na Comunidade, barram a
 * escrita. Foto no post só da equipe (console), até a moderação de imagem do Feed (#1025).
 */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  COMMUNITY_WIDGET_MUTE_MINUTES,
  CommentParams,
  CommentsQuery,
  CommunityCommentBody,
  CommunityMemberParams,
  CommunityMuteBody,
  CommunityParams,
  CommunityPostBody,
  FeedQuery,
  PostParams,
  type CommunityComment,
  type CommunityCommentResponse,
  type CommunityComments,
  type CommunityFeed,
  type CommunityModerationMe,
  type CommunityModerationResult,
  type CommunityPost,
  type CommunityPostResponse,
  type CommunityReactionResponse,
} from '@galaxie/contracts';
import {
  activeSanctions,
  applySanction,
  auditFanEvent,
  commentTarget,
  communityOfPost,
  fanStaffRole,
  insertComment,
  insertPost,
  insertPostPhoto,
  lastWriteAt,
  listComments,
  listFeed,
  memberStanding,
  purgeCommunityContent,
  readPost,
  setContentVisibility,
  setReaction,
  type CommunityCommentRow,
  type CommunityPostRow,
  type CommunityRow,
  type Database,
} from '@galaxie/db';
import {
  AGE_ADULT,
  MUTE_LIMIT_SEC,
  autoKindOf,
  check,
  checkSanction,
  isTenantAction,
  isTenantRole,
  needsNewAcceptance,
  normalizeOverrides,
  screen,
  screenNotice,
  type Actor,
  type RoleOverrides,
  type TenantAction,
} from '@galaxie/engage';
import { ProblemError, problems } from '../errors.js';
import { parseInput } from '../util.js';
import { CommunityGate } from './community-routes.js';
import { readFan } from './fans.js';
import type { CommunityCosmos } from './community-cosmos.js';
import { clocksFor } from './moderation-routes.js';
import { checkPostPhoto, type PostPhotoCheckInput } from './community-post-photo.js';
import { scheduleAvatarCheck } from './fan-avatar.js';
import { ModerationLists } from './moderation.js';

export interface CommunityFeedRoutesDeps {
  db: Database | undefined;
  now?: (() => Date) | undefined;
  /** Moderação da foto do post de membro (testes trocam). */
  photoCheck?: ((db: Database, input: PostPhotoCheckInput) => Promise<unknown>) | undefined;
  /** Cosmos das Comunidades (#1665): olha o post e o comentário depois de publicados; nunca atrasa a resposta. */
  cosmos?: Pick<CommunityCosmos, 'submit'> | undefined;
}

const READ = { fan: true, age: 'read' } as const;
const WRITE = { fan: true, age: 'write' } as const;
const REACT = { fan: true, age: 'react' } as const;

/** Intervalo mínimo entre dois envios do mesmo torcedor na Comunidade (post ou comentário). */
const WRITE_INTERVAL_S = 10;
/** Padrão da janela de exibição do Feed, em dias (a Comunidade pode encurtar). */
const DEFAULT_HISTORY_DAYS = 730;

const refuse = (refusal: string, detail: string) =>
  new ProblemError(409, 'CONFLICT', 'Post refused', detail, {
    errors: [{ path: 'refusal', message: refusal }],
  });

export function postView(p: CommunityPostRow): CommunityPost {
  return {
    id: p.id,
    author: {
      kind: p.author,
      profile_id: p.author === 'member' ? p.profileId : null,
      nickname: p.nickname,
      avatar_url: p.avatarUrl,
    },
    body: p.body,
    auto: p.autoKind ? { kind: autoKindOf(p.autoKind), data: p.data ?? {} } : null,
    attachment: p.attachmentType && p.attachmentId ? { type: p.attachmentType, id: p.attachmentId } : null,
    photo_url: p.photoUrl,
    pinned: p.pinned,
    status: p.visibility === 'public' ? 'published' : 'held',
    likes: p.likes,
    comments: p.comments,
    liked_by_me: p.likedByMe,
    created_at: p.createdAt.toISOString(),
  };
}

const commentView = (c: CommunityCommentRow): CommunityComment => ({
  id: c.id,
  author: { profile_id: c.profileId, nickname: c.nickname, avatar_url: c.avatarUrl },
  body: c.body,
  status: c.visibility === 'public' ? 'published' : 'held',
  created_at: c.createdAt.toISOString(),
});

/** Expurgo do conteúdo vencido pelo relógio da ficha (#954), de hora em hora; a primeira rodada sai logo depois de subir. */
export function startCommunityPurge(
  db: Database,
  log: { warn: (obj: object, msg: string) => void },
  everyMs = 3_600_000,
): () => void {
  const run = () => {
    purgeCommunityContent(db, new Date()).catch((err: unknown) =>
      log.warn({ err }, 'expurgo das Comunidades falhou'),
    );
  };
  const first = setTimeout(run, Math.floor(60_000 + Math.random() * 240_000));
  first.unref();
  const timer = setInterval(run, everyMs);
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}

export async function communityFeedRoutes(
  app: FastifyInstance,
  deps: CommunityFeedRoutesDeps,
): Promise<void> {
  const gate = new CommunityGate(deps.db);
  const db = () => gate.db();
  const now = () => deps.now?.() ?? new Date();
  const moderation = deps.db ? new ModerationLists(deps.db) : null;

  /** A Comunidade ativa e o torcedor membro dela, senão 409 `not_member`. */
  async function asMember(
    fan: { tenantId: string; profileId: string; locale: string },
    communityId: string,
  ): Promise<{ c: CommunityRow; acceptedTermsVersion: number | null }> {
    await gate.requireModule(fan.tenantId);
    const c = await gate.activeCommunity(fan.tenantId, communityId, fan.locale);
    const standing = await memberStanding(db(), fan.tenantId, communityId, fan.profileId);
    if (!standing.member) throw refuse('not_member', 'Join the Community to see and take part in the Feed.');
    return { c, acceptedTermsVersion: standing.acceptedTermsVersion };
  }

  /** Início da janela de exibição da Comunidade. */
  const windowStart = (c: CommunityRow, at: Date) =>
    new Date(at.getTime() - (c.historyDays ?? DEFAULT_HISTORY_DAYS) * 86_400_000);

  /** O post visível ao torcedor e a Comunidade dele, com o torcedor membro. */
  async function memberPost(fan: { tenantId: string; profileId: string; locale: string }, postId: string) {
    await gate.requireModule(fan.tenantId);
    const communityId = await communityOfPost(db(), fan.tenantId, postId);
    if (!communityId) throw problems.notFound('Post');
    const member = await asMember(fan, communityId);
    const at = now();
    const post = await readPost(db(), fan.tenantId, postId, fan.profileId, {
      now: at,
      since: windowStart(member.c, at),
    });
    if (!post) throw problems.notFound('Post');
    return { ...member, post };
  }

  /**
   * Tudo o que vale antes de gravar um texto: faixa de idade do banco, Aceite em vigor, punições, intervalo e a base
   * de regras. Devolve o texto limpo, a visibilidade e o relógio de expurgo.
   */
  async function screenWrite(
    fan: { tenantId: string; profileId: string; accountId: string; locale: string },
    c: CommunityRow,
    acceptedTermsVersion: number | null,
    raw: string,
  ) {
    const database = db();
    if (needsNewAcceptance(c.termsVersion, acceptedTermsVersion))
      throw refuse('terms_required', 'Accept the new version of the Community terms before writing.');
    const at = now();
    const [profile, sanctions, last, lists] = await Promise.all([
      readFan(database, fan.tenantId, fan.profileId),
      activeSanctions(database, {
        tenantId: fan.tenantId,
        profileId: fan.profileId,
        accountId: fan.accountId,
        now: at,
      }),
      lastWriteAt(database, fan.tenantId, c.id, fan.profileId),
      moderation!.forTenant(fan.tenantId),
    ]);
    if (!profile) throw problems.invalidFanToken('Profile deleted.');
    // a faixa do banco vale sobre a do token (mudou depois de o token sair)
    if (profile.ageBand !== '18plus')
      throw refuse('age_band', `Only people aged ${AGE_ADULT} or over write in Communities.`);
    // vale aqui a punição do cliente inteiro e a desta Comunidade (a fila grava o lugar do caso como `place`, a
    // Expulsão como `community`; as duas com o id da Comunidade, #951)
    const here = (s: { scope: string; scopeId: string | null }) =>
      s.scope === 'tenant' || ((s.scope === 'community' || s.scope === 'place') && s.scopeId === c.id);
    const blocking = sanctions.find(
      (s) =>
        here(s) &&
        (s.level === 'suspension' ||
          s.level === 'ban' ||
          s.level === 'expulsion' ||
          (s.level === 'mute' && !s.hidden)),
    );
    if (blocking)
      throw refuse('sanctioned', 'You cannot write right now. See your sanctions in your Profile.');
    const shadowMuted = sanctions.some((s) => here(s) && s.level === 'mute' && s.hidden);
    const text = raw.trim();
    const screened = screen(
      text,
      {
        kind: 'wall_post',
        locale: fan.locale,
        rate: { intervalS: WRITE_INTERVAL_S, lastSentAt: last?.getTime() ?? null, now: at.getTime() },
      },
      lists,
    );
    if (screened.reasons.includes('slow_mode'))
      throw new ProblemError(
        429,
        'RATE_LIMITED',
        'Slow down',
        screenNotice(screened, fan.locale) ?? undefined,
        {
          headers: { 'retry-after': String(screened.retryAfterS ?? WRITE_INTERVAL_S) },
        },
      );
    if (screened.action === 'block')
      throw problems.invalidParams(
        [{ path: 'body', message: screenNotice(screened, fan.locale) ?? 'Text not allowed.' }],
        'Text refused by the Community rules.',
      );
    const visibility: 'public' | 'shadow' = screened.action === 'shadow' || shadowMuted ? 'shadow' : 'public';
    const flags = [
      ...screened.reasons,
      ...(screened.suspect ? ['suspect'] : []),
      ...(shadowMuted ? ['muted'] : []),
    ];
    const clocks = await clocksFor(database, fan.tenantId, profile.country, at);
    return { text, visibility, flags, purgeAt: clocks.contentPurgeAt, profile, at, screened, clocks };
  }

  /** Depois de gravar: a Cosmos olha o texto marcado (ou tudo, com a Leitura total), fora do caminho da resposta. */
  function toCosmos(
    fan: { tenantId: string; profileId: string; locale: string },
    communityId: string,
    kind: 'post' | 'comment',
    contentId: string,
    w: Awaited<ReturnType<typeof screenWrite>>,
    log: { warn: (obj: object, msg: string) => void },
  ) {
    if (!deps.cosmos) return;
    void deps.cosmos
      .submit({
        tenantId: fan.tenantId,
        communityId,
        kind,
        contentId,
        profileId: fan.profileId,
        text: w.text,
        locale: fan.locale,
        rules: {
          action: w.visibility === 'shadow' ? 'shadow' : w.screened.action,
          reasons: w.screened.reasons,
          categories: w.screened.categories,
          suspect: w.screened.suspect,
          evasion: w.screened.evasion,
        },
        clocks: async () => w.clocks,
        source: 'filter',
      })
      .catch((err: unknown) => log.warn({ err }, 'comunidades: texto não foi à Cosmos'));
  }

  app.get(
    '/v1/communities/:communityId/posts',
    { config: READ },
    async (request, reply): Promise<CommunityFeed> => {
      const fan = request.fan!;
      const { communityId } = parseInput(CommunityParams, request.params);
      const q = parseInput(FeedQuery, request.query);
      const { c } = await asMember(fan, communityId);
      const at = now();
      const page = await listFeed(db(), {
        tenantId: fan.tenantId,
        communityId,
        viewerProfileId: fan.profileId,
        before: q.before ?? null,
        limit: q.limit,
        since: windowStart(c, at),
        now: at,
      });
      reply.header('x-robots-tag', 'noindex, nofollow');
      return {
        data: { pinned: page.pinned.map(postView), posts: page.posts.map(postView) },
        next: page.posts.length === q.limit ? page.posts[page.posts.length - 1]!.id : null,
      };
    },
  );

  app.post('/v1/communities/:communityId/posts', { config: WRITE }, async (request, reply) => {
    const fan = request.fan!;
    const { communityId } = parseInput(CommunityParams, request.params);
    const body = parseInput(CommunityPostBody, request.body);
    const { c, acceptedTermsVersion } = await asMember(fan, communityId);
    if (!c.memberPosts)
      throw refuse('member_posts_off', 'In this Community, only the staff posts in the Feed.');
    if (body.photo_url && !c.memberPhotos)
      throw problems.invalidParams([
        { path: 'photo_url', message: 'member photos are off in this Community (features.member_photos)' },
      ]);
    const w = await screenWrite(fan, c, acceptedTermsVersion, body.body);
    const saved = await insertPost(db(), {
      tenantId: fan.tenantId,
      communityId,
      author: 'member',
      profileId: fan.profileId,
      body: w.text,
      attachment: body.attachment ? { type: body.attachment.type, id: body.attachment.id } : null,
      visibility: w.visibility,
      flags: w.flags,
      purgeAt: w.purgeAt,
    });
    if (body.photo_url) {
      // a foto fica pendente (só o autor vê) e a moderação roda depois da resposta; lotado, a varredura tenta depois
      const ref = randomUUID();
      await insertPostPhoto(db(), {
        tenantId: fan.tenantId,
        postId: saved.id,
        url: body.photo_url,
        ref,
        now: w.at,
      });
      const database = db();
      scheduleAvatarCheck(
        () =>
          (deps.photoCheck ?? checkPostPhoto)(database, {
            tenantId: fan.tenantId,
            ref,
            locale: fan.locale,
            ageBand: w.profile.ageBand,
            clocks: w.clocks,
          }),
        (err) => request.log.error({ err, tenantId: fan.tenantId }, 'moderação da foto do post falhou'),
      );
    }
    toCosmos(fan, communityId, 'post', saved.id, w, request.log);
    const post = await readPost(db(), fan.tenantId, saved.id, fan.profileId, { now: w.at });
    const res: CommunityPostResponse = { data: postView(post!) };
    return reply.code(201).send(res);
  });

  app.get('/v1/posts/:postId/comments', { config: READ }, async (request): Promise<CommunityComments> => {
    const fan = request.fan!;
    const { postId } = parseInput(PostParams, request.params);
    const q = parseInput(CommentsQuery, request.query);
    await memberPost(fan, postId);
    const rows = await listComments(db(), {
      tenantId: fan.tenantId,
      postId,
      viewerProfileId: fan.profileId,
      after: q.after ?? null,
      limit: q.limit,
      now: now(),
    });
    return { data: rows.map(commentView), next: rows.length === q.limit ? rows[rows.length - 1]!.id : null };
  });

  app.post('/v1/posts/:postId/comments', { config: WRITE }, async (request, reply) => {
    const fan = request.fan!;
    const { postId } = parseInput(PostParams, request.params);
    const body = parseInput(CommunityCommentBody, request.body);
    const { c, acceptedTermsVersion } = await memberPost(fan, postId);
    const w = await screenWrite(fan, c, acceptedTermsVersion, body.body);
    const saved = await insertComment(db(), {
      tenantId: fan.tenantId,
      postId,
      profileId: fan.profileId,
      body: w.text,
      visibility: w.visibility,
      flags: w.flags,
      purgeAt: w.purgeAt,
    });
    toCosmos(fan, c.id, 'comment', saved.id, w, request.log);
    const res: CommunityCommentResponse = {
      data: commentView({
        id: saved.id,
        postId,
        profileId: fan.profileId,
        nickname: w.profile.nickname,
        avatarUrl: null,
        body: w.text,
        visibility: w.visibility,
        createdAt: saved.createdAt,
      }),
    };
    return reply.code(201).send(res);
  });

  for (const [method, on] of [
    ['PUT', true],
    ['DELETE', false],
  ] as const)
    app.route({
      method,
      url: '/v1/posts/:postId/like',
      config: REACT,
      handler: async (request): Promise<CommunityReactionResponse> => {
        const fan = request.fan!;
        const { postId } = parseInput(PostParams, request.params);
        const { post } = await memberPost(fan, postId);
        // o retido (só o autor vê) não recebe curtida de ninguém além do autor, e o próprio autor não precisa
        if (post.visibility !== 'public') throw problems.notFound('Post');
        // suspensão e banimento no cliente barram também a curtida (como a reação no chat); o silêncio só barra texto
        const sanctions = await activeSanctions(db(), {
          tenantId: fan.tenantId,
          profileId: fan.profileId,
          accountId: fan.accountId,
          now: now(),
        });
        if (sanctions.some((x) => x.scope === 'tenant' && (x.level === 'ban' || x.level === 'suspension')))
          throw refuse('sanctioned', 'You cannot take part right now. See your sanctions in your Profile.');
        const likes = await setReaction(db(), {
          tenantId: fan.tenantId,
          postId,
          profileId: fan.profileId,
          on,
        });
        return { data: { liked: on, likes } };
      },
    });
  // ---------------------------------------------------------------------------------------------------------------
  // Voluntário no widget (#951): esconder post ou comentário de membro e silenciar até o teto do cargo (1 h), só nas
  // Comunidades do escopo dele. O cargo, o escopo e as permissões que o Dono mudou vêm do banco a cada pedido.

  /** O torcedor como `Actor` do `check()`, ou `null` sem cargo no cliente. */
  async function staffActor(tenantId: string, profileId: string): Promise<Actor | null> {
    const row = await fanStaffRole(db(), { tenantId, profileId });
    if (!row || !isTenantRole(row.role)) return null;
    const raw: RoleOverrides = {};
    for (const p of row.permissions)
      if (isTenantRole(p.role) && isTenantAction(p.action)) (raw[p.role] ??= {})[p.action] = p.allowed;
    return { kind: 'member', tenantId, role: row.role, scope: row.scope, overrides: normalizeOverrides(raw) };
  }

  const notModerator = () => refuse('not_moderator', 'You do not moderate this Community.');

  /** Confere o cargo para `action` na Comunidade; devolve o `Actor` (o membro da Comunidade já foi conferido). */
  async function requireModerator(
    fan: { tenantId: string; profileId: string },
    communityId: string,
    action: TenantAction,
    durationSec?: number,
  ): Promise<Actor> {
    const actor = await staffActor(fan.tenantId, fan.profileId);
    if (!actor) throw notModerator();
    const r = check(actor, action, {
      tenantId: fan.tenantId,
      community: communityId,
      ...(durationSec === undefined ? {} : { durationSec }),
    });
    if (!r.ok)
      throw r.reason === 'duration'
        ? refuse('over_limit', 'This duration is over the limit of your role.')
        : notModerator();
    return actor;
  }

  const muteMaxMinutes = (actor: Actor, tenantId: string, communityId: string): number | null => {
    const base = { tenantId, community: communityId };
    const longest = [...COMMUNITY_WIDGET_MUTE_MINUTES]
      .reverse()
      .find((m) => check(actor, 'moderation.mute', { ...base, durationSec: m * 60 }).ok);
    return longest ?? null;
  };

  app.get(
    '/v1/communities/:communityId/moderation/me',
    { config: READ },
    async (request): Promise<CommunityModerationMe> => {
      const fan = request.fan!;
      const { communityId } = parseInput(CommunityParams, request.params);
      await asMember(fan, communityId);
      const actor = await staffActor(fan.tenantId, fan.profileId);
      if (!actor) return { data: { role: null, hide: false, mute_max_minutes: null } };
      return {
        data: {
          role: actor.kind === 'member' ? actor.role : null,
          hide: check(actor, 'moderation.hide', { tenantId: fan.tenantId, community: communityId }).ok,
          mute_max_minutes: muteMaxMinutes(actor, fan.tenantId, communityId),
        },
      };
    },
  );

  /** Esconde o conteúdo e registra na auditoria da moderação, com o relógio da ficha do autor. */
  async function hideContent(
    fan: { tenantId: string; profileId: string },
    input: { kind: 'post' | 'comment'; id: string; communityId: string; authorProfileId: string },
  ) {
    const database = db();
    // o relógio é o da ficha do autor; Perfil já excluído, vale a do Voluntário
    const author =
      (await readFan(database, fan.tenantId, input.authorProfileId)) ??
      (await readFan(database, fan.tenantId, fan.profileId));
    if (!author) throw problems.invalidFanToken('Profile deleted.');
    const at = now();
    const clocks = await clocksFor(database, fan.tenantId, author.country, at);
    const ok = await setContentVisibility(database, {
      tenantId: fan.tenantId,
      kind: input.kind,
      id: input.id,
      visibility: 'hidden',
      actor: `fan:${fan.profileId}`,
    });
    if (!ok) throw problems.notFound(input.kind === 'post' ? 'Post' : 'Comment');
    await auditFanEvent(database, {
      tenantId: fan.tenantId,
      actor: { id: `fan:${fan.profileId}`, kind: 'person' },
      action: 'hide',
      clocks,
      subjectProfileId: input.authorProfileId,
      reason: 'communities.volunteer_hide',
      rules: {
        from: 'widget',
        module: 'communities',
        kind: input.kind,
        id: input.id,
        community: input.communityId,
      },
    });
  }

  app.post(
    '/v1/posts/:postId/hide',
    { config: WRITE },
    async (request): Promise<CommunityModerationResult> => {
      const fan = request.fan!;
      const { postId } = parseInput(PostParams, request.params);
      const { c, post } = await memberPost(fan, postId);
      await requireModerator(fan, c.id, 'moderation.hide');
      // o post da equipe e o automático ficam com o console
      if (post.author !== 'member' || !post.profileId)
        throw refuse('staff_target', 'This post is from the staff.');
      await hideContent(fan, {
        kind: 'post',
        id: postId,
        communityId: c.id,
        authorProfileId: post.profileId,
      });
      return { data: { ok: true } };
    },
  );

  app.post(
    '/v1/comments/:commentId/hide',
    { config: WRITE },
    async (request): Promise<CommunityModerationResult> => {
      const fan = request.fan!;
      const { commentId } = parseInput(CommentParams, request.params);
      await gate.requireModule(fan.tenantId);
      const target = await commentTarget(db(), fan.tenantId, commentId);
      if (!target) throw problems.notFound('Comment');
      // o post precisa estar à vista do torcedor (membro e dentro da janela)
      const { c } = await memberPost(fan, target.postId);
      await requireModerator(fan, c.id, 'moderation.hide');
      await hideContent(fan, {
        kind: 'comment',
        id: commentId,
        communityId: c.id,
        authorProfileId: target.profileId,
      });
      return { data: { ok: true } };
    },
  );

  app.post(
    '/v1/communities/:communityId/members/:profileId/mute',
    { config: WRITE },
    async (request, reply) => {
      const fan = request.fan!;
      const { communityId, profileId } = parseInput(CommunityMemberParams, request.params);
      const body = parseInput(CommunityMuteBody, request.body);
      const { c } = await asMember(fan, communityId);
      const durationSec = body.minutes * 60;
      const actor = await requireModerator(fan, c.id, 'moderation.mute', durationSec);
      if (profileId === fan.profileId) throw refuse('staff_target', 'You cannot mute yourself.');
      const database = db();
      const standing = await memberStanding(database, fan.tenantId, c.id, profileId);
      if (!standing.member) throw problems.notFound('Member');
      // quem tem cargo no cliente não é silenciado pelo widget
      if (await fanStaffRole(database, { tenantId: fan.tenantId, profileId }))
        throw refuse('staff_target', 'This member is part of the staff.');
      const target = await readFan(database, fan.tenantId, profileId);
      if (!target) throw problems.notFound('Member');
      const at = now();
      const endsAt = new Date(at.getTime() + durationSec * 1000);
      const problemsFound = checkSanction(
        { level: 'mute', hidden: false, decidedBy: 'person', endsAt: endsAt.getTime(), scopeId: c.id },
        { now: at.getTime(), hiddenEnabled: false, policy: null },
      );
      if (problemsFound.length)
        throw problems.invalidParams(problemsFound.map((p) => ({ path: 'minutes', message: p })));
      const clocks = await clocksFor(database, fan.tenantId, target.country, at);
      await applySanction(database, {
        tenantId: fan.tenantId,
        profileId,
        accountId: null,
        level: 'mute',
        hidden: false,
        // a fila grava o lugar do caso como `place`; o Feed barra o silêncio com o id da Comunidade
        scope: 'place',
        scopeId: c.id,
        reason: 'communities.mute',
        caseId: null,
        actor: { id: `fan:${fan.profileId}`, kind: 'person' },
        endsAt,
        clocks,
        rules: {
          from: 'widget',
          module: 'communities',
          community: c.id,
          role: actor.kind === 'member' ? actor.role : 'galaxie',
          limitSec: actor.kind === 'member' ? (MUTE_LIMIT_SEC[actor.role] ?? null) : null,
        },
        now: at,
      });
      const res: CommunityModerationResult = { data: { ok: true } };
      return reply.code(201).send(res);
    },
  );
}
