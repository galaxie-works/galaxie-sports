/**
 * Convite de acesso à demo: um e-mail com o link da tela de login e a validade do acesso. Não há senha
 * nem token no link — para entrar, a pessoa pede um código de acesso no próprio e-mail convidado.
 */
import { DEFAULT_LOCALE, isLocale } from '@/lib/i18n/config';

import { pool } from './db';
import { sendAccessEmail } from './email';

/** Endereço público da tela de login (sem o e-mail da pessoa na URL). */
export function loginUrl() {
  const base = process.env.BETTER_AUTH_URL?.trim() || 'http://localhost:3000';
  return new URL('/login', base).toString();
}

export interface InviteResult {
  /** O e-mail saiu? Sem SMTP (ou com falha), o admin recebe o link para mandar por outro canal. */
  emailSent: boolean;
  link: string | null;
}

/** Manda (ou reenvia) o convite e registra o envio na tabela `invite`. */
export async function sendInvite(userId: string): Promise<InviteResult> {
  const { rows } = await pool.query<{
    email: string;
    name: string;
    access_expires_at: Date | null;
    locale: string | null;
    country: string | null;
  }>(
    // país da organização da marca da pessoa (cliente): a validade sai no fuso dele (#2151). O tenant_id do
    // Better Auth é texto e o id do tenant é uuid: compara como texto
    `select u.email, u.name, u.access_expires_at, u.locale, o.country
       from "user" u
       left join api.tenant t on t.id::text = u.tenant_id::text
       left join billing.organization o on o.id = t.organization_id
      where u.id = $1`,
    [userId],
  );
  const user = rows[0];
  if (!user) throw new Error('Usuário não encontrado.');
  const url = loginUrl();
  const result = await sendAccessEmail({
    kind: 'invite',
    to: user.email,
    name: user.name,
    url,
    accessExpiresAt: user.access_expires_at,
    // O convite sai no idioma escolhido para a pessoa (no convite ou depois, por ela mesma).
    locale: isLocale(user.locale) ? user.locale : DEFAULT_LOCALE,
    country: user.country,
  });
  await pool.query('insert into invite (user_id, kind, delivered, error) values ($1, $2, $3, $4)', [
    userId,
    'invite',
    result.delivered,
    result.error ?? null,
  ]);
  return { emailSent: result.delivered, link: result.delivered ? null : url };
}
