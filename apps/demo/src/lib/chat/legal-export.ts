/**
 * Pedidos de exportação judicial do chat (#975): leitura para a ficha do torcedor e para a equipe Galaxie, e os
 * registros do arquivo. Só servidor; o tenant vem sempre da sessão.
 */
import { pool } from '@/lib/auth/db';

import { LEGAL_EXPORT_MAX_ROWS, mergeLegalExportRows, type LegalExportRow } from './legal-export-utils';

export interface LegalExportRequest {
  id: string;
  tenantId: string;
  tenantName: string | null;
  profileId: string;
  nickname: string | null;
  caseRef: string;
  authority: string;
  periodFrom: string;
  periodTo: string;
  note: string | null;
  requestedAt: string;
  holdUntil: string;
  status: 'pending' | 'delivered' | 'rejected';
  decidedAt: string | null;
  decisionNote: string | null;
  exportedRows: number | null;
}

interface Row {
  id: string;
  tenant_id: string;
  tenant_name: string | null;
  profile_id: string;
  nickname: string | null;
  case_ref: string;
  authority: string;
  period_from: Date;
  period_to: Date;
  note: string | null;
  requested_at: Date;
  hold_until: Date;
  status: LegalExportRequest['status'];
  decided_at: Date | null;
  decision_note: string | null;
  exported_rows: number | null;
}

const SELECT = `select e.id, e.tenant_id, t.name as tenant_name, e.profile_id, p.nickname, e.case_ref, e.authority,
                       e.period_from, e.period_to, e.note, e.requested_at, e.hold_until, e.status, e.decided_at,
                       e.decision_note, e.exported_rows
                  from chat.legal_export e
                  left join api.tenant t on t.id = e.tenant_id
                  left join fan.profile p on p.tenant_id = e.tenant_id and p.id = e.profile_id`;

const view = (r: Row): LegalExportRequest => ({
  id: r.id,
  tenantId: r.tenant_id,
  tenantName: r.tenant_name,
  profileId: r.profile_id,
  nickname: r.nickname,
  caseRef: r.case_ref,
  authority: r.authority,
  periodFrom: r.period_from.toISOString(),
  periodTo: r.period_to.toISOString(),
  note: r.note,
  requestedAt: r.requested_at.toISOString(),
  holdUntil: r.hold_until.toISOString(),
  status: r.status,
  decidedAt: r.decided_at?.toISOString() ?? null,
  decisionNote: r.decision_note,
  exportedRows: r.exported_rows,
});

/** Os pedidos sobre um torcedor do tenant, do mais novo para o mais velho. */
export async function listLegalExports(tenantId: string, profileId: string): Promise<LegalExportRequest[]> {
  const { rows } = await pool.query<Row>(
    `${SELECT} where e.tenant_id = $1 and e.profile_id = $2 order by e.requested_at desc limit 50`,
    [tenantId, profileId],
  );
  return rows.map(view);
}

/** Os pedidos esperando a equipe Galaxie, de todos os tenants, do mais velho para o mais novo. */
export async function listPendingLegalExports(): Promise<LegalExportRequest[]> {
  const { rows } = await pool.query<Row>(
    `${SELECT} where e.status = 'pending' order by e.requested_at limit 200`,
  );
  return rows.map(view);
}

export async function readLegalExport(tenantId: string, id: string): Promise<LegalExportRequest | null> {
  const { rows } = await pool.query<Row>(`${SELECT} where e.tenant_id = $1 and e.id = $2`, [tenantId, id]);
  return rows[0] ? view(rows[0]) : null;
}

/**
 * Registro de acesso e mensagens do torcedor no período do pedido, numa lista só, por hora. `null` quando passa do teto
 * de um arquivo: o arquivo nunca sai cortado calado (a equipe pede ao Dono períodos menores).
 */
export async function legalExportRows(req: LegalExportRequest): Promise<LegalExportRow[] | null> {
  const args = [req.tenantId, req.profileId, req.periodFrom, req.periodTo, LEGAL_EXPORT_MAX_ROWS + 1];
  const [access, messages] = await Promise.all([
    pool.query<{
      kind: 'message' | 'reaction';
      at: Date;
      ip: string;
      user_agent: string | null;
      event_id: string;
      message_id: string | null;
    }>(
      `select kind, at, host(ip) as ip, user_agent, event_id, message_id from chat.access_log
        where tenant_id = $1 and profile_id = $2 and at >= $3 and at < $4
        order by at limit $5`,
      args,
    ),
    pool.query<{ id: string; at: Date; body: string; visibility: string; event_id: string | null }>(
      `select m.id, m.created_at as at, m.body, m.visibility, r.event_id
         from chat.message m
         left join chat.room r on r.tenant_id = m.tenant_id and r.id = m.room_id
        where m.tenant_id = $1 and m.profile_id = $2 and m.created_at >= $3 and m.created_at < $4
        order by m.created_at limit $5`,
      args,
    ),
  ]);
  if (access.rows.length > LEGAL_EXPORT_MAX_ROWS || messages.rows.length > LEGAL_EXPORT_MAX_ROWS) return null;
  return mergeLegalExportRows(
    access.rows.map((a) => ({
      kind: a.kind,
      at: a.at.toISOString(),
      ip: a.ip,
      userAgent: a.user_agent,
      eventId: a.event_id,
      messageId: a.message_id,
    })),
    messages.rows.map((m) => ({
      id: m.id,
      at: m.at.toISOString(),
      body: m.body,
      visibility: m.visibility,
      eventId: m.event_id,
    })),
  );
}
