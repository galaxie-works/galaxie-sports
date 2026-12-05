import {
  type CompetitionRules,
  currentPhaseKey,
  defaultGroupLabel,
  divisionGroupLabel,
  isCurrentPhase,
  standingsDivisionTableOf,
  standingsGroupLabel,
  standingsGroupPriority,
  standingsTableOf,
  type StandingsTableRule,
} from '@galaxie/rules';

type Tables = Pick<CompetitionRules, 'tables'>;

/**
 * Sem regulamento, as tabelas que somam outras ficam por último: a geral ("Overall"), a anual (grupo `annual`
 * do recálculo, "Tabla Anual" do fornecedor) e os promedios, que sempre têm mais jogos que a fase.
 */
const SUMMARY_GROUP = /overall|^annual$|\banual\b|promedio/i;

/**
 * Linha do time que representa a campanha quando ele está em vários grupos da mesma temporada (#1787): liga e
 * divisão na MLB, conferência e divisão na NBA e na NHL, Apertura/Clausura e tabela anual no futebol. Com
 * regulamento, a tabela da fase em andamento; sem, um grupo que não some outros (geral, anual, promedios).
 * Desempate por mais jogos e, por fim, pelo nome do grupo, para a escolha não depender da ordem do banco.
 */
export function pickStandingGroup<R extends { group: string; played: number }>(
  rows: readonly R[],
  rules: Tables | null,
): R | null {
  if (!rows.length) return null;
  const tables = rules?.tables.length ? rules : null;
  const phase = tables ? currentPhaseKey(tables, rows) : null;
  const rank = (r: R) =>
    tables ? standingsGroupPriority(tables, r.group, phase) : SUMMARY_GROUP.test(r.group) ? 1 : 0;
  return [...rows].sort(
    (a, b) => rank(a) - rank(b) || b.played - a.played || a.group.localeCompare(b.group),
  )[0]!;
}

/**
 * Nome exibido do grupo: o da tabela do regulamento, o da divisão ("Liga Americana · Leste") ou o nome do
 * fornecedor traduzido.
 */
export function standingGroupLabel(group: string, rules: Tables | null, locale: string): string | null {
  const tables = rules?.tables.length ? rules : null;
  const table = tables ? standingsTableOf(tables, group) : null;
  if (table) return standingsGroupLabel(table, group, locale);
  const division = tables ? standingsDivisionTableOf(tables, group) : null;
  return (division && divisionGroupLabel(division, group, locale)) ?? defaultGroupLabel(group, locale);
}

/**
 * Pontos bônus de cada linha (rúgbi, #786): o que sobra dos pontos depois do resultado, pelos pontos do
 * regulamento. Null quando a linha não fecha (bônus negativo); sem bônus no regulamento, não há leitor.
 */
export function bonusPointsReader(
  rules: Pick<CompetitionRules, 'standings'> | null,
): ((st: { points: number; won: number; drawn: number; lost: number }) => number | null) | null {
  const p = rules?.standings.points;
  if (!p?.bonus) return null;
  return (st) => {
    const bonus = st.points - (st.won * p.win + st.drawn * p.draw + st.lost * p.loss);
    return bonus >= 0 ? bonus : null;
  };
}

/**
 * Papel do grupo na temporada: a tabela do regulamento (`table`, `table_key`) e se é a da fase em andamento
 * (`current`). Uma divisão (MLB, NHL) não é tabela própria: leva `division_of` com a chave da liga ou conferência
 * a que pertence e o `current` dela (#1891). Sem regulamento, tudo nulo.
 */
export function standingGroupMeta(
  group: string,
  rules: Tables | null,
  currentPhase: string | null,
): {
  table: StandingsTableRule['kind'] | null;
  table_key: string | null;
  current: boolean | null;
  division_of?: string;
} {
  const tables = rules?.tables.length ? rules : null;
  if (!tables) return { table: null, table_key: null, current: null };
  const t = standingsTableOf(tables, group);
  const division = t ? null : standingsDivisionTableOf(tables, group);
  const owner = t ?? division;
  return {
    table: t?.kind ?? null,
    table_key: t?.key ?? null,
    current: !!owner && isCurrentPhase(tables, owner, currentPhase),
    ...(division ? { division_of: division.key } : {}),
  };
}
