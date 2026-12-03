/**
 * Rotas do torcedor nas Comunidades (épico #936, #939), com o token `gft_`:
 *
 * - `GET /v1/communities`: as Comunidades ativas do cliente, com o vínculo do torcedor em cada uma;
 * - `GET /v1/communities/{id}`: a vitrine (nome, Âncora, membros, Modo de entrada, termos em vigor);
 * - `GET /v1/communities/{id}/terms/{versão}`: o texto dos termos no idioma do torcedor;
 * - `POST /v1/communities/{id}/join`, `.../leave` e `.../accept`: entrar, sair e aceitar a versão nova dos termos;
 * - `GET /v1/communities/{id}/games`: os jogos da Âncora com o acesso à Sala do Jogo de cada um (#949), só membros.
 *
 * Nada é público (sem token, nada aparece) e tudo exige o módulo `communities`. A Comunidade arquivada ou suspensa
 * não aparece. Quem decide a entrada é `decideJoin` de `@galaxie/engage`; o banco só lê os fatos e grava.
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  CommunityAcceptBody,
  CommunityGamesQuery,
  CommunityJoinBody,
  CommunityMembersQuery,
  CommunityParams,
  CommunityTermsParams,
  type CommunityDetail,
  type CommunityGameList,
  type CommunityJoinResponse,
  type CommunityList,
  type CommunityMemberList,
  type CommunitySummary,
  type CommunityTerms,
} from '@galaxie/contracts';
import {
  acceptTerms,
  anchorGames,
  fanCommunityViews,
  joinCommunity,
  leaveCommunity,
  listCommunities,
  communityMemberDirectory,
  readCommunity,
  memberStanding,
  readTerms,
  storedRoomStates,
  tenant,
  type CommunityFanView,
  type CommunityRow,
  type Database,
} from '@galaxie/db';
import { decideJoin, inviteUsable, needsNewAcceptance, roomWindow } from '@galaxie/engage';
import { eq, sql } from 'drizzle-orm';
import { ProblemError, problems } from '../errors.js';
import { parseInput } from '../util.js';
import { readTenantConfig, tenantHasLiveChat } from '../chat/rooms.js';
import { ChatSettings } from '../chat/settings.js';

export interface CommunityRoutesDeps {
  db: Database | undefined;
  now?: (() => Date) | undefined;
  /** Padrão da Galaxie para a janela das Salas do Jogo; sem ele, lido do painel como no chat. */
  chatSettings?: ChatSettings | undefined;
}

/** Ler e entrar: 13 a 17 lê e reage, sem escrever. O portão de idade decide pela ficha do país. */
const READ = { fan: true, age: 'read' } as const;
/** Sair nunca depende da autorização do responsável: é proteção. */
const SAFETY = { fan: true, age: 'safety' } as const;

const termsLang = (locale: string): 'pt' | 'es' | 'en' =>
  locale.startsWith('pt') ? 'pt' : locale.startsWith('es') ? 'es' : 'en';

export function communitySummary(c: CommunityRow, view: CommunityFanView | undefined): CommunitySummary {
  const membership = view?.membership ?? null;
  const accepted = view?.acceptedTermsVersion ?? null;
  return {
    id: c.id,
    name: c.name,
    anchor: { type: c.anchorType, id: c.anchorId, sport: c.sport },
    join_mode: c.joinMode,
    members: c.members,
    terms_version: c.termsVersion,
    me: {
      membership,
      pending_request: view?.pendingRequest ?? false,
      accepted_terms_version: accepted,
      needs_acceptance: membership === 'active' && needsNewAcceptance(c.termsVersion, accepted),
    },
  };
}

/** Módulo do cliente (guardado por 10 s: ligar e desligar vale em até 10 s) e a Comunidade ativa. */
export class CommunityGate {
  private readonly modules = new Map<string, { at: number; value: Promise<boolean> }>();
  constructor(private readonly database: Database | undefined) {}

  db(): Database {
    if (!this.database) throw problems.degraded('Database not configured.');
    return this.database;
  }

  async requireModule(tenantId: string): Promise<void> {
    const hit = this.modules.get(tenantId);
    let value = hit && Date.now() - hit.at < 10_000 ? hit.value : undefined;
    if (!value) {
      value = this.db()
        // módulo ligado e tenant em estado com acesso (F3, máquina de estados): trial, active e past_due
        .select({
          ok: sql<boolean>`'communities' = any(${tenant.modules}) and ${tenant.state} in ('trial', 'active', 'past_due')`,
        })
        .from(tenant)
        .where(eq(tenant.id, tenantId))
        .limit(1)
        .then(([row]) => row?.ok === true);
      value.catch(() => this.modules.delete(tenantId));
      if (this.modules.size > 10_000) this.modules.clear();
      this.modules.set(tenantId, { at: Date.now(), value });
    }
    if (!(await value)) throw problems.moduleNotInPlan('communities');
  }

  /** A Comunidade ativa do cliente, senão 404 (arquivada e suspensa não aparecem). */
  async activeCommunity(tenantId: string, id: string, locale: string): Promise<CommunityRow> {
    const c = await readCommunity(this.db(), tenantId, id, locale);
    if (!c || c.state !== 'active') throw problems.notFound('Community');
    return c;
  }
}

export async function communityRoutes(app: FastifyInstance, deps: CommunityRoutesDeps): Promise<void> {
  const now = () => deps.now?.() ?? new Date();
  const db = () => {
    if (!deps.db) throw problems.degraded('Database not configured.');
    return deps.db;
  };

  const gate = new CommunityGate(deps.db);
  const chatSettings = deps.chatSettings ?? new ChatSettings(deps.db);
  const requireCommunities = (tenantId: string) => gate.requireModule(tenantId);
  const activeCommunity = (tenantId: string, id: string, locale: string) =>
    gate.activeCommunity(tenantId, id, locale);

  const noIndex = (reply: FastifyReply) => reply.header('x-robots-tag', 'noindex, nofollow');

  app.get('/v1/communities', { config: READ }, async (request, reply): Promise<CommunityList> => {
    const fan = request.fan!;
    await requireCommunities(fan.tenantId);
    const rows = await listCommunities(db(), fan.tenantId, { states: ['active'], locale: fan.locale });
    const views = await fanCommunityViews(
      db(),
      fan.tenantId,
      fan.profileId,
      rows.map((r) => r.id),
    );
    noIndex(reply);
    return { data: rows.map((r) => communitySummary(r, views.get(r.id))) };
  });

  app.get(
    '/v1/communities/:communityId',
    { config: READ },
    async (request, reply): Promise<CommunityDetail> => {
      const fan = request.fan!;
      const { communityId } = parseInput(CommunityParams, request.params);
      await requireCommunities(fan.tenantId);
      const c = await activeCommunity(fan.tenantId, communityId, fan.locale);
      const view = (await fanCommunityViews(db(), fan.tenantId, fan.profileId, [c.id])).get(c.id);
      noIndex(reply);
      return {
        data: {
          ...communitySummary(c, view),
          features: { member_posts: c.memberPosts, chat: c.chatEnabled, member_photos: c.memberPhotos },
        },
      };
    },
  );

  app.get(
    '/v1/communities/:communityId/terms/:version',
    { config: READ },
    async (request, reply): Promise<CommunityTerms> => {
      const fan = request.fan!;
      const { communityId, version } = parseInput(CommunityTermsParams, request.params);
      await requireCommunities(fan.tenantId);
      await activeCommunity(fan.tenantId, communityId, fan.locale);
      const terms = await readTerms(db(), fan.tenantId, communityId, version);
      if (!terms) throw problems.notFound('Terms version');
      noIndex(reply);
      return {
        data: {
          version: terms.version,
          text: terms.body[termsLang(fan.locale)],
          published_at: terms.publishedAt.toISOString(),
        },
      };
    },
  );

  app.get(
    '/v1/communities/:communityId/games',
    { config: READ },
    async (request, reply): Promise<CommunityGameList> => {
      const fan = request.fan!;
      const { communityId } = parseInput(CommunityParams, request.params);
      const q = parseInput(CommunityGamesQuery, request.query);
      await requireCommunities(fan.tenantId);
      const c = await activeCommunity(fan.tenantId, communityId, fan.locale);
      const standing = await memberStanding(db(), fan.tenantId, communityId, fan.profileId);
      if (!standing.member)
        throw new ProblemError(409, 'CONFLICT', 'Members only', 'Join the Community to see the games.', {
          errors: [{ path: 'refusal', message: 'not_member' }],
        });
      const at = now();
      const games = await anchorGames(db(), {
        anchorType: c.anchorType,
        anchorId: c.anchorId,
        now: at,
        days: q.days,
        limit: q.limit,
      });
      // sem o Chat ao vivo no cliente, o acesso à sala não aparece (#1018)
      const chat = games.length > 0 && (await tenantHasLiveChat(db(), fan.tenantId));
      const [stored, cfg, g] = chat
        ? await Promise.all([
            storedRoomStates(
              db(),
              fan.tenantId,
              games.map((e) => e.id),
            ),
            readTenantConfig(db(), fan.tenantId),
            chatSettings.get(),
          ])
        : [null, null, null];
      noIndex(reply);
      return {
        data: games.map((e) => {
          let room: CommunityGameList['data'][number]['room'] = null;
          if (stored && cfg && g) {
            // a mesma janela da leitura da sala (GET /v1/chat/rooms/{jogo}): sem sala ainda, ela nasceria aberta
            const w = roomWindow({
              storedState: stored.get(e.id) ?? 'open',
              event: {
                startsAt: e.startsAt.getTime(),
                endsAtExpected: e.endsAtExpected.getTime(),
                status: e.status,
                updatedAt: e.updatedAt.getTime(),
              },
              openBeforeMinutes: cfg.openBeforeMinutes ?? g.openBeforeMinutes,
              closeAfterMinutes: cfg.closeAfterMinutes ?? g.closeAfterMinutes,
              now: at.getTime(),
            });
            room = {
              state: w.state,
              opens_at: new Date(w.opensAt).toISOString(),
              closes_at: new Date(w.closesAt).toISOString(),
              href: `/v1/chat/rooms/${e.id}`,
            };
          }
          return {
            fixture_id: e.id,
            sport: e.sport,
            competition: e.competitionId ? { id: e.competitionId, name: e.competitionName } : null,
            starts_at: e.startsAt.toISOString(),
            status: e.status,
            participants: e.participants,
            room,
          };
        }),
      };
    },
  );

  /** Página da lista de membros: `<joined_at ISO>_<profile_id>`, em base64url. */
  const memberCursor = {
    encode: (m: { joinedAt: Date; profileId: string }) =>
      Buffer.from(`${m.joinedAt.toISOString()}_${m.profileId}`).toString('base64url'),
    decode: (value: string) => {
      const [at, id] = Buffer.from(value, 'base64url').toString().split('_');
      const joinedAt = new Date(at ?? '');
      if (Number.isNaN(joinedAt.getTime()) || !/^[0-9a-f-]{36}$/i.test(id ?? ''))
        throw problems.invalidParams([{ path: 'cursor', message: 'Invalid cursor.' }]);
      return { joinedAt, profileId: id! };
    },
  };

  app.get(
    '/v1/communities/:communityId/members',
    { config: READ },
    async (request, reply): Promise<CommunityMemberList> => {
      const fan = request.fan!;
      const { communityId } = parseInput(CommunityParams, request.params);
      const q = parseInput(CommunityMembersQuery, request.query);
      await requireCommunities(fan.tenantId);
      await activeCommunity(fan.tenantId, communityId, fan.locale);
      const standing = await memberStanding(db(), fan.tenantId, communityId, fan.profileId);
      if (!standing.member)
        throw new ProblemError(409, 'CONFLICT', 'Members only', 'Join the Community to see the members.', {
          errors: [{ path: 'refusal', message: 'not_member' }],
        });
      const page = await communityMemberDirectory(db(), {
        tenantId: fan.tenantId,
        communityId,
        limit: q.limit + 1,
        after: q.cursor ? memberCursor.decode(q.cursor) : undefined,
      });
      const more = page.members.length > q.limit;
      const members = page.members.slice(0, q.limit);
      noIndex(reply);
      return {
        total: page.total,
        data: members.map((m) => ({
          profile_id: m.profileId,
          nickname: m.nickname,
          avatar_url: m.avatarUrl,
          joined_at: m.joinedAt.toISOString(),
        })),
        next: more ? memberCursor.encode(members[members.length - 1]!) : null,
      };
    },
  );

  app.post(
    '/v1/communities/:communityId/join',
    { config: READ },
    async (request): Promise<CommunityJoinResponse> => {
      const fan = request.fan!;
      const { communityId } = parseInput(CommunityParams, request.params);
      const body = parseInput(CommunityJoinBody, request.body ?? {});
      await requireCommunities(fan.tenantId);
      await activeCommunity(fan.tenantId, communityId, fan.locale);
      const decision = await joinCommunity(
        db(),
        {
          tenantId: fan.tenantId,
          communityId,
          profileId: fan.profileId,
          acceptedTermsVersion: body.accepted_terms_version ?? null,
          inviteCode: body.invite_code ?? null,
          now: now(),
        },
        decideJoin,
        inviteUsable,
      );
      if (!decision.ok)
        throw new ProblemError(409, 'CONFLICT', 'Join refused', `Join refused: ${decision.refusal}.`, {
          errors: [{ path: 'refusal', message: decision.refusal }],
        });
      return { data: { result: decision.result } };
    },
  );

  app.post('/v1/communities/:communityId/leave', { config: SAFETY }, async (request, reply) => {
    const fan = request.fan!;
    const { communityId } = parseInput(CommunityParams, request.params);
    await requireCommunities(fan.tenantId);
    // sair vale até de Comunidade arquivada (o vínculo continua lá)
    const c = await readCommunity(db(), fan.tenantId, communityId);
    if (!c) throw problems.notFound('Community');
    await leaveCommunity(db(), { tenantId: fan.tenantId, communityId, profileId: fan.profileId, now: now() });
    return reply.status(204).send();
  });

  app.post('/v1/communities/:communityId/accept', { config: READ }, async (request, reply) => {
    const fan = request.fan!;
    const { communityId } = parseInput(CommunityParams, request.params);
    const { version } = parseInput(CommunityAcceptBody, request.body);
    await requireCommunities(fan.tenantId);
    const c = await activeCommunity(fan.tenantId, communityId, fan.locale);
    // só a versão em vigor: aceitar uma antiga não libera a escrita
    if (c.termsVersion !== version) throw problems.notFound('Terms version');
    const ok = await acceptTerms(db(), {
      tenantId: fan.tenantId,
      communityId,
      profileId: fan.profileId,
      version,
      now: now(),
    });
    if (!ok) throw problems.notFound('Terms version');
    return reply.status(204).send();
  });
}
