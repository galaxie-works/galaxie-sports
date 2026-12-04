/**
 * Filtros `where` das regras de Conquista (#1279, épico #1273; linguagem, seção 4). Valem para as três entradas
 * (`prediction`, `participation`, `moment`) e são resolvidos com o contexto do jogo e do torcedor que a varredura monta.
 * Todos opcionais; combinam por **e**. Sem contexto do jogo, regra com `where` nunca conta (na dúvida, nada).
 */

export interface WhereContext {
  sport: string;
  /** `league`, `cup`, `tournament` (`core.competition.type`); null sem competição. */
  competitionType: string | null;
  /** Fase canônica (`core.stage.kind`); null sem fase. */
  stageKind: string | null;
  /** `core.event.derby_id` não nulo. */
  derby: boolean;
  /** Times do jogo (`core.event_participant`). */
  participants: readonly string[];
  favoriteTeamId: string | null;
  startsAt: Date;
  /** Fuso do programa (`game.program.time_zone`): o país do torcedor no cliente. */
  timeZone: string;
  /** `core.event.competition_id`, para `where.competition` (#1284); ausente quando a varredura não leu. */
  competitionId?: string | null;
  /**
   * Sessão da F1 como o fornecedor manda (`sport_event_detail.summary.type` do kind `race`: "1st Practice", "Qualifying",
   * "Sprint", "Race"), para `where.session` (#1679); null fora da F1 ou sem o dado.
   */
  session?: string | null;
  /** Nome da competição no fornecedor (`core.competition.name`), de onde saem `where.gender` e `where.format` (#1703). */
  competitionName?: string | null;
}

/**
 * Competição feminina ou masculina pelo nome do fornecedor (#1703): a api-sports marca as femininas no nome ("World
 * Championship Women", "AFLW", "Frauen", "LBF W", "FA WSL"). Sem a marca, masculina. Sem nome, null.
 */
export function competitionGender(name: string | null | undefined): 'women' | 'men' | null {
  const n = (name ?? '').trim();
  if (!n) return null;
  return /\bwomen\b|\bwomen's\b|\bfemenin|\bfemenil\b|\bfeminin|\bféminin|\bfrauen\b|\bdamen\b|\bladies\b|\baflw\b|\bwsl\b|\(w\)|\sW$/i.test(
    n,
  )
    ? 'women'
    : 'men';
}

/** Formato do rugby pelo nome da competição (#1703): sevens ("Sevens", "7's") ou XV. Fora do rugby, null. */
export function competitionFormat(
  sport: string,
  name: string | null | undefined,
): 'sevens' | 'fifteens' | null {
  if (sport !== 'rugby') return null;
  const n = (name ?? '').trim();
  if (!n) return null;
  return /\bsevens\b|\bseven'?s\b|\bsvns\b|\b7'?s\b|\brugby 7\b/i.test(n) ? 'sevens' : 'fifteens';
}

/** Tipos de sessão de um fim de semana de corrida (os mesmos de `parseRaceSession` em `@galaxie/providers`). */
export const RACE_SESSIONS = Object.freeze([
  'practice',
  'qualifying',
  'sprint_qualifying',
  'sprint',
  'race',
] as const);
export type RaceSession = (typeof RACE_SESSIONS)[number];

/** "2nd Practice" → `practice`; "Sprint Shootout" → `sprint_qualifying`; "Race" → `race`; texto desconhecido → null. */
export function raceSessionOf(raw: string | null | undefined): RaceSession | null {
  const t = (raw ?? '').trim().toLowerCase();
  if (!t) return null;
  if (t === 'race') return 'race';
  if (/sprint (shootout|qualifying)/.test(t)) return 'sprint_qualifying';
  if (t === 'sprint') return 'sprint';
  if (/qualifying/.test(t)) return 'qualifying';
  if (/practice/.test(t)) return 'practice';
  return null;
}

/**
 * Fases de mata-mata do normalizador (`packages/providers/src/api-sports/football/round.ts` e
 * `sports/normalize.ts`): o apelido `knockout`. Inclui `playoff` (pós-temporada da NBA, NFL, NHL e os play-offs do
 * futebol) e a disputa de 3º lugar, que também são jogos eliminatórios.
 */
export const KNOCKOUT_STAGES: readonly string[] = Object.freeze([
  'playoff',
  'knockout_round',
  'round_of_128',
  'round_of_64',
  'round_of_32',
  'round_of_16',
  'quarter_final',
  'semi_final',
  'third_place',
  'final',
]);

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const WHERE_KEYS = new Set([
  'sport',
  'competition_type',
  'stage',
  'derby',
  'favorite_playing',
  'local_hour',
  'weekday',
  'competition',
  'session',
  'gender',
  'format',
]);
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

/** O bloco `where` só tem chaves e formatos que o motor sabe ler? */
export function whereSupported(where: unknown): boolean {
  if (!where || typeof where !== 'object' || Array.isArray(where)) return false;
  const w = where as Record<string, unknown>;
  for (const [k, v] of Object.entries(w)) {
    if (!WHERE_KEYS.has(k)) return false;
    if ((k === 'sport' || k === 'competition_type' || k === 'stage' || k === 'competition') && !strings(v))
      return false;
    // o id da competição vai ao banco (`finishedEventsBetween`): só uuid
    if (k === 'competition' && !(strings(v) && v.length > 0 && v.every((id) => UUID.test(id)))) return false;
    if (k === 'weekday' && !(strings(v) && v.every((d) => (WEEKDAYS as readonly string[]).includes(d))))
      return false;
    if (
      k === 'session' &&
      !(strings(v) && v.length > 0 && v.every((x) => (RACE_SESSIONS as readonly string[]).includes(x)))
    )
      return false;
    if (k === 'gender' && !(strings(v) && v.length > 0 && v.every((x) => x === 'women' || x === 'men')))
      return false;
    if (k === 'format' && !(strings(v) && v.length > 0 && v.every((x) => x === 'sevens' || x === 'fifteens')))
      return false;
    if ((k === 'derby' || k === 'favorite_playing') && v !== true) return false;
    if (k === 'local_hour') {
      const h = v as { from?: unknown; to?: unknown } | null;
      if (
        !h ||
        typeof h.from !== 'string' ||
        typeof h.to !== 'string' ||
        !HHMM.test(h.from) ||
        !HHMM.test(h.to)
      )
        return false;
    }
  }
  return true;
}

/** Hora (`HH:MM`) e dia da semana do instante no fuso. */
export function localClock(at: Date, timeZone: string): { minutes: number; weekday: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const hour = Number(get('hour')) % 24;
  return { minutes: hour * 60 + Number(get('minute')), weekday: get('weekday').toLowerCase().slice(0, 3) };
}

const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/**
 * A janela `from`..`to` (em minutos do dia) contém `m`? Meio aberta: inclui `from` e exclui `to`, para janelas
 * vizinhas (00:00–06:00 e 06:00–12:00) não contarem o mesmo jogo às 06:00 nas duas. Cruza a meia-noite quando
 * `from` > `to`.
 */
export function inLocalWindow(m: number, from: string, to: string): boolean {
  const f = toMinutes(from);
  const t = toMinutes(to);
  return f <= t ? m >= f && m < t : m >= f || m < t;
}

/** O jogo e o torcedor atendem ao `where`? */
export function whereMatches(
  where: Record<string, unknown> | undefined,
  ctx: WhereContext | null | undefined,
): boolean {
  if (!where || Object.keys(where).length === 0) return true;
  if (!ctx || !whereSupported(where)) return false;
  const w = where as {
    sport?: string[];
    competition_type?: string[];
    stage?: string[];
    derby?: true;
    favorite_playing?: true;
    local_hour?: { from: string; to: string };
    weekday?: string[];
    competition?: string[];
    session?: string[];
    gender?: string[];
    format?: string[];
  };
  if (w.sport && !w.sport.includes(ctx.sport)) return false;
  if (w.competition && (!ctx.competitionId || !w.competition.includes(ctx.competitionId))) return false;
  if (w.competition_type && (!ctx.competitionType || !w.competition_type.includes(ctx.competitionType)))
    return false;
  if (w.stage) {
    const stages = new Set(w.stage.flatMap((s) => (s === 'knockout' ? KNOCKOUT_STAGES : [s])));
    if (!ctx.stageKind || !stages.has(ctx.stageKind)) return false;
  }
  if (w.session) {
    // sem o tipo da sessão (fora da F1, dado faltando), não conta: na dúvida, nada
    const session = raceSessionOf(ctx.session);
    if (!session || !w.session.includes(session)) return false;
  }
  if (w.gender) {
    const gender = competitionGender(ctx.competitionName);
    if (!gender || !w.gender.includes(gender)) return false;
  }
  if (w.format) {
    const format = competitionFormat(ctx.sport, ctx.competitionName);
    if (!format || !w.format.includes(format)) return false;
  }
  if (w.derby && !ctx.derby) return false;
  if (w.favorite_playing && (!ctx.favoriteTeamId || !ctx.participants.includes(ctx.favoriteTeamId)))
    return false;
  if (w.local_hour || w.weekday) {
    const local = localClock(ctx.startsAt, ctx.timeZone);
    if (w.local_hour && !inLocalWindow(local.minutes, w.local_hour.from, w.local_hour.to)) return false;
    if (w.weekday && !w.weekday.includes(local.weekday)) return false;
  }
  return true;
}
