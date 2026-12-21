/**
 * Avisos de uso do mês contra a faixa (plataforma comercial F6, #1138; doc 04 §Cobrança e medição): **avisa, nunca
 * desliga**. A cada rodada, para cada marca com acesso e uso consolidado no mês (`api.module_usage_monthly`), resolve
 * os direitos, avalia as faixas (`assessUsage`) e manda aos Donos e ao Financeiro da organização o aviso de 80%
 * (`usage_warn`), de 100% (`usage_full`) e de excedente (`usage_over`), um de cada por faixa e por mês
 * (`ref = <YYYY-MM>:<faixa>`). Quem salta de nível recebe só o mais alto; os de baixo ficam registrados sem envio
 * (`dueUsageAlerts`). A faixa de capacidade é da organização (#1965): soma o uso de todas as marcas, sai uma vez só por
 * organização e fala em nome dela.
 *
 * Idempotência e falha: as mesmas do ciclo de vida (`lifecycle-notifications.ts`). O registro em
 * `billing.tenant_notification` vem antes do envio; ninguém recebeu = registro apagado e a próxima rodada tenta de novo;
 * sem destinatário = registrado sem entrega. O que passa da faixa é só aviso aqui: a cobrança do excedente é do
 * fechamento do mês (`billing.close_month`).
 */
import { and, eq, inArray } from 'drizzle-orm';
import {
  assessUsage,
  dueUsageAlerts,
  entitlements,
  isCapacityKey,
  loadCatalog,
  tierUsage,
  type Catalog,
  type DueUsageAlert,
  type Entitlements,
  type TierUsage,
  type TenantUsageReading,
} from '@galaxie/billing';
import { fill, MAIL_TEXTS, mailLocale, type MailLocale } from '@galaxie/billing/mail-texts';
import {
  claimTenantNotification,
  hasOrganizationNotification,
  markTenantNotificationSent,
  moduleUsageMonthly,
  organizationUsageReadings,
  releaseTenantNotification,
  tenant,
  tenantNotificationAudience,
  type Database,
  type TenantNotificationAudience,
} from '@galaxie/db';
import { logger } from '../logger.js';
import {
  MODULE_TRIAL_STATES,
  moduleLabel,
  recipientEmails,
  type NotificationOutcome,
} from './lifecycle-notifications.js';
import { renderMail } from './render.js';
import { mailLinks, sendMail, type MailLinks, type MailSender } from './transport.js';

/** Mês corrente em UTC (`YYYY-MM`), o mesmo relógio do medidor. */
export const usageMonth = (now: Date) => now.toISOString().slice(0, 7);

/** Faixas de capacidade e a medida que as alimenta (as de módulo vêm do catálogo, `tierUsage`). */
const CAPACITY_METRIC: Readonly<Record<string, string>> = {
  'capacity.viewsPerMonth': 'widget_views',
  'capacity.peakConcurrent': 'peak_connections',
};

/** A medida de uma faixa, para o nome no texto; null = desconhecida. */
export function alertMetric(key: string, usage: TierUsage): string | null {
  return CAPACITY_METRIC[key] ?? usage[key]?.metric ?? null;
}

const numberFormat = (locale: MailLocale) => new Intl.NumberFormat(locale === 'es' ? 'es-419' : locale);

/** Monta o aviso de uso para uma pessoa. */
export function composeUsageMail(
  due: DueUsageAlert,
  audience: Pick<TenantNotificationAudience, 'tenantName' | 'organizationName'>,
  person: { email: string; name: string | null },
  locale: MailLocale,
  links: MailLinks,
  names: { metric: string | null; module: string | null },
) {
  const t = MAIL_TEXTS[locale];
  const text = t[due.kind];
  const n = numberFormat(locale);
  const metrics = t.usageMetrics as Record<string, string>;
  const organization = isCapacityKey(due.check.key) ? audience.organizationName : null;
  const vars = {
    owner: organization
      ? fill(t.usageOwner.organization, { name: organization })
      : fill(t.usageOwner.brand, { name: audience.tenantName }),
    used: n.format(due.check.used),
    limit: due.check.limit === null ? '—' : n.format(due.check.limit),
    overage: n.format(due.check.overage),
    metric: (names.metric && metrics[names.metric]) || t.usageMetrics.other,
    module: names.module ?? t.capacity,
  };
  const toStore = text.action === 'store' && Boolean(links.store);
  const url = toStore ? links.store : links.console;
  return renderMail({
    locale,
    name: person.name ?? '',
    subject: fill(text.subject, vars),
    paragraphs: [fill(text.intro, vars), fill(text.body, vars)],
    action: url ? { label: toStore ? t.actions.store : t.actions.console, url } : null,
  });
}

export interface UsageAlertDeps {
  /** Marcas com acesso e uso consolidado no mês. */
  tenants: (
    db: Database,
    month: string,
  ) => Promise<{ id: string; slug: string; organizationId: string | null }[]>;
  /** Uso do mês de todas as marcas da organização desta marca. */
  readings: (db: Database, tenantId: string, month: string) => Promise<TenantUsageReading[]>;
  entitlements: (db: Database, tenantId: string, now: Date) => Promise<Entitlements | null>;
  catalog: () => Pick<Catalog, 'modules'>;
  audience: (db: Database, tenantId: string, now: Date) => Promise<TenantNotificationAudience | null>;
  /** Alguma marca da organização já registrou este aviso? */
  notified: typeof hasOrganizationNotification;
  claim: typeof claimTenantNotification;
  markSent: typeof markTenantNotificationSent;
  release: typeof releaseTenantNotification;
  send: MailSender;
  links: MailLinks;
}

export interface UsageAlertReport {
  month: string;
  /** Marcas avaliadas (com acesso e uso no mês). */
  examined: number;
  sent: NotificationOutcome[];
  registered: NotificationOutcome[];
  failed: (NotificationOutcome & { error: string })[];
}

/** Uma rodada dos avisos de uso: avalia, registra, envia. Uma marca com erro não derruba as outras. */
export async function sendUsageAlerts(
  db: Database,
  now: Date,
  deps: UsageAlertDeps,
): Promise<UsageAlertReport> {
  const month = usageMonth(now);
  const report: UsageAlertReport = { month, examined: 0, sent: [], registered: [], failed: [] };
  const catalog = deps.catalog();
  const usage = tierUsage(catalog);
  for (const t of await deps.tenants(db, month)) {
    report.examined += 1;
    try {
      const ent = await deps.entitlements(db, t.id, now);
      if (!ent) continue;
      const due = dueUsageAlerts(assessUsage(ent, await deps.readings(db, t.id, month), usage, t.id), month);
      let audience: TenantNotificationAudience | null | undefined;
      for (const d of due) {
        if (
          t.organizationId &&
          isCapacityKey(d.check.key) &&
          (await deps.notified(db, { organizationId: t.organizationId, kind: d.kind, ref: d.ref }))
        )
          continue;
        const id = await deps.claim(db, { tenantId: t.id, kind: d.kind, ref: d.ref });
        if (!id) continue;
        if (audience === undefined) audience = await deps.audience(db, t.id, now);
        const people = audience?.recipients ?? [];
        const recipients = recipientEmails(people);
        const outcome: NotificationOutcome = {
          tenant: t.slug,
          kind: d.kind,
          ref: d.ref,
          recipients: recipients.length,
        };
        if (!d.send || !audience || !recipients.length) {
          await deps.markSent(db, id, { recipients, delivered: false });
          report.registered.push(outcome);
          continue;
        }
        const source = usage[d.check.key];
        const names = {
          metric: alertMetric(d.check.key, usage),
          module: source ? moduleLabel(catalog, source.module) : null,
        };
        const deliveredTo: string[] = [];
        let lastError = '';
        for (const person of people) {
          if (!recipients.includes(person.email) || deliveredTo.includes(person.email)) continue;
          // envio que lança conta como falha: o registro é apagado abaixo e a próxima rodada tenta de novo
          const locale = mailLocale(person.locale ?? audience.locale); // o da pessoa, senão o da organização (#2213)
          const r = await deps
            .send({
              to: [person.email],
              ...composeUsageMail(d, audience, person, locale, deps.links, names),
            })
            .catch((err: unknown) => ({
              delivered: false,
              error: err instanceof Error ? err.message : String(err),
            }));
          if (r.delivered) deliveredTo.push(person.email);
          else lastError = r.error ?? 'erro desconhecido';
        }
        if (deliveredTo.length) {
          await deps.markSent(db, id, { recipients: deliveredTo, delivered: true, at: now });
          report.sent.push({ ...outcome, recipients: deliveredTo.length });
        } else {
          await deps.release(db, id);
          report.failed.push({ ...outcome, error: lastError });
        }
      }
    } catch (err) {
      logger.error({ err, tenant: t.slug }, 'billing.usage_alerts: a marca falhou; a rodada seguiu');
      report.failed.push({
        tenant: t.slug,
        kind: 'usage_warn',
        ref: `${month}:*`,
        recipients: 0,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return report;
}

export const pgUsageAlertDeps = (): UsageAlertDeps => {
  let catalog: Catalog | undefined;
  const getCatalog = () => (catalog ??= loadCatalog());
  return {
    async tenants(db, month) {
      return db
        .selectDistinct({ id: tenant.id, slug: tenant.slug, organizationId: tenant.organizationId })
        .from(moduleUsageMonthly)
        .innerJoin(tenant, eq(tenant.id, moduleUsageMonthly.tenantId))
        .where(
          and(eq(moduleUsageMonthly.month, `${month}-01`), inArray(tenant.state, [...MODULE_TRIAL_STATES])),
        )
        .orderBy(tenant.slug);
    },
    readings: organizationUsageReadings,
    entitlements: (db, tenantId, now) =>
      entitlements({ db, catalog: getCatalog(), now: () => now }, tenantId),
    catalog: getCatalog,
    audience: (db, tenantId, now) => tenantNotificationAudience(db, tenantId, { now }),
    notified: hasOrganizationNotification,
    claim: claimTenantNotification,
    markSent: markTenantNotificationSent,
    release: releaseTenantNotification,
    send: (mail) => sendMail(mail),
    links: mailLinks(),
  };
};
