/**
 * Normalização pura das 11 APIs da api-sports além do futebol → lote neutro (`NormalizedBatch`), issue #25.
 * Mesmo padrão do futebol: entra o envelope (do raw), sai o que o core deve conter — sem banco e sem rede.
 *
 * - Jogos (`games`, `games/h2h`) de AFL, beisebol, basquete, handebol, hóquei, NBA, NFL, rúgbi e vôlei →
 *   `core.event` com mandante/visitante, placar com parciais (`score.periods`) e o item original em
 *   `core.sport_event_detail`.
 * - F1: cada sessão de `races?season` (treinos, classificação, sprint, corrida) vira evento; o Grande Prêmio
 *   vira `core.stage` (`race_weekend`) da temporada do campeonato sintético; `rankings/races` e
 *   `rankings/startinggrid` completam o evento com os N pilotos (lado `grid`, posição e resultado).
 * - MMA: cada luta de `fights` vira evento com os dois cantos (`corner_red` = `first`, `corner_blue` =
 *   `second`, na ordem do fornecedor) na fase do card (`fight_card`, a noite de lutas); a categoria de peso fica
 *   no espelho; `fights/results` soma o desfecho (método, round, tempo) ao espelho.
 * - Classificação (`standings`; F1 `rankings/drivers` e `rankings/teams`) → `core.standing`.
 * - Times (`teams`) → `core.participant`.
 *
 * Formatos conferidos contra respostas reais capturadas (docs/research/api-sports-outros-esportes.md).
 */
import { isProviderMediaUrl } from '@galaxie/apisports-client';
import { expectedEnd } from '../../event/status.js';
import type { EventClock, EventScore, ScorePair, ValidObservation } from '../../event/state-machine.js';
import {
  emptyBatch,
  type I18nText,
  type NormalizedBatch,
  type NormalizedCompetition,
  type NormalizedEvent,
  type NormalizedEventParticipant,
  type NormalizedEventSupplement,
  type NormalizedParticipant,
  type NormalizedVenue,
  type SeasonRef,
  type StageKind,
  type NormalizedTeamSeasonStat,
} from '../../model.js';
import { mergeKnown } from '../football/normalize.js';
import { normalizeNbaGameBoxScore } from './box-score.js';
import { GAME_EVENTS_NORMALIZERS } from './game-events.js';
import { GAME_STATS_NORMALIZERS } from './game-stats.js';
import {
  aflTeamSeason,
  classicTeamSeason,
  feetToCm,
  nbaPlayerSeasons,
  nbaTeamSeason,
  nflPlayerSeason,
  poundsToKg,
} from './season.js';
import { parseRound } from '../football/round.js';
import {
  mapSportStatus,
  SPORT_EXTRA_TIME_CODES,
  sportStatusDetail,
  type ApiSportsOtherSport,
} from './status.js';

const PROVIDER = 'api-sports';

/** F1: competição sintética do campeonato (mesmo ID do catálogo, `config/competitions/formula-1.yaml`). */
export const F1_COMPETITION_ID = 'world-championship';
/** MMA: competição sintética com todas as lutas (a API não filtra por organização). */
export const MMA_COMPETITION_ID = 'all-fights';
/** Pilotos dividem o espaço de IDs de participante com as equipes (construtores) da F1: prefixo próprio. */
export const F1_DRIVER_PREFIX = 'driver-';

// ─── utilidades ──────────────────────────────────────────────────────────────────────────────────

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const obj = (v: unknown): Obj => (isObj(v) ? v : {});
const str = (v: unknown): string | null => {
  if (typeof v === 'string') return v.trim() ? v.trim() : null;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return null;
};
const num = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return null;
};
const int = (v: unknown): number | null => {
  const n = num(v);
  return n == null ? null : Math.round(n);
};
const id = (v: unknown): string | null => (v == null ? null : str(v));

/** Time de verdade: o fornecedor usa `id: 0` (logo `teams/0.png`) como placeholder de time desconhecido. */
const teamId = (v: unknown): string | null => {
  const pid = id(v);
  return pid === '0' ? null : pid;
};

/** Primeiro ano de "2024", 2024 ou "2024-2025". */
export function seasonYear(v: unknown): number | null {
  const m = /^(\d{4})/.exec(String(v ?? ''));
  return m ? Number(m[1]) : null;
}

/** "2024-2025" → "2024/25"; ano simples → null (o upsert usa o ano). */
function splitSeasonLabel(v: unknown): string | null {
  const m = /^(\d{4})-(\d{4})$/.exec(String(v ?? ''));
  return m ? `${m[1]}/${m[2]!.slice(2)}` : null;
}

/** Só a CDN da api-sports entra no espelho de assets (NBA v2 aponta para a Wikimedia, com licença própria). */
function media(url: unknown): string | null {
  const u = str(url);
  return u && isProviderMediaUrl(u) ? u : null;
}

/** Instante do evento: `timestamp` (número ou texto, em segundos) ou a data ISO. */
function instant(timestamp: unknown, date: unknown): Date | null {
  const ts = num(timestamp);
  if (ts != null && ts > 0) return new Date(ts * 1000);
  const d = str(date);
  if (!d) return null;
  const parsed = new Date(d);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** Semana ISO (1–53) — ordena os GPs: treinos e corrida caem na mesma semana. */
function isoWeek(d: Date): number {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(t.getUTCFullYear(), 0, 1);
  return Math.ceil(((t.getTime() - yearStart) / 86_400_000 + 1) / 7);
}

function pair(home: unknown, away: unknown): ScorePair | null {
  const h = int(home);
  const a = int(away);
  return h == null && a == null ? null : { home: h, away: a };
}

/** Parciais só com os períodos informados; nenhum → `null`. */
function periods(entries: [string, ScorePair | null][]): Record<string, ScorePair> | null {
  const out: Record<string, ScorePair> = {};
  for (const [k, v] of entries) if (v) out[k] = v;
  return Object.keys(out).length ? out : null;
}

/** "1-0" (hóquei) → { home: 1, away: 0 }. */
function dashPair(v: unknown): ScorePair | null {
  const m = /^\s*(\d+)\s*-\s*(\d+)\s*$/.exec(String(v ?? ''));
  return m ? { home: Number(m[1]), away: Number(m[2]) } : null;
}

// ─── coletor com deduplicação ────────────────────────────────────────────────────────────────────

interface StageSpec {
  label: string;
  kind: StageKind;
  name: I18nText;
  order: number;
}

interface CompetitionSpec {
  id: string;
  name: string;
  type?: 'league' | 'cup' | 'tournament';
  countryName?: string | null;
  countryCode?: string | null;
  logoUrl?: string | null;
  year: number;
  label?: string | null;
}

class SportCollector {
  readonly batch: NormalizedBatch;
  private readonly competitions = new Map<string, NormalizedCompetition>();
  private readonly venues = new Map<string, NormalizedVenue>();
  private readonly participants = new Map<string, NormalizedParticipant>();
  private readonly stages = new Set<string>();
  private readonly supplements = new Map<string, NormalizedEventSupplement>();

  constructor(
    readonly sport: ApiSportsOtherSport,
    observedAt: Date,
  ) {
    this.batch = emptyBatch(PROVIDER, sport, observedAt);
  }

  competition(c: CompetitionSpec): SeasonRef {
    const prev = this.competitions.get(c.id);
    const seasons = prev?.seasons ?? [];
    const known = seasons.find((s) => s.year === c.year);
    if (!known) seasons.push({ year: c.year, label: c.label ?? null, startDate: null, endDate: null });
    else if (!known.label && c.label) known.label = c.label;
    this.competitions.set(c.id, {
      id: c.id,
      name: c.name,
      type: c.type ?? prev?.type ?? 'league',
      countryName: c.countryName ?? prev?.countryName ?? null,
      countryCode: c.countryCode ?? prev?.countryCode ?? null,
      logoUrl: c.logoUrl ?? prev?.logoUrl ?? null,
      seasons,
    });
    return { competitionId: c.id, year: c.year };
  }

  /** Amplia a janela da temporada com a data de um evento (APIs sem datas de temporada, ex.: F1). */
  seasonDate(season: SeasonRef, day: string): void {
    const s = this.competitions.get(season.competitionId)?.seasons.find((x) => x.year === season.year);
    if (!s) return;
    if (!s.startDate || day < s.startDate) s.startDate = day;
    if (!s.endDate || day > s.endDate) s.endDate = day;
  }

  stage(season: SeasonRef, spec: StageSpec | null): string | null {
    if (!spec) return null;
    const key = `${season.competitionId}|${season.year}|${spec.label}`;
    if (!this.stages.has(key)) {
      this.stages.add(key);
      this.batch.stages.push({
        season,
        providerLabel: spec.label,
        kind: spec.kind,
        name: spec.name,
        order: spec.order,
      });
    }
    return spec.label;
  }

  venue(v: NormalizedVenue): string {
    this.venues.set(v.id, mergeKnown(this.venues.get(v.id), v));
    return v.id;
  }

  participant(p: NormalizedParticipant): string {
    this.participants.set(p.id, mergeKnown(this.participants.get(p.id), p));
    return p.id;
  }

  /** Time citado num jogo ou numa tabela: só preenche lacunas do cadastro (`teams`). */
  team(ref: unknown): string | null {
    const t = obj(ref);
    const pid = teamId(t.id);
    const name = str(t.name);
    if (!pid || !name) return null;
    return this.participant({
      id: pid,
      kind: null,
      name,
      shortName: str(t.nickname),
      code: str(t.code),
      countryName: null,
      countryCode: null,
      founded: null,
      venueId: null,
      logoUrl: media(t.logo),
      reference: true,
    });
  }

  supplement(eventId: string): NormalizedEventSupplement {
    let s = this.supplements.get(eventId);
    if (!s) {
      s = { eventId, participants: [], detail: null };
      this.supplements.set(eventId, s);
    }
    return s;
  }

  done(): NormalizedBatch {
    this.batch.competitions = [...this.competitions.values()];
    this.batch.venues = [...this.venues.values()];
    this.batch.participants = [...this.participants.values()];
    this.batch.eventSupplements = [...this.supplements.values()];
    return this.batch;
  }
}

// ─── fases (rodadas) dos esportes coletivos ──────────────────────────────────────────────────────

function fromRound(label: string): StageSpec {
  const r = parseRound(label);
  return { label, kind: r.kind, name: r.name, order: r.order };
}

/** "NBA - Semi-finals" → "Semi-finals" (o basquete repete o nome da liga na fase). */
function withoutLeaguePrefix(label: string): string {
  const m = /^(.+?)\s+-\s+(\D.*)$/.exec(label);
  return m ? m[2]!.trim() : label;
}

/** Rodada/fase dos esportes v1 (`week`, `stage`; AFL `round` + `week`). */
export function roundStage(raw: { round?: unknown; stage?: unknown; week?: unknown }): StageSpec | null {
  const round = str(raw.round);
  const week = str(raw.week);
  if (round) {
    const playoffs = /post\s*season/i.test(round);
    const base = playoffs ? 'Play-offs' : round;
    return fromRound(week != null && /^\d+$/.test(week) ? `${base} - ${week}` : base);
  }
  if (week && /^\d+$/.test(week)) return fromRound(`Regular Season - ${week}`);
  const label = week ?? str(raw.stage);
  return label ? fromRound(withoutLeaguePrefix(label)) : null;
}

const NFL_POSTSEASON: Readonly<Record<string, { kind: StageKind; pt: string; es: string; n: number }>> = {
  'wild card': { kind: 'knockout_round', pt: 'Wild Card', es: 'Wild Card', n: 1 },
  'divisional round': { kind: 'quarter_final', pt: 'Rodada divisional', es: 'Ronda divisional', n: 2 },
  'conference championships': {
    kind: 'semi_final',
    pt: 'Finais de conferência',
    es: 'Finales de conferencia',
    n: 3,
  },
  'super bowl': { kind: 'final', pt: 'Super Bowl', es: 'Super Bowl', n: 4 },
  'pro bowl': { kind: 'friendly', pt: 'Pro Bowl', es: 'Pro Bowl', n: 0 },
};

/** NCAA: a divisão vem em `stage`; a ordem segue FBS, FCS e Divisões II/III. */
const NCAA_DIVISIONS: readonly { test: RegExp; pt: string; es: string }[] = [
  { test: /^FBS\b/i, pt: 'FBS', es: 'FBS' },
  { test: /^FCS\b/i, pt: 'FCS', es: 'FCS' },
  { test: /division\s+II/i, pt: 'Divisões II/III', es: 'Divisiones II/III' },
];

/**
 * NFL: `stage` (Pre Season, Regular Season, Post Season) + `week` ("Week 3", "Wild Card"...).
 * NCAA: `stage` é a divisão ("FBS (Division I-A)") + `week` ("1"…"16", "Bowls").
 */
export function nflStage(stageRaw: unknown, weekRaw: unknown): StageSpec | null {
  const stage = str(stageRaw);
  const week = str(weekRaw);
  if (!stage && !week) return null;
  const label = [stage, week].filter(Boolean).join(' - ');
  const n = week ? (/(\d+)/.exec(week)?.[1] ?? null) : null;
  const division = NCAA_DIVISIONS.findIndex((d) => d.test.test(stage ?? ''));
  if (division >= 0) {
    const d = NCAA_DIVISIONS[division]!;
    // "Bowls" junta uns 40 bowls avulsos e os jogos do College Football Playoff, sem marca que os separe: tudo
    // vira `bowl`, fora do apelido `knockout`, para o pós-temporada universitário não contar como playoff (#1682)
    if (n == null)
      return {
        label,
        kind: 'bowl',
        name: {
          'pt-BR': `${d.pt} · ${week ?? 'Pós-temporada'}`,
          es: `${d.es} · ${week ?? 'Postemporada'}`,
          en: label,
        },
        order: 4000 + division,
      };
    return {
      label,
      kind: 'regular',
      name: { 'pt-BR': `${d.pt} · Semana ${n}`, es: `${d.es} · Semana ${n}`, en: label },
      order: 2000 + division * 100 + Number(n),
    };
  }
  const weekName = (pt: string, es: string) =>
    n != null ? { pt: `${pt} · Semana ${n}`, es: `${es} · Semana ${n}` } : { pt, es };
  if (/pre\s*season/i.test(stage ?? '')) {
    const nm = weekName('Pré-temporada', 'Pretemporada');
    return { label, kind: 'friendly', name: { 'pt-BR': nm.pt, es: nm.es, en: label }, order: Number(n ?? 0) };
  }
  if (/post\s*season/i.test(stage ?? '')) {
    const p = NFL_POSTSEASON[(week ?? '').toLowerCase()];
    return {
      label,
      kind: p?.kind ?? 'playoff',
      name: { 'pt-BR': p?.pt ?? 'Playoffs', es: p?.es ?? 'Playoffs', en: label },
      order: 4000 + (p?.n ?? 0),
    };
  }
  return {
    label,
    kind: 'regular',
    name: {
      'pt-BR': n != null ? `Semana ${n}` : 'Temporada regular',
      es: n != null ? `Semana ${n}` : 'Temporada regular',
      en: label,
    },
    order: 2000 + Number(n ?? 0),
  };
}

/** Conferência de cada time da NBA pela sigla (`teams.*.code` do NBA v2); siglas fora daqui (All-Star etc.) ficam fora. */
const NBA_CONFERENCE_BY_CODE: Readonly<Record<string, 'east' | 'west'>> = Object.fromEntries([
  ...[
    'ATL',
    'BOS',
    'BKN',
    'CHA',
    'CHI',
    'CLE',
    'DET',
    'IND',
    'MIA',
    'MIL',
    'NYK',
    'ORL',
    'PHI',
    'TOR',
    'WAS',
  ].map((c) => [c, 'east'] as const),
  ...[
    'DAL',
    'DEN',
    'GSW',
    'HOU',
    'LAC',
    'LAL',
    'MEM',
    'MIN',
    'NOP',
    'OKC',
    'PHX',
    'POR',
    'SAC',
    'SAS',
    'UTA',
  ].map((c) => [c, 'west'] as const),
]);

/** Finais da NBA: única série de pós-temporada entre as duas conferências. */
const NBA_FINALS_STAGE: StageSpec = {
  label: 'nba-finals',
  kind: 'final',
  name: { 'pt-BR': 'Finais da NBA', es: 'Finales de la NBA', en: 'NBA Finals' },
  order: 4900,
};

/**
 * NBA v2: `stage` numérico — 1 pré-temporada, 2 temporada regular, 3+ pós-temporada. O provedor não marca as Finais:
 * jogo de pós-temporada entre times de conferências diferentes é das Finais (#1680), porque até a final de
 * conferência todo confronto é dentro da mesma conferência. `teams` = `[sigla do mandante, sigla do visitante]`.
 */
export function nbaStage(stageRaw: unknown, teams?: readonly [unknown, unknown]): StageSpec | null {
  const n = int(stageRaw);
  if (n == null) return null;
  if (n === 1)
    return {
      label: 'stage-1',
      kind: 'friendly',
      name: { 'pt-BR': 'Pré-temporada', es: 'Pretemporada', en: 'Pre-season' },
      order: 0,
    };
  if (n === 2)
    return {
      label: 'stage-2',
      kind: 'regular',
      name: { 'pt-BR': 'Temporada regular', es: 'Temporada regular', en: 'Regular season' },
      order: 2000,
    };
  const [home, away] = (teams ?? []).map((c) => NBA_CONFERENCE_BY_CODE[String(c ?? '').toUpperCase()]);
  if (home && away && home !== away) return NBA_FINALS_STAGE;
  return {
    label: `stage-${n}`,
    kind: 'playoff',
    name: { 'pt-BR': 'Playoffs', es: 'Playoffs', en: 'Playoffs' },
    order: 4000 + n,
  };
}

// ─── jogos dos esportes coletivos ────────────────────────────────────────────────────────────────

interface GameView {
  id: string;
  startsAt: Date;
  status: { short: unknown; long: unknown; timer: unknown };
  competition: CompetitionSpec;
  home: unknown;
  away: unknown;
  score: EventScore;
  stage: StageSpec | null;
  clock: EventClock | null;
}

const LEAGUE_FALLBACK_NAME: Partial<Record<ApiSportsOtherSport, string>> = { afl: 'AFL Premiership' };

function leagueSpec(
  sport: ApiSportsOtherSport,
  league: Obj,
  country: Obj,
  year: number,
  seasonRaw: unknown,
): CompetitionSpec | null {
  const lid = id(league.id);
  if (!lid) return null;
  return {
    id: lid,
    name: str(league.name) ?? LEAGUE_FALLBACK_NAME[sport] ?? `${sport} ${lid}`,
    type: String(league.type ?? '').toLowerCase() === 'cup' ? 'cup' : 'league',
    countryName: str(country.name) ?? (sport === 'afl' ? 'Australia' : null),
    countryCode: str(country.code)?.toUpperCase() ?? (sport === 'afl' ? 'AU' : null),
    logoUrl: media(league.logo),
    year,
    label: splitSeasonLabel(seasonRaw),
  };
}

/** Placar de um jogo v1 (`scores` + `periods`) conforme o esporte. */
function classicScore(sport: ApiSportsOtherSport, g: Obj): EventScore {
  const scores = obj(g.scores);
  const h = obj(scores.home);
  const a = obj(scores.away);
  const p = obj(g.periods);
  const side = (k: string) => pair(obj(p[k]).home, obj(p[k]).away);
  switch (sport) {
    case 'basketball':
    case 'american-football':
      return {
        home: int(h.total),
        away: int(a.total),
        periods: periods([
          ['q1', pair(h.quarter_1, a.quarter_1)],
          ['q2', pair(h.quarter_2, a.quarter_2)],
          ['q3', pair(h.quarter_3, a.quarter_3)],
          ['q4', pair(h.quarter_4, a.quarter_4)],
          ['ot', pair(h.over_time ?? h.overtime, a.over_time ?? a.overtime)],
        ]),
      };
    case 'baseball': {
      const hi = obj(h.innings);
      const ai = obj(a.innings);
      const innings: [string, ScorePair | null][] = [];
      for (let i = 1; i <= 9; i++) innings.push([`i${i}`, pair(hi[String(i)], ai[String(i)])]);
      innings.push(['extra', pair(hi.extra, ai.extra)]);
      return {
        home: int(h.total),
        away: int(a.total),
        periods: periods(innings),
        breakdown: {
          home: { hits: int(h.hits), errors: int(h.errors) },
          away: { hits: int(a.hits), errors: int(a.errors) },
        },
      };
    }
    case 'afl':
      return {
        home: int(h.score),
        away: int(a.score),
        breakdown: {
          home: {
            goals: int(h.goals),
            behinds: int(h.behinds),
            psgoals: int(h.psgoals),
            psbehinds: int(h.psbehinds),
          },
          away: {
            goals: int(a.goals),
            behinds: int(a.behinds),
            psgoals: int(a.psgoals),
            psbehinds: int(a.psbehinds),
          },
        },
      };
    case 'hockey':
      return {
        home: int(scores.home),
        away: int(scores.away),
        periods: periods([
          ['p1', dashPair(p.first)],
          ['p2', dashPair(p.second)],
          ['p3', dashPair(p.third)],
          ['ot', dashPair(p.overtime)],
          ['so', dashPair(p.penalties)],
        ]),
      };
    case 'volleyball':
      // `scores` = sets vencidos; os pontos de cada set ficam em `periods`
      return {
        home: int(scores.home),
        away: int(scores.away),
        periods: periods([
          ['s1', side('first')],
          ['s2', side('second')],
          ['s3', side('third')],
          ['s4', side('fourth')],
          ['s5', side('fifth')],
        ]),
      };
    case 'handball': {
      // só os dois tempos vêm em `periods`; num AET o placar final inclui a prorrogação, que sai da diferença.
      // Num AP a diferença mistura prorrogação e tiros de 7 m (e no mata-mata em dois jogos é só a disputa),
      // então fica de fora.
      const home = int(scores.home);
      const away = int(scores.away);
      const h1 = side('first');
      const h2 = side('second');
      let ot: ScorePair | null = null;
      if (String(obj(g.status).short ?? '').toUpperCase() === 'AET' && home != null && away != null) {
        const rest = (total: number, k: 'home' | 'away') =>
          h1?.[k] != null && h2?.[k] != null ? total - h1[k] - h2[k] : null;
        const extra = { home: rest(home, 'home'), away: rest(away, 'away') };
        if (extra.home != null && extra.away != null && extra.home >= 0 && extra.away >= 0)
          ot = extra.home + extra.away > 0 ? extra : null;
      }
      // `halftime`/`extratime` com o mesmo sentido do futebol (placar no intervalo; gols só da prorrogação)
      return {
        home,
        away,
        ...(h1 ? { halftime: h1 } : {}),
        extratime: ot,
        periods: periods([
          ['h1', h1],
          ['h2', h2],
          ['ot', ot],
        ]),
      };
    }
    default:
      // rúgbi: dois tempos e prorrogações
      return {
        home: int(scores.home),
        away: int(scores.away),
        periods: periods([
          ['h1', side('first')],
          ['h2', side('second')],
          ['ot', side('overtime')],
          ['ot2', side('second_overtime')],
        ]),
      };
  }
}

function clockOf(short: unknown, timer: unknown): EventClock | null {
  const period = str(short);
  const minute = int(timer);
  return period || minute != null ? { minute, extra: null, period } : null;
}

function gameView(sport: ApiSportsOtherSport, raw: unknown): GameView | null {
  const g = obj(raw);
  if (sport === 'nba') {
    const gid = id(g.id);
    const year = int(g.season);
    const leagueKey = str(g.league);
    const startsAt = instant(null, obj(g.date).start);
    if (!gid || year == null || !leagueKey || !startsAt) return null;
    const scores = obj(g.scores);
    const h = obj(scores.home);
    const v = obj(scores.visitors);
    const hl = Array.isArray(h.linescore) ? h.linescore : [];
    const vl = Array.isArray(v.linescore) ? v.linescore : [];
    const quarters: [string, ScorePair | null][] = [];
    for (let i = 0; i < Math.max(hl.length, vl.length); i++)
      // prorrogações: ot, ot2, ot3… (mesmas chaves dos outros esportes)
      quarters.push([i < 4 ? `q${i + 1}` : i === 4 ? 'ot' : `ot${i - 3}`, pair(hl[i], vl[i])]);
    const status = obj(g.status);
    const per = obj(g.periods);
    const current = int(per.current);
    return {
      id: gid,
      startsAt,
      status: { short: status.short, long: status.long, timer: null },
      competition: {
        id: leagueKey,
        name: `NBA ${leagueKey}`,
        countryName: 'USA',
        countryCode: 'US',
        year,
        label: `${year}/${String(year + 1).slice(2)}`,
      },
      home: obj(g.teams).home,
      away: obj(g.teams).visitors,
      score: { home: int(h.points), away: int(v.points), periods: periods(quarters) },
      stage: nbaStage(g.stage, [obj(obj(g.teams).home).code, obj(obj(g.teams).visitors).code]),
      clock: current
        ? { minute: null, extra: null, period: current > 4 ? `OT${current - 4}` : `Q${current}` }
        : null,
    };
  }
  if (sport === 'american-football') {
    const game = obj(g.game);
    const date = obj(game.date);
    const league = obj(g.league);
    const gid = id(game.id);
    const year = seasonYear(league.season);
    const startsAt = instant(
      date.timestamp,
      date.date ? `${String(date.date)}T${String(date.time ?? '00:00')}:00Z` : null,
    );
    if (!gid || year == null || !startsAt) return null;
    const competition = leagueSpec(sport, league, obj(league.country), year, league.season);
    if (!competition) return null;
    const status = obj(game.status);
    return {
      id: gid,
      startsAt,
      status: { short: status.short, long: status.long, timer: status.timer },
      competition,
      home: obj(g.teams).home,
      away: obj(g.teams).away,
      score: classicScore(sport, g),
      stage: nflStage(game.stage, game.week),
      clock: clockOf(status.short, status.timer),
    };
  }
  // AFL aninha o id em `game`; os demais (v1 clássico) têm `id` no topo
  const gid = id(sport === 'afl' ? obj(g.game).id : g.id);
  const league = obj(g.league);
  const year = seasonYear(league.season);
  const startsAt = instant(g.timestamp, g.date);
  if (!gid || year == null || !startsAt) return null;
  const competition = leagueSpec(sport, league, obj(g.country), year, league.season);
  if (!competition) return null;
  const status = obj(g.status);
  return {
    id: gid,
    startsAt,
    status: { short: status.short, long: status.long, timer: status.timer ?? g.timer },
    competition,
    home: obj(g.teams).home,
    away: obj(g.teams).away,
    score: classicScore(sport, g),
    stage: roundStage({ round: g.round, stage: g.stage, week: g.week }),
    clock: clockOf(status.short, status.timer ?? g.timer),
  };
}

function winnerOf(score: EventScore, finished: boolean): { home: boolean | null; away: boolean | null } {
  if (!finished || score.home == null || score.away == null || score.home === score.away)
    return { home: null, away: null };
  return { home: score.home > score.away, away: score.away > score.home };
}

/** Conferências da NBA v2 (`east`/`west`) com o nome que o api-basketball usa para a mesma tabela. */
const NBA_CONFERENCES: Readonly<Record<string, string>> = {
  east: 'Eastern Conference',
  west: 'Western Conference',
};

/**
 * Final da NBA Cup: fase própria, fora da tabela da temporada regular (as semifinais contam, a final não). `cup_final`,
 * não `final`: decide a copa, mas não é mata-mata da liga nem Finais da NBA (#1680).
 */
const NBA_CUP_FINAL_STAGE: StageSpec = {
  label: 'nba-cup-final',
  kind: 'cup_final',
  name: { 'pt-BR': 'Final da NBA Cup', es: 'Final de la NBA Cup', en: 'NBA Cup Final' },
  order: 2500,
};
const NBA_CUP_CITY = 'las vegas';
const NBA_CUP_SEMI_GAP_MS = 36 * 3_600_000;

/**
 * NBA v2: a final da NBA Cup vem como jogo da temporada regular (`stage: 2`), sem marca própria. As semifinais
 * e a final são em Las Vegas, mas as duas semifinais caem no mesmo dia e a final, dias depois: a final é o jogo
 * da temporada regular em Las Vegas sem outro jogo assim a menos de 36 h.
 */
export function nbaCupFinalIds(items: unknown[]): Set<string> {
  const vegas = items.flatMap((raw) => {
    const g = obj(raw);
    const gid = id(g.id);
    const at = instant(null, obj(g.date).start);
    const city = (str(obj(g.arena).city) ?? '').toLowerCase();
    return gid && at && int(g.stage) === 2 && city === NBA_CUP_CITY ? [{ id: gid, at: at.getTime() }] : [];
  });
  return new Set(
    vegas
      .filter((g) => !vegas.some((o) => o.id !== g.id && Math.abs(o.at - g.at) < NBA_CUP_SEMI_GAP_MS))
      .map((g) => g.id),
  );
}

const NBA_UNPLAYED_AFTER_MS = 86_400_000;

/**
 * NBA v2: jogo de play-in/playoff "se necessário" que não aconteceu (série decidida antes) fica `Scheduled`
 * para sempre. Passado um dia do horário sem placar, ele não vai acontecer: vira cancelado.
 */
function nbaNotNecessary(
  raw: unknown,
  v: GameView,
  status: ReturnType<typeof mapSportStatus>,
  observedAt: Date,
): boolean {
  return (
    (int(obj(raw).stage) ?? 0) >= 3 &&
    (status === 'scheduled' || status === 'starting') &&
    v.score.home == null &&
    v.score.away == null &&
    observedAt.getTime() - v.startsAt.getTime() > NBA_UNPLAYED_AFTER_MS
  );
}

// ─── AFL: rodada de abertura, finais e calendário provisório ─────────────────────────────────────

const AFL_OPENING_ROUND: StageSpec = {
  label: 'Opening Round',
  kind: 'regular',
  name: { 'pt-BR': 'Rodada de abertura', es: 'Ronda de apertura', en: 'Opening Round' },
  order: 2000,
};

/** As quatro semanas de finais da AFL (o fornecedor só diz "Post Season" e repete a `week` entre elas). */
const AFL_FINALS: readonly StageSpec[] = [
  {
    label: 'Finals Week 1',
    kind: 'knockout_round',
    name: {
      'pt-BR': 'Finais de qualificação e eliminação',
      es: 'Finales de calificación y eliminación',
      en: 'Qualifying and Elimination Finals',
    },
    order: 5001,
  },
  {
    label: 'Semi Finals',
    kind: 'quarter_final',
    name: { 'pt-BR': 'Semifinais', es: 'Semifinales', en: 'Semi-Finals' },
    order: 10000,
  },
  {
    label: 'Preliminary Finals',
    kind: 'semi_final',
    name: { 'pt-BR': 'Finais preliminares', es: 'Finales preliminares', en: 'Preliminary Finals' },
    order: 11000,
  },
  {
    label: 'Grand Final',
    kind: 'final',
    name: { 'pt-BR': 'Grande final', es: 'Gran final', en: 'Grand Final' },
    order: 13000,
  },
];

/** Jogos de finais a mais de 4 dias do anterior abrem a semana seguinte. */
const AFL_FINALS_WEEK_GAP_MS = 4 * 86_400_000;

/**
 * Fases da AFL que o fornecedor não separa: a rodada 0 é a rodada de abertura, e os jogos de "Post Season"
 * vão para a semana de finais pela data (as semanas 1 e 2 vêm com a mesma `week`). A contagem das semanas
 * só vale com a temporada inteira no lote (há jogos da fase regular): num lote parcial (`games?date=`) a
 * grande final sozinha pareceria a 1ª semana, então a fase fica `null` e o upsert mantém a já conhecida.
 */
export function aflStages(items: unknown[]): Map<string, StageSpec | null> {
  const out = new Map<string, StageSpec | null>();
  const finals = new Map<string, { id: string; at: number }[]>();
  const seasonLists = new Set<string>();
  for (const raw of items) {
    const g = obj(raw);
    const gid = id(obj(g.game).id);
    const at = instant(g.timestamp, g.date);
    if (!gid || !at) continue;
    const round = str(g.round) ?? '';
    const season = String(obj(g.league).season ?? '');
    if (/post\s*season/i.test(round)) {
      finals.set(season, [...(finals.get(season) ?? []), { id: gid, at: at.getTime() }]);
    } else if (/regular/i.test(round)) {
      seasonLists.add(season);
      if (str(g.week) === '0') out.set(gid, AFL_OPENING_ROUND);
    }
  }
  for (const [season, games] of finals) {
    games.sort((a, b) => a.at - b.at);
    let week = 0;
    games.forEach((g, i) => {
      if (i > 0 && g.at - games[i - 1]!.at > AFL_FINALS_WEEK_GAP_MS) week += 1;
      out.set(g.id, seasonLists.has(season) ? AFL_FINALS[Math.min(week, AFL_FINALS.length - 1)]! : null);
    });
  }
  return out;
}

/**
 * AFL: o fornecedor guarda o calendário provisório de parte da temporada como jogos cancelados (todos no
 * mesmo horário de quinta-feira), ao lado dos jogos de verdade. Jogo cancelado em que um dos times joga na
 * mesma rodada é esse resto de calendário e não entra.
 */
export function aflPlaceholderIds(items: unknown[]): Set<string> {
  const key = (g: Obj, team: unknown) => `${String(obj(g.league).season)}|${String(g.week)}|${String(team)}`;
  const playing = new Set<string>();
  const cancelled: { id: string; keys: string[] }[] = [];
  for (const raw of items) {
    const g = obj(raw);
    const gid = id(obj(g.game).id);
    const teams = [obj(obj(g.teams).home).id, obj(obj(g.teams).away).id].filter((t) => t != null);
    if (!gid || g.week == null) continue;
    const keys = teams.map((t) => key(g, t));
    if (String(obj(g.status).short ?? '').toUpperCase() === 'CANC') cancelled.push({ id: gid, keys });
    else for (const k of keys) playing.add(k);
  }
  return new Set(cancelled.filter((c) => c.keys.some((k) => playing.has(k))).map((c) => c.id));
}

function addGame(
  c: SportCollector,
  raw: unknown,
  observedAt: Date,
  stages?: ReadonlyMap<string, StageSpec | null>,
): NormalizedEvent | null {
  const v = gameView(c.sport, raw);
  if (!v) return null;
  const season = c.competition(v.competition);
  // a NBA v2 não tem datas de temporada: a janela vem dos jogos (como na F1)
  if (c.sport === 'nba') c.seasonDate(season, v.startsAt.toISOString().slice(0, 10));
  const stageLabel = c.stage(season, stages?.has(v.id) ? (stages.get(v.id) ?? null) : v.stage);
  const statusInput = { short: str(v.status.short), long: str(v.status.long) };
  let status = mapSportStatus(c.sport, statusInput);
  const nbaStatus = obj(obj(raw).status);
  if (
    c.sport === 'nba' &&
    status === 'live' &&
    (nbaStatus.halftime === true || obj(obj(raw).periods).endOfPeriod === true)
  )
    status = 'break';
  const notNecessary = c.sport === 'nba' && nbaNotNecessary(raw, v, status, observedAt);
  if (notNecessary) status = 'cancelled';
  const detail = notNecessary
    ? 'Not necessary'
    : c.sport === 'nba'
      ? (str(v.status.long) ?? sportStatusDetail(statusInput))
      : sportStatusDetail(statusInput);
  const short = String(v.status.short ?? '').toUpperCase();
  const extraTime =
    SPORT_EXTRA_TIME_CODES.has(short) ||
    v.score.periods?.ot != null ||
    v.score.periods?.extra != null ||
    v.score.periods?.so != null ||
    /over\s*time|extra|\/\d*ot/i.test(String(v.status.long ?? ''));
  const observation: ValidObservation = {
    kind: 'valid',
    observedAt,
    status,
    statusDetail: detail,
    clock: v.clock,
    score: v.score,
    startsAt: v.startsAt,
    endsAtExpected: expectedEnd({ sport: c.sport, startsAt: v.startsAt, extraTime }),
  };
  const winner = winnerOf(v.score, status === 'finished');
  const participants: NormalizedEventParticipant[] = [];
  for (const [side, ref] of [
    ['home', v.home],
    ['away', v.away],
  ] as const) {
    const pid = c.team(ref);
    if (pid)
      participants.push({
        participantId: pid,
        side,
        position: null,
        result: { score: v.score[side], winner: winner[side] },
      });
  }
  return {
    id: v.id,
    competitionId: season.competitionId,
    season,
    stageLabel,
    venueId: null,
    observation,
    participants,
    sportEvent: { providerEventId: v.id, kind: 'game', summary: obj(raw), detail: null },
  };
}

export function normalizeSportGames(
  sport: ApiSportsOtherSport,
  items: unknown[],
  observedAt: Date,
): NormalizedBatch {
  const c = new SportCollector(sport, observedAt);
  const byId = new Map<string, NormalizedEvent>();
  const stages =
    sport === 'nba'
      ? new Map([...nbaCupFinalIds(items)].map((gid) => [gid, NBA_CUP_FINAL_STAGE]))
      : sport === 'afl'
        ? aflStages(items)
        : undefined;
  const placeholders = sport === 'afl' ? aflPlaceholderIds(items) : undefined;
  for (const item of items) {
    if (placeholders?.has(id(obj(obj(item).game).id) ?? '')) continue;
    const e = addGame(c, item, observedAt, stages);
    if (e) byId.set(e.id, e);
  }
  c.batch.events = [...byId.values()];
  return c.done();
}

// ─── elencos da NBA ──────────────────────────────────────────────────────────────────────────────

/**
 * NBA v2 `players?team&season` → pessoas e elenco do time na temporada da NBA (`standard`). A resposta não
 * repete o time: ele vem do parâmetro `team` e é resolvido pelo `provider_map` na gravação. Só entra quem
 * tem inscrição na liga principal (`leagues.standard`: número e posição); sem foto (a API não tem).
 */
/**
 * Posição principal no inglês por extenso que o futebol também usa (Goalkeeper, Defender…): "G-F" e "SG" →
 * Guard, "PF" e "F-C" → Forward, "C" → Center; "NA" ou vazio → sem posição.
 */
export function nbaPosition(pos: unknown): string | null {
  const main = (str(pos) ?? '').toUpperCase().split('-')[0]!;
  if (main === 'C') return 'Center';
  if (/^[PS]?G$/.test(main)) return 'Guard';
  if (/^[PS]?F$/.test(main)) return 'Forward';
  return null;
}

/** Temporada da NBA: a única liga em que o elenco e a temporada do time valem (`standard`). */
const nbaSeason = (c: SportCollector, year: number): SeasonRef =>
  c.competition({
    id: 'standard',
    name: 'NBA standard',
    countryName: 'USA',
    countryCode: 'US',
    year,
    label: `${year}/${String(year + 1).slice(2)}`,
  });
export function normalizeNbaPlayers(
  items: unknown[],
  observedAt: Date,
  params: Record<string, string> = {},
): NormalizedBatch {
  const c = new SportCollector('nba', observedAt);
  const team = id(params.team);
  const year = seasonYear(params.season);
  if (!team || year == null) return c.done();
  const season = nbaSeason(c, year);
  for (const raw of items) {
    const p = obj(raw);
    const pid = id(p.id);
    const standard = obj(obj(p.leagues).standard);
    const name = [str(p.firstname), str(p.lastname)].filter(Boolean).join(' ');
    if (!pid || !name || !Object.keys(standard).length) continue;
    const meters = num(obj(p.height).meters);
    const kg = num(obj(p.weight).kilograms);
    const birth = obj(p.birth);
    c.batch.persons.push({
      id: pid,
      name,
      firstName: str(p.firstname),
      lastName: str(p.lastname),
      birthDate: str(birth.date),
      nationality: str(birth.country),
      heightCm: meters ? Math.round(meters * 100) : null,
      weightKg: kg ? Math.round(kg) : null,
      birthCountry: str(birth.country),
      photoUrl: null,
      photoKind: 'player',
    });
    c.batch.rosters.push({
      participantId: team,
      personId: pid,
      season,
      role: 'player',
      number: int(standard.jersey),
      position: nbaPosition(standard.pos),
      validFrom: null,
      validTo: null,
    });
  }
  return c.done();
}

/** Temporada do time pedido: a AFL só tem uma liga; nos demais vem do core (context). */
function requestedSeason(
  sport: ApiSportsOtherSport,
  params: Record<string, string>,
  context: SportStandingsContext,
): SeasonRef | null {
  const year = seasonYear(params.season);
  if (sport === 'afl') return year == null ? null : { competitionId: '1', year };
  return context.teamSeason ?? null;
}

/** `players?team&season` do basquete, do futebol americano e da AFL → pessoas e elenco da temporada. */
export function normalizeTeamPlayers(
  sport: ApiSportsOtherSport,
  items: unknown[],
  observedAt: Date,
  params: Record<string, string> = {},
  context: SportStandingsContext = {},
): NormalizedBatch {
  const c = new SportCollector(sport, observedAt);
  const team = teamId(params.team);
  const season = requestedSeason(sport, params, context);
  if (!team || !season) return c.done();
  for (const raw of items) {
    const p = obj(raw);
    const pid = id(p.id);
    const name = str(p.name);
    if (!pid || !name) continue;
    c.batch.persons.push({
      id: pid,
      name,
      firstName: null,
      lastName: null,
      birthDate: null,
      nationality: str(p.country),
      heightCm: feetToCm(p.height),
      weightKg: poundsToKg(p.weight),
      photoUrl: media(p.image),
      photoKind: 'player',
    });
    c.batch.rosters.push({
      participantId: team,
      personId: pid,
      season,
      role: 'player',
      number: int(p.number),
      position: str(p.position),
      validFrom: null,
      validTo: null,
    });
  }
  return c.done();
}

/** Campanha e totais do time na temporada → `core.team_season_stat`. */
export function normalizeTeamSeason(
  sport: ApiSportsOtherSport,
  items: unknown[],
  observedAt: Date,
  params: Record<string, string> = {},
): NormalizedBatch {
  const c = new SportCollector(sport, observedAt);
  for (const row of items.map(obj)) {
    let stat: NormalizedTeamSeasonStat | null = null;
    if (sport === 'nba') {
      const team = teamId(params.id);
      const year = seasonYear(params.season);
      if (team && year != null) stat = nbaTeamSeason(row, team, nbaSeason(c, year));
    } else if (sport === 'afl') {
      const team = teamId(obj(row.team).id) ?? teamId(params.id);
      const season = requestedSeason(sport, params, {});
      if (team && season) stat = aflTeamSeason(row, team, season);
    } else {
      const league = obj(row.league);
      const rawSeason = league.season ?? params.season;
      const year = seasonYear(rawSeason);
      const spec = year == null ? null : leagueSpec(sport, league, obj(row.country), year, rawSeason);
      const team = c.team(row.team);
      if (team && spec) stat = classicTeamSeason(row, team, c.competition(spec));
    }
    if (stat) c.batch.teamSeasonStats.push(stat);
  }
  return c.done();
}

/** `players/statistics?team&season` (NBA e futebol americano) → `core.person_season_stat`. */
export function normalizePlayerSeasons(
  sport: ApiSportsOtherSport,
  items: unknown[],
  observedAt: Date,
  params: Record<string, string> = {},
  context: SportStandingsContext = {},
): NormalizedBatch {
  const c = new SportCollector(sport, observedAt);
  const person = (
    pid: string,
    name: string,
    first: string | null,
    last: string | null,
    photo: string | null,
  ) =>
    c.batch.persons.push({
      id: pid,
      name,
      firstName: first,
      lastName: last,
      birthDate: null,
      nationality: null,
      heightCm: null,
      weightKg: null,
      photoUrl: photo,
      photoKind: 'player',
      reference: true,
    });
  if (sport === 'nba') {
    const team = teamId(params.team);
    const year = seasonYear(params.season);
    if (!team || year == null) return c.done();
    for (const p of nbaPlayerSeasons(items, team, nbaSeason(c, year))) {
      if (!p.name) continue;
      person(p.personId, p.name, p.firstName, p.lastName, null);
      c.batch.personSeasonStats.push(p.stat);
    }
    return c.done();
  }
  const season = requestedSeason(sport, params, context);
  if (!season) return c.done();
  for (const row of items.map(obj)) {
    const p = obj(row.player);
    const pid = id(p.id);
    const name = str(p.name);
    if (!pid || !name) continue;
    for (const t of (Array.isArray(row.teams) ? row.teams : []).map(obj)) {
      const team = c.team(t.team);
      const stat = team ? nflPlayerSeason(t.groups, pid, team, season) : null;
      if (!stat) continue;
      person(pid, name, null, null, media(p.image));
      c.batch.personSeasonStats.push(stat);
    }
  }
  return c.done();
}

// ─── times ───────────────────────────────────────────────────────────────────────────────────────

/** `teams` (v1 clássico, AFL, NFL e NBA v2) → participantes completos. */
export function normalizeSportTeams(
  sport: ApiSportsOtherSport,
  items: unknown[],
  observedAt: Date,
): NormalizedBatch {
  const c = new SportCollector(sport, observedAt);
  for (const raw of items) {
    const t = obj(raw);
    const pid = teamId(t.id);
    const name = str(t.name);
    if (!pid || !name) continue;
    const country = obj(t.country);
    c.participant({
      id: pid,
      kind: sport === 'formula-1' ? 'constructor' : t.national === true ? 'national_team' : 'club',
      name,
      shortName: str(t.nickname),
      code: str(t.code),
      countryName: str(country.name),
      countryCode: str(country.code)?.toUpperCase() ?? null,
      founded: int(t.established ?? t.founded),
      venueId: null,
      logoUrl: media(t.logo),
    });
  }
  return c.done();
}

// ─── classificação ───────────────────────────────────────────────────────────────────────────────

/** Total de um contador que vem como número (AFL) ou `{ total }` (v1 clássico). */
const total = (v: unknown): number | null => (isObj(v) ? int(v.total) : int(v));

const NFL_CONFERENCES: Readonly<Record<string, string>> = {
  'american football conference': 'AFC',
  'national football conference': 'NFC',
};

/**
 * A NCAA 2024 devolve `points.for` e `points.against` trocados na resposta inteira (Alabama 9–4 com
 * saldo −213, Tulsa 3–9 com +210). Com campanha e saldo apontando para lados opostos em mais de 2/3
 * dos times, a resposta está invertida.
 */
export function pointsSwapped(rows: Obj[]): boolean {
  let agree = 0;
  let disagree = 0;
  for (const r of rows) {
    const record = (int(r.won) ?? 0) - (int(r.lost) ?? 0);
    const p = obj(r.points);
    const diff = (int(p.for) ?? 0) - (int(p.against) ?? 0);
    if (record === 0 || diff === 0) continue;
    if (Math.sign(record) === Math.sign(diff)) agree += 1;
    else disagree += 1;
  }
  return disagree >= 5 && disagree > 2 * agree;
}

/**
 * Grupo da classificação do futebol americano: a divisão sozinha se repete entre conferências (NFL 2022
 * devolve "East" na AFC e na NFC; a NCAA tem "East"/"West" em várias conferências e "Main" quando não há
 * divisão). NFL → "AFC East"; NCAA → "Big Ten · East" ou só "Big Ten".
 */
export function americanFootballGroup(conferenceRaw: unknown, divisionRaw: unknown): string {
  const conference = str(conferenceRaw);
  const division = str(divisionRaw);
  const nfl = conference ? NFL_CONFERENCES[conference.toLowerCase()] : undefined;
  if (nfl) return !division || division.startsWith(nfl) ? (division ?? nfl) : `${nfl} ${division}`;
  if (!conference) return division ?? '';
  return !division || /^main$/i.test(division) ? conference : `${conference} · ${division}`;
}

/** Time dos jogos da mesma liga e temporada, pelo nome em minúsculas (ver `SportStandingsContext`). */
export interface SeasonTeam {
  id: string;
  logo: string | null;
}

/**
 * Contexto opcional da tabela: os times dos jogos da mesma liga e temporada. Na tabela da NHL 2024/25 o
 * Utah Mammoth vem com `id: 0` (o placeholder), mas nos jogos tem id próprio; pelo nome, a linha volta a
 * ser dele e a tabela fica inteira.
 */
export interface SportStandingsContext {
  teamsByName?: ReadonlyMap<string, SeasonTeam>;
  /** Competição em que o time mais jogou no ano: `players?team&season` não diz a liga (NFL × NCAA). */
  teamSeason?: SeasonRef | null;
}

/** Times de uma resposta de `/games` (mandante e visitante), pelo nome em minúsculas. */
export function seasonTeamsFromGames(items: unknown[]): Map<string, SeasonTeam> {
  const teams = new Map<string, SeasonTeam>();
  for (const g of items.map(obj)) {
    const t = obj(g.teams);
    for (const side of [obj(t.home), obj(t.away)]) {
      const pid = teamId(side.id);
      const name = str(side.name)?.toLowerCase();
      if (pid && name && !teams.has(name)) teams.set(name, { id: pid, logo: str(side.logo) });
    }
  }
  return teams;
}

/** Troca o placeholder (`id: 0`) pelo time dos jogos com o mesmo nome; sem par, a linha fica como está. */
function resolvePlaceholderTeam(row: Obj, teams: ReadonlyMap<string, SeasonTeam> | undefined): Obj {
  if (!teams || !isObj(row.team) || id(row.team.id) !== '0') return row;
  const found = teams.get(str(row.team.name)?.toLowerCase() ?? '');
  return found ? { ...row, team: { ...row.team, id: found.id, logo: found.logo } } : row;
}

export function normalizeSportStandings(
  sport: ApiSportsOtherSport,
  items: unknown[],
  observedAt: Date,
  params: Record<string, string> = {},
  context: SportStandingsContext = {},
): NormalizedBatch {
  const c = new SportCollector(sport, observedAt);
  const groups = items.map((i) =>
    (Array.isArray(i) ? i : [i]).map((r) => resolvePlaceholderTeam(obj(r), context.teamsByName)),
  );
  // grupo com placeholder (time `id: 0`) está incompleto ou é de outra temporada (Súper Rugby Américas 2024
  // vem com os times de 2022): uma tabela parcial engana mais do que nenhuma
  const rows = groups
    .filter((g) => !g.some((r) => isObj(r.team) && id(r.team.id) === '0'))
    .flat()
    // a pré-temporada (NHL) não é tabela da competição: só confunde os grupos da temporada regular
    .filter((r) => !/pre-?season/i.test(str(r.stage) ?? ''));
  // mais de uma fase na mesma resposta (ex.: temporada regular + playoffs): a fase entra no grupo
  const stages = new Set(rows.map((r) => str(r.stage)).filter(Boolean));
  const swapPoints = sport === 'american-football' && pointsSwapped(rows);
  for (const row of rows) {
    const participantId = c.team(row.team);
    if (!participantId) continue;

    let competition: CompetitionSpec | null;
    let group: string;
    let rank: number | null;
    let won: number;
    let drawn: number;
    let lost: number;
    let otWon: number | null = null;
    let otLost: number | null = null;
    let points: number | null;
    let goalsFor: number;
    let goalsAgainst: number;
    let form: string | null = null;
    let description: string | null = null;

    if (sport === 'nba') {
      const year = int(row.season) ?? seasonYear(params.season);
      const key = str(row.league) ?? str(params.league);
      if (year == null || !key) continue;
      competition = { id: key, name: `NBA ${key}`, countryName: 'USA', countryCode: 'US', year };
      const conf = obj(row.conference);
      const win = obj(row.win);
      const loss = obj(row.loss);
      group = NBA_CONFERENCES[(str(conf.name) ?? '').toLowerCase()] ?? str(conf.name) ?? '';
      rank = int(conf.rank);
      // o total às vezes vem zerado: soma casa + fora
      won = int(win.total) || (int(win.home) ?? 0) + (int(win.away) ?? 0);
      lost = int(loss.total) || (int(loss.home) ?? 0) + (int(loss.away) ?? 0);
      drawn = 0;
      points = won;
      goalsFor = 0;
      goalsAgainst = 0;
    } else if (sport === 'american-football') {
      const league = obj(row.league);
      const year = seasonYear(league.season) ?? seasonYear(params.season);
      if (year == null) continue;
      competition = leagueSpec(sport, league, obj(league.country), year, league.season);
      group = americanFootballGroup(row.conference, row.division);
      rank = int(row.position);
      won = int(row.won) ?? 0;
      lost = int(row.lost) ?? 0;
      drawn = int(row.ties) ?? 0;
      points = won;
      const pf = int(obj(row.points).for) ?? 0;
      const pa = int(obj(row.points).against) ?? 0;
      [goalsFor, goalsAgainst] = swapPoints ? [pa, pf] : [pf, pa];
      form = str(row.streak);
    } else {
      const league = obj(row.league);
      const year = seasonYear(league.season) ?? seasonYear(params.season);
      if (year == null) continue;
      competition = leagueSpec(
        sport,
        Object.keys(league).length ? league : { id: params.league },
        obj(row.country),
        year,
        league.season ?? params.season,
      );
      const groupName = str(obj(row.group).name);
      const stage = str(row.stage);
      group = (stages.size > 1 ? [stage, groupName] : [groupName ?? stage]).filter(Boolean).join(' · ');
      rank = int(row.position);
      const games = obj(row.games);
      // hóquei separa vitórias/derrotas na prorrogação (ou nos pênaltis): entram no total e ficam à parte
      if (sport === 'hockey') {
        otWon = total(games.win_overtime) ?? 0;
        otLost = total(games.lose_overtime) ?? 0;
      }
      won = (total(games.win) ?? 0) + (otWon ?? 0);
      drawn = total(games.draw) ?? total(games.drawn) ?? 0;
      lost = (total(games.lose) ?? total(games.lost) ?? 0) + (otLost ?? 0);
      // sem pontos numéricos (basquete, beisebol) a tabela é por vitórias
      points = int(row.points) ?? int(row.pts) ?? won;
      const gf = isObj(row.goals) ? row.goals : isObj(row.points) ? row.points : obj(row.scores);
      goalsFor = int(gf.for) ?? 0;
      goalsAgainst = int(gf.against) ?? 0;
      form = str(row.form) ?? str(row.last_5);
      description = str(row.description);
    }
    if (!competition || rank == null) continue;
    const season = c.competition(competition);
    c.batch.standings.push({
      season,
      group,
      participantId,
      rank,
      points: points ?? 0,
      played: total(obj(row.games).played) ?? won + drawn + lost,
      won,
      drawn,
      lost,
      ...(otWon != null ? { otWon, otLost } : {}),
      goalsFor,
      goalsAgainst,
      form,
      description,
    });
  }
  return c.done();
}

// ─── Fórmula 1 ───────────────────────────────────────────────────────────────────────────────────

function f1Season(c: SportCollector, year: number): SeasonRef {
  return c.competition({
    id: F1_COMPETITION_ID,
    name: 'Formula 1 World Championship',
    countryName: 'World',
    year,
  });
}

/** Duração de cada tipo de sessão (min). Q1/Q2/Q3 e SQ1/SQ2/SQ3 vêm como sessões separadas. */
export function f1SessionMinutes(type: string | null): number {
  const t = (type ?? '').toLowerCase();
  if (t === 'race') return 120;
  if (/sprint shootout/.test(t)) return 20;
  if (t === 'sprint') return 60;
  if (/^\d+(st|nd|rd|th) qualifying$/.test(t)) return 25;
  if (/qualifying/.test(t)) return 60;
  if (/practice/.test(t)) return 60;
  return 120;
}

function f1Driver(c: SportCollector, ref: unknown): string | null {
  const d = obj(ref);
  const pid = id(d.id);
  const name = str(d.name);
  if (!pid || !name) return null;
  return c.participant({
    id: `${F1_DRIVER_PREFIX}${pid}`,
    kind: 'driver',
    name,
    shortName: null,
    code: str(d.abbr),
    countryName: null,
    countryCode: null,
    founded: null,
    venueId: null,
    logoUrl: media(d.image),
    logoKind: 'driver',
  });
}

function f1Team(c: SportCollector, ref: unknown): string | null {
  const t = obj(ref);
  const pid = id(t.id);
  const name = str(t.name);
  if (!pid || !name) return null;
  return c.participant({
    id: pid,
    kind: 'constructor',
    name,
    shortName: null,
    code: null,
    countryName: null,
    countryCode: null,
    founded: null,
    venueId: null,
    logoUrl: media(t.logo),
    // a equipe vem completa do /teams do catálogo: aqui só preenche lacunas
    reference: true,
  });
}

export function normalizeF1Races(items: unknown[], observedAt: Date): NormalizedBatch {
  const c = new SportCollector('formula-1', observedAt);
  const byId = new Map<string, NormalizedEvent>();
  for (const raw of items) {
    const r = obj(raw);
    const rid = id(r.id);
    const startsAt = instant(null, r.date);
    const year = int(r.season) ?? (startsAt ? startsAt.getUTCFullYear() : null);
    if (!rid || !startsAt || year == null) continue;
    const season = f1Season(c, year);
    // a API não tem datas de temporada: a janela sai do calendário (primeiro treino → última corrida)
    c.seasonDate(season, startsAt.toISOString().slice(0, 10));
    const gp = obj(r.competition);
    const gpId = id(gp.id);
    const gpName = str(gp.name);
    const location = obj(gp.location);
    const stageLabel =
      gpId && gpName
        ? c.stage(season, {
            label: `grand-prix-${gpId}`,
            kind: 'race_weekend',
            name: { 'pt-BR': gpName, es: gpName, en: gpName },
            order: 2000 + isoWeek(startsAt),
          })
        : null;
    const circuit = obj(r.circuit);
    const circuitId = id(circuit.id);
    const circuitName = str(circuit.name);
    const venueId =
      circuitId && circuitName
        ? c.venue({
            id: circuitId,
            name: circuitName,
            city: str(location.city),
            countryName: str(location.country),
            countryCode: null,
            capacity: null,
            surface: null,
            imageUrl: media(circuit.image),
            reference: true,
          })
        : null;
    const type = str(r.type);
    const statusText = str(r.status);
    const laps = obj(r.laps);
    const lap = int(laps.current);
    byId.set(rid, {
      id: rid,
      competitionId: season.competitionId,
      season,
      stageLabel,
      venueId,
      observation: {
        kind: 'valid',
        observedAt,
        status: mapSportStatus('formula-1', { long: statusText }),
        statusDetail: statusText,
        clock:
          lap != null ? { minute: null, extra: null, period: `L${lap}/${int(laps.total) ?? '?'}` } : null,
        score: null,
        startsAt,
        endsAtExpected: expectedEnd({ sport: 'formula-1', startsAt, durationMin: f1SessionMinutes(type) }),
      },
      // os pilotos chegam por rankings/races e rankings/startinggrid (complementos)
      participants: [],
      sportEvent: { providerEventId: rid, kind: 'race', summary: r, detail: null },
    });
  }
  c.batch.events = [...byId.values()];
  return c.done();
}

/** `rankings/races?race=` (resultado) e `rankings/startinggrid?race=` (grid) → pilotos do evento. */
export function normalizeF1RaceRanking(
  kind: 'results' | 'startinggrid',
  items: unknown[],
  observedAt: Date,
  params: Record<string, string> = {},
): NormalizedBatch {
  const c = new SportCollector('formula-1', observedAt);
  const byRace = new Map<string, Obj[]>();
  for (const raw of items) {
    const row = obj(raw);
    const raceId = id(obj(row.race).id) ?? id(params.race);
    const driverId = f1Driver(c, row.driver);
    if (!raceId || !driverId) continue;
    const teamId = f1Team(c, row.team);
    const team = teamId ? { id: int(obj(row.team).id), name: str(obj(row.team).name) } : null;
    const position = int(row.position);
    const result: Record<string, unknown> =
      kind === 'results'
        ? {
            position,
            time: str(row.time),
            laps: int(row.laps),
            grid: int(row.grid),
            pits: int(row.pits),
            gap: str(row.gap),
            team,
          }
        : { grid: position, qualifying_time: str(row.time), team };
    c.supplement(raceId).participants.push({
      participantId: driverId,
      side: 'grid',
      // no grid a posição é a de largada: não sobrescreve a classificação final
      position: kind === 'results' ? position : null,
      result,
    });
    byRace.set(raceId, [...(byRace.get(raceId) ?? []), row]);
  }
  for (const [raceId, rows] of byRace) c.supplement(raceId).detail = { [kind]: rows };
  return c.done();
}

/** Lutador como participante; `reference` quando só o cita. */
const fighterParticipant = (
  ref: Obj,
  extra: Partial<NormalizedParticipant> = {},
): NormalizedParticipant | null => {
  const pid = id(ref.id);
  const name = str(ref.name) && fixMojibake(str(ref.name)!);
  if (!pid || !name) return null;
  return {
    id: pid,
    kind: 'fighter',
    name,
    shortName: null,
    code: null,
    countryName: null,
    countryCode: null,
    founded: null,
    venueId: null,
    logoUrl: media(ref.photo),
    logoKind: 'fighter',
    ...extra,
  };
};

const knownFacts = (facts: Record<string, unknown>): Record<string, unknown> | null => {
  const entries = Object.entries(facts).filter(([, v]) => v != null);
  return entries.length ? Object.fromEntries(entries) : null;
};

/** `fighters` → ficha do lutador (#2734). O alcance vem em polegadas com o sinal de pés (`70'`). */
export function normalizeMmaFighters(items: unknown[], observedAt: Date): NormalizedBatch {
  const c = new SportCollector('mma', observedAt);
  for (const f of items.map(obj)) {
    const inches = Number(/^(\d+(?:\.\d+)?)\s*["']*$/.exec(str(f.reach) ?? '')?.[1]);
    const birthDate = str(f.birth_date);
    const p = fighterParticipant(f, {
      birthDate: birthDate && /^\d{4}-\d{2}-\d{2}$/.test(birthDate) ? birthDate : null,
      fighter: knownFacts({
        nickname: str(f.nickname),
        gender: str(f.gender),
        height_cm: feetToCm(f.height),
        weight_kg: poundsToKg(f.weight),
        reach_cm: inches > 0 ? Math.round(inches * 2.54) : null,
        stance: str(f.stance),
        category: str(f.category),
        gym: str(obj(f.team).name),
      }),
    });
    if (p) c.participant(p);
  }
  return c.done();
}

/** `fighters/records` → cartel por método; sem nenhum número (lutador sem cartel no fornecedor), nada muda. */
export function normalizeMmaRecords(items: unknown[], observedAt: Date): NormalizedBatch {
  const c = new SportCollector('mma', observedAt);
  for (const r of items.map(obj)) {
    const n = (block: string, key: string) => int(obj(r[block])[key]);
    const record = {
      wins: n('total', 'win'),
      losses: n('total', 'loss'),
      draws: n('total', 'draw'),
      ko_wins: n('ko', 'win'),
      ko_losses: n('ko', 'loss'),
      submission_wins: n('sub', 'win'),
      submission_losses: n('sub', 'loss'),
    };
    if (Object.values(record).every((v) => v == null)) continue;
    const p = fighterParticipant(obj(r.fighter), { reference: true, fighter: { record } });
    if (p) c.participant(p);
  }
  return c.done();
}

/** Linha por piloto de uma corrida → `result` somado ao do piloto; a posição final não é tocada. */
function f1DriverResults(
  items: unknown[],
  observedAt: Date,
  params: Record<string, string>,
  resultOf: (rows: Obj[]) => Record<string, unknown>,
): NormalizedBatch {
  const c = new SportCollector('formula-1', observedAt);
  const byDriver = new Map<string, { raceId: string; driverId: string; rows: Obj[] }>();
  for (const raw of items) {
    const row = obj(raw);
    const raceId = id(obj(row.race).id) ?? id(params.race);
    const driverId = f1Driver(c, row.driver);
    if (!raceId || !driverId) continue;
    const key = `${raceId}|${driverId}`;
    const entry = byDriver.get(key) ?? { raceId, driverId, rows: [] };
    entry.rows.push(row);
    byDriver.set(key, entry);
  }
  for (const { raceId, driverId, rows } of byDriver.values())
    c.supplement(raceId).participants.push({
      participantId: driverId,
      side: 'grid',
      position: null,
      result: resultOf(rows),
    });
  return c.done();
}

/** `pitstops?race=` → `result.pit_stops` de cada piloto, na ordem das paradas (#2711). */
export const normalizeF1PitStops = (
  items: unknown[],
  observedAt: Date,
  params: Record<string, string> = {},
): NormalizedBatch =>
  f1DriverResults(items, observedAt, params, (rows) => ({
    pit_stops: rows
      .map((r) => ({ stop: int(r.stops), lap: int(r.lap), time: str(r.time) }))
      .sort((a, b) => (a.stop ?? 0) - (b.stop ?? 0)),
  }));

/** `rankings/fastestlaps?race=` → `result.best_lap`: melhor volta do piloto e a colocação dela (#2711). */
export const normalizeF1FastestLaps = (
  items: unknown[],
  observedAt: Date,
  params: Record<string, string> = {},
): NormalizedBatch =>
  f1DriverResults(items, observedAt, params, ([r]) => ({
    best_lap: {
      rank: int(r!.position),
      lap: int(r!.lap),
      time: str(r!.time),
      avg_speed: Number(str(r!.avg_speed)) || null,
    },
  }));

/** `rankings/drivers?season` e `rankings/teams?season` → classificação do campeonato. */
export function normalizeF1Standings(
  kind: 'drivers' | 'constructors',
  items: unknown[],
  observedAt: Date,
  params: Record<string, string> = {},
): NormalizedBatch {
  const c = new SportCollector('formula-1', observedAt);
  for (const raw of items) {
    const row = obj(raw);
    const year = int(row.season) ?? seasonYear(params.season);
    const rank = int(row.position);
    const participantId = kind === 'drivers' ? f1Driver(c, row.driver) : f1Team(c, row.team);
    if (year == null || rank == null || !participantId) continue;
    if (kind === 'drivers') f1Team(c, row.team);
    const wins = int(row.wins) ?? 0;
    c.batch.standings.push({
      season: f1Season(c, year),
      group: kind,
      participantId,
      rank,
      // pontos podem ser fracionados (meia pontuação): arredondados; o valor exato fica no raw
      points: int(row.points) ?? 0,
      played: 0,
      won: wins,
      drawn: 0,
      lost: 0,
      goalsFor: 0,
      goalsAgainst: 0,
      form: null,
      description: null,
    });
  }
  return c.done();
}

// ─── MMA ─────────────────────────────────────────────────────────────────────────────────────────

const MMA_WEIGHTS: Readonly<Record<string, { pt: string; es: string; order: number }>> = {
  strawweight: { pt: 'Peso-palha', es: 'Peso paja', order: 1 },
  flyweight: { pt: 'Peso-mosca', es: 'Peso mosca', order: 2 },
  bantamweight: { pt: 'Peso-galo', es: 'Peso gallo', order: 3 },
  featherweight: { pt: 'Peso-pena', es: 'Peso pluma', order: 4 },
  lightweight: { pt: 'Peso-leve', es: 'Peso ligero', order: 5 },
  welterweight: { pt: 'Peso-meio-médio', es: 'Peso wélter', order: 6 },
  middleweight: { pt: 'Peso-médio', es: 'Peso medio', order: 7 },
  'light heavyweight': { pt: 'Peso-meio-pesado', es: 'Peso semipesado', order: 8 },
  heavyweight: { pt: 'Peso-pesado', es: 'Peso pesado', order: 9 },
  'super heavyweight': { pt: 'Peso-superpesado', es: 'Peso superpesado', order: 10 },
  'catch weight': { pt: 'Peso casado', es: 'Peso pactado', order: 11 },
  catchweight: { pt: 'Peso casado', es: 'Peso pactado', order: 11 },
  'open weight': { pt: 'Peso aberto', es: 'Peso abierto', order: 12 },
};

/** Categoria de peso traduzida: "Women's Flyweight" → "Peso-mosca feminino" (ordem: da mais leve à mais pesada). */
export function mmaWeightClass(category: unknown): { code: string; name: I18nText; order: number } | null {
  const raw = str(category);
  if (!raw) return null;
  const women = /^women'?s\s+/i.test(raw);
  const base = raw.replace(/^women'?s\s+/i, '').toLowerCase();
  const w = MMA_WEIGHTS[base];
  const pt = w ? `${w.pt}${women ? ' feminino' : ''}` : raw;
  const es = w ? `${w.es}${women ? ' femenino' : ''}` : raw;
  return { code: raw, name: { 'pt-BR': pt, es, en: raw }, order: (w?.order ?? 50) + (women ? 20 : 0) };
}

/**
 * Texto do fornecedor com UTF-8 lido como Latin-1 ("JirÃ­ ProchÃ¡zka", "UFC 306 â\u0080\u0093 Noche UFC") →
 * texto correto. Só reinterpreta quando os bytes formam UTF-8 válido; o resto passa intacto.
 */
export function fixMojibake(text: string): string {
  if (!/[Â-ô][\u0080-¿]/.test(text)) return text;
  const codes = Array.from(text, (ch) => ch.codePointAt(0)!);
  if (codes.some((c) => c > 0xff)) return text;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(codes));
  } catch {
    return text;
  }
}

/**
 * Dia do card: nas lutas observadas (2022–2024) nenhuma começa entre 07:00 e 08:00 UTC — os cards nas Américas vão
 * até ~06:00 UTC do dia seguinte e os da Ásia e da Europa começam depois das 08:00 —, então `data(início − 7 h)` é o
 * mesmo para todas as lutas da noite, inclusive quando o card atravessa a meia-noite UTC e chega em respostas
 * `fights?date=` diferentes. Os eventos numerados (Abu Dhabi começa às 06:00 UTC) usam o número.
 */
const MMA_CARD_DAY_SHIFT_MS = 7 * 3_600_000;

function mmaOrganization(slug: string): string {
  if (/\bUFC\b/i.test(slug)) return 'ufc';
  const prefix = (slug.split(':')[0] ?? slug).trim().toLowerCase();
  return prefix.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'mma';
}

/**
 * Rótulo (chave de idempotência) do card de uma luta: o número do evento ("UFC 308: …" → `card-ufc-308`, que não
 * muda quando a luta principal é trocada) ou, sem número (Fight Night, TUF), organização + dia da noite de lutas.
 */
export function mmaCardLabel(slug: unknown, startsAt: Date): string {
  const text = fixMojibake(str(slug) ?? '');
  const numbered = /\bUFC\s+(\d{2,4})\b/i.exec(text);
  if (numbered) return `card-ufc-${numbered[1]}`;
  const day = new Date(startsAt.getTime() - MMA_CARD_DAY_SHIFT_MS).toISOString().slice(0, 10);
  return `card-${mmaOrganization(text)}-${day}`;
}

const isCancelledFight = (f: Obj) => str(obj(f.status).short) === 'CANC';

/**
 * Cards (fases `fight_card`) das lutas: o nome é o `slug` mais frequente entre as lutas não canceladas (lutas
 * remarcadas carregam o nome antigo do card, com a luta principal original); empate → o da luta mais tardia.
 */
function mmaCardStages(fights: Obj[]): Map<string, StageSpec> {
  const groups = new Map<string, { slugs: Map<string, { n: number; last: number }>; first: number }>();
  for (const f of fights) {
    const startsAt = instant(f.timestamp, f.date);
    const slug = str(f.slug);
    if (!startsAt || !slug) continue;
    const label = mmaCardLabel(slug, startsAt);
    const g = groups.get(label) ?? { slugs: new Map(), first: startsAt.getTime() };
    g.first = Math.min(g.first, startsAt.getTime());
    // lutas canceladas só contam para o nome quando o card inteiro foi cancelado
    const weight = isCancelledFight(f) ? 0.001 : 1;
    const s = g.slugs.get(slug) ?? { n: 0, last: 0 };
    s.n += weight;
    s.last = Math.max(s.last, startsAt.getTime());
    g.slugs.set(slug, s);
    groups.set(label, g);
  }
  const out = new Map<string, StageSpec>();
  for (const [label, g] of groups) {
    const [slug] = [...g.slugs].sort((a, b) => b[1].n - a[1].n || b[1].last - a[1].last)[0]!;
    const name = fixMojibake(slug);
    out.set(label, {
      label,
      kind: 'fight_card',
      name: { 'pt-BR': name, es: name, en: name },
      // dia da noite de lutas (dias desde 1970): os cards ficam em ordem cronológica na temporada
      order: Math.floor((g.first - MMA_CARD_DAY_SHIFT_MS) / 86_400_000),
    });
  }
  return out;
}

/** Segmento do card: card principal, preliminares e preliminares iniciais (o primeiro bloco de horário). */
export type MmaCardSegment = 'main_card' | 'prelims' | 'early_prelims';

export interface MmaFightPlacement {
  segment: MmaCardSegment;
  /** Luta principal da noite: a do card principal cujos dois sobrenomes estão no nome do card. */
  mainEvent: boolean;
}

const foldName = (s: string) => fixMojibake(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Posição de cada luta no card a partir dos itens de `fights` (o espelho de `sport_event_detail.summary`):
 * `is_main` marca o card principal; as demais saem em blocos de horário — o último bloco antes do principal são
 * as preliminares e os anteriores, as preliminares iniciais.
 */
export function mmaCardPlacement(
  cardName: string,
  fights: readonly Record<string, unknown>[],
): Map<string, MmaFightPlacement> {
  const items = fights.map(obj).filter((f) => id(f.id));
  const startOf = (f: Obj) => instant(f.timestamp, f.date)?.getTime() ?? 0;
  const prelimBlocks = [...new Set(items.filter((f) => f.is_main !== true).map(startOf))].sort(
    (a, b) => b - a,
  );
  const card = foldName(cardName.split(':').slice(1).join(':'));
  const surname = (f: Obj, key: 'first' | 'second') =>
    foldName(str(obj(obj(f.fighters)[key]).name) ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .at(-1);
  const headliner = card
    ? items.find((f) => {
        if (f.is_main !== true || isCancelledFight(f)) return false;
        const a = surname(f, 'first');
        const b = surname(f, 'second');
        return !!a && !!b && card.includes(a) && card.includes(b);
      })
    : undefined;
  const out = new Map<string, MmaFightPlacement>();
  for (const f of items) {
    const segment: MmaCardSegment =
      f.is_main === true ? 'main_card' : prelimBlocks.indexOf(startOf(f)) === 0 ? 'prelims' : 'early_prelims';
    out.set(id(f.id)!, { segment, mainEvent: f === headliner });
  }
  return out;
}

/** Minutos por luta no bloco do card (3 rounds de 5 min + intervalos, apresentação e decisão). */
export const MMA_FIGHT_MIN = 30;
/** Luta principal: 5 rounds. */
export const MMA_MAIN_EVENT_EXTRA_MIN = 15;

export function normalizeMmaFights(
  items: unknown[],
  observedAt: Date,
  params: Record<string, string> = {},
): NormalizedBatch {
  const c = new SportCollector('mma', observedAt);
  const fights = items.map(obj);
  // As lutas de um card saem em blocos com o mesmo horário (preliminares, card principal): o fim previsto
  // de cada luta é o fim do bloco — nº de lutas × 30 min (+15 se o bloco tem a luta principal).
  const blocks = new Map<string, { count: number; main: boolean }>();
  const blockKey = (f: Obj) => `${str(f.slug) ?? ''}|${String(f.timestamp ?? f.date ?? '')}`;
  for (const f of fights) {
    const b = blocks.get(blockKey(f)) ?? { count: 0, main: false };
    b.count += 1;
    b.main ||= f.is_main === true;
    blocks.set(blockKey(f), b);
  }
  const cards = mmaCardStages(fights);
  const byId = new Map<string, NormalizedEvent>();
  for (const f of fights) {
    const fid = id(f.id);
    const startsAt = instant(f.timestamp, f.date);
    if (!fid || !startsAt) continue;
    const year = seasonYear(params.season) ?? startsAt.getUTCFullYear();
    const season = c.competition({
      id: MMA_COMPETITION_ID,
      name: 'MMA',
      type: 'cup',
      countryName: 'World',
      year,
    });
    const stageLabel = c.stage(season, cards.get(mmaCardLabel(f.slug, startsAt)) ?? null);
    const status = obj(f.status);
    const statusInput = { short: str(status.short), long: str(status.long) };
    const mapped = mapSportStatus('mma', statusInput);
    const block = blocks.get(blockKey(f))!;
    const fighters = obj(f.fighters);
    const participants: NormalizedEventParticipant[] = [];
    for (const [side, key] of [
      ['corner_red', 'first'],
      ['corner_blue', 'second'],
    ] as const) {
      const ref = obj(fighters[key]);
      const pid = id(ref.id);
      const name = str(ref.name) && fixMojibake(str(ref.name)!);
      if (!pid || !name) continue;
      c.participant({
        id: pid,
        kind: 'fighter',
        name,
        shortName: null,
        code: null,
        countryName: null,
        countryCode: null,
        founded: null,
        venueId: null,
        logoUrl: media(ref.logo),
        logoKind: 'fighter',
        reference: true,
      });
      participants.push({
        participantId: pid,
        side,
        position: null,
        result: { winner: typeof ref.winner === 'boolean' ? ref.winner : null },
      });
    }
    byId.set(fid, {
      id: fid,
      competitionId: season.competitionId,
      season,
      stageLabel,
      venueId: null,
      observation: {
        kind: 'valid',
        observedAt,
        status: mapped,
        statusDetail: sportStatusDetail(statusInput),
        clock: null,
        score: null,
        startsAt,
        endsAtExpected: expectedEnd({
          sport: 'mma',
          startsAt,
          durationMin: block.count * MMA_FIGHT_MIN + (block.main ? MMA_MAIN_EVENT_EXTRA_MIN : 0),
        }),
      },
      participants,
      sportEvent: { providerEventId: fid, kind: 'fight', summary: f, detail: null },
    });
  }
  c.batch.events = [...byId.values()];
  return c.done();
}

/** Método da vitória (código estável da API Galaxie). */
export const MMA_METHODS = [
  'ko',
  'submission',
  'decision_unanimous',
  'decision_split',
  'decision_majority',
  'disqualification',
  'draw',
  'no_contest',
  'other',
] as const;
export type MmaMethod = (typeof MMA_METHODS)[number];

const MMA_METHOD_CODES: Readonly<Record<string, MmaMethod>> = {
  ko: 'ko',
  tko: 'ko',
  'ko/tko': 'ko',
  sub: 'submission',
  submission: 'submission',
  points: 'decision_unanimous',
  dec: 'decision_unanimous',
  'u dec': 'decision_unanimous',
  's dec': 'decision_split',
  'm dec': 'decision_majority',
  dq: 'disqualification',
  draw: 'draw',
  nc: 'no_contest',
  'no contest': 'no_contest',
  overturned: 'no_contest',
};

export interface MmaFightResult {
  method: MmaMethod;
  /** Como o fornecedor escreve (`won_type`: KO, SUB, Points, S Dec...). */
  methodRaw: string | null;
  /** Golpe ou finalização ("Punches", "Rear Naked Choke"). */
  detail: string | null;
  round: number | null;
  /** Tempo no round em que acabou ("3:29"). */
  time: string | null;
  /** Cartões dos juízes ("29-28", nas decisões). */
  scorecards: string[];
}

/** Item de `fights/results` (guardado em `sport_event_detail.detail.result`) → desfecho canônico. */
export function mmaFightResult(raw: unknown): MmaFightResult | null {
  const r = obj(raw);
  const wonType = str(r.won_type);
  if (!wonType) return null;
  const scorecards = (Array.isArray(r.score) ? r.score : [])
    .flatMap((s) => (typeof s === 'string' ? s.split('|') : []))
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    method: MMA_METHOD_CODES[wonType.toLowerCase()] ?? 'other',
    methodRaw: wonType,
    detail: str(r.ko_type) ?? str(r.sub_type) ?? str(r.target),
    round: int(r.round),
    time: str(r.minute),
    scorecards,
  };
}

/** `fights/results` (por `id`, `ids` ou `date`) → desfecho (método, round, tempo) somado ao espelho da luta. */
export function normalizeMmaResults(items: unknown[], observedAt: Date): NormalizedBatch {
  const c = new SportCollector('mma', observedAt);
  for (const raw of items) {
    const row = obj(raw);
    const fid = id(obj(row.fight).id);
    if (fid) c.supplement(fid).detail = { result: row };
  }
  return c.done();
}

// ─── quartos da AFL ──────────────────────────────────────────────────────────────────────────────

/** Gols (6 pontos), behinds (1 ponto) e pontos de um time num quarto da AFL. */
export interface AflScoreLine {
  goals: number | null;
  behinds: number | null;
  points: number | null;
}

/** O que cada time fez num quarto (`q1`–`q4`; prorrogações `ot`, `ot2`). */
export interface AflQuarter {
  code: string;
  home: AflScoreLine;
  away: AflScoreLine;
}

/** `games/quarters?id=` (AFL) → os quartos do fornecedor somados ao espelho do jogo (`detail.quarters`). */
export function normalizeAflQuarters(items: unknown[], observedAt: Date): NormalizedBatch {
  const c = new SportCollector('afl', observedAt);
  for (const raw of items) {
    const row = obj(raw);
    const gid = id(obj(row.game).id);
    if (gid && Array.isArray(row.quarters) && row.quarters.length)
      c.supplement(gid).detail = { quarters: row.quarters };
  }
  return c.done();
}

const aflLine = (v: unknown): AflScoreLine => {
  const s = obj(v);
  return { goals: int(s.goals), behinds: int(s.behinds), points: int(s.points) };
};

const minus = (a: number | null, b: number | null): number | null => (a == null || b == null ? null : a - b);

/**
 * Quartos do fornecedor → o que cada time fez em cada quarto. O fornecedor acumula (o 4º quarto é o placar
 * final, como no placar do estádio); uma sequência que diminui já veio por quarto e fica como está.
 */
export function aflQuarters(raw: unknown): AflQuarter[] {
  const rows = (Array.isArray(raw) ? raw : [])
    .map(obj)
    .map((q) => ({ n: int(q.quarter), home: aflLine(obj(q.teams).home), away: aflLine(obj(q.teams).away) }))
    .filter((q): q is { n: number; home: AflScoreLine; away: AflScoreLine } => q.n != null && q.n > 0)
    .sort((a, b) => a.n - b.n);
  const cumulative = rows.every(
    (q, i) =>
      i === 0 ||
      (['home', 'away'] as const).every((side) => (q[side].points ?? 0) >= (rows[i - 1]![side].points ?? 0)),
  );
  return rows.map((q, i) => {
    const prev = cumulative && i > 0 ? rows[i - 1]! : null;
    const diff = (side: 'home' | 'away'): AflScoreLine =>
      prev
        ? {
            goals: minus(q[side].goals, prev[side].goals),
            behinds: minus(q[side].behinds, prev[side].behinds),
            points: minus(q[side].points, prev[side].points),
          }
        : q[side];
    return {
      code: q.n <= 4 ? `q${q.n}` : q.n === 5 ? 'ot' : `ot${q.n - 4}`,
      home: diff('home'),
      away: diff('away'),
    };
  });
}

// ─── despacho por endpoint ───────────────────────────────────────────────────────────────────────

const GAME_SPORTS = ['/games', '/games/h2h', '/standings', '/teams'] as const;

/** Endpoints de cada API que viram core (o resto fica só no raw, para o espelho). */
export const NORMALIZABLE_SPORT_ENDPOINTS: Readonly<Record<ApiSportsOtherSport, readonly string[]>> = {
  afl: [
    ...GAME_SPORTS,
    '/players',
    '/teams/statistics',
    '/games/quarters',
    '/games/statistics/teams',
    '/games/statistics/players',
    '/games/events',
  ],
  baseball: [...GAME_SPORTS, '/teams/statistics'],
  basketball: [
    ...GAME_SPORTS,
    '/players',
    '/statistics',
    '/games/statistics/teams',
    '/games/statistics/players',
  ],
  handball: [...GAME_SPORTS, '/teams/statistics'],
  hockey: [...GAME_SPORTS, '/games/events', '/teams/statistics'],
  rugby: [...GAME_SPORTS, '/teams/statistics'],
  volleyball: [...GAME_SPORTS, '/teams/statistics'],
  'american-football': [
    ...GAME_SPORTS,
    '/players',
    '/players/statistics',
    '/games/statistics/teams',
    '/games/statistics/players',
    '/games/events',
  ],
  nba: [
    '/games',
    '/teams/statistics',
    '/standings',
    '/teams',
    '/players',
    '/players/statistics',
    '/games/statistics',
  ],
  'formula-1': [
    '/races',
    '/rankings/races',
    '/rankings/startinggrid',
    '/rankings/drivers',
    '/rankings/teams',
    '/pitstops',
    '/rankings/fastestlaps',
  ],
  mma: ['/fighters', '/fighters/records', '/fights', '/fights/results', '/fights/statistics/fighters'],
};

/**
 * Endpoints que só complementam eventos já conhecidos: o runner os processa depois dos que criam
 * os eventos, para que o complemento encontre o evento no `provider_map`.
 */
export const SPORT_SUPPLEMENT_ENDPOINTS: ReadonlySet<string> = new Set([
  '/rankings/races',
  '/rankings/startinggrid',
  '/fights/results',
  '/games/quarters',
  // NBA: box score do jogo (`players/statistics?game=`, #2705)
  '/players/statistics',
  // estatística por jogo, de time e de jogador (game-stats.ts)
  '/games/statistics',
  '/games/statistics/teams',
  '/games/statistics/players',
  '/fights/statistics/fighters',
  // lances do jogo (game-events.ts) e, na F1, paradas e melhores voltas
  '/games/events',
  '/pitstops',
  '/rankings/fastestlaps',
]);

/**
 * Normaliza um envelope pelo esporte e endpoint de origem. Devolve `null` para endpoints que não alimentam
 * o core e o número de itens da resposta para distinguir vazio de cheio.
 */
export function normalizeSportEnvelope(
  sport: ApiSportsOtherSport,
  endpoint: string,
  envelope: { response: unknown },
  observedAt: Date,
  params: Record<string, string> = {},
  context: SportStandingsContext = {},
): { batch: NormalizedBatch; items: number } | null {
  if (!NORMALIZABLE_SPORT_ENDPOINTS[sport].includes(endpoint)) return null;
  // a campanha do time (`teams/statistics` clássico) é um objeto só, não uma lista
  const single = isObj(envelope.response) && isObj(envelope.response.team);
  const response = Array.isArray(envelope.response)
    ? (envelope.response as unknown[])
    : single
      ? [envelope.response]
      : [];
  const items = response.length;
  const gameStats =
    GAME_STATS_NORMALIZERS[sport]?.[endpoint] ??
    (endpoint === '/games/events' ? GAME_EVENTS_NORMALIZERS[sport] : undefined);
  if (gameStats) {
    const c = new SportCollector(sport, observedAt);
    gameStats(response, (g) => c.supplement(g), params);
    return { batch: c.done(), items };
  }
  switch (endpoint) {
    case '/games':
    case '/games/h2h':
      return { batch: normalizeSportGames(sport, response, observedAt), items };
    case '/teams':
      return { batch: normalizeSportTeams(sport, response, observedAt), items };
    case '/standings':
      return { batch: normalizeSportStandings(sport, response, observedAt, params, context), items };
    case '/players':
      return {
        batch:
          sport === 'nba'
            ? normalizeNbaPlayers(response, observedAt, params)
            : normalizeTeamPlayers(sport, response, observedAt, params, context),
        items,
      };
    case '/statistics':
    case '/teams/statistics':
      return { batch: normalizeTeamSeason(sport, response, observedAt, params), items };
    case '/races':
      return { batch: normalizeF1Races(response, observedAt), items };
    case '/rankings/races':
      return { batch: normalizeF1RaceRanking('results', response, observedAt, params), items };
    case '/rankings/startinggrid':
      return { batch: normalizeF1RaceRanking('startinggrid', response, observedAt, params), items };
    case '/pitstops':
      return { batch: normalizeF1PitStops(response, observedAt, params), items };
    case '/rankings/fastestlaps':
      return { batch: normalizeF1FastestLaps(response, observedAt, params), items };
    case '/rankings/drivers':
      return { batch: normalizeF1Standings('drivers', response, observedAt, params), items };
    case '/rankings/teams':
      return { batch: normalizeF1Standings('constructors', response, observedAt, params), items };
    case '/fighters':
      return { batch: normalizeMmaFighters(response, observedAt), items };
    case '/fighters/records':
      return { batch: normalizeMmaRecords(response, observedAt), items };
    case '/fights':
      return { batch: normalizeMmaFights(response, observedAt, params), items };
    case '/fights/results':
      return { batch: normalizeMmaResults(response, observedAt), items };
    case '/games/quarters':
      return { batch: normalizeAflQuarters(response, observedAt), items };
    case '/players/statistics': {
      // box score do jogo (`game=`, só a NBA) ou a temporada de um time (`team&season`)
      if (sport !== 'nba' || !params.game)
        return { batch: normalizePlayerSeasons(sport, response, observedAt, params, context), items };
      const c = new SportCollector(sport, observedAt);
      normalizeNbaGameBoxScore(response, (g) => c.supplement(g), params);
      return { batch: c.done(), items };
    }
    default:
      return null;
  }
}
