/**
 * Ajustes → Correções de jogos (#1690): tipos e validação que a tela e o servidor dividem. A regra de fundo (o que
 * a correção faz com o evento e com a reingestão) fica em `@galaxie/core-writer/event-overrides` (#1372).
 */

/** Estados do jogo que uma correção pode impor (os mesmos de `core.event.status`). */
export const CORRECTION_STATUSES = [
  'scheduled',
  'starting',
  'live',
  'break',
  'finished',
  'postponed',
  'cancelled',
  'suspended',
  'abandoned',
] as const;
export type CorrectionStatus = (typeof CORRECTION_STATUSES)[number];

export const isCorrectionStatus = (v: unknown): v is CorrectionStatus =>
  typeof v === 'string' && (CORRECTION_STATUSES as readonly string[]).includes(v);

export type CorrectionField = 'status' | 'score';
export const isCorrectionField = (v: unknown): v is CorrectionField => v === 'status' || v === 'score';

export interface CorrectionScore {
  home: number | null;
  away: number | null;
}

/** Filtro da lista: todas, só as que valem ou só as que o fornecedor contradiz. */
export const CORRECTION_FILTERS = ['active', 'divergent', 'all'] as const;
export type CorrectionFilter = (typeof CORRECTION_FILTERS)[number];
export const parseCorrectionFilter = (v: unknown): CorrectionFilter =>
  (CORRECTION_FILTERS as readonly unknown[]).includes(v) ? (v as CorrectionFilter) : 'active';

/** O jogo como a tela mostra: mandante x visitante, competição e quando. */
export interface CorrectionEvent {
  id: string;
  home: string | null;
  away: string | null;
  competition: string | null;
  startsAt: string;
  status: string;
  score: CorrectionScore | null;
  /** ID do jogo no fornecedor (api-sports), para achar no painel dele. */
  providerId: string | null;
}

/** Uma linha do histórico: a correção, ou o "desfazer" de uma correção. */
export interface CorrectionRow {
  id: string;
  event: CorrectionEvent;
  field: CorrectionField;
  /** Status (texto) ou placar; null no "desfazer". */
  value: string | CorrectionScore | null;
  /** A correção que esta linha desfaz. */
  revokes: string | null;
  reason: string;
  createdBy: string;
  createdAt: string;
  /** O que o fornecedor mandou quando discordou (null enquanto concorda). */
  providerValue: string | CorrectionScore | null;
  divergedAt: string | null;
  /** Desfeita depois (só nas correções). */
  revoked: { by: string; at: string; reason: string } | null;
  /** Vale hoje: não foi desfeita e é a mais recente do campo no jogo. */
  active: boolean;
}

/** Placar "2-1" (ou "2 x 1") em `{ home, away }`; null se não for um placar. */
export function parseScoreInput(text: string): CorrectionScore | null {
  const m = /^\s*(\d{1,3})\s*[-x×:]\s*(\d{1,3})\s*$/i.exec(text);
  if (!m) return null;
  return { home: Number(m[1]), away: Number(m[2]) };
}

export const isCorrectionScore = (v: unknown): v is CorrectionScore => {
  if (!v || typeof v !== 'object') return false;
  const { home, away } = v as Record<string, unknown>;
  const goal = (n: unknown) => n === null || (Number.isInteger(n) && (n as number) >= 0);
  return goal(home) && goal(away);
};

/** Placar para mostrar ("2 × 1"; "–" para o lado sem gol registrado). */
export const formatScore = (s: CorrectionScore | null) => (s ? `${s.home ?? '–'} × ${s.away ?? '–'}` : '–');

/** Motivo: obrigatório e com limite (vai para o histórico). */
export const CORRECTION_REASON_MAX = 500;
