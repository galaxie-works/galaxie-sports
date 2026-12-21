import type { TeamStatistic, TeamStatisticCode } from '@galaxie/contracts';
import { normalizeTeamStatistics } from '@galaxie/providers';
import { pickText, type Tri } from '../i18n.js';

/** Rótulo de cada estatística de time (docs/05 §3.2): pt-BR, espanhol neutro e inglês (fallback). */
export const TEAM_STATISTIC_LABELS: Record<TeamStatisticCode, Tri> = {
  possession_pct: { 'pt-BR': 'Posse de bola', es: 'Posesión', en: 'Possession' },
  shots_total: { 'pt-BR': 'Chutes', es: 'Remates', en: 'Shots' },
  shots_on_goal: { 'pt-BR': 'Chutes no gol', es: 'Remates al arco', en: 'Shots on target' },
  shots_off_goal: { 'pt-BR': 'Chutes para fora', es: 'Remates afuera', en: 'Shots off target' },
  shots_blocked: { 'pt-BR': 'Chutes bloqueados', es: 'Remates bloqueados', en: 'Blocked shots' },
  shots_inside_box: {
    'pt-BR': 'Chutes dentro da área',
    es: 'Remates dentro del área',
    en: 'Shots inside the box',
  },
  shots_outside_box: {
    'pt-BR': 'Chutes de fora da área',
    es: 'Remates desde fuera del área',
    en: 'Shots outside the box',
  },
  xg: { 'pt-BR': 'Gols esperados (xG)', es: 'Goles esperados (xG)', en: 'Expected goals (xG)' },
  goals_prevented: { 'pt-BR': 'Gols evitados', es: 'Goles evitados', en: 'Goals prevented' },
  passes_total: { 'pt-BR': 'Passes', es: 'Pases', en: 'Passes' },
  passes_accurate: { 'pt-BR': 'Passes certos', es: 'Pases precisos', en: 'Accurate passes' },
  pass_accuracy_pct: { 'pt-BR': 'Precisão de passe', es: 'Precisión de pases', en: 'Pass accuracy' },
  corners: { 'pt-BR': 'Escanteios', es: 'Córners', en: 'Corners' },
  free_kicks: { 'pt-BR': 'Tiros livres', es: 'Tiros libres', en: 'Free kicks' },
  fouls: { 'pt-BR': 'Faltas', es: 'Faltas', en: 'Fouls' },
  offsides: { 'pt-BR': 'Impedimentos', es: 'Fueras de juego', en: 'Offsides' },
  yellow_cards: { 'pt-BR': 'Cartões amarelos', es: 'Tarjetas amarillas', en: 'Yellow cards' },
  red_cards: { 'pt-BR': 'Cartões vermelhos', es: 'Tarjetas rojas', en: 'Red cards' },
  saves: { 'pt-BR': 'Defesas', es: 'Atajadas', en: 'Saves' },
  points: { 'pt-BR': 'Pontos', es: 'Puntos', en: 'Points' },
  field_goals_made: {
    'pt-BR': 'Arremessos convertidos',
    es: 'Tiros de campo anotados',
    en: 'Field goals made',
  },
  field_goals_attempted: {
    'pt-BR': 'Arremessos tentados',
    es: 'Tiros de campo intentados',
    en: 'Field goals attempted',
  },
  field_goal_pct: {
    'pt-BR': 'Aproveitamento nos arremessos',
    es: 'Porcentaje de tiros de campo',
    en: 'Field goal %',
  },
  three_pointers_made: {
    'pt-BR': 'Bolas de 3 convertidas',
    es: 'Triples anotados',
    en: 'Three-pointers made',
  },
  three_pointers_attempted: {
    'pt-BR': 'Bolas de 3 tentadas',
    es: 'Triples intentados',
    en: 'Three-pointers attempted',
  },
  three_point_pct: {
    'pt-BR': 'Aproveitamento nas bolas de 3',
    es: 'Porcentaje de triples',
    en: 'Three-point %',
  },
  free_throws_made: {
    'pt-BR': 'Lances livres convertidos',
    es: 'Tiros libres anotados',
    en: 'Free throws made',
  },
  free_throws_attempted: {
    'pt-BR': 'Lances livres tentados',
    es: 'Tiros libres intentados',
    en: 'Free throws attempted',
  },
  free_throw_pct: {
    'pt-BR': 'Aproveitamento nos lances livres',
    es: 'Porcentaje de tiros libres',
    en: 'Free throw %',
  },
  rebounds_offensive: { 'pt-BR': 'Rebotes ofensivos', es: 'Rebotes ofensivos', en: 'Offensive rebounds' },
  rebounds_defensive: { 'pt-BR': 'Rebotes defensivos', es: 'Rebotes defensivos', en: 'Defensive rebounds' },
  rebounds_total: { 'pt-BR': 'Rebotes', es: 'Rebotes', en: 'Rebounds' },
  assists: { 'pt-BR': 'Assistências', es: 'Asistencias', en: 'Assists' },
  steals: { 'pt-BR': 'Roubos de bola', es: 'Robos', en: 'Steals' },
  blocks: { 'pt-BR': 'Tocos', es: 'Tapones', en: 'Blocks' },
  turnovers: { 'pt-BR': 'Erros (turnovers)', es: 'Pérdidas', en: 'Turnovers' },
};

/** Estatísticas de um time: `type`/`value` crus + código estável, rótulo no locale, número e origem. */
export function teamStatistics(
  raw: readonly { type?: string | null; value?: unknown }[] | null | undefined,
  locale: string,
): TeamStatistic[] {
  return normalizeTeamStatistics(raw).map((s) => ({
    type: s.type,
    value: s.value,
    code: s.code,
    label: s.code ? pickText(TEAM_STATISTIC_LABELS[s.code], locale, s.type)! : s.type,
    numeric: s.numeric,
    source: s.source,
  }));
}
