/**
 * Relatório de transparência da moderação (#975): o mês do relatório e o que entra nele. Sem servidor: dá para testar
 * e usar no cliente.
 */

/** `AAAA-MM`. */
export type ReportMonth = string;

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** O mês no fuso dado. */
export function monthOf(at: Date, timeZone: string): ReportMonth {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(at);
  const y = parts.find((p) => p.type === 'year')!.value;
  const m = parts.find((p) => p.type === 'month')!.value;
  return `${y}-${m}`;
}

/** O mês anterior (ou `n` meses antes). */
export function shiftMonth(month: ReportMonth, n: number): ReportMonth {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
}

/**
 * Os meses que a tela oferece: o corrente (parcial) e os 12 anteriores, do mais novo para o mais velho. Mais que isso
 * o relógio de decisões da ficha já pode ter apagado parte do que se conta.
 */
export function reportMonths(now: Date, timeZone: string, count = 13): ReportMonth[] {
  const cur = monthOf(now, timeZone);
  return Array.from({ length: count }, (_, i) => shiftMonth(cur, -i));
}

/** O mês pedido na URL, se for um dos oferecidos; senão o último mês fechado. */
export function pickMonth(raw: string | undefined, now: Date, timeZone: string): ReportMonth {
  const months = reportMonths(now, timeZone);
  if (raw && MONTH.test(raw) && months.includes(raw)) return raw;
  return months[1]!;
}

/** Mediana de uma lista de segundos (null sem nada). */
export function medianSeconds(values: readonly number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Duração curta para o relatório: minutos até 2 h, horas até 2 dias, depois dias. */
export function durationParts(seconds: number): { unit: 'minutes' | 'hours' | 'days'; value: number } {
  if (seconds < 2 * 3600) return { unit: 'minutes', value: Math.max(1, Math.round(seconds / 60)) };
  if (seconds < 2 * 86_400) return { unit: 'hours', value: Math.round(seconds / 3600) };
  return { unit: 'days', value: Math.round(seconds / 86_400) };
}
