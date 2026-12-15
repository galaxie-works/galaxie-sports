/**
 * Leituras do painel de usuários (só no servidor). Toda função exige uma sessão de admin: a verificação
 * fica aqui, junto do dado, e não só no proxy.
 */
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

import { listTenantOptions, type TenantOption } from '@/lib/client/tenants';
import { isLocale, type Locale } from '@/lib/i18n/config';

import { pool } from './db';
import { otpFailureSummary } from './otp-guard';
import { isStaffRole, roleOf, type Role } from './roles';
import { auth, isAccessExpired, type AuthUser } from './server';

/** Situação do usuário no painel (os rótulos ficam no dicionário `admin.status`). */
export type UserStatus = 'active' | 'pending' | 'expired' | 'disabled';

export interface DemoUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  /** Tenant da API (só no papel `client`); `name` nulo = tenant que não existe mais. */
  tenant: { id: string; name: string | null } | null;
  jobTitle: string | null;
  company: string | null;
  phone: string | null;
  notes: string | null;
  /** Idioma preferido (o dos e-mails de convite); null = não definido. */
  locale: Locale | null;
  accessExpiresAt: string | null;
  createdAt: string;
  status: UserStatus;
  lastLoginAt: string | null;
  pageViews: number;
  lastInvite: { at: string; delivered: boolean; kind: string } | null;
}

/**
 * Sessão de admin, ou volta para a home. Só `admin`: é o papel que o plugin admin do Better Auth aceita, e é quem
 * gerencia os usuários do console e o resto de Ajustes. O `support` (PL17) entra só onde `requireStaff` deixa.
 */
export async function requireAdmin(): Promise<AuthUser> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session || roleOf(session.user.role) !== 'admin') redirect('/');
  return session.user;
}

/**
 * Sessão da equipe Galaxie (admin ou support), ou volta para a home. Para as telas de Ajustes que a equipe inteira
 * usa (a home e as organizações dos clientes); mexer em usuário do console continua sendo só do admin
 * (`requireAdmin`), e a autorização vem antes de qualquer escrita.
 */
export async function requireStaff(): Promise<AuthUser> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session || !isStaffRole(session.user.role)) redirect('/');
  return session.user;
}

type RawUser = AuthUser & {
  role?: string | null;
  banned?: boolean | null;
  jobTitle?: string | null;
  company?: string | null;
  phone?: string | null;
  notes?: string | null;
  locale?: string | null;
  accessExpiresAt?: Date | string | null;
  tenantId?: string | null;
};

interface ActivitySummary {
  lastLoginAt: string | null;
  pageViews: number;
  /** Tem (ou teve) sessão: vale para quem entrou antes de existir o registro de atividade. */
  hasSession: boolean;
}

/** "Convite pendente" = a pessoa nunca entrou: nenhum login registrado e nenhuma sessão. */
function statusOf(u: RawUser, act: ActivitySummary | undefined): UserStatus {
  if (u.banned) return 'disabled';
  if (!act?.lastLoginAt && !act?.hasSession) return 'pending';
  if (isAccessExpired(u)) return 'expired';
  return 'active';
}

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);

async function activitySummary(userIds: string[]) {
  if (!userIds.length) return new Map<string, ActivitySummary>();
  const { rows } = await pool.query<{
    user_id: string;
    last_login: Date | null;
    page_views: number;
    has_session: boolean;
  }>(
    `select u.id as user_id,
            (select max(a.created_at) from activity a where a.user_id = u.id and a.kind = 'login') as last_login,
            (select count(*) from activity a where a.user_id = u.id and a.kind = 'page')::int as page_views,
            exists (select 1 from session s where s."userId" = u.id) as has_session
       from unnest($1::text[]) as u(id)`,
    [userIds],
  );
  return new Map(
    rows.map((r) => [
      r.user_id,
      { lastLoginAt: iso(r.last_login), pageViews: r.page_views, hasSession: r.has_session },
    ]),
  );
}

async function lastInvites(userIds: string[]) {
  if (!userIds.length) return new Map<string, DemoUser['lastInvite']>();
  const { rows } = await pool.query<{ user_id: string; created_at: Date; delivered: boolean; kind: string }>(
    `select distinct on (user_id) user_id, created_at, delivered, kind
       from invite where user_id = any($1) order by user_id, created_at desc`,
    [userIds],
  );
  return new Map(
    rows.map((r) => [r.user_id, { at: r.created_at.toISOString(), delivered: r.delivered, kind: r.kind }]),
  );
}

function toDemoUser(
  u: RawUser,
  act: ActivitySummary | undefined,
  invite: DemoUser['lastInvite'] | undefined,
  tenants: TenantOption[],
): DemoUser {
  const role = roleOf(u.role);
  const tenantId = role === 'client' ? (u.tenantId ?? null) : null;
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role,
    tenant: tenantId ? { id: tenantId, name: tenants.find((t) => t.id === tenantId)?.name ?? null } : null,
    jobTitle: u.jobTitle ?? null,
    company: u.company ?? null,
    phone: u.phone ?? null,
    notes: u.notes ?? null,
    locale: isLocale(u.locale) ? u.locale : null,
    accessExpiresAt: iso(u.accessExpiresAt),
    createdAt: iso(u.createdAt)!,
    status: statusOf(u, act),
    lastLoginAt: act?.lastLoginAt ?? null,
    pageViews: act?.pageViews ?? 0,
    lastInvite: invite ?? null,
  };
}

/** Teto da lista de usuários em Ajustes: os mais recentes primeiro; acima disso a tela avisa (#2133). */
export const USERS_LIST_LIMIT = 1000;

export async function listDemoUsers(): Promise<{
  users: DemoUser[];
  tenants: TenantOption[];
  total: number;
}> {
  await requireAdmin();
  const res = await auth.api.listUsers({
    headers: await headers(),
    query: { limit: USERS_LIST_LIMIT, sortBy: 'createdAt', sortDirection: 'desc' },
  });
  const users = res.users as RawUser[];
  const ids = users.map((u) => u.id);
  const [acts, invites, tenants] = await Promise.all([
    activitySummary(ids),
    lastInvites(ids),
    listTenantOptions(),
  ]);
  return {
    users: users.map((u) => toDemoUser(u, acts.get(u.id), invites.get(u.id), tenants)),
    tenants,
    total: typeof res.total === 'number' ? res.total : users.length,
  };
}

/** Sessão aberta, como o painel a vê: sem o token (encerrar vai pelo id, ver `revokeSession`). */
export interface DemoSession {
  id: string;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  ipAddress: string | null;
  userAgent: string | null;
}

export interface DemoActivity {
  id: string;
  kind: 'login' | 'page';
  path: string | null;
  title: string | null;
  /** Trilha de navegação: caminho do item anterior e profundidade (nulos em registros antigos). */
  fromPath: string | null;
  trailDepth: number | null;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
}

export async function getDemoUser(id: string) {
  const me = await requireAdmin();
  const h = await headers();
  const user = (await auth.api.getUser({ headers: h, query: { id } }).catch(() => null)) as RawUser | null;
  if (!user) return null;
  const [acts, invites, tenants, sessionsRes, activity, otp] = await Promise.all([
    activitySummary([id]),
    lastInvites([id]),
    listTenantOptions(),
    auth.api.listUserSessions({ headers: h, body: { userId: id } }),
    pool.query<{
      id: string;
      kind: 'login' | 'page';
      path: string | null;
      title: string | null;
      from_path: string | null;
      trail_depth: number | null;
      ip_address: string | null;
      user_agent: string | null;
      created_at: Date;
    }>(
      `select id::text, kind, path, title, from_path, trail_depth, ip_address, user_agent, created_at
         from activity where user_id = $1 order by created_at desc limit 100`,
      [id],
    ),
    otpFailureSummary(user.email.toLowerCase()),
  ]);
  const sessions: DemoSession[] = sessionsRes.sessions
    .filter((s) => new Date(s.expiresAt).getTime() > Date.now())
    .map((s) => ({
      id: s.id,
      createdAt: iso(s.createdAt)!,
      updatedAt: iso(s.updatedAt)!,
      expiresAt: iso(s.expiresAt)!,
      ipAddress: s.ipAddress ?? null,
      userAgent: s.userAgent ?? null,
    }));
  return {
    currentUserId: me.id,
    user: toDemoUser(user, acts.get(id), invites.get(id), tenants),
    tenants,
    sessions,
    /** Tentativas erradas de código na última hora e se o login por código está bloqueado. */
    otp,
    activity: activity.rows.map<DemoActivity>((r) => ({
      id: r.id,
      kind: r.kind,
      path: r.path,
      title: r.title,
      fromPath: r.from_path,
      trailDepth: r.trail_depth,
      ipAddress: r.ip_address,
      userAgent: r.user_agent,
      createdAt: r.created_at.toISOString(),
    })),
  };
}
