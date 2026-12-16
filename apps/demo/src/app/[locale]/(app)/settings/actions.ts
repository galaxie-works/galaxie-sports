'use server';

/**
 * Ações do painel de usuários. Cada uma revalida a sessão de admin no servidor (o proxy é só a primeira
 * barreira) e chama a API do Better Auth com os headers do admin, para o plugin conferir a permissão.
 */
import { revalidateRoute } from '@/lib/revalidate-route';
import { headers } from 'next/headers';

import { requireAdmin } from '@/lib/auth/admin';
import { pool } from '@/lib/auth/db';
import { clearOtpFailures } from '@/lib/auth/otp-guard';
import { sendInvite } from '@/lib/auth/invite';
import { type Role, isRole, isStaffRole, needsTenant } from '@/lib/auth/roles';
import { auth } from '@/lib/auth/server';
import { removeMembershipsOf } from '@/lib/client/members';
import { tenantExists } from '@/lib/client/tenants';
import { isLocale, type Locale } from '@/lib/i18n/config';
import { getDictionary, type Dictionary } from '@/lib/i18n/dictionary';
import { getRequestLocale } from '@/lib/i18n/server';
import { getTenantOperator, lineupDb } from '@/lib/lineup/store';
import { emailMatchesDomains } from '@/lib/lineup/types';
import { adminAuthErrorKey } from '@/lib/admin/auth-error';

export interface ActionResult {
  ok: boolean;
  error?: string;
  /** Link da tela de login para copiar, só quando o e-mail não pôde ser enviado (ex.: sem SMTP). */
  link?: string | null;
  emailSent?: boolean;
  userId?: string;
  /** Convite de cliente recusado só por falta de confirmar o e-mail fora dos domínios da operadora. */
  outsideDomain?: boolean;
}

export interface ProfileInput {
  name: string;
  jobTitle?: string;
  company?: string;
  phone?: string;
  notes?: string;
  /** Idioma preferido (o dos e-mails de convite). Ausente = não mexe; null = limpa. */
  locale?: Locale | null;
}

export interface InviteInput extends ProfileInput {
  email: string;
  role: Role;
  /** Tenant da API: obrigatório no papel `client`, ignorado nos outros. */
  tenantId?: string | null;
  /** Dias de acesso a partir de hoje; null = sem prazo. */
  accessDays: number | null;
  /** Idioma do convite (e dos próximos e-mails da pessoa). */
  locale: Locale;
  /**
   * Cliente com e-mail fora dos domínios da operadora do tenant (agência, consultor): o admin viu o aviso
   * e confirmou. Sem a confirmação, o convite volta com o aviso.
   */
  confirmOutsideDomain?: boolean;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clean = (v: string | undefined) => {
  const t = v?.trim();
  return t ? t.slice(0, 200) : null;
};
const expiryFromDays = (days: number | null) =>
  days === null ? null : new Date(Date.now() + days * 86_400_000).toISOString();

/** Textos no idioma da requisição (Server Actions não têm o parâmetro `[locale]`: vale o cookie). */
async function texts() {
  const dict = getDictionary(await getRequestLocale());
  return { errors: dict.admin.errors, unknown: dict.common.unknownError };
}

/** Erro conhecido sai traduzido; o resto vira `common.unknownError`, com o original só no log (#2120). */
async function message(err: unknown) {
  const { errors, unknown } = await texts();
  const key = adminAuthErrorKey(err);
  if (key) return errors[key];
  console.error('[settings/users] ação falhou', err);
  return unknown;
}

const fail = async (key: keyof Dictionary['admin']['errors']): Promise<ActionResult> => ({
  ok: false,
  error: (await texts()).errors[key],
});

/** Tenant que fica gravado no usuário: o do cliente (conferido no banco) ou nenhum. */
async function tenantFor(
  role: Role,
  tenantId: string | null | undefined,
): Promise<{ tenantId: string | null } | { error: 'tenantRequired' }> {
  if (!needsTenant(role)) return { tenantId: null };
  if (!tenantId || !(await tenantExists(tenantId))) return { error: 'tenantRequired' as const };
  return { tenantId };
}

export async function inviteUser(input: InviteInput): Promise<ActionResult> {
  await requireAdmin();
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  if (!name) return fail('nameRequired');
  if (!EMAIL_RE.test(email)) return fail('invalidEmail');
  if (!isRole(input.role)) return fail('invalidRole');
  const tenant = await tenantFor(input.role, input.tenantId);
  if ('error' in tenant) return fail(tenant.error);
  if (tenant.tenantId && !input.confirmOutsideDomain) {
    // Aviso, não bloqueio: fora dos domínios da operadora, o convite só sai com a confirmação do admin.
    const operator = await getTenantOperator(lineupDb(), tenant.tenantId);
    if (!emailMatchesDomains(email, operator?.emailDomains ?? []))
      return {
        ok: false,
        outsideDomain: true,
        error: getDictionary(await getRequestLocale()).lineup.errors.outsideDomain,
      };
  }
  try {
    const created = await auth.api.createUser({
      headers: await headers(),
      body: {
        email,
        name,
        role: input.role,
        // Sem senha: a pessoa entra com o código enviado ao e-mail.
        data: {
          jobTitle: clean(input.jobTitle),
          company: clean(input.company),
          phone: clean(input.phone),
          notes: clean(input.notes),
          accessExpiresAt: isStaffRole(input.role) ? null : expiryFromDays(input.accessDays),
          locale: isLocale(input.locale) ? input.locale : null,
          tenantId: tenant.tenantId,
        },
      },
    });
    const userId = created.user.id;
    const sent = await sendInvite(userId);
    revalidateRoute('/settings/users');
    return { ok: true, userId, ...sent };
  } catch (err) {
    return { ok: false, error: await message(err) };
  }
}

export async function updateProfile(userId: string, input: ProfileInput): Promise<ActionResult> {
  await requireAdmin();
  if (!input.name.trim()) return fail('nameRequired');
  try {
    await auth.api.adminUpdateUser({
      headers: await headers(),
      body: {
        userId,
        data: {
          name: input.name.trim(),
          jobTitle: clean(input.jobTitle),
          company: clean(input.company),
          phone: clean(input.phone),
          notes: clean(input.notes),
          ...(input.locale === undefined ? {} : { locale: isLocale(input.locale) ? input.locale : null }),
        },
      },
    });
    revalidateRoute(`/settings/users/${userId}`);
    revalidateRoute('/settings/users');
    return { ok: true };
  } catch (err) {
    return { ok: false, error: await message(err) };
  }
}

export async function updateAccess(
  userId: string,
  input: { role: Role; accessExpiresAt: string | null; tenantId?: string | null },
): Promise<ActionResult> {
  const me = await requireAdmin();
  if (!isRole(input.role)) return fail('invalidRole');
  if (userId === me.id && !isStaffRole(input.role)) return fail('selfDemote');
  const tenant = await tenantFor(input.role, input.tenantId);
  if ('error' in tenant) return fail(tenant.error);
  try {
    const { rows: before } = await pool.query<{ tenant_id: string | null }>(
      'select tenant_id from "user" where id = $1',
      [userId],
    );
    // cliente trocado de tenant (ou que deixou de ser cliente) perde o cargo no tenant anterior: sem isso, o
    // primeiro acesso dava Dono no tenant novo e o antigo continuava na troca de tenant. Sai ANTES de gravar o
    // tenant novo: se a remoção falhar, o usuário fica no tenant anterior e repetir a ação conserta (com a ordem
    // inversa, o "anterior" da segunda tentativa já seria o novo e o cargo antigo ficava para sempre).
    const previous = before[0]?.tenant_id ?? null;
    if (previous && previous !== tenant.tenantId)
      await removeMembershipsOf(userId, `galaxie:${me.id}`, previous);
    // papel, prazo e tenant numa escrita só (#2124): com `setRole` e depois `adminUpdateUser`, uma falha no meio
    // deixava o papel novo com o tenant e o prazo antigos. O `adminUpdateUser` confere a permissão `set-role` e o
    // papel no registro como o `setRole`.
    await auth.api.adminUpdateUser({
      headers: await headers(),
      body: {
        userId,
        data: {
          role: input.role,
          accessExpiresAt: isStaffRole(input.role) ? null : input.accessExpiresAt,
          tenantId: tenant.tenantId,
        },
      },
    });
    revalidateRoute(`/settings/users/${userId}`);
    revalidateRoute('/settings/users');
    return { ok: true };
  } catch (err) {
    return { ok: false, error: await message(err) };
  }
}

export async function resendInvite(userId: string): Promise<ActionResult> {
  await requireAdmin();
  const { rows } = await pool.query<{ id: string }>('select id from "user" where id = $1', [userId]);
  if (!rows[0]) return fail('notFound');
  try {
    const sent = await sendInvite(userId);
    revalidateRoute(`/settings/users/${userId}`);
    revalidateRoute('/settings/users');
    return { ok: true, ...sent };
  } catch (err) {
    return { ok: false, error: await message(err) };
  }
}

export async function setDisabled(userId: string, disabled: boolean): Promise<ActionResult> {
  const me = await requireAdmin();
  if (userId === me.id) return fail('selfDisable');
  try {
    const h = await headers();
    if (disabled) await auth.api.banUser({ headers: h, body: { userId, banReason: 'panel_disabled' } });
    else await auth.api.unbanUser({ headers: h, body: { userId } });
    revalidateRoute(`/settings/users/${userId}`);
    revalidateRoute('/settings/users');
    return { ok: true };
  } catch (err) {
    return { ok: false, error: await message(err) };
  }
}

/**
 * Encerra uma sessão do usuário pelo id. O token (que vale como a própria sessão) fica no servidor: o
 * painel só conhece o id, e aqui ele vira token entre as sessões daquele usuário.
 */
export async function revokeSession(userId: string, sessionId: string): Promise<ActionResult> {
  await requireAdmin();
  try {
    const h = await headers();
    const { sessions } = await auth.api.listUserSessions({ headers: h, body: { userId } });
    const target = sessions.find((s) => s.id === sessionId);
    if (!target) return fail('sessionNotFound');
    await auth.api.revokeUserSession({ headers: h, body: { sessionToken: target.token } });
    revalidateRoute(`/settings/users/${userId}`);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: await message(err) };
  }
}

/**
 * Destrava o login por código do usuário (apaga as tentativas erradas do e-mail, de todos os IPs). Para
 * quando o bloqueio pegou o dono do e-mail; o próprio admin travado usa o runbook (docs/runbooks/demo-login.md).
 */
export async function unlockOtpSignIn(userId: string): Promise<ActionResult> {
  await requireAdmin();
  const { rows } = await pool.query<{ email: string }>('select email from "user" where id = $1', [userId]);
  if (!rows[0]) return fail('notFound');
  await clearOtpFailures(rows[0].email.toLowerCase());
  revalidateRoute(`/settings/users/${userId}`);
  return { ok: true };
}

export async function revokeAllSessions(userId: string): Promise<ActionResult> {
  await requireAdmin();
  try {
    await auth.api.revokeUserSessions({ headers: await headers(), body: { userId } });
    revalidateRoute(`/settings/users/${userId}`);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: await message(err) };
  }
}

export async function removeUser(userId: string): Promise<ActionResult> {
  const me = await requireAdmin();
  if (userId === me.id) return fail('selfRemove');
  try {
    // cargos da pessoa (a coluna não tem chave estrangeira para o usuário do console). Antes de apagar o usuário:
    // a auditoria lê o e-mail dele em "user", e depois do removeUser o registro ficaria sem a pessoa
    await removeMembershipsOf(userId, `galaxie:${me.id}`);
    await auth.api.removeUser({ headers: await headers(), body: { userId } });
    await pool.query('delete from activity where user_id = $1', [userId]);
    await pool.query('delete from invite where user_id = $1', [userId]);
    revalidateRoute('/settings/users');
    return { ok: true };
  } catch (err) {
    return { ok: false, error: await message(err) };
  }
}
