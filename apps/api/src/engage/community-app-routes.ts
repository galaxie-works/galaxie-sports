/**
 * App da Comunidade (#1029).
 *
 * Do servidor do cliente (chave secreta, módulo `communities`):
 * - `GET` e `PUT /v1/community-app/site`: o subdomínio, a marca e a página de login do cliente;
 * - `POST /v1/community-app/handoffs`: troca os tokens `gft_` da Conta por um código de uso único (60 s), para
 *   mandar o torcedor ao app sem o token passar pela URL.
 *
 * Do servidor do app (`/internal/community-app/*`, chave própria em `COMMUNITY_APP_KEY_HASHES`):
 * - resolver o host no site do cliente, trocar o código por uma sessão (30 dias), listar os Perfis da sessão, emitir o
 *   `gft_` do Perfil escolhido e encerrar a sessão. Perfil menor de 13 nunca entra; cliente sem o módulo, também não.
 *
 * Da Galaxie (`/internal/admin`, chave administrativa): ligar o domínio do próprio cliente.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import * as z from 'zod';
import {
  CommunityAppHandoffBody,
  CommunityAppSiteBody,
  type CommunityAppHandoffResponse,
  type CommunityAppSite,
  type CommunityAppSiteResponse,
} from '@galaxie/contracts';
import {
  APP_HANDOFF_MAX_PROFILES,
  CommunityAppError,
  communityAppSessionProfiles,
  createCommunityAppHandoff,
  getCommunityAppSession,
  getCommunityAppSite,
  getWidget,
  isOriginAllowed,
  redeemCommunityAppHandoff,
  resolveCommunityAppHost,
  revokeCommunityAppSession,
  saveCommunityAppSite,
  setCommunityAppCustomHost,
  verifyPublishableKey,
  type CommunityAppResolved,
  type CommunityAppSiteView,
  type Database,
} from '@galaxie/db';
import type { AdminGuard } from '../admin/guard.js';
import { problems } from '../errors.js';
import { parseInput } from '../util.js';
import type { FanRevocations, FanTokenTtl } from './fan-auth.js';
import type { FanTokenSigner } from './fan-token.js';
import { readFan } from './fans.js';

export const COMMUNITY_APP_KEY_HEADER = 'x-galaxie-app-key';
export const COMMUNITY_APP_KEY_RE = /^gs_app_[A-Za-z0-9_-]{43}$/;

export interface CommunityAppDeps {
  db: Database | undefined;
  signer: FanTokenSigner | null;
  revocations: FanRevocations;
  /** Domínio base dos subdomínios do app (ex.: `comunidade.galaxiesports.com`); sem ele, o app fica desligado. */
  baseDomain: string | undefined;
  now?: () => Date;
}

const siteUrl = (site: Pick<CommunityAppSiteView, 'slug'>, baseDomain: string) =>
  `https://${site.slug}.${baseDomain}`;

function siteBody(site: CommunityAppSiteView, baseDomain: string): CommunityAppSite {
  return {
    slug: site.slug,
    url: siteUrl(site, baseDomain),
    custom_host: site.customHost,
    custom_host_state: site.customHostState,
    brand_name: site.brandName,
    logo_url: site.logoUrl,
    primary_color: site.primaryColor,
    accent_color: site.accentColor,
    login_url: site.loginUrl,
    publishable_key: site.publishableKey,
    shop_widget_id: site.shopWidgetId,
    default_locale: site.defaultLocale as CommunityAppSite['default_locale'],
    enabled: site.enabled,
    updated_at: site.updatedAt.toISOString(),
  };
}

function communitiesTenant(request: FastifyRequest) {
  const tenant = request.tenant;
  if (!tenant || tenant.keyKind !== 'secret' || !tenant.keyPrefix)
    throw problems.invalidKey('Use the secret key in the x-galaxie-key header, on your server.');
  if (!tenant.modules.includes('communities')) throw problems.moduleNotInPlan('communities');
  return tenant;
}

/** Rotas `/v1/community-app/*` (servidor do cliente). Ficam no escopo autenticado, junto das do torcedor. */
export async function communityAppRoutes(app: FastifyInstance, deps: CommunityAppDeps): Promise<void> {
  const now = deps.now ?? (() => new Date());
  const db = () => {
    if (!deps.db) throw problems.degraded('Database not configured.');
    return deps.db;
  };
  const baseDomain = () => {
    if (!deps.baseDomain) throw problems.degraded('Community App not configured (COMMUNITY_APP_DOMAIN).');
    return deps.baseDomain;
  };
  const noStore = { 'cache-control': 'no-store' };

  app.get('/v1/community-app/site', { config: { authenticated: true } }, async (request, reply) => {
    const tenant = communitiesTenant(request);
    const site = await getCommunityAppSite(db(), tenant.tenantId);
    const res: CommunityAppSiteResponse = { data: site ? siteBody(site, baseDomain()) : null };
    return reply.headers(noStore).send(res);
  });

  app.put('/v1/community-app/site', { config: { authenticated: true } }, async (request, reply) => {
    const tenant = communitiesTenant(request);
    const body = parseInput(CommunityAppSiteBody, request.body);
    if (body.publishable_key !== null) {
      // a chave vai para o navegador: tem de ser deste cliente, de produção, sem widget e aceitar a origem do app
      const verified = await verifyPublishableKey(db(), body.publishable_key);
      const origin = siteUrl({ slug: body.slug }, baseDomain());
      const local = /^(localhost|.*\.localhost)$/.test(baseDomain());
      const problem =
        !verified || verified.tenantId !== tenant.tenantId
          ? 'Unknown or revoked publishable key of this client.'
          : verified.widgetId
            ? 'Use a site publishable key, not one bound to a widget.'
            : verified.env !== 'live' && !local
              ? 'Use a live publishable key.'
              : !isOriginAllowed(
                    local ? origin.replace('https://', 'http://') : origin,
                    verified.allowedOrigins,
                  )
                ? `Add ${origin} to the allowed origins of this publishable key.`
                : null;
      if (problem) throw problems.invalidParams([{ path: 'publishable_key', message: problem }], problem);
    }
    if (body.shop_widget_id !== null) {
      const w = await getWidget(db(), body.shop_widget_id);
      if (!w || w.tenantId !== tenant.tenantId || w.archivedAt || w.kind !== 'shop_the_game')
        throw problems.invalidParams(
          [{ path: 'shop_widget_id', message: 'Use an active "shop_the_game" widget of this client.' }],
          'Unknown Shopping widget.',
        );
    }
    try {
      const site = await saveCommunityAppSite(db(), tenant.tenantId, {
        slug: body.slug,
        brandName: body.brand_name,
        logoUrl: body.logo_url,
        primaryColor: body.primary_color.toUpperCase(),
        accentColor: body.accent_color?.toUpperCase() ?? null,
        loginUrl: body.login_url,
        publishableKey: body.publishable_key,
        shopWidgetId: body.shop_widget_id,
        defaultLocale: body.default_locale,
        enabled: body.enabled,
      });
      const res: CommunityAppSiteResponse = { data: siteBody(site, baseDomain()) };
      return reply.headers(noStore).send(res);
    } catch (err) {
      if (err instanceof CommunityAppError && err.code === 'slug_taken')
        throw problems.conflict('This subdomain is used by another client.');
      throw err;
    }
  });

  app.post('/v1/community-app/handoffs', { config: { authenticated: true } }, async (request, reply) => {
    const tenant = communitiesTenant(request);
    const body = parseInput(CommunityAppHandoffBody, request.body);
    if (!deps.signer) throw problems.degraded('Fan tokens not configured (FAN_TOKEN_SECRET).');
    const site = await getCommunityAppSite(db(), tenant.tenantId);
    if (!site || !site.enabled) throw problems.conflict('Set up and enable the Community App site first.');
    let accountId: string | null = null;
    const profileIds: string[] = [];
    for (const [i, token] of body.tokens.entries()) {
      const claims = deps.signer.verify(token);
      const bad = (message: string) =>
        problems.invalidParams([{ path: `tokens.${i}`, message }], 'Invalid fan token.');
      if (!claims || claims.tenantId !== tenant.tenantId)
        throw bad('Invalid or expired token of this client.');
      if (accountId !== null && claims.accountId !== accountId)
        throw bad('All tokens must be of the same Account.');
      accountId = claims.accountId;
      if (await deps.revocations.isRevoked(claims.tenantId, claims.profileId).catch(() => false))
        throw bad('Profile deleted.');
      // menor de 13 não entra no app; os outros Perfis da Conta seguem
      if (claims.ageBand === 'under13' || profileIds.includes(claims.profileId)) continue;
      profileIds.push(claims.profileId);
    }
    if (!accountId || !profileIds.length)
      throw problems.invalidParams(
        [{ path: 'tokens', message: 'No Profile aged 13 or older.' }],
        'No Profile can enter the Community App.',
      );
    const handoff = await createCommunityAppHandoff(db(), {
      tenantId: tenant.tenantId,
      accountId,
      profileIds: profileIds.slice(0, APP_HANDOFF_MAX_PROFILES),
      now: now(),
    });
    const url = new URL('/entrar', siteUrl(site, baseDomain()));
    url.searchParams.set('code', handoff.code);
    if (body.return_to) url.searchParams.set('return_to', body.return_to);
    const res: CommunityAppHandoffResponse = {
      data: {
        code: handoff.code,
        expires_at: handoff.expiresAt.toISOString(),
        url: url.toString(),
        profiles: profileIds.length,
      },
    };
    return reply.code(201).headers(noStore).send(res);
  });
}

const HostBody = z.strictObject({ host: z.string().min(1).max(253) });
const RedeemBody = HostBody.extend({ code: z.string().max(200) });
const SessionBody = HostBody.extend({ session: z.string().max(200) });
const TokenBody = SessionBody.extend({ profile_id: z.uuid() });
const CustomHostBody = z.strictObject({
  host: z
    .string()
    .toLowerCase()
    .regex(/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/, 'use a hostname')
    .nullable(),
  state: z.enum(['pending', 'active']).default('pending'),
});

export interface CommunityAppInternalDeps extends CommunityAppDeps {
  guard: AdminGuard;
  ttl: FanTokenTtl;
  /** Chave administrativa: liga as rotas `/internal/admin/...` do app. */
  adminGuard?: AdminGuard;
}

/** Resposta do host resolvido: o que o servidor do app precisa para montar a tela, sem nada secreto. */
function resolvedBody(site: CommunityAppResolved) {
  return {
    tenant_id: site.tenantId,
    slug: site.slug,
    brand_name: site.brandName,
    logo_url: site.logoUrl,
    primary_color: site.primaryColor,
    accent_color: site.accentColor,
    login_url: site.loginUrl,
    publishable_key: site.publishableKey,
    shop_widget_id: site.shopping ? site.shopWidgetId : null,
    default_locale: site.defaultLocale,
    modules: {
      gamification: site.gamification,
      shopping: site.shopping,
      live_chat: site.liveChat,
    },
  };
}

/** Rotas `/internal/community-app/*` (servidor do app), com a chave do app e a allowlist de IP. */
export async function communityAppInternalRoutes(
  app: FastifyInstance,
  deps: CommunityAppInternalDeps,
): Promise<void> {
  const now = deps.now ?? (() => new Date());
  const db = () => {
    if (!deps.db) throw problems.degraded('Database not configured.');
    return deps.db;
  };
  const config = { admin: true } as const;
  app.addHook('onSend', async (_request, reply) => {
    reply.header('cache-control', 'no-store');
  });

  /** O site do host, com o módulo no plano. Host desconhecido ou sem o módulo: 404 (o app mostra "não encontrado"). */
  const siteOf = async (host: string) => {
    if (!deps.baseDomain) throw problems.degraded('Community App not configured (COMMUNITY_APP_DOMAIN).');
    const site = await resolveCommunityAppHost(db(), host, deps.baseDomain);
    if (!site || !site.communities) throw problems.notFound('Community App');
    return site;
  };

  const sessionOf = async (body: { host: string; session: string }) => {
    const site = await siteOf(body.host);
    const session = await getCommunityAppSession(db(), {
      tenantId: site.tenantId,
      session: body.session,
      now: now(),
    });
    if (!session) throw problems.invalidFanToken('Session expired. Sign in again.');
    return { site, session };
  };

  const profilesBody = async (tenantId: string, accountId: string, ids: string[]) =>
    (await communityAppSessionProfiles(db(), { tenantId, accountId, profileIds: ids }))
      .filter((p) => p.ageBand !== 'under13')
      .map((p) => ({
        profile_id: p.profileId,
        nickname: p.nickname,
        avatar_url: p.avatarUrl,
        age_band: p.ageBand,
      }));

  app.register(async (scoped) => {
    scoped.addHook('onRequest', async (request) => deps.guard.check(request));

    scoped.post('/internal/community-app/sites/resolve', { config }, async (request) => {
      const body = parseInput(HostBody, request.body);
      return { data: resolvedBody(await siteOf(body.host)) };
    });

    scoped.post('/internal/community-app/sessions', { config }, async (request, reply) => {
      const body = parseInput(RedeemBody, request.body);
      const site = await siteOf(body.host);
      const redeemed = await redeemCommunityAppHandoff(db(), {
        tenantId: site.tenantId,
        code: body.code,
        now: now(),
      });
      if (!redeemed)
        throw problems.invalidParams(
          [{ path: 'code', message: 'Code invalid, used or expired.' }],
          'Sign in again on the client site.',
        );
      const profiles = await profilesBody(site.tenantId, redeemed.accountId, redeemed.profileIds);
      return reply.code(201).send({
        data: { session: redeemed.session, expires_at: redeemed.expiresAt.toISOString(), profiles },
      });
    });

    scoped.post('/internal/community-app/sessions/profiles', { config }, async (request) => {
      const { site, session } = await sessionOf(parseInput(SessionBody, request.body));
      return {
        data: {
          expires_at: session.expiresAt.toISOString(),
          profiles: await profilesBody(site.tenantId, session.accountId, session.profileIds),
        },
      };
    });

    scoped.post('/internal/community-app/sessions/token', { config }, async (request, reply) => {
      const body = parseInput(TokenBody, request.body);
      const { site, session } = await sessionOf(body);
      if (!deps.signer) throw problems.degraded('Fan tokens not configured (FAN_TOKEN_SECRET).');
      if (!session.profileIds.includes(body.profile_id)) throw problems.notFound('Profile');
      const profile = await readFan(db(), site.tenantId, body.profile_id);
      if (!profile || profile.accountId !== session.accountId) throw problems.notFound('Profile');
      if (await deps.revocations.isRevoked(site.tenantId, body.profile_id).catch(() => false))
        throw problems.notFound('Profile');
      if (profile.ageBand === 'under13')
        throw problems.fanAgeRestricted('Profiles under 13 cannot use the Community App.', {
          reason: 'under_min_age',
        });
      const ttl = await deps.ttl.seconds();
      const issued = deps.signer.issue(
        {
          tenantId: site.tenantId,
          accountId: profile.accountId,
          profileId: profile.profileId,
          ageBand: profile.ageBand,
          country: profile.country,
          locale: profile.locale,
          holderAdult: profile.holderAdult,
          surface: 'web',
        },
        ttl,
      );
      return reply.code(201).send({
        data: {
          token: issued.token,
          expires_at: issued.expiresAt.toISOString(),
          expires_in: ttl,
          profile_id: profile.profileId,
        },
      });
    });

    scoped.post('/internal/community-app/sessions/revoke', { config }, async (request, reply) => {
      const body = parseInput(SessionBody, request.body);
      const site = await siteOf(body.host);
      await revokeCommunityAppSession(db(), { tenantId: site.tenantId, session: body.session, now: now() });
      return reply.code(204).send();
    });
  });

  const adminGuard = deps.adminGuard;
  if (adminGuard)
    app.register(async (scoped) => {
      scoped.addHook('onRequest', async (request) => adminGuard.check(request));
      scoped.put<{ Params: { id: string } }>(
        '/internal/admin/tenants/:id/community-app/custom-host',
        { config },
        async (request) => {
          const id = parseInput(z.object({ id: z.uuid() }), request.params).id;
          const body = parseInput(CustomHostBody, request.body);
          try {
            const site = await setCommunityAppCustomHost(db(), id, body.host, body.host ? body.state : null);
            return {
              data: { tenant_id: id, custom_host: site.customHost, custom_host_state: site.customHostState },
            };
          } catch (err) {
            if (err instanceof CommunityAppError && err.code === 'no_site')
              throw problems.notFound('Community App site');
            if (err instanceof CommunityAppError && err.code === 'host_taken')
              throw problems.conflict('This host is used by another client.');
            throw err;
          }
        },
      );
    });
}
