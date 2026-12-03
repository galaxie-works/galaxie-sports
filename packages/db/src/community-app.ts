/**
 * App da Comunidade (#1029): o site de cada cliente, o código de entrada e a sessão do torcedor no app.
 *
 * Os segredos (código e sessão) saem daqui uma vez e só o hash fica no banco. O código vale 60 s e uma vez só; a
 * sessão vale 30 dias, ou até o torcedor sair, e só serve no cliente que a criou.
 */
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import {
  communityAppHandoff,
  communityAppSession,
  communityAppSite,
  type CommunityAppHostState,
} from './schema/community.js';

export const APP_HANDOFF_PREFIX = 'gch_';
export const APP_SESSION_PREFIX = 'gcs_';
export const APP_HANDOFF_TTL_MS = 60_000;
export const APP_SESSION_TTL_MS = 30 * 24 * 3_600_000;
/** Perfis de uma Conta num código: o bastante para uma família, sem virar uma lista sem fim. */
export const APP_HANDOFF_MAX_PROFILES = 8;

const SECRET_RE = /^[A-Za-z0-9_-]{43}$/;

export class CommunityAppError extends Error {
  constructor(readonly code: 'slug_taken' | 'host_taken' | 'no_site') {
    super(code);
    this.name = 'CommunityAppError';
  }
}

const hashSecret = (secret: string) => createHash('sha256').update(secret).digest('base64url');
const newSecret = () => randomBytes(32).toString('base64url');

/** O segredo sem o prefixo, se tiver o formato; senão null (nem chega ao banco). */
function bareSecret(value: string, prefix: string): string | null {
  if (!value.startsWith(prefix)) return null;
  const bare = value.slice(prefix.length);
  return SECRET_RE.test(bare) ? bare : null;
}

export interface CommunityAppSiteInput {
  slug: string;
  brandName: string;
  logoUrl: string | null;
  primaryColor: string;
  accentColor: string | null;
  loginUrl: string;
  /** Chave publicável (pública) que o navegador usa no app; null até o cliente informar. */
  publishableKey: string | null;
  /** Widget `shop_the_game` da aba Shopping; null = sem a aba. */
  shopWidgetId: string | null;
  defaultLocale: string;
  enabled: boolean;
}

export interface CommunityAppSiteView extends CommunityAppSiteInput {
  tenantId: string;
  customHost: string | null;
  customHostState: CommunityAppHostState | null;
  updatedAt: Date;
}

/** O site resolvido pelo host, com o que o app precisa saber do cliente. */
export interface CommunityAppResolved extends CommunityAppSiteView {
  /** O cliente tem acesso (estado com acesso) e o módulo Comunidades no plano. */
  communities: boolean;
  gamification: boolean;
  shopping: boolean;
  liveChat: boolean;
}

const siteColumns = {
  tenantId: communityAppSite.tenantId,
  slug: communityAppSite.slug,
  customHost: communityAppSite.customHost,
  customHostState: communityAppSite.customHostState,
  brandName: communityAppSite.brandName,
  logoUrl: communityAppSite.logoUrl,
  primaryColor: communityAppSite.primaryColor,
  accentColor: communityAppSite.accentColor,
  loginUrl: communityAppSite.loginUrl,
  publishableKey: communityAppSite.publishableKey,
  shopWidgetId: communityAppSite.shopWidgetId,
  defaultLocale: communityAppSite.defaultLocale,
  enabled: communityAppSite.enabled,
  updatedAt: communityAppSite.updatedAt,
};

export async function getCommunityAppSite(
  db: Database,
  tenantId: string,
): Promise<CommunityAppSiteView | null> {
  const [row] = await db
    .select(siteColumns)
    .from(communityAppSite)
    .where(eq(communityAppSite.tenantId, tenantId));
  return row ?? null;
}

const isUniqueViolation = (err: unknown, constraint: string): boolean => {
  // o drizzle embrulha o erro do postgres em `cause`
  for (let e = err; e && typeof e === 'object'; e = (e as { cause?: unknown }).cause) {
    const x = e as { code?: string; constraint_name?: string; constraint?: string };
    if (x.code === '23505' && (x.constraint_name ?? x.constraint) === constraint) return true;
  }
  return false;
};

/** Grava o site do cliente (cria ou troca). Subdomínio de outro cliente: `slug_taken`. */
export async function saveCommunityAppSite(
  db: Database,
  tenantId: string,
  input: CommunityAppSiteInput,
): Promise<CommunityAppSiteView> {
  try {
    await db
      .insert(communityAppSite)
      .values({ tenantId, ...input })
      .onConflictDoUpdate({
        target: communityAppSite.tenantId,
        set: { ...input, updatedAt: sql`now()` },
      });
  } catch (err) {
    if (isUniqueViolation(err, 'app_site_slug_uq')) throw new CommunityAppError('slug_taken');
    throw err;
  }
  return (await getCommunityAppSite(db, tenantId))!;
}

/**
 * Liga, confirma ou tira o domínio do próprio cliente (só a Galaxie, pelo `/internal/admin`). `pending` até o
 * certificado sair; só `active` resolve.
 */
export async function setCommunityAppCustomHost(
  db: Database,
  tenantId: string,
  host: string | null,
  state: CommunityAppHostState | null,
): Promise<CommunityAppSiteView> {
  try {
    const done = await db
      .update(communityAppSite)
      .set({ customHost: host, customHostState: host ? (state ?? 'pending') : null, updatedAt: sql`now()` })
      .where(eq(communityAppSite.tenantId, tenantId))
      .returning({ tenantId: communityAppSite.tenantId });
    if (!done.length) throw new CommunityAppError('no_site');
  } catch (err) {
    if (isUniqueViolation(err, 'app_site_custom_host_uq')) throw new CommunityAppError('host_taken');
    throw err;
  }
  return (await getCommunityAppSite(db, tenantId))!;
}

/**
 * O site do host pedido: `<slug>.<baseDomain>` ou o domínio ativo do cliente. Site desligado ou host desconhecido:
 * null. O host chega minúsculo e sem porta.
 */
export async function resolveCommunityAppHost(
  db: Database,
  host: string,
  baseDomain: string,
): Promise<CommunityAppResolved | null> {
  const h = host.trim().toLowerCase().replace(/\.$/, '');
  const suffix = `.${baseDomain.toLowerCase()}`;
  const slug = h.endsWith(suffix) ? h.slice(0, -suffix.length) : null;
  if (slug !== null && (!slug || slug.includes('.'))) return null;
  const where =
    slug !== null
      ? eq(communityAppSite.slug, slug)
      : and(eq(communityAppSite.customHost, h), eq(communityAppSite.customHostState, 'active'));
  const [row] = await db
    .select({
      ...siteColumns,
      modules: sql<string[]>`t.modules`,
      access: sql<boolean>`t.state in ('trial', 'active', 'past_due')`,
    })
    .from(communityAppSite)
    .innerJoin(sql`api.tenant t`, sql`t.id = ${communityAppSite.tenantId}`)
    .where(and(where, eq(communityAppSite.enabled, true)));
  if (!row) return null;
  const { modules, access, ...site } = row;
  const has = (m: string) => access && modules.includes(m);
  return {
    ...site,
    communities: has('communities'),
    gamification: has('gamification'),
    shopping: has('shopping'),
    liveChat: has('live_chat'),
  };
}

/** Apaga códigos e sessões vencidos há mais de um dia (chamado ao criar, para a tabela não crescer sem fim). */
async function purgeExpired(db: Database, now: Date) {
  const cutoff = new Date(now.getTime() - 24 * 3_600_000);
  await db.execute(
    sql`delete from community.app_handoff where expires_at < ${cutoff.toISOString()}::timestamptz`,
  );
  await db.execute(
    sql`delete from community.app_session where expires_at < ${cutoff.toISOString()}::timestamptz`,
  );
}

/** Cria o código de entrada da Conta com os Perfis dela. Devolve o código (`gch_…`) e quando vence. */
export async function createCommunityAppHandoff(
  db: Database,
  input: { tenantId: string; accountId: string; profileIds: string[]; now: Date },
): Promise<{ code: string; expiresAt: Date }> {
  await purgeExpired(db, input.now);
  const secret = newSecret();
  const expiresAt = new Date(input.now.getTime() + APP_HANDOFF_TTL_MS);
  await db.insert(communityAppHandoff).values({
    codeHash: hashSecret(secret),
    tenantId: input.tenantId,
    accountId: input.accountId,
    profileIds: input.profileIds,
    expiresAt,
  });
  return { code: `${APP_HANDOFF_PREFIX}${secret}`, expiresAt };
}

/**
 * Troca o código por uma sessão: o código vale uma vez, dentro do prazo e no cliente que o criou. Devolve o segredo
 * da sessão (`gcs_…`), ou null se o código não serve.
 */
export async function redeemCommunityAppHandoff(
  db: Database,
  input: { tenantId: string; code: string; now: Date },
): Promise<{
  session: string;
  sessionId: string;
  accountId: string;
  profileIds: string[];
  expiresAt: Date;
} | null> {
  const bare = bareSecret(input.code, APP_HANDOFF_PREFIX);
  if (!bare) return null;
  return db.transaction(async (tx) => {
    const [used] = await tx
      .update(communityAppHandoff)
      .set({ usedAt: input.now })
      .where(
        and(
          eq(communityAppHandoff.codeHash, hashSecret(bare)),
          eq(communityAppHandoff.tenantId, input.tenantId),
          sql`${communityAppHandoff.usedAt} is null`,
          sql`${communityAppHandoff.expiresAt} > ${input.now.toISOString()}::timestamptz`,
        ),
      )
      .returning({ accountId: communityAppHandoff.accountId, profileIds: communityAppHandoff.profileIds });
    if (!used) return null;
    const secret = newSecret();
    const expiresAt = new Date(input.now.getTime() + APP_SESSION_TTL_MS);
    const [row] = await tx
      .insert(communityAppSession)
      .values({
        tenantId: input.tenantId,
        secretHash: hashSecret(secret),
        accountId: used.accountId,
        profileIds: used.profileIds,
        expiresAt,
      })
      .returning({ id: communityAppSession.id });
    return {
      session: `${APP_SESSION_PREFIX}${secret}`,
      sessionId: row!.id,
      accountId: used.accountId,
      profileIds: used.profileIds,
      expiresAt,
    };
  });
}

export interface CommunityAppSessionView {
  id: string;
  accountId: string;
  profileIds: string[];
  expiresAt: Date;
}

/** A sessão válida do segredo, no cliente do host. Vencida, encerrada ou de outro cliente: null. */
export async function getCommunityAppSession(
  db: Database,
  input: { tenantId: string; session: string; now: Date },
): Promise<CommunityAppSessionView | null> {
  const bare = bareSecret(input.session, APP_SESSION_PREFIX);
  if (!bare) return null;
  const [row] = await db
    .select({
      id: communityAppSession.id,
      accountId: communityAppSession.accountId,
      profileIds: communityAppSession.profileIds,
      expiresAt: communityAppSession.expiresAt,
    })
    .from(communityAppSession)
    .where(
      and(
        eq(communityAppSession.secretHash, hashSecret(bare)),
        eq(communityAppSession.tenantId, input.tenantId),
        sql`${communityAppSession.revokedAt} is null`,
        sql`${communityAppSession.expiresAt} > ${input.now.toISOString()}::timestamptz`,
      ),
    );
  return row ?? null;
}

/** Encerra a sessão (sair do app). Devolve false se ela já não valia. */
export async function revokeCommunityAppSession(
  db: Database,
  input: { tenantId: string; session: string; now: Date },
): Promise<boolean> {
  const bare = bareSecret(input.session, APP_SESSION_PREFIX);
  if (!bare) return false;
  const done = await db
    .update(communityAppSession)
    .set({ revokedAt: input.now })
    .where(
      and(
        eq(communityAppSession.secretHash, hashSecret(bare)),
        eq(communityAppSession.tenantId, input.tenantId),
        sql`${communityAppSession.revokedAt} is null`,
      ),
    )
    .returning({ id: communityAppSession.id });
  return done.length > 0;
}

export interface CommunityAppProfile {
  profileId: string;
  nickname: string;
  avatarUrl: string | null;
  ageBand: 'under13' | '13_17' | '18plus';
}

/** Os Perfis da sessão que ainda existem, na ordem em que o cliente mandou. */
export async function communityAppSessionProfiles(
  db: Pick<Database, 'execute'>,
  input: { tenantId: string; accountId: string; profileIds: string[] },
): Promise<CommunityAppProfile[]> {
  if (!input.profileIds.length) return [];
  const rows = await db.execute<{
    id: string;
    nickname: string;
    avatar_url: string | null;
    avatar_status: string | null;
    age_band: CommunityAppProfile['ageBand'];
  }>(sql`
    select id, nickname, avatar_url, avatar_status, age_band from fan.profile
     where tenant_id = ${input.tenantId} and account_id = ${input.accountId} and deleted_at is null
       and nickname is not null
       and id in (${sql.join(
         input.profileIds.map((id) => sql`${id}::uuid`),
         sql`, `,
       )})`);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return input.profileIds.flatMap((id) => {
    const r = byId.get(id);
    if (!r) return [];
    // foto só aprovada e nunca de menor (#1107): o seletor de Perfil é a primeira tela do app
    const avatar = r.age_band === '18plus' && r.avatar_status === 'visible' ? r.avatar_url : null;
    return [{ profileId: r.id, nickname: r.nickname, avatarUrl: avatar, ageBand: r.age_band }];
  });
}
