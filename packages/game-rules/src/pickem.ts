/**
 * Pick'em semanal (#972): o torcedor escolhe o vencedor de cada jogo da semana de uma liga e chuta o total de pontos
 * do último jogo da semana, que desempata. Não é um Palpite novo: cada escolha é o Palpite de vencedor do jogo, e o
 * chute do desempate é o Palpite de quantidade (`total_score`) do último jogo. Os Pontos vão para o Ranking do mês como
 * qualquer Palpite. A tabela da semana (no banco) ordena por vencedores acertados e desempata pela distância do chute
 * ao total do último jogo; quem segue empatado divide a posição.
 *
 * A semana vai de terça 00:00 até a terça seguinte (exclusiva), no fuso da LIGA (Nova York para a NFL), não no do
 * programa: a rodada começa na quinta e termina na segunda à noite (20:15 ET), que já é terça na Europa e na Ásia.
 *
 * O jogo do desempate é o último da semana que ainda vai acontecer: adiado, suspenso ou abandonado não conta (nunca
 * chega ao total), e o empate de horário fica com a ordem de cadastro.
 */

/** Esportes com pick'em semanal e o fuso da liga em que a semana é contada. */
export const PICKEM_WEEK_TIME_ZONES: Readonly<Record<string, string>> = Object.freeze({
  'american-football': 'America/New_York',
});

export const PICKEM_SPORTS: readonly string[] = Object.freeze(Object.keys(PICKEM_WEEK_TIME_ZONES));

/** Situações em que o jogo não chega ao total e por isso não serve de desempate. */
export const PICKEM_NO_TIEBREAK_STATUSES: readonly string[] = Object.freeze([
  'postponed',
  'suspended',
  'abandoned',
  'cancelled',
]);

/** Assunto do chute de desempate (o total de pontos do último jogo da semana). */
export const PICKEM_TIEBREAK_SUBJECT = 'total_score';

const DAY_MS = 86_400_000;
/** Dia da semana em que a semana do pick'em começa (0 = domingo). */
const WEEK_START_DOW = 2;

export interface PickemWeek {
  /** Data da terça que abre a semana (`YYYY-MM-DD`, no fuso da liga). */
  key: string;
  /** Início da semana (inclusivo). */
  startsAt: Date;
  /** Fim da semana (exclusivo): a terça seguinte. */
  endsAt: Date;
}

const WEEK_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Data no calendário do fuso (`YYYY-MM-DD`) e o deslocamento do fuso naquele instante, em ms. */
function zoned(at: Date, timeZone: string): { y: number; m: number; d: number; offsetMs: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at);
  const n = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'));
  return {
    y: n('year'),
    m: n('month'),
    d: n('day'),
    offsetMs: asUtc - Math.floor(at.getTime() / 1000) * 1000,
  };
}

/** Instante da meia-noite de uma data do calendário no fuso (acerta a troca de horário de verão). */
function zonedMidnight(y: number, m: number, d: number, timeZone: string): Date {
  const naive = Date.UTC(y, m - 1, d);
  let guess = naive - zoned(new Date(naive), timeZone).offsetMs;
  // segunda volta: o deslocamento pode mudar entre o palpite e a meia-noite de verdade
  guess = naive - zoned(new Date(guess), timeZone).offsetMs;
  return new Date(guess);
}

const dateKey = (y: number, m: number, d: number) =>
  `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** Semana do pick'em pela chave (`YYYY-MM-DD` de uma terça). Chave inválida ou que não é terça: null. */
export function pickemWeekByKey(key: string, timeZone: string): PickemWeek | null {
  const m = WEEK_KEY.exec(key);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const cal = new Date(Date.UTC(y, mo - 1, d));
  if (cal.getUTCFullYear() !== y || cal.getUTCMonth() !== mo - 1 || cal.getUTCDate() !== d) return null;
  if (cal.getUTCDay() !== WEEK_START_DOW) return null;
  const next = new Date(cal.getTime() + 7 * DAY_MS);
  return {
    key,
    startsAt: zonedMidnight(y, mo, d, timeZone),
    endsAt: zonedMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), timeZone),
  };
}

/** Semana do pick'em que contém o instante, no fuso do programa. */
export function pickemWeekOf(at: Date, timeZone: string): PickemWeek {
  const { y, m, d } = zoned(at, timeZone);
  const cal = new Date(Date.UTC(y, m - 1, d));
  const back = (cal.getUTCDay() - WEEK_START_DOW + 7) % 7;
  const start = new Date(cal.getTime() - back * DAY_MS);
  return pickemWeekByKey(
    dateKey(start.getUTCFullYear(), start.getUTCMonth() + 1, start.getUTCDate()),
    timeZone,
  )!;
}

/** Chave da semana anterior ou seguinte. */
export function shiftPickemWeek(key: string, weeks: number): string {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d) + weeks * 7 * DAY_MS);
  return dateKey(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}
