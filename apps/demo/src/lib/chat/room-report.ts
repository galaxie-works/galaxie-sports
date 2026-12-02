/**
 * Relatório de fim de jogo da sala do Chat ao vivo (#981, parte 2), sem banco: monta, a partir das mensagens fora do
 * ar ou retidas, dos casos da fila e dos lances do jogo, o que o cliente vê no painel da sala. Calculado na leitura,
 * sem modelo e sem custo: bloqueios por motivo, reincidentes, picos de tensão colados num lance e o gasto da Cosmos.
 * Alimenta o relatório de transparência (#987) e o painel de saúde (#958).
 *
 * Do torcedor, só o apelido e o id opaco do Perfil; o texto das mensagens nunca entra.
 */

export interface ReportMessage {
  visibility: 'shadow' | 'hidden';
  flags: readonly string[];
  profileId: string;
  nickname: string | null;
  at: Date;
}

export interface ReportPlay {
  kind: string;
  minute: number | null;
  extra: number | null;
  team: string | null;
  at: Date;
}

export interface RoomReportInput {
  counts: { public: number; shadow: number; hidden: number };
  /** Mensagens retidas ou fora do ar (com teto na consulta). */
  flagged: readonly ReportMessage[];
  /** Motivos dos casos da fila desta sala (filtro, denúncia, Cosmos), com quantos casos têm cada um. */
  caseReasons: readonly { reason: string; count: number }[];
  plays: readonly ReportPlay[];
  spend: { credits: number; batches: number };
}

export interface TensionPeak {
  /** Início da janela de `PEAK_WINDOW_MS`. */
  from: Date;
  count: number;
  /** Lance mais recente até o fim da janela, se veio nos `PEAK_LEAD_MS` antes dela. */
  play: ReportPlay | null;
}

export interface RoomReport {
  counts: RoomReportInput['counts'];
  total: number;
  /** Motivos das regras nas mensagens retidas ou fora do ar, do mais comum para o menos. */
  ruleReasons: { reason: string; count: number }[];
  caseReasons: { reason: string; count: number }[];
  /** Quem teve 2 ou mais mensagens retidas ou fora do ar. */
  repeat: { profileId: string; nickname: string | null; count: number }[];
  peaks: TensionPeak[];
  spend: RoomReportInput['spend'];
}

export const PEAK_WINDOW_MS = 2 * 60_000;
/** O lance que puxou o pico: até 3 min antes da janela. */
export const PEAK_LEAD_MS = 3 * 60_000;
/** Pico só a partir de 3 mensagens barradas na janela; mostra os 3 maiores. */
export const PEAK_MIN = 3;
const PEAKS_MAX = 3;
const REPEAT_MAX = 5;
/** Marcas que não são motivo (o filtro marcou para a Cosmos; o autor estava em silêncio invisível). */
const NOT_REASONS = new Set(['suspect', 'muted', 'restored', 'was_shadow']);

const ranked = (counts: Map<string, number>) =>
  [...counts]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));

export function buildRoomReport(input: RoomReportInput): RoomReport {
  const rules = new Map<string, number>();
  const authors = new Map<string, { nickname: string | null; count: number }>();
  const windows = new Map<number, number>();
  for (const m of input.flagged) {
    for (const f of new Set(m.flags)) if (!NOT_REASONS.has(f)) rules.set(f, (rules.get(f) ?? 0) + 1);
    const a = authors.get(m.profileId) ?? { nickname: m.nickname, count: 0 };
    a.count += 1;
    authors.set(m.profileId, a);
    const w = Math.floor(m.at.getTime() / PEAK_WINDOW_MS) * PEAK_WINDOW_MS;
    windows.set(w, (windows.get(w) ?? 0) + 1);
  }

  const plays = [...input.plays].sort((a, b) => a.at.getTime() - b.at.getTime());
  const peaks = [...windows]
    .filter(([, count]) => count >= PEAK_MIN)
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, PEAKS_MAX)
    .map(([from, count]) => {
      const end = from + PEAK_WINDOW_MS;
      const play =
        plays.filter((p) => p.at.getTime() < end && p.at.getTime() >= from - PEAK_LEAD_MS).at(-1) ?? null;
      return { from: new Date(from), count, play };
    });

  const caseReasons = new Map<string, number>();
  for (const c of input.caseReasons) caseReasons.set(c.reason, (caseReasons.get(c.reason) ?? 0) + c.count);

  return {
    counts: input.counts,
    total: input.counts.public + input.counts.shadow + input.counts.hidden,
    ruleReasons: ranked(rules),
    caseReasons: ranked(caseReasons),
    repeat: [...authors]
      .filter(([, a]) => a.count >= 2)
      .map(([profileId, a]) => ({ profileId, ...a }))
      .sort((a, b) => b.count - a.count || a.profileId.localeCompare(b.profileId))
      .slice(0, REPEAT_MAX),
    peaks,
    spend: input.spend,
  };
}
