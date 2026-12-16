/**
 * E-mail de boas-vindas com o checklist da primeira sessão (plataforma comercial F3, decisão 11; doc 02
 * §Provisionamento, passo 9), só no servidor. Sai quando a marca entra em `trial`: no provisionamento (cadastro e
 * criação assistida) e na aprovação da revisão do cadastro (PL2), para os Donos e o Financeiro da organização, cada
 * um no seu idioma (`user.locale`, senão o da organização). Os textos são os mesmos do worker
 * (`@galaxie/billing/mail-texts`, fonte única desde o #2213). O envio fica registrado em `billing.tenant_notification`
 * (`kind = 'welcome'`): rodar de novo não manda de novo. Se ninguém recebeu (transporte falhou ou SMTP não
 * configurado), o registro é apagado e o `tenant.lifecycle` do worker manda nos dias seguintes; só "sem destinatário"
 * fica registrado sem entrega. Nenhuma falha aqui derruba o provisionamento: quem chama registra e segue.
 */
import { and, eq } from 'drizzle-orm';

import type { Database } from '@galaxie/db/client';
import { fill, longDate, MAIL_TEXTS, mailLocale } from '@galaxie/billing/mail-texts';
import { referenceTimeZone } from '@galaxie/geo/country';
import { tenant } from '@galaxie/db/schema';
import {
  claimTenantNotification,
  markTenantNotificationSent,
  releaseTenantNotification,
  tenantNotificationAudience,
} from '@galaxie/db/tenant-notifications';

import { AUTH_SCHEMA } from '@/lib/auth/db';
import { renderNotice, sendMail } from '@/lib/auth/email';
import { isLocale, negotiateLocale, type Locale } from '@/lib/i18n/config';
import { SITE_URL } from '@/lib/site';

/** Idioma gravado na organização (`pt-BR`, `en`, `es-AR`, ou uma tag solta como `es`) → idioma da demo. */
export function organizationLocale(locale: string | null | undefined): Locale {
  return isLocale(locale) ? locale : negotiateLocale(locale ?? '');
}

export interface WelcomeEmailResult {
  /** Ao menos um destinatário recebeu. */
  delivered: boolean;
  recipients: string[];
  /** Por que nada saiu: já registrado antes, sem destinatário, marca inexistente, ou SMTP ausente (o worker tenta). */
  skipped?: 'already' | 'no_recipients' | 'not_found' | 'no_smtp';
}

/**
 * Manda as boas-vindas da marca, uma vez. `consoleUrl` é o endereço do console (padrão: o da plataforma, `/client`).
 */
export async function sendWelcomeEmail(
  db: Database,
  input: { tenantId: string; consoleUrl?: string; now?: Date },
): Promise<WelcomeEmailResult> {
  const audience = await tenantNotificationAudience(db, input.tenantId, { authSchema: AUTH_SCHEMA });
  if (!audience) return { delivered: false, recipients: [], skipped: 'not_found' };
  const id = await claimTenantNotification(db, { tenantId: input.tenantId, kind: 'welcome' });
  if (!id) return { delivered: false, recipients: [], skipped: 'already' };
  const recipients = audience.recipients.map((r) => r.email);
  if (!recipients.length) {
    await markTenantNotificationSent(db, id, { recipients: [], delivered: false });
    return { delivered: false, recipients: [], skipped: 'no_recipients' };
  }
  const [row] = await db
    .select({ trialEndsAt: tenant.trialEndsAt })
    .from(tenant)
    .where(eq(tenant.id, input.tenantId))
    .limit(1);
  const consoleUrl = input.consoleUrl ?? `${SITE_URL}/client`;
  const vars = { brand: audience.tenantName };
  // a data no fuso de referência do país da organização, com o nome do fuso (o mesmo cálculo do worker, #2213)
  const timeZone = referenceTimeZone(audience.country);

  const deliveredTo: string[] = [];
  let smtpMissing = false;
  for (const person of audience.recipients) {
    const lang = mailLocale(person.locale ?? audience.locale);
    const t = MAIL_TEXTS[lang].welcome;
    const intro = row?.trialEndsAt
      ? fill(t.intro, { ...vars, date: longDate(lang, row.trialEndsAt, timeZone) })
      : fill(t.introNoDate ?? t.intro, vars);
    const mail = renderNotice({
      locale: organizationLocale(lang),
      name: person.name ?? '',
      subject: fill(t.subject, vars),
      paragraphs: [intro, t.body],
      steps: t.steps ?? [],
      action: { label: MAIL_TEXTS[lang].actions.console, url: consoleUrl },
      footnote: t.footnote ?? null,
    });
    const r = await sendMail({ to: [person.email], ...mail });
    if (r.delivered) deliveredTo.push(person.email);
    else if (r.error === 'SMTP not configured') smtpMissing = true;
  }
  if (!deliveredTo.length) {
    // ninguém recebeu (transporte ou SMTP ausente): o registro sai, e o relógio do worker tenta nos dias seguintes
    await releaseTenantNotification(db, id);
    return { delivered: false, recipients, ...(smtpMissing ? { skipped: 'no_smtp' as const } : {}) };
  }
  // só quem recebeu fica no registro
  await markTenantNotificationSent(db, id, { recipients: deliveredTo, delivered: true, at: input.now });
  return { delivered: true, recipients: deliveredTo };
}

/**
 * Boas-vindas para toda marca da organização que está em `trial` (a aprovação da revisão do cadastro move as marcas
 * irmãs juntas). Idempotente pelo registro de cada marca. Devolve quantas receberam agora.
 */
export async function sendWelcomeForOrganization(db: Database, organizationId: string): Promise<number> {
  const brands = await db
    .select({ id: tenant.id })
    .from(tenant)
    .where(and(eq(tenant.organizationId, organizationId), eq(tenant.state, 'trial')))
    .orderBy(tenant.name, tenant.slug);
  let sent = 0;
  for (const b of brands) {
    const r = await sendWelcomeEmail(db, { tenantId: b.id });
    if (r.delivered) sent += 1;
  }
  return sent;
}
