'use server';

/**
 * Exportação judicial do chat (#975). O Dono do cliente (`legal.export`) pede, com o número do processo, o órgão e o
 * período; o pedido já preserva o registro de acesso e as mensagens do período. Só a equipe Galaxie gera o arquivo e
 * marca entregue ou recusa (a recusa solta a guarda que este pedido pôs). Toda ação da equipe passa pela trilha
 * (`withStaffAudit`), e o pedido em si fica na tabela até o relógio de decisões.
 */
import { sql } from 'drizzle-orm';

import { pool } from '@/lib/auth/db';
import { builderDb } from '@/lib/builder/store';
import { allowed } from '@/lib/client/permissions';
import { withStaffAudit } from '@/lib/client/staff';
import { readClientContext } from '@/lib/client/session';
import { getDictionary } from '@/lib/i18n/dictionary';
import { getRequestLocale, getTimeZone } from '@/lib/i18n/server';
import { clocksFor, NoPolicyError } from '@/lib/moderation/clocks';

import { hasLiveChat } from './access';
import { legalExportRows, readLegalExport } from './legal-export';
import {
  cleanLegalExport,
  LEGAL_EXPORT_HOLD_DAYS,
  LEGAL_EXPORT_LIMITS,
  legalExportCsv,
  legalExportFilename,
  type LegalExportInput,
  type LegalExportIssue,
} from './legal-export-utils';
import type { ChatActionResult } from './panel-actions';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function context() {
  const [ctx, locale] = await Promise.all([readClientContext(), getRequestLocale()]);
  return { ctx, D: getDictionary(locale).chatPanel };
}

export const requestLegalExportAction = withStaffAudit(
  'chat.legal_export.request',
  async function requestLegalExportAction(
    input: LegalExportInput & { profileId: string },
  ): Promise<ChatActionResult & { issues?: LegalExportIssue[] }> {
    const { ctx, D } = await context();
    const T = D.errors;
    if (!ctx?.tenant || !ctx.actor) return { ok: false, error: T.forbidden };
    if (!hasLiveChat({ role: ctx.role, tenant: ctx.tenant }) || !allowed(ctx, 'legal.export').ok)
      return { ok: false, error: T.role };
    if (typeof input?.profileId !== 'string' || !UUID.test(input.profileId))
      return { ok: false, error: T.invalid };
    const timeZone = await getTimeZone();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
    const clean = cleanLegalExport(input, today);
    if (!clean.ok) return { ok: false, error: D.legalExport.invalid, issues: clean.issues };
    const tenantId = ctx.tenant.id;
    const profileId = input.profileId.toLowerCase();
    // Perfil excluído também vale: o registro de acesso fica pelo prazo mesmo sem o Perfil
    const profile = await pool.query(`select 1 from fan.profile where tenant_id = $1 and id = $2`, [
      tenantId,
      profileId,
    ]);
    const logged = profile.rowCount
      ? null
      : await pool.query(`select 1 from chat.access_log where tenant_id = $1 and profile_id = $2 limit 1`, [
          tenantId,
          profileId,
        ]);
    if (!profile.rowCount && !logged?.rowCount) return { ok: false, error: T.notFound };
    let clocks;
    try {
      clocks = await clocksFor(tenantId, profileId);
    } catch (err) {
      if (err instanceof NoPolicyError) return { ok: false, error: T.noPolicy };
      throw err;
    }
    const by = ctx.actor.kind === 'galaxie_staff' ? `galaxie:${ctx.userId}` : `user:${ctx.userId}`;
    const { caseRef, authority, from, to, note } = clean.value;
    const db = builderDb();
    await db.transaction(async (tx) => {
      // a mesma trava que o gatilho chat.legal_hold_inherit pega compartilhada: mensagem e acesso gravados ao mesmo
      // tempo esperam este pedido (e herdam a guarda) ou já estão confirmados quando o UPDATE abaixo roda
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('chat.legal_export:' || ${tenantId}::text || ':' || ${profileId}::text))`,
      );
      // o período em instantes, no fuso da tela; o dia final entra inteiro
      const [row] = await tx.execute<{ id: string; from: string; to: string; hold: string }>(sql`
        insert into chat.legal_export (tenant_id, profile_id, case_ref, authority, period_from, period_to, note,
                                       requested_by, hold_until, purge_at)
        values (${tenantId}, ${profileId}, ${caseRef}, ${authority},
                (${from}::date)::timestamp at time zone ${timeZone}::text,
                ((${to}::date + 1)::timestamp at time zone ${timeZone}::text),
                ${note}, ${by}, now() + make_interval(days => ${LEGAL_EXPORT_HOLD_DAYS}),
                greatest(${clocks.decisionPurgeAt.toISOString()}::timestamptz,
                         now() + make_interval(days => ${LEGAL_EXPORT_HOLD_DAYS})))
        returning id, period_from::text as from, period_to::text as to, hold_until::text as hold`);
      // preservação (Marco Civil, art. 15, § 2º): nada do período sai pelo relógio enquanto o pedido vale
      await tx.execute(sql`
        update chat.access_log set legal_hold_until = greatest(coalesce(legal_hold_until, ${row!.hold}::timestamptz),
                                                               ${row!.hold}::timestamptz)
         where tenant_id = ${tenantId} and profile_id = ${profileId}
           and at >= ${row!.from}::timestamptz and at < ${row!.to}::timestamptz`);
      await tx.execute(sql`
        update chat.message set legal_hold_until = greatest(coalesce(legal_hold_until, ${row!.hold}::timestamptz),
                                                            ${row!.hold}::timestamptz)
         where tenant_id = ${tenantId} and profile_id = ${profileId}
           and created_at >= ${row!.from}::timestamptz and created_at < ${row!.to}::timestamptz`);
    });
    return { ok: true };
  },
);

/** Só a equipe Galaxie gera e decide. */
const galaxieOnly = (ctx: Awaited<ReturnType<typeof readClientContext>>) =>
  Boolean(ctx?.tenant && ctx.actor?.kind === 'galaxie_staff');

export const generateLegalExportAction = withStaffAudit(
  'chat.legal_export.generate',
  async function generateLegalExportAction(input: {
    id: string;
  }): Promise<ChatActionResult & { filename?: string; csv?: string; rows?: number }> {
    const { ctx, D } = await context();
    if (!galaxieOnly(ctx)) return { ok: false, error: D.legalExport.galaxieOnly };
    if (typeof input?.id !== 'string' || !UUID.test(input.id)) return { ok: false, error: D.errors.invalid };
    const req = await readLegalExport(ctx!.tenant!.id, input.id.toLowerCase());
    if (!req) return { ok: false, error: D.errors.notFound };
    if (req.status === 'rejected') return { ok: false, error: D.legalExport.rejectedAlready };
    const rows = await legalExportRows(req);
    if (!rows) return { ok: false, error: D.legalExport.tooMany };
    // quem tirou o arquivo e quando ficam no pedido (vale também no tenant da Galaxie, onde não há registro de equipe)
    await pool.query(
      `update chat.legal_export set exported_rows = $3, generated_by = $4, generated_at = now()
        where tenant_id = $1 and id = $2`,
      [req.tenantId, req.id, rows.length, `galaxie:${ctx!.userId}`],
    );
    return {
      ok: true,
      filename: legalExportFilename(req.caseRef, req.requestedAt),
      csv: legalExportCsv(rows),
      rows: rows.length,
    };
  },
);

export const decideLegalExportAction = withStaffAudit(
  'chat.legal_export.decide',
  async function decideLegalExportAction(input: {
    id: string;
    status: 'delivered' | 'rejected';
    note?: string | null;
  }): Promise<ChatActionResult> {
    const { ctx, D } = await context();
    if (!galaxieOnly(ctx)) return { ok: false, error: D.legalExport.galaxieOnly };
    if (
      typeof input?.id !== 'string' ||
      !UUID.test(input.id) ||
      !['delivered', 'rejected'].includes(input.status)
    )
      return { ok: false, error: D.errors.invalid };
    const note = typeof input.note === 'string' && input.note.trim() ? input.note.trim() : null;
    if (note && [...note].length > LEGAL_EXPORT_LIMITS.note)
      return { ok: false, error: D.legalExport.noteTooLong };
    // recusa precisa de motivo (vai para quem pediu)
    if (input.status === 'rejected' && !note) return { ok: false, error: D.legalExport.reasonRequired };
    const tenantId = ctx!.tenant!.id;
    const id = input.id.toLowerCase();
    const by = `galaxie:${ctx!.userId}`;
    const db = builderDb();
    const done = await db.transaction(async (tx) => {
      const rows = await tx.execute<{ profile_id: string; from: string; to: string; hold: string }>(sql`
        update chat.legal_export
           set status = ${input.status}, decided_by = ${by}, decided_at = now(), decision_note = ${note}
         where tenant_id = ${tenantId} and id = ${id} and status = 'pending'
        returning profile_id, period_from::text as from, period_to::text as to, hold_until::text as hold`);
      const row = rows[0];
      if (!row) return false;
      if (input.status === 'rejected') {
        // devolve a cada linha a maior guarda que ainda vale sem este pedido: a de outro pedido que cobre a mesma hora
        // e, na mensagem, a do caso de moderação (abuso infantil, #1289). Só mexe onde a guarda é a deste pedido
        await tx.execute(sql`
          update chat.access_log a set legal_hold_until = (
                   select max(e.hold_until) from chat.legal_export e
                    where e.tenant_id = a.tenant_id and e.profile_id = a.profile_id and e.id <> ${id}
                      and e.status <> 'rejected' and a.at >= e.period_from and a.at < e.period_to)
           where a.tenant_id = ${tenantId} and a.profile_id = ${row.profile_id}
             and a.at >= ${row.from}::timestamptz and a.at < ${row.to}::timestamptz
             and a.legal_hold_until = ${row.hold}::timestamptz`);
        await tx.execute(sql`
          update chat.message m set legal_hold_until = greatest(
                   (select max(e.hold_until) from chat.legal_export e
                     where e.tenant_id = m.tenant_id and e.profile_id = m.profile_id and e.id <> ${id}
                       and e.status <> 'rejected' and m.created_at >= e.period_from and m.created_at < e.period_to),
                   (select max(c.legal_hold_until) from engage.moderation_case c
                     where c.tenant_id = m.tenant_id and c.module = 'chat' and c.target_type = 'message'
                       and c.target_id = m.id::text))
           where m.tenant_id = ${tenantId} and m.profile_id = ${row.profile_id}
             and m.created_at >= ${row.from}::timestamptz and m.created_at < ${row.to}::timestamptz
             and m.legal_hold_until = ${row.hold}::timestamptz`);
        await tx.execute(sql`
          update chat.legal_export set hold_until = now() where tenant_id = ${tenantId} and id = ${id}`);
      }
      return true;
    });
    if (!done) return { ok: false, error: D.legalExport.notPending };
    return { ok: true };
  },
);
