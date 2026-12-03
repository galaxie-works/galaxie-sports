/**
 * Relatório de transparência mensal da moderação do cliente (#975): casos por origem e módulo, motivos, decisões e
 * prazos, punições, denúncias e apelações. Só números: nenhum texto, Perfil ou IP sai daqui. Só servidor; o tenant
 * vem sempre da sessão.
 *
 * As apelações viram caso na fila (`source = appeal`): contam só na parte de apelações, não nos casos. E só as que a
 * equipe do cliente julga (`route = team`): a segunda etapa é da Galaxie, com prazo dela.
 *
 * O mês é o do fuso da tela. O que o relógio de decisões da ficha já apagou não entra (por isso a tela oferece só os
 * últimos 12 meses).
 */
import { pool } from '@/lib/auth/db';

import { medianSeconds, type ReportMonth } from './transparency-utils';

export interface TransparencyReport {
  month: ReportMonth;
  cases: Array<{ module: string; source: string; count: number }>;
  reasons: Array<{ reason: string; count: number }>;
  outcomes: Array<{ status: 'resolved' | 'dismissed'; count: number; medianSeconds: number | null }>;
  /** Tempo mediano da abertura do caso até a decisão, com ação ou dispensado. */
  decisionMedianSeconds: number | null;
  /** Casos abertos no fim do mês (ou agora, no mês corrente) que ainda esperam decisão. */
  openAtEnd: number;
  sanctions: Array<{ level: string; count: number }>;
  reports: Array<{ reason: string; count: number }>;
  appeals: {
    filed: number;
    decided: Array<{ status: 'upheld' | 'overturned'; count: number }>;
    onTime: number;
    late: number;
    medianSeconds: number | null;
    /** Pendentes com o prazo vencido agora. */
    overdue: number;
  };
}

const n = (v: unknown) => Number(v ?? 0);

export async function loadTransparencyReport(
  tenantId: string,
  month: ReportMonth,
  timeZone: string,
): Promise<TransparencyReport> {
  // fuso que o navegador aceita e o Postgres não conhece: conta em UTC em vez de derrubar a tela
  const known = await pool
    .query<{ ok: boolean }>(`select exists (select 1 from pg_timezone_names where name = $1) as ok`, [
      timeZone,
    ])
    .then((r) => r.rows[0]?.ok === true)
    .catch(() => false);
  return loadReport(tenantId, month, known ? timeZone : 'UTC');
}

async function loadReport(
  tenantId: string,
  month: ReportMonth,
  timeZone: string,
): Promise<TransparencyReport> {
  // limites do mês no fuso da tela, calculados pelo banco
  const range = `(($2::text || '-01')::timestamp at time zone $3::text)`;
  const end = `((($2::text || '-01')::date + interval '1 month')::timestamp at time zone $3::text)`;
  const args = [tenantId, month, timeZone];
  const [cases, reasons, outcomes, openAtEnd, sanctions, reports, appealsFiled, appealsDecided, overdue] =
    await Promise.all([
      pool.query<{ module: string; source: string; count: string }>(
        `select module, source, count(*) as count from engage.moderation_case
          where tenant_id = $1 and source <> 'appeal' and created_at >= ${range} and created_at < ${end}
          group by module, source order by module, source`,
        args,
      ),
      pool.query<{ reason: string; count: string }>(
        `select r as reason, count(*) as count
           from engage.moderation_case c, unnest(c.reasons) r
          where c.tenant_id = $1 and c.source <> 'appeal' and c.created_at >= ${range} and c.created_at < ${end}
          group by r order by count(*) desc, r`,
        args,
      ),
      pool.query<{ status: 'resolved' | 'dismissed'; secs: number }>(
        `select status, extract(epoch from resolved_at - created_at)::float8 as secs
           from engage.moderation_case
          where tenant_id = $1 and source <> 'appeal' and status in ('resolved', 'dismissed')
            and resolved_at >= ${range} and resolved_at < ${end}`,
        args,
      ),
      pool.query<{ count: string }>(
        `select count(*) as count from engage.moderation_case
          where tenant_id = $1 and source <> 'appeal' and created_at < least(${end}, now())
            and (resolved_at is null or resolved_at >= least(${end}, now()))`,
        args,
      ),
      pool.query<{ level: string; count: string }>(
        `select level, count(*) as count from engage.moderation_sanction
          where tenant_id = $1 and created_at >= ${range} and created_at < ${end}
          group by level`,
        args,
      ),
      pool.query<{ reason: string; count: string }>(
        `select reason, count(*) as count from engage.moderation_report
          where tenant_id = $1 and created_at >= ${range} and created_at < ${end}
          group by reason order by count(*) desc, reason`,
        args,
      ),
      pool.query<{ count: string }>(
        `select count(*) as count from engage.moderation_appeal
          where tenant_id = $1 and route = 'team' and created_at >= ${range} and created_at < ${end}`,
        args,
      ),
      pool.query<{ status: 'upheld' | 'overturned'; secs: number; on_time: boolean }>(
        `select status, extract(epoch from decided_at - created_at)::float8 as secs, decided_at <= due_at as on_time
           from engage.moderation_appeal
          where tenant_id = $1 and route = 'team' and status in ('upheld', 'overturned')
            and decided_at >= ${range} and decided_at < ${end}`,
        args,
      ),
      pool.query<{ count: string }>(
        `select count(*) as count from engage.moderation_appeal
          where tenant_id = $1 and route = 'team' and status = 'pending' and due_at < now()`,
        [tenantId],
      ),
    ]);

  const outcomeOf = (status: 'resolved' | 'dismissed') => {
    const rows = outcomes.rows.filter((r) => r.status === status);
    return { status, count: rows.length, medianSeconds: medianSeconds(rows.map((r) => Number(r.secs))) };
  };
  const decided = appealsDecided.rows;
  return {
    month,
    cases: cases.rows.map((r) => ({ module: r.module, source: r.source, count: n(r.count) })),
    reasons: reasons.rows.map((r) => ({ reason: r.reason, count: n(r.count) })),
    outcomes: [outcomeOf('resolved'), outcomeOf('dismissed')],
    decisionMedianSeconds: medianSeconds(outcomes.rows.map((r) => Number(r.secs))),
    openAtEnd: n(openAtEnd.rows[0]?.count),
    sanctions: sanctions.rows.map((r) => ({ level: r.level, count: n(r.count) })),
    reports: reports.rows.map((r) => ({ reason: r.reason, count: n(r.count) })),
    appeals: {
      filed: n(appealsFiled.rows[0]?.count),
      decided: (['upheld', 'overturned'] as const).map((status) => ({
        status,
        count: decided.filter((r) => r.status === status).length,
      })),
      onTime: decided.filter((r) => r.on_time).length,
      late: decided.filter((r) => !r.on_time).length,
      medianSeconds: medianSeconds(decided.map((r) => Number(r.secs))),
      overdue: n(overdue.rows[0]?.count),
    },
  };
}
