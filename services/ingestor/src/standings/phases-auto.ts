/**
 * Tabelas de temporada com mais de uma fase para competição SEM `tables:` no regulamento (com regulamento,
 * quem decide é o phases.ts): 1ª fase + 2ª fase, zonas Norte/Sul, ligas A/B/C/D da Nations League,
 * Apertura/Clausura ainda sem regulamento curado. A fase vem do rótulo da rodada no fornecedor ("Apertura - 7" → "Apertura");
 * rodada sem número ("Apertura - Final", "Round of 16") de estágio `regular` é mata-mata e não entra em tabela;
 * a de estágio `group`/`league_phase` ("Group Stage") e a que tem o nome de uma fase numerada ("Regular Season",
 * ao lado de "Regular Season - 3") entram na fase dela.
 *
 * - Cada fase tem a própria tabela, só com os jogos dela. Grupo do fornecedor ("Apertura - Group A") é
 *   ligado à fase pelo nome; sem o nome da fase, à fase em que os times do grupo jogam (quase) só entre si.
 *   Grupo que não fecha em nenhuma fase (o de rebaixamento antes de começar) fica como está.
 * - Fase sem grupo do fornecedor vira uma tabela com o nome da fase. A 1ª fase de nome genérico
 *   ("Regular Season", "1st Phase") vira `first_phase`, que a demo mostra como "1ª fase".
 * - Duas ou mais fases com (quase) todos os times: soma delas em `annual` ("Tabela anual"), ou no grupo do
 *   fornecedor que já é a tabela anual ("Primera B: Tabla Anual").
 * - Times de uma fase que ficaram sem grupo do fornecedor quando os outros têm (o fornecedor mandou só parte
 *   dos grupos): os grupos são deduzidos dos jogos entre eles e viram `unnamed:1`, `unnamed:2`...
 *
 * - Jogo entre grupos da mesma fase (interzonal) conta na tabela do grupo de cada time (`crossGroupTables`).
 *
 * Cada conjunto devolvido vai numa chamada própria do motor: o mesmo time aparece em várias tabelas e o
 * desempate por confronto direto só pode ver os jogos daquela tabela.
 */
import type { MatchResult } from '@galaxie/rules';

/** Grupos de nome reservado; a API devolve o nome localizado em `display_name` (`autoGroupLabel`). */
export const ANNUAL_GROUP = 'annual';
export const FIRST_PHASE_GROUP = 'first_phase';
export const UNNAMED_GROUP_PREFIX = 'unnamed:';

/** Fase com pelo menos esta fração dos times da temporada entra na tabela anual. */
const FULL_PHASE_SHARE = 0.8;
/** Grupo sem o nome da fase: só é ligado à fase em que os times dele jogam (quase) só entre si. */
const CLOSED_GROUP_SHARE = 0.85;
const ANNUAL_NAME = /\b(tabla anual|annual|acumulad[ao]|aggregate|reclasificaci[oó]n)\b/i;
/**
 * Tabela de reserva do fornecedor: a acumulada/anual e os promedios repetem os times da liga e nunca são uma
 * fase com jogos próprios. Os mesmos nomes que os regulamentos curados separam (`exclude`/`groups` em config/rules).
 */
export const RESERVE_TABLE_NAME =
  /(promedio|tabla anual|\bannual\b|acumulad[ao]|aggregate|reclasificaci[oó]n)/i;
const GENERIC_FIRST_PHASE = /^(regular season|1st phase|first (phase|stage)|fase regular)$/i;

/** "Apertura - 7" → "Apertura"; rodada sem número (mata-mata) → null. */
export function phaseOfRound(label: string | null | undefined): string | null {
  const m = /^(.*\S)\s+-\s+\d+$/.exec(label?.trim() ?? '');
  return m ? m[1]! : null;
}

/** Uma chamada do motor: os jogos; numa fase dividida em grupos, o grupo de cada time (o jogo entre grupos conta nos dois). */
export interface TableSet {
  matches: MatchResult[];
  groupOf?: Map<string, string>;
}

export type PhasePlan =
  | { kind: 'single' }
  | { kind: 'error'; detail: string }
  /** `aliases`: o outro nome de um grupo da fase → o nome que ficou (a trava do #880 compara pelos dois). */
  | { kind: 'multi'; sets: TableSet[]; aliases?: Map<string, string> };

/** Para comparar nome de grupo e de fase: sem caixa nem pontuação ("Apertura - Quadrangular" = "Apertura Quadrangular"). */
const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/**
 * Plano das tabelas de uma temporada. `single`: uma fase só (ou nenhuma rodada numerada), o recálculo segue
 * o caminho de sempre. Cada resultado traz `roundLabel`, o rótulo da rodada ("Apertura - 7"). `groupsOfTeam`:
 * grupos com nome de cada time já gravados em core.standing.
 */
export function planPhases(
  results: readonly (MatchResult & { roundLabel: string | null; stageKind?: string | null })[],
  groupsOfTeam: ReadonlyMap<string, ReadonlySet<string>>,
  /** Grupos das nossas tabelas calculadas: com o mesmo grupo em dois nomes, o nosso fica. */
  ours: ReadonlySet<string> = new Set(),
): PhasePlan {
  const byPhase = new Map<string, MatchResult[]>();
  const add = (phase: string, r: MatchResult) => byPhase.set(phase, [...(byPhase.get(phase) ?? []), r]);
  const unnumbered: (MatchResult & { roundLabel: string | null; stageKind?: string | null })[] = [];
  for (const r of results) {
    const phase = phaseOfRound(r.roundLabel);
    if (phase === null) unnumbered.push(r);
    else add(phase, r);
  }
  if (byPhase.size < 2) return { kind: 'single' };
  // rodada sem número: com o nome de uma fase numerada, é dela; de estágio de grupos, é a própria fase;
  // de estágio `regular` sem fase com esse nome, é mata-mata rotulado como rodada e fica de fora
  const numbered = new Map([...byPhase.keys()].map((p) => [norm(p), p]));
  for (const r of unnumbered) {
    const label = r.roundLabel?.trim();
    if (!label) continue;
    const same = numbered.get(norm(label));
    if (same) add(same, r);
    else if (r.stageKind === 'group' || r.stageKind === 'league_phase') add(label, r);
  }

  const firstAt = (ms: MatchResult[]) =>
    ms.reduce((min, m) => (m.playedAt && m.playedAt < min ? m.playedAt : min), '~');
  const phases = [...byPhase.keys()].sort((a, b) =>
    firstAt(byPhase.get(a)!).localeCompare(firstAt(byPhase.get(b)!)),
  );
  const teamsOf = new Map(phases.map((p) => [p, teamsIn(byPhase.get(p)!)]));
  const allTeams = new Set(phases.flatMap((p) => [...teamsOf.get(p)!]));

  // grupos do fornecedor → fase (ou a tabela anual)
  const members = new Map<string, Set<string>>();
  for (const [team, groups] of groupsOfTeam)
    for (const g of groups) {
      if (g === '') continue;
      const set = members.get(g) ?? new Set<string>();
      set.add(team);
      members.set(g, set);
    }
  let annualName: string | null = null;
  // times de grupo do fornecedor que não fechou em nenhuma fase
  const stranded: string[] = [];
  const groupsOfPhase = new Map<string, string[]>(phases.map((p) => [p, []]));
  for (const [group, teams] of members) {
    if (ANNUAL_NAME.test(group)) {
      annualName ??= group;
      continue;
    }
    const byName = phases
      .filter((p) => ` ${norm(group)} `.includes(` ${norm(p)} `))
      .sort((a, b) => b.length - a.length)[0];
    const phase =
      byName ??
      phases
        .map((p) => {
          const involving = byPhase.get(p)!.filter((m) => teams.has(m.homeId) || teams.has(m.awayId));
          const inside = involving.filter((m) => teams.has(m.homeId) && teams.has(m.awayId)).length;
          return { p, share: involving.length ? inside / involving.length : 0, inside };
        })
        .filter((x) => x.share >= CLOSED_GROUP_SHARE)
        .sort((a, b) => b.share - a.share || b.inside - a.inside)[0]?.p;
    if (phase) groupsOfPhase.get(phase)!.push(group);
    else stranded.push(...teams);
  }

  // o mesmo grupo com dois nomes na mesma fase (o fornecedor chama de "Segunda División" a nossa "first_phase", e
  // de "National Division 1" o grupo ACFF, #1930): exatamente os mesmos times da fase. Fica um nome só: o nosso,
  // depois o que tem o nome da fase. O outro continua no core como reserva; só não define grupo
  const aliases = new Map<string, string>();
  for (const [phase, groups] of groupsOfPhase) {
    const inPhase = (g: string) =>
      [...members.get(g)!]
        .filter((t) => teamsOf.get(phase)!.has(t))
        .sort()
        .join('\u0000');
    const rank = (g: string) =>
      [ours.has(g) ? 0 : 1, ` ${norm(g)} `.includes(` ${norm(phase)} `) ? 0 : 1, g] as const;
    const kept = new Map<string, string>();
    for (const g of [...groups].sort((a, b) => {
      const [x, y] = [rank(a), rank(b)];
      return x[0] - y[0] || x[1] - y[1] || x[2].localeCompare(y[2]);
    })) {
      const key = inPhase(g);
      if (key && !kept.has(key)) kept.set(key, g);
    }
    const keep = new Set(kept.values());
    for (const g of groups) {
      const winner = kept.get(inPhase(g));
      if (winner !== undefined && winner !== g) aliases.set(g, winner);
    }
    groupsOfPhase.set(
      phase,
      groups.filter((g) => keep.has(g) || !inPhase(g)),
    );
  }

  const sets: TableSet[] = [];
  let unnamed = 0;
  for (const [i, phase] of phases.entries()) {
    const matches = byPhase.get(phase)!;
    const groups = groupsOfPhase.get(phase)!;
    if (!groups.length) {
      const label = i === 0 && GENERIC_FIRST_PHASE.test(phase) ? FIRST_PHASE_GROUP : phase;
      sets.push({ matches: matches.map((m) => ({ ...m, group: label })) });
      continue;
    }
    const groupOf = new Map<string, string>();
    for (const g of groups)
      for (const team of members.get(g)!) {
        if (!teamsOf.get(phase)!.has(team)) continue;
        const prev = groupOf.get(team);
        if (prev !== undefined)
          return {
            kind: 'error',
            detail: `time em mais de um grupo da fase ${phase} (${[prev, g].sort().join(', ')})`,
          };
        groupOf.set(team, g);
      }
    // times sem grupo do fornecedor: grupos deduzidos pelos jogos entre eles
    // fase com time de grupo do fornecedor que não fechou: os grupos dela não são confiáveis para deduzir
    const doubtful = stranded.some((t) => teamsOf.get(phase)!.has(t));
    const loose = doubtful ? [] : [...teamsOf.get(phase)!].filter((t) => !groupOf.has(t));
    for (const component of components(joinNamedGroups(loose, groupOf, matches), matches)) {
      const name = `${UNNAMED_GROUP_PREFIX}${++unnamed}`;
      for (const t of component) groupOf.set(t, name);
    }
    sets.push(groupedSet(matches, groupOf));
  }

  const full = phases.filter((p) => teamsOf.get(p)!.size >= FULL_PHASE_SHARE * allTeams.size);
  if (full.length >= 2) {
    const name = annualName ?? ANNUAL_GROUP;
    sets.push({ matches: full.flatMap((p) => byPhase.get(p)!.map((m) => ({ ...m, group: name }))) });
  }
  return {
    kind: 'multi',
    sets: sets.filter((s) => s.matches.length > 0),
    ...(aliases.size ? { aliases } : {}),
  };
}

/**
 * Jogos de uma fase dividida em grupos: entram os jogos entre times com grupo, inclusive entre grupos
 * diferentes (interzonal), que o `crossGroupTables` conta na tabela de cada time. Jogo com time sem grupo fica
 * de fora.
 */
export function groupedSet(matches: readonly MatchResult[], groupOf: ReadonlyMap<string, string>): TableSet {
  const out = matches.filter((m) => groupOf.has(m.homeId) && groupOf.has(m.awayId));
  return { matches: out, groupOf: new Map(groupOf) };
}

function teamsIn(matches: readonly MatchResult[]): Set<string> {
  const out = new Set<string>();
  for (const m of matches) out.add(m.homeId).add(m.awayId);
  return out;
}

/** Time sem grupo entra no grupo com nome que tem pelo menos esta fração dos seus jogos contra times com grupo. */
const JOIN_GROUP_SHARE = 2 / 3;

/**
 * Times sem grupo do fornecedor que jogam contra times de um grupo com nome (o fornecedor mandou o grupo
 * sem eles, ex.: promovido que entrou depois da tabela): entram nesse grupo quando ele concentra a maioria
 * (2/3) dos jogos deles contra times com grupo; repete até estabilizar, porque um time recém-colocado pode
 * puxar outro. Sem isso, cada um virava um grupo deduzido sozinho (`unnamed:N`) com um ou dois jogos.
 * Altera `groupOf` e devolve os times que continuam sem grupo.
 */
export function joinNamedGroups(
  loose: readonly string[],
  groupOf: Map<string, string>,
  matches: readonly MatchResult[],
): string[] {
  let pending = [...loose];
  for (;;) {
    const placed: [string, string][] = [];
    for (const team of pending) {
      const count = new Map<string, number>();
      let total = 0;
      for (const m of matches) {
        const other = m.homeId === team ? m.awayId : m.awayId === team ? m.homeId : null;
        const g = other === null ? undefined : groupOf.get(other);
        if (g === undefined || g === '' || g.startsWith(UNNAMED_GROUP_PREFIX)) continue;
        count.set(g, (count.get(g) ?? 0) + 1);
        total += 1;
      }
      const best = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
      if (best && best[1] >= JOIN_GROUP_SHARE * total) placed.push([team, best[0]]);
    }
    if (!placed.length) return pending;
    for (const [team, g] of placed) groupOf.set(team, g);
    const done = new Set(placed.map(([t]) => t));
    pending = pending.filter((t) => !done.has(t));
  }
}

/** Componentes conexos do grafo de jogos entre `teams`, em ordem estável (pelo menor id). */
export function components(teams: readonly string[], matches: readonly MatchResult[]): string[][] {
  const pool = new Set(teams);
  const adj = new Map<string, Set<string>>(teams.map((t) => [t, new Set<string>()]));
  for (const m of matches)
    if (pool.has(m.homeId) && pool.has(m.awayId)) {
      adj.get(m.homeId)!.add(m.awayId);
      adj.get(m.awayId)!.add(m.homeId);
    }
  const seen = new Set<string>();
  const out: string[][] = [];
  for (const start of [...teams].sort()) {
    if (seen.has(start)) continue;
    const comp: string[] = [];
    const stack = [start];
    seen.add(start);
    while (stack.length) {
      const t = stack.pop()!;
      comp.push(t);
      for (const n of adj.get(t)!) {
        if (seen.has(n)) continue;
        seen.add(n);
        stack.push(n);
      }
    }
    out.push(comp);
  }
  return out;
}

/**
 * Tabela auxiliar do fornecedor que nunca é fase nem grupo: o ranking dos melhores segundos/terceiros (Copa
 * do Mundo sub-17, eliminatórias do Euro sub-21) e os turnos ("Period 1"…"Period 4" da Eerste Divisie), que
 * repetem os times da liga. Não define grupo no recálculo (#1930); a linha fica no core como veio.
 */
export const AUXILIARY_TABLE_NAME = /\branking of\b.*\bplaced\b|^(.*:\s*)?period \d+$/i;

/** Primeira fase sem nome próprio, do fornecedor ou o reservado do recálculo. */
const GENERIC_FIRST = /^(regular season|1st phase|first (phase|stage)|fase regular)$/;
/** "Damallsvenskan Women" é a mesma tabela que "Damallsvenskan". */
const GENDER_SUFFIX = / (women|woman|femenino|feminino|feminine|fem)$/;

/** "Primera Division: Apertura" → { head: "primera division", tail: "apertura" }; sem prefixo, null. */
function prefixed(group: string): { head: string; tail: string } | null {
  const m = /^([^:]+):\s*(\S.*)$/.exec(group);
  return m ? { head: norm(m[1]!), tail: norm(m[2]!) } : null;
}

/**
 * O mesmo grupo com dois nomes: o fornecedor passou a prefixar o nome da liga ("Apertura" → "Primera
 * Division: Apertura", "Regular season" → "Liga Pro: Regular season") ou o sufixo do naipe, e o nome velho
 * ficou no core ao lado do novo. Só compara um nome com prefixo e um sem (dois prefixados com o mesmo final,
 * como "Apertura: Group A" e "Clausura: Group A", são grupos diferentes).
 */
export function sameGroupRenamed(a: string, b: string): boolean {
  if (a === b) return false;
  const first = (g: string) => g === FIRST_PHASE_GROUP || GENERIC_FIRST.test(norm(g));
  const pa = prefixed(a);
  const pb = prefixed(b);
  if (pa && pb) return false;
  if (!pa && !pb) {
    const x = norm(a).replace(GENDER_SUFFIX, '');
    const y = norm(b).replace(GENDER_SUFFIX, '');
    return x === y || (first(a) && first(b));
  }
  const p = (pa ?? pb)!;
  const plain = pa ? b : a;
  const name = norm(plain);
  if (GENERIC_FIRST.test(p.tail)) return first(plain) || name === p.head;
  return name === p.tail || name.endsWith(` ${p.tail}`);
}

/**
 * Grupos com outro nome mais novo na mesma temporada (`sameGroupRenamed`) e os mesmos times: sai o de linhas mais
 * antigas, e só quando todos os times dele estão no outro (o nome sozinho não basta: "Group A" da 1ª fase e
 * "2nd Phase: Group A" são grupos diferentes, revisão do #1930). Empate na data: fica o sem prefixo (o reservado
 * do recálculo, `first_phase`, ou o nome que a API já mostrava).
 */
export function renamedGroups(
  rows: readonly { group: string; participantId: string; updatedAt: Date; played?: number | null }[],
): string[] {
  const freshness = new Map<string, number>();
  const teams = new Map<string, Map<string, number>>();
  for (const r of rows) {
    if (r.group === '' || r.group.startsWith(UNNAMED_GROUP_PREFIX)) continue;
    freshness.set(r.group, Math.max(freshness.get(r.group) ?? 0, r.updatedAt.getTime()));
    teams.set(r.group, (teams.get(r.group) ?? new Map()).set(r.participantId, r.played ?? 0));
  }
  const groups = [...freshness.keys()].sort();
  const pairs = groups.flatMap((a) =>
    groups.filter((b) => a < b && sameGroupRenamed(a, b)).map((b) => [a, b]),
  );
  // nome que casa com mais de um outro ("Group A" com "Apertura: Group A" e "Clausura: Group A") é ambíguo: não se
  // sabe de qual fase ele é, e apagar todos os pares perderia a separação das fases. Nada sai desses pares
  const matches = new Map<string, number>();
  for (const [a, b] of pairs) for (const g of [a!, b!]) matches.set(g, (matches.get(g) ?? 0) + 1);
  const out = new Set<string>();
  for (const [a, b] of pairs) {
    if (matches.get(a!)! > 1 || matches.get(b!)! > 1) continue;
    const fa = freshness.get(a!)!;
    const fb = freshness.get(b!)!;
    const older = fa !== fb ? (fa < fb ? a! : b!) : prefixed(a!) ? a! : b!;
    const newer = older === a ? b! : a!;
    const kept = teams.get(newer)!;
    // só sai se o nome novo tem todos os times e, para cada um, pelo menos os mesmos jogos: a linha calculada é
    // regravada (e fica "mais nova") a cada recálculo, e o fornecedor com mais jogos tem de continuar para a trava
    // do #880 (providerAheadGroups) segurar a nossa tabela incompleta
    if ([...teams.get(older)!].every(([t, played]) => kept.has(t) && kept.get(t)! >= played)) out.add(older);
  }
  return [...out].sort();
}

/**
 * Recorte de uma tabela nossa (#1930, Pernambucano 2027): "Pernambucano: First stage - Top 4" do fornecedor,
 * com 4 dos 24 times de "Pernambucano: First stage", sem rodada própria (a semifinal e a final são mata-mata). O
 * nome começa pelo de um grupo nosso calculado seguido de separador, e os times são parte dos dele. Fica no core
 * como reserva e não define grupo; sem isso, os quatro ficavam em dois grupos e o recálculo parava.
 * `teamsOfGroup`: grupos que não são nossos → times; `ours`: grupos nossos → times. Só com todos os jogos em
 * rodadas numeradas (um recorte não tem jogos próprios).
 */
export function subTablesOfOurs(
  teamsOfGroup: ReadonlyMap<string, readonly string[]>,
  ours: ReadonlyMap<string, ReadonlySet<string>>,
  /** Rótulos das rodadas dos jogos da temporada: rodada sem número pode ser a fase do recorte, com jogos próprios. */
  roundLabels: readonly (string | null | undefined)[],
): Set<string> {
  const out = new Set<string>();
  // um jogo fora das rodadas numeradas ("Championship", estágio de grupos) pode ser do recorte: aí ele é uma fase de
  // verdade, e o recálculo continua parando em vez de somar esses jogos na tabela de cima (revisão do #2770)
  if (roundLabels.some((l) => phaseOfRound(l) === null)) return out;
  for (const [group, teams] of teamsOfGroup)
    for (const [mine, members] of ours) {
      const rest = group.slice(mine.length);
      if (
        group.startsWith(mine) &&
        /^\s*[-:–·|/]\s*\S/.test(rest) &&
        teams.length < members.size &&
        teams.every((t) => members.has(t))
      ) {
        out.add(group);
        break;
      }
    }
  return out;
}
