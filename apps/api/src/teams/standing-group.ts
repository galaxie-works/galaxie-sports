import {
  type CompetitionRules,
  currentPhaseKey,
  defaultGroupLabel,
  divisionGroupLabel,
  standingsDivisionTableOf,
  standingsGroupLabel,
  standingsGroupPriority,
  standingsTableOf,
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
