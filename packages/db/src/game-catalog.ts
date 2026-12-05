/**
 * Importador do Catálogo de Conquistas (#1275, épico #1273), a parte pura: recebe o conteúdo de
 * `docs/gamificacao/catalogo/` (Conquistas e Níveis) e devolve o SQL que leva o Catálogo para `game.catalog_achievement`,
 * `game.catalog_step` e `game.level_def`. A leitura dos arquivos e o validador ficam no `game-catalog-cli.ts`.
 *
 * Regras da importação:
 * - **Idempotente**: as 9 Conquistas antigas (seed da 0179) só recebem `UPDATE` de nome, descrição, Coleção e
 *   `requires_data`; nunca de id, Degrau, bônus, regra nem `active`. As outras entram com `ON CONFLICT DO NOTHING`.
 *   Rodar duas vezes não muda nada.
 * - **Inativa nunca vira ativa**: a Conquista `active: false` no Catálogo entra inativa com o motivo dela. A ativa só
 *   entra ativa se o motor de hoje sabe contar a regra dela (`engineGap`) e, sendo de momento, depois de conferida
 *   contra jogos reais (#1276). Senão entra inativa, com o motivo. Ligar depois é migration própria.
 * - **Recusa**: Conquista ativa com caminho de `requires_data` sem coluna real mapeada (`DATA_PATHS`) ou `proposed.`.
 */

export type I18n = { pt: string; es: string; en: string };

export interface CatalogFileStep {
  step: number;
  threshold: number;
  bonus_points: number;
  card_key: string | null;
}

export interface CatalogFileEntry {
  id: string;
  sport: string | null;
  category: 'participation' | 'hit' | 'moment' | 'consumption';
  family: string;
  collection?: string | null;
  rule: Record<string, unknown>;
  requires_data?: string[];
  stepped: boolean;
  seasonal: boolean;
  active: boolean;
  inactive_reason?: string | null;
  real_world_frequency?: string;
  name: I18n;
  description: I18n;
  steps: CatalogFileStep[];
}

export interface CatalogFileLevel {
  level: number;
  min_points: number;
  name: I18n;
}

/** As 9 Conquistas do seed da 0179: guardam id, Degraus e bônus; a importação só atualiza textos e metadados. */
export const LEGACY_ACHIEVEMENT_IDS: ReadonlySet<string> = new Set([
  'predictions.correct',
  'predictions.exact_score',
  'predictions.winner',
  'predictions.quantity',
  'predictions.placed',
  'loyalty.watched',
  'knowledge.trivia',
  'community.poll',
  'consumption.recap',
]);

/**
 * Cada caminho do contrato de dados (`regras/contrato-dados.md`) e onde ele está na base. Caminho fora daqui numa
 * Conquista ativa recusa a importação: ou o caminho entra aqui (com a coluna real), ou a Conquista fica inativa.
 */
export const DATA_PATHS: Readonly<Record<string, string>> = Object.freeze({
  'event.sport': 'core.event.sport',
  'event.competition.id': 'core.event.competition_id',
  'event.competition.type': 'core.competition.type (por core.event.competition_id)',
  'event.competition.country': 'core.competition.country_code (por core.event.competition_id)',
  'event.competition.name': 'core.competition.name (where.gender e where.format, #1703)',
  'event.stage.kind': 'core.stage.kind (por core.event.stage_id)',
  'event.stage.name': 'core.stage.name (por core.event.stage_id; no MMA, o nome do card, #1703)',
  'event.stage.round': 'core.stage.provider_label / football_fixture.round (número da rodada)',
  'event.season': 'core.season (por core.event.season_id)',
  'event.starts_at': 'core.event.starts_at',
  'event.status': 'core.event.status',
  'event.status=finished': "core.event.status = 'finished'",
  'event.status_detail': 'core.event.status_detail',
  'event.clock': 'core.event.clock',
  'event.score': 'core.event.score',
  'event.score.periods': 'core.event.score -> periods',
  'event.score.breakdown.hits': 'core.event.score -> breakdown -> <lado> -> hits',
  'event.derby_id': 'core.event.derby_id',
  'event.participants': 'core.event_participant (participant_id, side, position)',
  'event.participants.result.winner':
    'core.event_participant.result -> winner (vencedor marcado pelo fornecedor)',
  'event.state_log': 'core.event_state_log (to_status, occurred_at)',
  'event.incidents.type=goal': "core.event_incident.type = 'goal'",
  'event.incidents.type=own_goal': "core.event_incident.type = 'own_goal'",
  'event.incidents.type=penalty_missed': "core.event_incident.type = 'penalty_missed'",
  'event.incidents.type=card': "core.event_incident.type = 'card'",
  'event.incidents.type=var': "core.event_incident.type = 'var'",
  'event.incidents.minute': 'core.event_incident.minute',
  'event.incidents.extra': 'core.event_incident.extra',
  'event.incidents.detail': 'core.event_incident.detail',
  'event.incidents.sequence': 'core.event_incident.sequence',
  'event.incidents.participant_id': 'core.event_incident.participant_id',
  'event.incidents.person_id': 'core.event_incident.person_id',
  'football.detail.statistics':
    'core.football_fixture.detail -> statistics[] (por time, summary.teams para o lado)',
  'football.detail.statistics.Goalkeeper Saves':
    "core.football_fixture.detail -> statistics[].statistics[type = 'Goalkeeper Saves']",
  'football.detail.statistics.Ball Possession':
    "core.football_fixture.detail -> statistics[].statistics[type = 'Ball Possession']",
  'football.detail.players.games.rating':
    'core.football_fixture.detail -> players[].players[].statistics[0].games.rating',
  'football.detail.players.games.minutes':
    'core.football_fixture.detail -> players[].players[].statistics[0].games.minutes',
  'football.detail.players.goals.saves':
    'core.football_fixture.detail -> players[].players[].statistics[0].goals.saves',
  'race.detail.results.position': "core.sport_event_detail.detail -> results[].position (kind = 'race')",
  'race.detail.results.grid': "core.sport_event_detail.detail -> results[].grid (kind = 'race')",
  'race.detail.results.pits': "core.sport_event_detail.detail -> results[].pits (kind = 'race')",
  'race.detail.startinggrid.grid': "core.sport_event_detail.detail -> startinggrid[].grid (kind = 'race')",
  'race.summary.type': "core.sport_event_detail.summary -> type (kind = 'race'; sessão do GP, #1679)",
  'fight.detail.result.won_type': "core.sport_event_detail.detail -> result.won_type (kind = 'fight')",
  'fight.detail.result.round': "core.sport_event_detail.detail -> result.round (kind = 'fight')",
  'fight.detail.result.minute': "core.sport_event_detail.detail -> result.minute (kind = 'fight')",
  'fight.summary.is_main':
    "core.sport_event_detail.summary -> is_main (kind = 'fight'; card principal, #1703)",
  'fight.summary.fighters':
    "core.sport_event_detail.summary -> fighters.first/second.name (kind = 'fight'; luta principal, #1703)",
  'fight.summary.category':
    "core.sport_event_detail.summary -> category (kind = 'fight'; luta de cinturão, #1703)",
  'fan.presence': 'fan.presence_window (started_at..last_seen_at por jogo)',
  'fan.prediction': 'game.prediction (kind, final_points, full_hit no fechamento)',
  'fan.favorite_team_id': 'fan.profile.favorite_team_id',
  'fan.favorite_person_id': 'fan.profile.favorite_person_id (piloto ou lutador do coração, #1286)',
  'fan.time_zone': 'fan.profile.time_zone (fuso IANA do torcedor, #1286)',
  'fan.participation': 'game.participation_daily (action)',
  'program.time_zone': 'game.program.time_zone',
});

/** Chaves de regra que o motor de hoje (`ruleMatches` do `@galaxie/game-rules`) sabe contar, por entrada. */
const ENGINE_KEYS: Readonly<Record<string, ReadonlySet<string>>> = {
  prediction: new Set(['input', 'correct', 'kind', 'fullHit', 'predicted', 'where', 'count']),
  participation: new Set(['input', 'action', 'where', 'count']),
};

/** `count` que o motor lê (`parseCount` do `@galaxie/game-rules`, #1280). */
const COUNT_DISTINCT = new Set([
  'competition',
  'country',
  'sport',
  'team',
  'stage',
  'season',
  'month',
  'weekday',
]);
const COUNT_STREAK = new Set(['round', 'game', 'day', 'prediction', 'event']);

const countGap = (count: unknown): string[] => {
  if (count === undefined) return [];
  const c = (count && typeof count === 'object' && !Array.isArray(count) ? count : {}) as Record<
    string,
    unknown
  >;
  const n = Object.keys(c).length;
  if (c.mode === 'each' && n === 1) return [];
  if (c.mode === 'distinct' && n === 2 && COUNT_DISTINCT.has(String(c.key))) return [];
  if (c.mode === 'streak' && n === 2 && COUNT_STREAK.has(String(c.unit))) return [];
  return [`count ${JSON.stringify(count)}`];
};

/** Chaves do `where` que o motor lê (`whereSupported` do `@galaxie/game-rules`, #1279). */
const WHERE_KEYS: ReadonlySet<string> = new Set([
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

/** Valores de `where.session` (#1679), `where.gender` e `where.format` (#1703), como no `where.ts` do motor. */
const WHERE_ENUMS: Readonly<Record<string, ReadonlySet<string>>> = {
  session: new Set(['practice', 'qualifying', 'sprint_qualifying', 'sprint', 'race']),
  gender: new Set(['women', 'men']),
  format: new Set(['sevens', 'fifteens']),
};

const WHERE_WEEKDAYS: ReadonlySet<string> = new Set(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']);
const WHERE_HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const whereStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
const WHERE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** O valor da chave tem o formato que `whereSupported` aceita? Mesmo critério do motor, chave a chave. */
const whereValueOk = (k: string, v: unknown): boolean => {
  if (k === 'sport' || k === 'competition_type' || k === 'stage') return whereStrings(v);
  if (k === 'competition') return whereStrings(v) && v.length > 0 && v.every((id) => WHERE_UUID.test(id));
  if (k === 'weekday') return whereStrings(v) && v.every((d) => WHERE_WEEKDAYS.has(d));
  if (k === 'derby' || k === 'favorite_playing') return v === true;
  const allowed = WHERE_ENUMS[k];
  if (allowed) return whereStrings(v) && v.length > 0 && v.every((x) => allowed.has(x));
  if (k === 'local_hour') {
    const h = v as { from?: unknown; to?: unknown } | null;
    return (
      !!h &&
      typeof h === 'object' &&
      typeof h.from === 'string' &&
      typeof h.to === 'string' &&
      WHERE_HHMM.test(h.from) &&
      WHERE_HHMM.test(h.to)
    );
  }
  return false;
};

/**
 * Partes do `where` que o motor não leria: chave desconhecida ou valor fora do formato. Sem isso a regra entraria ativa
 * e o `whereSupported` a recusaria em toda varredura, sem motivo de inativa.
 */
const whereGap = (where: unknown): string[] =>
  where && typeof where === 'object' && !Array.isArray(where)
    ? Object.entries(where).flatMap(([k, v]) =>
        !WHERE_KEYS.has(k) ? [`where.${k}`] : whereValueOk(k, v) ? [] : [`where.${k} malformado`],
      )
    : where === undefined
      ? []
      : ['where malformado'];

/** Fatos de momento que o motor avalia (`SUPPORTED_MOMENT_FACTS` do `@galaxie/game-rules`, #1277). */
const MOMENT_FACTS_IN_ENGINE: ReadonlySet<string> = new Set([
  'football.goal',
  'football.hat_trick',
  'football.penalty_missed',
  'football.red_card',
  'football.var_goal_disallowed',
  'football.comeback',
  'football.result',
  // #1278: placar por período, resultado comum, beisebol, F1 e MMA
  'score.result',
  'score.comeback',
  'score.period',
  'game.result',
  'game.comeback',
  'baseball.no_hitter',
  'race.result',
  'fight.result',
  // #1284: estatística do futebol (football_fixture.detail)
  'football.team_stat',
  'football.player_stat',
]);
const MOMENT_KEYS: ReadonlySet<string> = new Set(['input', 'fact', 'params', 'presence', 'where']);

/** Issue que ensina o motor a ler cada parte da regra. */
const ENGINE_ISSUE: Readonly<Record<string, string>> = {
  moment: 'entrada moment (#1277, #1278)',
};

/**
 * O que falta no motor para contar esta regra, ou null se ele já conta. O motor ignora chave que não conhece, então
 * ligar uma regra com `count` (ou `where` com chave desconhecida) contaria a mais: por isso ela entra inativa até a
 * issue da peça.
 */
export function engineGap(rule: Record<string, unknown>): string | null {
  const input = String(rule.input);
  if (input === 'moment') {
    const missing = Object.keys(rule)
      .filter((k) => !MOMENT_KEYS.has(k))
      .map((k) => ENGINE_ISSUE[k] ?? `chave ${k}`);
    missing.push(...whereGap(rule.where));
    if (!MOMENT_FACTS_IN_ENGINE.has(String(rule.fact)))
      missing.unshift(`o fato ${String(rule.fact)} (#1278)`);
    return missing.length ? missing.join(', ') : null;
  }
  const known = ENGINE_KEYS[input];
  if (!known) return ENGINE_ISSUE[input] ?? `entrada ${input}`;
  const missing = Object.keys(rule)
    .filter((k) => !known.has(k))
    .map((k) => ENGINE_ISSUE[k] ?? `chave ${k}`);
  missing.push(...whereGap(rule.where), ...countGap(rule.count));
  return missing.length ? missing.join(', ') : null;
}

/** Caminhos de `requires_data` sem coluna real mapeada (inclui todo `proposed.`). */
export const unmappedPaths = (entry: Pick<CatalogFileEntry, 'requires_data'>): string[] =>
  (entry.requires_data ?? []).filter((p) => p.startsWith('proposed.') || !(p in DATA_PATHS));

export interface ImportedAchievement {
  entry: CatalogFileEntry;
  legacy: boolean;
  active: boolean;
  inactiveReason: string | null;
  /** Origem do desligamento (#1840): `engine` quando o motor ainda não lê a regra, `data` no resto; null na ativa. */
  inactiveSource: 'engine' | 'data' | null;
}

export class CatalogImportError extends Error {}

/** Decide como cada Conquista entra. Lança `CatalogImportError` com todos os problemas de uma vez. */
export function planCatalogImport(entries: readonly CatalogFileEntry[]): ImportedAchievement[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  const out: ImportedAchievement[] = [];
  for (const e of entries) {
    if (seen.has(e.id)) problems.push(`${e.id}: id repetido`);
    seen.add(e.id);
    const legacy = LEGACY_ACHIEVEMENT_IDS.has(e.id);
    if (!e.active) {
      if (!e.inactive_reason) problems.push(`${e.id}: inativa sem inactive_reason`);
      out.push({
        entry: e,
        legacy,
        active: false,
        inactiveReason: e.inactive_reason ?? null,
        inactiveSource: 'data',
      });
      continue;
    }
    const unmapped = unmappedPaths(e);
    if (unmapped.length) {
      problems.push(`${e.id}: ativa com caminho sem coluna real: ${unmapped.join(', ')}`);
      continue;
    }
    const reasons: string[] = [];
    const gap = engineGap(e.rule);
    if (gap) reasons.push(`o motor ainda não lê ${gap}`);
    if (e.category === 'moment' || e.rule.input === 'moment')
      reasons.push('falta conferir o fato contra jogos reais da base (#1276)');
    out.push({
      entry: e,
      legacy,
      active: reasons.length === 0,
      inactiveReason: reasons.length ? `Importada inativa: ${reasons.join('; ')}.` : null,
      inactiveSource: reasons.length === 0 ? null : gap ? 'engine' : 'data',
    });
  }
  if (problems.length) throw new CatalogImportError(problems.join('\n'));
  return out;
}

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const qn = (s: string | null | undefined) => (s == null ? 'NULL' : q(s));
const json = (v: unknown) => `${q(JSON.stringify(v))}::jsonb`;
const textArray = (a: readonly string[]) =>
  a.length ? `ARRAY[${a.map(q).join(', ')}]::text[]` : `'{}'::text[]`;

/**
 * SQL da importação (migration de dados). Ordem estável (por id), para o diff entre duas gerações mostrar só o que
 * mudou no Catálogo.
 */
export function catalogImportSql(
  entries: readonly CatalogFileEntry[],
  levels: readonly CatalogFileLevel[],
): string {
  const plan = planCatalogImport(entries).sort((a, b) => a.entry.id.localeCompare(b.entry.id));
  const parts: string[] = [];

  for (const p of plan.filter((x) => x.legacy)) {
    const e = p.entry;
    parts.push(
      `UPDATE "game"."catalog_achievement"\n` +
        `   SET "name" = ${json(e.name)}, "description" = ${json(e.description)}, ` +
        `"collection" = ${qn(e.collection)}, "requires_data" = ${textArray(e.requires_data ?? [])}, "updated_at" = now()\n` +
        ` WHERE "id" = ${q(e.id)}\n` +
        `   AND ("name", "description", "collection", "requires_data") IS DISTINCT FROM ` +
        `(${json(e.name)}, ${json(e.description)}, ${qn(e.collection)}, ${textArray(e.requires_data ?? [])});`,
    );
  }

  const fresh = plan.filter((x) => !x.legacy);
  if (fresh.length) {
    const rows = fresh.map((p) => {
      const e = p.entry;
      return (
        `  (${q(e.id)}, ${qn(e.sport)}, ${q(e.category)}, ${q(e.family)}, ${qn(e.collection)}, ${json(e.rule)}, ` +
        `${textArray(e.requires_data ?? [])}, ${e.stepped}, ${e.seasonal}, ${p.active}, ${qn(p.inactiveReason)}, ${qn(p.inactiveSource)}, ` +
        `${json(e.name)}, ${json(e.description)})`
      );
    });
    parts.push(
      `INSERT INTO "game"."catalog_achievement" ("id", "sport", "category", "family", "collection", "rule", ` +
        `"requires_data", "stepped", "seasonal", "active", "inactive_reason", "inactive_source", "name", ` +
        `"description")\nVALUES\n` +
        `${rows.join(',\n')}\nON CONFLICT ("id") DO NOTHING;`,
    );
    const steps = fresh.flatMap((p) =>
      [...p.entry.steps]
        .sort((a, b) => a.step - b.step)
        .map((s) => `  (${q(p.entry.id)}, ${s.step}, ${s.threshold}, ${s.bonus_points}, ${qn(s.card_key)})`),
    );
    parts.push(
      `INSERT INTO "game"."catalog_step" ("achievement_id", "step", "threshold", "bonus_points", "card_key")\nVALUES\n` +
        `${steps.join(',\n')}\nON CONFLICT ("achievement_id", "step") DO NOTHING;`,
    );
  }

  for (const l of [...levels].sort((a, b) => a.level - b.level)) {
    parts.push(
      `UPDATE "game"."level_def" SET "name" = ${json(l.name)}, "updated_at" = now()\n` +
        ` WHERE "level" = ${l.level} AND "min_points" = ${l.min_points} AND "name" IS DISTINCT FROM ${json(l.name)};`,
    );
  }

  return parts.join('\n--> statement-breakpoint\n') + '\n';
}

/** Resumo para o terminal e a descrição do PR. */
export function catalogImportSummary(entries: readonly CatalogFileEntry[]) {
  const plan = planCatalogImport(entries);
  const byReason = new Map<string, number>();
  for (const p of plan)
    if (!p.active && p.entry.active)
      byReason.set(p.inactiveReason!, (byReason.get(p.inactiveReason!) ?? 0) + 1);
  return {
    total: plan.length,
    activeInCatalog: plan.filter((p) => p.entry.active).length,
    activeInDb: plan.filter((p) => p.active).length,
    heldByEngine: [...byReason.entries()].sort((a, b) => b[1] - a[1]),
  };
}

/** Coleção em `cartas/colecoes.json` (#1281). */
export interface CatalogFileCollection {
  id: string;
  sport: string | null;
  name: I18n;
  description: I18n;
  cards: string[];
  /** Um cosmético só: `{ "frame": "frame.x" }`, `{ "background": "bg.x" }` ou `{ "title": "title.x" }`. */
  unlock: Record<string, string>;
}

/** Carta em `cartas/<esporte>.json` (#1281); a arte e o prompt ficam fora do banco. */
export interface CatalogFileCard {
  card_key: string;
  collection: string;
  rarity: string;
  name: I18n;
  flavor?: I18n;
}

const COSMETIC_KINDS: ReadonlySet<string> = new Set(['frame', 'background', 'title']);
const CARD_RARITIES: ReadonlySet<string> = new Set(['common', 'special', 'rare', 'historic', 'legendary']);

/**
 * SQL das Coleções (#1281): `game.catalog_collection` e `game.catalog_collection_card`, com `ON CONFLICT DO NOTHING`
 * (rodar duas vezes não muda nada). Recusa Carta sem Coleção ou em duas, Coleção com Carta que não existe, raridade
 * desconhecida e destrave que não seja um único cosmético (moldura, fundo ou título).
 */
export function collectionImportSql(
  collections: readonly CatalogFileCollection[],
  cards: readonly CatalogFileCard[],
): string {
  const errors: string[] = [];
  const byKey = new Map(cards.map((c) => [c.card_key, c]));
  if (byKey.size !== cards.length) errors.push('Carta repetida nos arquivos de cartas.');
  const seen = new Map<string, string>();
  for (const col of collections) {
    const kinds = Object.keys(col.unlock ?? {});
    if (kinds.length !== 1 || !COSMETIC_KINDS.has(kinds[0]!) || !col.unlock[kinds[0]!])
      errors.push(`${col.id}: destrave precisa ser um cosmético só (frame, background ou title).`);
    if (!col.cards.length) errors.push(`${col.id}: Coleção sem Carta.`);
    for (const k of col.cards) {
      const card = byKey.get(k);
      if (!card) errors.push(`${col.id}: Carta ${k} não existe.`);
      else if (card.collection !== col.id)
        errors.push(`${col.id}: Carta ${k} diz ser da Coleção ${card.collection}.`);
      if (seen.has(k)) errors.push(`${k}: Carta em duas Coleções (${seen.get(k)} e ${col.id}).`);
      seen.set(k, col.id);
    }
  }
  for (const c of cards) {
    if (!CARD_RARITIES.has(c.rarity)) errors.push(`${c.card_key}: raridade ${c.rarity} desconhecida.`);
    if (!seen.has(c.card_key)) errors.push(`${c.card_key}: Carta fora de qualquer Coleção.`);
  }
  if (errors.length) throw new CatalogImportError(errors.join('\n'));

  const cols = [...collections].sort((a, b) => a.id.localeCompare(b.id));
  const colRows = cols.map((c) => {
    const [kind, id] = Object.entries(c.unlock)[0]!;
    return `  (${q(c.id)}, ${qn(c.sport)}, ${json(c.name)}, ${json(c.description)}, ${q(kind)}, ${q(id)})`;
  });
  const cardRows = cols.flatMap((c) =>
    [...c.cards].sort().map((k) => {
      const card = byKey.get(k)!;
      return `  (${q(k)}, ${q(c.id)}, ${q(card.rarity)}, ${json(card.name)}, ${json(card.flavor ?? {})})`;
    }),
  );
  return (
    [
      `INSERT INTO "game"."catalog_collection" ("id", "sport", "name", "description", "unlock_kind", "unlock_id")\nVALUES\n` +
        `${colRows.join(',\n')}\nON CONFLICT ("id") DO NOTHING;`,
      `INSERT INTO "game"."catalog_collection_card" ("card_key", "collection_id", "rarity", "name", "flavor")\nVALUES\n` +
        `${cardRows.join(',\n')}\nON CONFLICT ("card_key") DO NOTHING;`,
    ].join('\n--> statement-breakpoint\n') + '\n'
  );
}

/** Um cosmético dos arquivos `cosmeticos/molduras.json`, `fundos.json` e `titulos.json` (#1282). */
export interface CatalogFileCosmetic {
  id: string;
  name: I18n;
  unlock: { level?: number; collection?: string; achievement?: string; step?: number };
  animated: boolean;
}

/**
 * SQL dos cosméticos (#1282) para `game.catalog_cosmetic`. Recusa destrave fora de Nível, Coleção ou Conquista com
 * Degrau, Coleção que não existe e Coleção que aponta para um cosmético que não está nos arquivos.
 */
export function cosmeticImportSql(
  cosmetics: readonly CatalogFileCosmetic[],
  collections: readonly CatalogFileCollection[],
): string {
  const errors: string[] = [];
  const ids = new Set(cosmetics.map((c) => c.id));
  if (ids.size !== cosmetics.length) errors.push('Cosmético repetido nos arquivos.');
  const colIds = new Set(collections.map((c) => c.id));
  const rows: string[] = [];
  for (const c of [...cosmetics].sort((a, b) => a.id.localeCompare(b.id))) {
    const kind = c.id.split('.')[0]!;
    if (!COSMETIC_KINDS.has(kind)) errors.push(`${c.id}: tipo ${kind} desconhecido.`);
    const keys = Object.keys(c.unlock ?? {})
      .sort()
      .join('+');
    let unlock: [string, string, number | null] | null = null;
    if (keys === 'level' && Number.isInteger(c.unlock.level) && c.unlock.level! >= 1 && c.unlock.level! <= 10)
      unlock = ['level', String(c.unlock.level), null];
    else if (keys === 'collection' && c.unlock.collection) {
      if (!colIds.has(c.unlock.collection))
        errors.push(`${c.id}: Coleção ${c.unlock.collection} não existe.`);
      unlock = ['collection', c.unlock.collection, null];
    } else if (
      keys === 'achievement+step' &&
      c.unlock.achievement &&
      Number.isInteger(c.unlock.step) &&
      c.unlock.step! >= 1 &&
      c.unlock.step! <= 5
    )
      unlock = ['achievement', c.unlock.achievement, c.unlock.step!];
    if (!unlock) {
      errors.push(`${c.id}: destrave precisa ser level, collection ou achievement + step.`);
      continue;
    }
    rows.push(
      `  (${q(c.id)}, ${q(kind)}, ${json(c.name)}, ${q(unlock[0])}, ${q(unlock[1])}, ${unlock[2] ?? 'NULL'}, ${c.animated ? 'true' : 'false'})`,
    );
  }
  for (const col of collections) {
    const [, target] = Object.entries(col.unlock)[0] ?? [];
    if (target && !ids.has(target))
      errors.push(`${col.id}: destrava ${target}, que não está nos cosméticos.`);
  }
  if (errors.length) throw new CatalogImportError(errors.join('\n'));
  return (
    `INSERT INTO "game"."catalog_cosmetic" ("id", "kind", "name", "unlock_kind", "unlock_ref", "unlock_step", "animated")\nVALUES\n` +
    `${rows.join(',\n')}\nON CONFLICT ("id") DO NOTHING;\n`
  );
}
