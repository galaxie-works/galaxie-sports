/**
 * Regras puras do painel de saúde da moderação (#958): os períodos da tela, as contas derivadas (por minuto, % fora do
 * ar, tempo médio de resposta) e o CSV. Sem banco: o servidor e o navegador usam as mesmas contas.
 */

/** Períodos da tela, sempre terminando agora: 24 h, 7, 30 e 90 dias. */
export const HEALTH_PERIODS = ['24h', '7d', '30d', '90d'] as const;
export type HealthPeriod = (typeof HEALTH_PERIODS)[number];

export const HEALTH_MODULES = ['chat', 'communities'] as const;
export type HealthModule = (typeof HEALTH_MODULES)[number];

const HOUR = 3_600_000;
const PERIOD_MS: Record<HealthPeriod, number> = {
  '24h': 24 * HOUR,
  '7d': 7 * 24 * HOUR,
  '30d': 30 * 24 * HOUR,
  '90d': 90 * 24 * HOUR,
};

export const pickPeriod = (v: string | undefined | null): HealthPeriod =>
  (HEALTH_PERIODS as readonly string[]).includes(v ?? '') ? (v as HealthPeriod) : '7d';

export const pickHealthModule = (v: string | undefined | null): HealthModule | null =>
  (HEALTH_MODULES as readonly string[]).includes(v ?? '') ? (v as HealthModule) : null;

/** Janela do período: de `now - período` até `now`. */
export function periodRange(period: HealthPeriod, now: Date = new Date()): { from: Date; to: Date } {
  return { from: new Date(now.getTime() - PERIOD_MS[period]), to: now };
}

/** Os números de um lugar (ou do total), como vêm da base. */
export interface HealthNumbers {
  items: number;
  hidden: number;
  reports: number;
  byCosmos: number;
  byFilter: number;
  byPeople: number;
  responded: number;
  responseSeconds: number;
  appeals: number;
  appealsPending: number;
  appealsOverdue: number;
  appealsLate: number;
  credits: number;
}

export interface HealthPlace extends HealthNumbers {
  key: string;
  kind: 'room' | 'community';
  id: string;
  /** Nome para a tela: o jogo da sala ou a Comunidade; null quando não deu para achar. */
  name: string | null;
}

const ZERO: HealthNumbers = {
  items: 0,
  hidden: 0,
  reports: 0,
  byCosmos: 0,
  byFilter: 0,
  byPeople: 0,
  responded: 0,
  responseSeconds: 0,
  appeals: 0,
  appealsPending: 0,
  appealsOverdue: 0,
  appealsLate: 0,
  credits: 0,
};

/** O lugar da linha como alvo do `can()`: a sala ou a Comunidade. */
export const healthPlaceOf = (r: Pick<HealthPlace, 'kind' | 'id'>) =>
  r.kind === 'room' ? { room: r.id } : { community: r.id };

/** Soma das linhas visíveis (o membro com escopo vê o total só dos lugares dele). */
export function sumPlaces(rows: readonly HealthNumbers[]): HealthNumbers {
  const out = { ...ZERO };
  for (const r of rows) for (const k of Object.keys(ZERO) as (keyof HealthNumbers)[]) out[k] += r[k];
  out.credits = Math.round(out.credits * 1000) / 1000;
  return out;
}

/** Itens por minuto no período, com uma casa decimal. */
export const perMinute = (items: number, from: Date, to: Date) => {
  const minutes = Math.max(1, (to.getTime() - from.getTime()) / 60_000);
  return Math.round((items / minutes) * 10) / 10;
};

/** % fora do ar (retidos ou tirados), inteiro; null sem itens. */
export const hiddenPct = (n: Pick<HealthNumbers, 'items' | 'hidden'>) =>
  n.items > 0 ? Math.round((n.hidden / n.items) * 100) : null;

/** Tempo médio de resposta das pessoas, em segundos; null sem casos fechados por pessoas. */
export const avgResponse = (n: Pick<HealthNumbers, 'responded' | 'responseSeconds'>) =>
  n.responded > 0 ? Math.round(n.responseSeconds / n.responded) : null;

/** % das decisões que a Cosmos tomou, inteiro; null sem decisões. */
export const cosmosShare = (n: Pick<HealthNumbers, 'byCosmos' | 'byFilter' | 'byPeople'>) => {
  const all = n.byCosmos + n.byFilter + n.byPeople;
  return all > 0 ? Math.round((n.byCosmos / all) * 100) : null;
};

/** Duração curta para a tela: `45 s`, `12 min`, `3 h 05`, `2 d 4 h`. */
export function shortDuration(seconds: number | null): string {
  if (seconds === null) return '—';
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ${String(minutes % 60).padStart(2, '0')}`;
  return `${Math.floor(hours / 24)} d ${hours % 24} h`;
}

const cell = (v: string | number | null) => {
  const s = v === null ? '' : String(v);
  // fórmula no início vira texto (planilha não executa), aspas dobradas
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replaceAll('"', '""')}"`;
};

/** Colunas do CSV, na ordem; o cabeçalho vem no idioma da tela. */
export const HEALTH_CSV_COLUMNS = [
  'kind',
  'place',
  'id',
  'items',
  'perMinute',
  'hidden',
  'hiddenPct',
  'reports',
  'byCosmos',
  'byFilter',
  'byPeople',
  'avgResponseSeconds',
  'appeals',
  'appealsPending',
  'appealsOverdue',
  'appealsLate',
  'credits',
] as const;
export type HealthCsvColumn = (typeof HEALTH_CSV_COLUMNS)[number];

/**
 * CSV do painel: uma linha por lugar e a do total no fim. Sem a coluna de créditos quando quem exporta não vê o
 * dinheiro da Cosmos.
 */
export function healthCsv(input: {
  header: Record<HealthCsvColumn, string>;
  kinds: Record<'room' | 'community', string>;
  totalLabel: string;
  rows: readonly HealthPlace[];
  from: Date;
  to: Date;
  credits: boolean;
}): string {
  const cols = HEALTH_CSV_COLUMNS.filter((c) => input.credits || c !== 'credits');
  const line = (kind: string, place: string | null, id: string, n: HealthNumbers) => {
    const values: Record<HealthCsvColumn, string | number | null> = {
      kind,
      place,
      id,
      items: n.items,
      perMinute: perMinute(n.items, input.from, input.to),
      hidden: n.hidden,
      hiddenPct: hiddenPct(n),
      reports: n.reports,
      byCosmos: n.byCosmos,
      byFilter: n.byFilter,
      byPeople: n.byPeople,
      avgResponseSeconds: avgResponse(n),
      appeals: n.appeals,
      appealsPending: n.appealsPending,
      appealsOverdue: n.appealsOverdue,
      appealsLate: n.appealsLate,
      credits: n.credits,
    };
    return cols.map((c) => cell(values[c])).join(',');
  };
  const lines = [cols.map((c) => cell(input.header[c])).join(',')];
  for (const r of input.rows) lines.push(line(input.kinds[r.kind], r.name, r.id, r));
  lines.push(line(input.totalLabel, null, '', sumPlaces(input.rows)));
  return `${lines.join('\n')}\n`;
}
