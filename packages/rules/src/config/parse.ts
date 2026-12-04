import {
  STANDINGS_ORDERS,
  STANDINGS_TABLE_KINDS,
  TIE_BREAKER_IDS,
  ZONE_KINDS,
  type CompetitionFormat,
  type CompetitionRules,
  type KnockoutRules,
  type KnockoutStageRules,
  type LeagueRules,
  type StandingsOrder,
  type StandingsRules,
  type StandingsTableKind,
  type StandingsTableRule,
  type TeamGroup,
  type TableName,
  type TieBreaker,
  type TieBreakerId,
  type Zone,
  type ZoneKind,
} from './types.js';

/** Erro de regulamento inválido (mensagem voltada a pessoas, em português). */
export class RulesConfigError extends Error {
  override readonly name = 'RulesConfigError';
}

type Raw = Record<string, unknown>;

const FORMATS: readonly CompetitionFormat[] = ['league', 'cup', 'league_phase', 'groups_and_knockout'];

const DEFAULT_STAGE: KnockoutStageRules = {
  legs: 2,
  awayGoals: false,
  awayGoalsInExtraTime: false,
  extraTime: true,
  penalties: true,
  drawAdvantage: null,
  neutralVenue: false,
  decidesTitle: false,
  levelAdvantage: null,
};

const DEFAULT_TIE_BREAKERS: TieBreaker[] = [
  { criterion: 'goal_difference' },
  { criterion: 'goals_for' },
  { criterion: 'wins' },
  { criterion: 'drawing_of_lots' },
];

function isObject(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Merge profundo de objetos crus do YAML; listas e escalares do `patch` substituem os da base. */
export function deepMerge(base: unknown, patch: unknown): unknown {
  if (!isObject(base) || !isObject(patch)) return patch === undefined ? base : patch;
  const out: Raw = { ...base };
  for (const [key, value] of Object.entries(patch)) out[key] = deepMerge(base[key], value);
  return out;
}

function fail(slug: string, message: string): never {
  throw new RulesConfigError(`Regulamento "${slug}": ${message}`);
}

function int(slug: string, field: string, value: unknown, fallback?: number): number {
  if (value === undefined || value === null) {
    if (fallback !== undefined) return fallback;
    fail(slug, `campo obrigatório ausente: ${field}`);
  }
  if (typeof value !== 'number' || !Number.isInteger(value)) fail(slug, `${field} deve ser inteiro`);
  return value;
}

function bool(slug: string, field: string, value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'boolean') fail(slug, `${field} deve ser true/false`);
  return value;
}

function parseTieBreaker(slug: string, value: unknown): TieBreaker {
  const raw: Raw = typeof value === 'string' ? { criterion: value } : isObject(value) ? value : {};
  const criterion = raw.criterion;
  if (typeof criterion !== 'string' || !(TIE_BREAKER_IDS as readonly string[]).includes(criterion)) {
    fail(slug, `critério de desempate desconhecido: ${JSON.stringify(value)}`);
  }
  const tb: TieBreaker = { criterion: criterion as TieBreakerId };
  if (raw.max_teams !== undefined) tb.maxTeams = int(slug, 'max_teams', raw.max_teams);
  if (raw.require_complete !== undefined)
    tb.requireComplete = bool(slug, 'require_complete', raw.require_complete, false);
  return tb;
}

/** Bloco opcional de inteiros (`{ win, loss }`, `{ win, draw, loss }`); ausente ou null, nada. */
function pair<K extends string, T>(
  slug: string,
  path: string,
  raw: unknown,
  keys: readonly K[],
  wrap: (v: Record<K, number>) => T,
): T | Record<string, never> {
  if (raw === undefined || raw === null) return {};
  const o = isObject(raw) ? raw : {};
  return wrap(Object.fromEntries(keys.map((k) => [k, int(slug, `${path}.${k}`, o[k])])) as Record<K, number>);
}

function parseStandings(slug: string, raw: unknown): StandingsRules {
  const s = isObject(raw) ? raw : {};
  const points = isObject(s.points) ? s.points : {};
  const fairPlay = isObject(s.fair_play) ? s.fair_play : {};
  const tieBreakers = Array.isArray(s.tie_breakers)
    ? s.tie_breakers.map((tb) => parseTieBreaker(slug, tb))
    : DEFAULT_TIE_BREAKERS;
  return {
    points: {
      win: int(slug, 'standings.points.win', points.win, 3),
      draw: int(slug, 'standings.points.draw', points.draw, 1),
      loss: int(slug, 'standings.points.loss', points.loss, 0),
      ...(points.shootout === undefined || points.shootout === null
        ? {}
        : {
            shootout: {
              win: int(
                slug,
                'standings.points.shootout.win',
                isObject(points.shootout) ? points.shootout.win : undefined,
              ),
              loss: int(
                slug,
                'standings.points.shootout.loss',
                isObject(points.shootout) ? points.shootout.loss : undefined,
              ),
            },
          }),
      ...(points.draws === undefined || points.draws === null
        ? {}
        : { draws: bool(slug, 'standings.points.draws', points.draws, true) }),
      ...pair(slug, 'standings.points.overtime', points.overtime, ['win', 'loss'], (v) => ({ overtime: v })),
      ...pair(slug, 'standings.points.bonus', points.bonus, ['win', 'draw', 'loss'], (v) => ({ bonus: v })),
    },
    tieBreakers,
    h2hReapply: bool(slug, 'standings.h2h_reapply', s.h2h_reapply, true),
    fairPlay: {
      yellow: int(slug, 'standings.fair_play.yellow', fairPlay.yellow, 1),
      red: int(slug, 'standings.fair_play.red', fairPlay.red, 3),
    },
    order: standingsOrder(slug, s.order),
    pointsFromRecord: bool(slug, 'standings.points_from_record', s.points_from_record, false),
  };
}

function standingsOrder(slug: string, raw: unknown): StandingsOrder {
  if (raw === undefined || raw === null) return 'points';
  if (typeof raw !== 'string' || !(STANDINGS_ORDERS as readonly string[]).includes(raw))
    fail(slug, `standings.order inválido: ${String(raw)}`);
  return raw as StandingsOrder;
}

const ZONE_DIVISION_BAD: ReadonlySet<ZoneKind> = new Set(['relegation', 'relegation_playoff', 'elimination']);

function parseZone(slug: string, raw: unknown): Zone {
  if (!isObject(raw)) fail(slug, 'zona inválida');
  const id = raw.id;
  if (typeof id !== 'string' || !/^[a-z0-9_]+$/.test(id)) fail(slug, `id de zona inválido: ${String(id)}`);
  const kind = raw.kind;
  if (typeof kind !== 'string' || !(ZONE_KINDS as readonly string[]).includes(kind)) {
    fail(slug, `tipo de zona inválido em ${id}: ${String(kind)}`);
  }
  const from = int(slug, `zona ${id}.from`, raw.from);
  const to = int(slug, `zona ${id}.to`, raw.to);
  if (from < 1 || to < from) fail(slug, `zona ${id}: faixa ${from}–${to} inválida`);
  if (raw.division === undefined || raw.division === null) return { id, kind: kind as ZoneKind, from, to };
  if (!isObject(raw.division)) fail(slug, `zona ${id}.division deve ser um objeto`);
  if (from !== 1 || ZONE_DIVISION_BAD.has(kind as ZoneKind))
    fail(slug, `zona ${id}: division só vale para zona boa que começa no 1º`);
  const spots = int(slug, `zona ${id}.division.spots`, raw.division.spots);
  const wildcards = int(slug, `zona ${id}.division.wildcards`, raw.division.wildcards, 0);
  if (spots < 1 || wildcards < 0 || spots + wildcards > to)
    fail(slug, `zona ${id}: division com ${spots} vaga(s) e ${wildcards} wildcard(s) não cabe em 1–${to}`);
  return { id, kind: kind as ZoneKind, from, to, division: { spots, wildcards } };
}

function parseLeague(slug: string, raw: unknown): LeagueRules | null {
  if (raw === null || raw === undefined || raw === false) return null;
  if (!isObject(raw)) fail(slug, 'league deve ser um objeto');
  const teams = raw.teams === undefined || raw.teams === null ? null : int(slug, 'league.teams', raw.teams);
  const matchesPerTeam =
    raw.matches_per_team === undefined || raw.matches_per_team === null
      ? null
      : int(slug, 'league.matches_per_team', raw.matches_per_team);
  const zones = Array.isArray(raw.zones) ? raw.zones.map((z) => parseZone(slug, z)) : [];
  const ids = new Set<string>();
  for (const z of zones) {
    if (ids.has(z.id)) fail(slug, `zona duplicada: ${z.id}`);
    ids.add(z.id);
    if (teams !== null && z.to > teams) fail(slug, `zona ${z.id} passa do número de times (${teams})`);
  }
  return {
    teams,
    matchesPerTeam,
    meetingsPerPair: int(slug, 'league.meetings_per_pair', raw.meetings_per_pair, 2),
    title: bool(slug, 'league.title', raw.title, true),
    zones,
  };
}

function parseStage(slug: string, field: string, raw: unknown, base: KnockoutStageRules): KnockoutStageRules {
  const s = isObject(raw) ? raw : {};
  const legs = int(slug, `${field}.legs`, s.legs, base.legs);
  if (legs !== 1 && legs !== 2) fail(slug, `${field}.legs deve ser 1 ou 2`);
  const drawAdvantage = s.draw_advantage === undefined ? base.drawAdvantage : s.draw_advantage;
  if (drawAdvantage !== null && drawAdvantage !== 'home' && drawAdvantage !== 'away') {
    fail(slug, `${field}.draw_advantage deve ser home, away ou null`);
  }
  const stage: KnockoutStageRules = {
    legs,
    awayGoals: bool(slug, `${field}.away_goals`, s.away_goals, base.awayGoals),
    awayGoalsInExtraTime: bool(
      slug,
      `${field}.away_goals_in_extra_time`,
      s.away_goals_in_extra_time,
      base.awayGoalsInExtraTime,
    ),
    extraTime: bool(slug, `${field}.extra_time`, s.extra_time, base.extraTime),
    penalties: bool(slug, `${field}.penalties`, s.penalties, base.penalties),
    drawAdvantage,
    neutralVenue: bool(slug, `${field}.neutral_venue`, s.neutral_venue, base.neutralVenue),
    decidesTitle: bool(slug, `${field}.decides_title`, s.decides_title, base.decidesTitle),
    levelAdvantage:
      s.level_advantage === undefined ? base.levelAdvantage : (s.level_advantage as 'better_seed' | null),
  };
  if (stage.levelAdvantage !== null && stage.levelAdvantage !== 'better_seed')
    fail(slug, `${field}.level_advantage deve ser better_seed ou null`);
  if (stage.drawAdvantage && stage.legs !== 1) fail(slug, `${field}: draw_advantage só vale para jogo único`);
  if (!stage.penalties && !stage.drawAdvantage && !stage.extraTime && !stage.levelAdvantage) {
    fail(slug, `${field}: sem prorrogação, pênaltis ou vantagem do empate não há como decidir empates`);
  }
  return stage;
}

function parseKnockout(slug: string, raw: unknown): KnockoutRules | null {
  if (raw === null || raw === undefined || raw === false) return null;
  if (!isObject(raw)) fail(slug, 'knockout deve ser um objeto');
  const def = parseStage(slug, 'knockout.default', raw.default, DEFAULT_STAGE);
  const stages: Record<string, KnockoutStageRules> = {};
  if (isObject(raw.stages)) {
    for (const [kind, stage] of Object.entries(raw.stages)) {
      stages[kind] = parseStage(slug, `knockout.stages.${kind}`, stage, def);
    }
  }
  const seeding = Array.isArray(raw.seeding)
    ? raw.seeding.map((x, i) => {
        if (!isObject(x) || typeof x.table !== 'string')
          fail(slug, `knockout.seeding[${i}] precisa de rounds e table`);
        return { rounds: regex(slug, `knockout.seeding[${i}].rounds`, x.rounds), table: x.table };
      })
    : [];
  return { default: def, stages, seeding };
}

function regex(slug: string, field: string, value: unknown): RegExp {
  if (typeof value !== 'string' || !value) fail(slug, `${field} deve ser uma expressão regular (texto)`);
  try {
    return new RegExp(value, 'i');
  } catch {
    fail(slug, `${field}: expressão regular inválida (${value})`);
  }
}

function teamGroups(slug: string, raw: unknown): { teamGroups?: TeamGroup[] } {
  if (raw === undefined || raw === null) return {};
  if (!Array.isArray(raw) || !raw.length) fail(slug, 'team_groups deve ser uma lista de grupos');
  const seen = new Set<string>();
  return {
    teamGroups: raw.map((g, i) => {
      if (!isObject(g) || typeof g.group !== 'string' || !g.group)
        fail(slug, `team_groups[${i}] precisa de group (o nome gravado)`);
      if (seen.has(g.group)) fail(slug, `team_groups: grupo duplicado (${g.group})`);
      seen.add(g.group);
      if (!Array.isArray(g.teams) || g.teams.length < 2)
        fail(slug, `team_groups[${i}].teams deve listar ao menos dois times`);
      return {
        group: g.group,
        teams: g.teams.map((t, j) => regex(slug, `team_groups[${i}].teams[${j}]`, t)),
      };
    }),
  };
}

function tableName(slug: string, field: string, value: unknown): TableName {
  if (typeof value === 'string' && value) return { 'pt-BR': value };
  if (!isObject(value) || typeof value['pt-BR'] !== 'string' || !value['pt-BR'])
    fail(slug, `${field} precisa de pt-BR`);
  const name: TableName = { 'pt-BR': value['pt-BR'] };
  if (typeof value.es === 'string' && value.es) name.es = value.es;
  if (typeof value.en === 'string' && value.en) name.en = value.en;
  return name;
}

/**
 * `tables:` — tabelas da temporada por fase e auxiliares. A matemática (`league`) de cada uma é a da
 * competição com o `league` da tabela por cima (merge profundo; zonas substituem).
 */
function parseTables(slug: string, raw: unknown, leagueRaw: unknown): StandingsTableRule[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) fail(slug, 'tables deve ser uma lista');
  const keys = new Set<string>();
  return raw.map((t, i): StandingsTableRule => {
    if (!isObject(t)) fail(slug, `tables[${i}] deve ser um objeto`);
    const key = t.key;
    if (typeof key !== 'string' || !/^[a-z0-9_]+$/.test(key))
      fail(slug, `tables[${i}].key inválida: ${String(key)}`);
    if (keys.has(key)) fail(slug, `tabela duplicada: ${key}`);
    keys.add(key);
    const kind = t.kind ?? 'phase';
    if (typeof kind !== 'string' || !(STANDINGS_TABLE_KINDS as readonly string[]).includes(kind))
      fail(slug, `tabela ${key}: kind inválido (${String(kind)})`);
    const rounds =
      t.rounds === undefined || t.rounds === null ? null : regex(slug, `tabela ${key}.rounds`, t.rounds);
    const computable = kind === 'annual' || (kind === 'phase' && rounds !== null);
    const computed = bool(slug, `tabela ${key}.computed`, t.computed, computable);
    if (computed && !computable)
      fail(
        slug,
        `tabela ${key}: só fase com rounds ou tabela anual podem ser recalculadas (computed: false)`,
      );
    if (t.merge_groups === true && (kind !== 'phase' || rounds !== null))
      fail(slug, `tabela ${key}: merge_groups só vale em fase sem rounds (tabelas paralelas, como as da NFL)`);
    const groupName = t.group_name === undefined || t.group_name === null ? null : t.group_name;
    if (groupName !== null && (typeof groupName !== 'string' || !groupName))
      fail(slug, `tabela ${key}.group_name deve ser texto`);
    let countries: string[] | null = null;
    if (t.countries !== undefined && t.countries !== null) {
      if (
        !Array.isArray(t.countries) ||
        !t.countries.length ||
        !t.countries.every((c) => typeof c === 'string' && /^[A-Z]{2}$/.test(c))
      )
        fail(slug, `tabela ${key}.countries deve ser uma lista de códigos de país (US, MX…)`);
      if (groupName === null) fail(slug, `tabela ${key}: countries precisa de group_name`);
      countries = t.countries as string[];
    }
    return {
      key,
      kind: kind as StandingsTableKind,
      name: tableName(slug, `tabela ${key}.name`, t.name),
      subgroupLabel:
        t.subgroup_label === undefined || t.subgroup_label === null
          ? null
          : tableName(slug, `tabela ${key}.subgroup_label`, t.subgroup_label),
      groups: regex(slug, `tabela ${key}.groups`, t.groups),
      exclude:
        t.exclude === undefined || t.exclude === null
          ? null
          : regex(slug, `tabela ${key}.exclude`, t.exclude),
      rounds,
      groupName,
      crossGroupMatches: bool(slug, `tabela ${key}.cross_group_matches`, t.cross_group_matches, false),
      divisions:
        t.divisions === undefined || t.divisions === null
          ? null
          : regex(slug, `tabela ${key}.divisions`, t.divisions),
      mergeGroups: bool(slug, `tabela ${key}.merge_groups`, t.merge_groups, false),
      countries,
      computed,
      league: t.league === undefined ? null : parseLeague(slug, deepMerge(leagueRaw ?? {}, t.league)),
    };
  });
}

/** Uma exceção por intervalo de temporadas (`seasons: { from, to }`, ambos inclusivos e opcionais). */
function overrideApplies(slug: string, raw: unknown, season: number): boolean {
  if (!isObject(raw) || !isObject(raw.seasons))
    fail(slug, 'cada override precisa de seasons: { from?, to? }');
  const from =
    raw.seasons.from === undefined ? -Infinity : int(slug, 'overrides.seasons.from', raw.seasons.from);
  const to = raw.seasons.to === undefined ? Infinity : int(slug, 'overrides.seasons.to', raw.seasons.to);
  return season >= from && season <= to;
}

/**
 * Valida e normaliza um regulamento cru (objeto vindo do YAML).
 * Com `season`, aplica em ordem as exceções (`overrides`) cujo intervalo contém a temporada.
 */
export function parseCompetitionRules(input: unknown, options: { season?: number } = {}): CompetitionRules {
  if (!isObject(input)) throw new RulesConfigError('Regulamento inválido: esperado um objeto YAML.');
  const slug = input.slug;
  if (typeof slug !== 'string' || !/^[a-z0-9-]+$/.test(slug)) {
    throw new RulesConfigError(`Regulamento inválido: slug ausente ou fora do padrão (${String(slug)}).`);
  }
  let raw: Raw = input;
  if (options.season !== undefined && Array.isArray(input.overrides)) {
    for (const ov of input.overrides) {
      if (overrideApplies(slug, ov, options.season)) {
        const { seasons: _seasons, ...patch } = ov as Raw;
        raw = deepMerge(raw, patch) as Raw;
      }
    }
  }
  const format = raw.format ?? 'league';
  if (typeof format !== 'string' || !(FORMATS as readonly string[]).includes(format)) {
    fail(slug, `format inválido: ${String(format)}`);
  }
  const sources = Array.isArray(raw.sources)
    ? raw.sources.filter((s): s is string => typeof s === 'string')
    : [];
  const rules: CompetitionRules = {
    slug,
    name: typeof raw.name === 'string' ? raw.name : slug,
    format: format as CompetitionFormat,
    season: options.season ?? null,
    standings: parseStandings(slug, raw.standings),
    league: parseLeague(slug, raw.league),
    knockout: parseKnockout(slug, raw.knockout),
    tables: parseTables(slug, raw.tables, raw.league),
    ...teamGroups(slug, raw.team_groups),
    sources,
  };
  for (const sd of rules.knockout?.seeding ?? [])
    if (!rules.tables.some((t) => t.key === sd.table))
      fail(slug, `knockout.seeding: tabela "${sd.table}" não está em tables`);
  return rules;
}

/**
 * A tabela do regulamento a que um grupo de `core.standing` pertence (a primeira que casa, na ordem do YAML);
 * null quando nenhuma casa ou a competição não define `tables`.
 */
export function standingsTableOf(
  rules: Pick<CompetitionRules, 'tables'>,
  group: string,
): StandingsTableRule | null {
  const hit = rules.tables.find((t) => t.groups.test(group) && !t.exclude?.test(group));
  if (hit || group !== '') return hit ?? null;
  // tabela gravada sem nome (recálculo anterior ao regulamento, ex.: Brasileirão em `''`): com uma única fase
  // no regulamento, é dela; com várias (Apertura/Clausura), não dá para saber e fica sem tabela
  const phases = rules.tables.filter((t) => t.kind === 'phase');
  return phases.length === 1 ? phases[0]! : null;
}

/** Regras de uma fase de mata-mata: a exceção da fase, se houver, senão o padrão da competição. */
export function knockoutStageRules(rules: CompetitionRules, stageKind?: string | null): KnockoutStageRules {
  const ko: KnockoutRules = rules.knockout ?? { default: DEFAULT_STAGE, stages: {}, seeding: [] };
  return (stageKind ? ko.stages[stageKind] : undefined) ?? ko.default;
}

const ORDINAL_KEYS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'];

/**
 * Chave da fase no regulamento: igual ao `kind`, exceto as fases numeradas de copa
 * ("1st Round" → `first_round`), que o YAML nomeia por extenso (ex.: copa-do-brasil).
 */
export function rulesStageKey(kind: string, providerLabel: string | null): string {
  if (kind === 'knockout_round' && providerLabel) {
    const n = /^(\d+)(st|nd|rd|th)\s+round/i.exec(providerLabel.trim())?.[1];
    const key = n ? ORDINAL_KEYS[Number(n) - 1] : undefined;
    if (key) return `${key}_round`;
  }
  return kind;
}
