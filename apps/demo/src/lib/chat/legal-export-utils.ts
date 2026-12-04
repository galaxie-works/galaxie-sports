/**
 * Exportação judicial do chat (#975): validação do pedido e montagem do arquivo. Sem servidor: testável.
 */

export const LEGAL_EXPORT_LIMITS = { caseRef: 120, authority: 200, note: 1_000 } as const;
/** Quanto o pedido preserva o registro de acesso e as mensagens do período (prorrogável por pedido novo). */
export const LEGAL_EXPORT_HOLD_DAYS = 365;
/** Teto de linhas por fonte (acesso, mensagens) num arquivo; acima disso o pedido precisa de períodos menores. */
export const LEGAL_EXPORT_MAX_ROWS = 100_000;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface LegalExportInput {
  caseRef: string;
  authority: string;
  /** `AAAA-MM-DD`, no fuso da tela, inclusive. */
  from: string;
  to: string;
  note?: string | null;
}

export type LegalExportIssue = 'caseRef' | 'authority' | 'period' | 'note';

export interface CleanLegalExport {
  caseRef: string;
  authority: string;
  from: string;
  to: string;
  note: string | null;
}

const len = (s: string) => [...s].length;
const validDay = (s: string) => DAY.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

/** Confere o pedido; `today` (`AAAA-MM-DD`) é o dia de hoje no fuso da tela. */
export function cleanLegalExport(
  input: Partial<LegalExportInput>,
  today: string,
): { ok: true; value: CleanLegalExport } | { ok: false; issues: LegalExportIssue[] } {
  const caseRef = typeof input.caseRef === 'string' ? input.caseRef.trim() : '';
  const authority = typeof input.authority === 'string' ? input.authority.trim() : '';
  const from = typeof input.from === 'string' ? input.from : '';
  const to = typeof input.to === 'string' ? input.to : '';
  const note = typeof input.note === 'string' && input.note.trim() ? input.note.trim() : null;
  const issues: LegalExportIssue[] = [];
  if (!caseRef || len(caseRef) > LEGAL_EXPORT_LIMITS.caseRef) issues.push('caseRef');
  if (!authority || len(authority) > LEGAL_EXPORT_LIMITS.authority) issues.push('authority');
  if (!validDay(from) || !validDay(to) || from > to || to > today) issues.push('period');
  if (note && len(note) > LEGAL_EXPORT_LIMITS.note) issues.push('note');
  return issues.length ? { ok: false, issues } : { ok: true, value: { caseRef, authority, from, to, note } };
}

export interface LegalExportRow {
  /** O que o torcedor fez: mandou mensagem ou reagiu. */
  kind: 'message' | 'reaction';
  at: string;
  ip: string | null;
  userAgent: string | null;
  eventId: string | null;
  messageId: string | null;
  body: string | null;
  visibility: string | null;
}

const CSV_HEADER = [
  'tipo',
  'data_hora_utc',
  'ip',
  'navegador',
  'jogo',
  'mensagem_id',
  'texto',
  'visibilidade',
] as const;

/** Campo CSV: aspas quando precisa; fórmula de planilha neutralizada (texto do torcedor nunca vira fórmula). */
export function csvField(value: string | null): string {
  if (value === null) return '';
  // também com espaço antes e nas formas largas (＝＋－＠), que algumas planilhas ainda avaliam
  const safe =
    /^[\s\u3000]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/.test(value) || /^[\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/**
 * Junta o registro de acesso e as mensagens do período numa lista só, por hora: a mensagem com linha de acesso sai
 * uma vez, com o IP; a mensagem de antes do registro sai sem IP.
 */
export function mergeLegalExportRows(
  access: ReadonlyArray<{
    kind: 'message' | 'reaction';
    at: string;
    ip: string;
    userAgent: string | null;
    eventId: string;
    messageId: string | null;
  }>,
  messages: ReadonlyArray<{
    id: string;
    at: string;
    body: string;
    visibility: string;
    eventId: string | null;
  }>,
): LegalExportRow[] {
  const byId = new Map(messages.map((m) => [m.id, m]));
  const used = new Set<string>();
  const rows: LegalExportRow[] = access.map((a) => {
    const m = a.messageId ? byId.get(a.messageId) : undefined;
    if (m) used.add(m.id);
    return {
      kind: a.kind,
      at: a.at,
      ip: a.ip,
      userAgent: a.userAgent,
      eventId: a.eventId,
      messageId: a.messageId,
      body: m?.body ?? null,
      visibility: m?.visibility ?? null,
    };
  });
  for (const m of messages)
    if (!used.has(m.id))
      rows.push({
        kind: 'message',
        at: m.at,
        ip: null,
        userAgent: null,
        eventId: m.eventId,
        messageId: m.id,
        body: m.body,
        visibility: m.visibility,
      });
  return rows.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/** O arquivo: BOM (abre certo no Excel), cabeçalho e uma linha por registro, horas em UTC (ISO 8601). */
export function legalExportCsv(rows: readonly LegalExportRow[]): string {
  const lines = [CSV_HEADER.join(',')];
  for (const r of rows)
    lines.push(
      [
        r.kind === 'reaction' ? 'reacao' : 'mensagem',
        r.at,
        r.ip,
        r.userAgent,
        r.eventId,
        r.messageId,
        r.body,
        r.visibility,
      ]
        .map((v) => csvField(v))
        .join(','),
    );
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** Nome do arquivo: só letras, números e hífen do número do processo. */
export function legalExportFilename(caseRef: string, requestedAt: string): string {
  const ref = caseRef
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\w-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return `exportacao-judicial-${ref.slice(0, 60) || 'pedido'}-${requestedAt.slice(0, 10)}.csv`;
}
