/**
 * Regulamentos por competição (config/rules/<slug>.yaml), já normalizados para camelCase.
 * Ver docs/rules/README.md para o formato do YAML.
 */

/** Critérios de desempate, aplicados depois dos pontos, na ordem do regulamento. */
export const TIE_BREAKER_IDS = [
  'wins',
  'goal_difference',
  'goals_for',
  'fewest_goals_against',
  'away_goals_for',
  'away_wins',
  'h2h_points',
  'h2h_goal_difference',
  'h2h_goals_for',
  'h2h_away_goals',
  'fewest_red_cards',
  'fewest_yellow_cards',
  'fair_play',
  'opponents_points',
  'opponents_goal_difference',
  'opponents_goals_for',
  'drawing_of_lots',
] as const;
export type TieBreakerId = (typeof TIE_BREAKER_IDS)[number];

export interface TieBreaker {
  criterion: TieBreakerId;
  /** Só aplica quando o empate envolve no máximo N times (ex.: confronto direto da CBF, só entre dois). */
  maxTeams?: number;
  /** Confronto direto só vale se todos os jogos entre os empatados já foram disputados (LaLiga). */
  requireComplete?: boolean;
}

export interface PointsRule {
  win: number;
  draw: number;
  loss: number;
  /**
   * Empate decidido nos pênaltis (Leagues Cup: 2 para quem vence, 1 para quem perde) no lugar de `draw`.
   * Ausente: o empate vale `draw` mesmo com disputa de pênaltis.
   */
  shootout?: { win: number; loss: number } | undefined;
  /**
   * `false` nos esportes sem empate (basquete, vôlei, beisebol): o motor não projeta empate. Ausente: há empate.
   */
  draws?: boolean | undefined;
  /**
   * Vitória e derrota fora do tempo normal, que valem outros pontos (#1490): prorrogação ou pênaltis do hóquei
   * (NHL: 2 e 1) e o 3 a 2 do vôlei (2 e 1). O motor conta a vitória com o mínimo e a derrota com o máximo.
   */
  overtime?: { win: number; loss: number } | undefined;
  /**
   * Bônus máximo por jogo além do resultado (#1490), como o do rúgbi (ponto por tries e derrota por pouco). Os
   * pontos de um jogo deixam de sair só do placar: o motor usa o teto para saber até onde cada time chega.
   */
  bonus?: { win: number; draw: number; loss: number } | undefined;
}

export interface StandingsRules {
  points: PointsRule;
  tieBreakers: TieBreaker[];
  /** Reaplica os critérios de confronto direto ao subconjunto que continua empatado (padrão UEFA). */
  h2hReapply: boolean;
  /** Pontos disciplinares por cartão para o critério `fair_play` (menor é melhor). */
  fairPlay: { yellow: number; red: number };
  /**
   * Como a tabela do fornecedor ordena: pela soma de pontos (padrão) ou pelo aproveitamento (NBA, com times
   * em números diferentes de jogos). Com aproveitamento, a tabela de antes de um jogo não sai da soma.
   */
  order: StandingsOrder;
  /**
   * Os pontos da tabela saem da campanha (vitórias, empates e derrotas × `points`), não da coluna de pontos do
   * fornecedor. NFL: o fornecedor guarda vitórias e ignora o empate, que vale meia vitória; com `points` 2/1/0 a
   * soma fica exata (#1490).
   */
  pointsFromRecord?: boolean;
}

export const STANDINGS_ORDERS = ['points', 'win_percentage'] as const;
export type StandingsOrder = (typeof STANDINGS_ORDERS)[number];

export const ZONE_KINDS = [
  'qualification',
  'promotion',
  'playoff',
  'relegation_playoff',
  'relegation',
  'elimination',
] as const;
export type ZoneKind = (typeof ZONE_KINDS)[number];

/** Faixa de posições com consequência (vaga continental, rebaixamento, eliminação...). */
export interface Zone {
  id: string;
  kind: ZoneKind;
  from: number;
  to: number;
  /**
   * Vaga por divisão + wildcard (NHL, MLB): os `spots` primeiros de cada divisão da tabela e os `wildcards`
   * melhores dos demais. A faixa `from`–`to` é a da tabela toda (divisões × spots + wildcards); a divisão de
   * cada time vem dos grupos de `divisions` da tabela.
   */
  division?: ZoneDivision;
}

export interface ZoneDivision {
  spots: number;
  wildcards: number;
}

export interface LeagueRules {
  /** Número de times por tabela (por grupo, quando houver grupos). */
  teams: number | null;
  /** Jogos de cada time na fase (38 no Brasileirão, 8 na fase de liga da Champions, 6 num grupo da Libertadores). */
  matchesPerTeam: number | null;
  /** Quantas vezes cada par se enfrenta (turno e returno = 2). Usado por `requireComplete`. */
  meetingsPerPair: number;
  /** A tabela define um campeão (falso em fases de grupos e na fase de liga da Champions). */
  title: boolean;
  zones: Zone[];
}

export interface KnockoutStageRules {
  legs: 1 | 2;
  /** Gol fora como critério de desempate do agregado (edições históricas). */
  awayGoals: boolean;
  /** Gol fora também vale na prorrogação (UEFA até 2020/21). */
  awayGoalsInExtraTime: boolean;
  extraTime: boolean;
  penalties: boolean;
  /** Em jogo único, o empate classifica este lado (ex.: 1ª fase da Copa do Brasil: visitante). */
  drawAdvantage: 'home' | 'away' | null;
  neutralVenue: boolean;
  /** O vencedor do confronto é o campeão (final). */
  decidesTitle: boolean;
  /**
   * Empate no confronto (no agregado, ou no jogo único) sem prorrogação nem pênaltis: `better_seed` classifica
   * o de melhor campanha na fase de classificação (Liguilla da Liga MX). A tabela de referência vem de
   * `knockout.seeding`.
   */
  levelAdvantage: 'better_seed' | null;
}

/** Tabela (de `tables:`) que define a melhor campanha nas rodadas de mata-mata que casam com `rounds`. */
export interface KnockoutSeeding {
  rounds: RegExp;
  table: string;
}

export interface KnockoutRules {
  default: KnockoutStageRules;
  /** Exceções por fase: chave = `core.stage.kind` (final, semi_final, first_round...). */
  stages: Record<string, KnockoutStageRules>;
  /** De onde sai a melhor campanha para `level_advantage: better_seed` (vazio sem essa regra). */
  seeding: KnockoutSeeding[];
}

export type CompetitionFormat = 'league' | 'cup' | 'league_phase' | 'groups_and_knockout';

/**
 * Papel de uma tabela da temporada:
 * - `phase`: tabela principal de uma fase (Apertura, Clausura, fase de grupos, pontos corridos);
 * - `annual`: tabela anual/acumulada (soma das fases da temporada);
 * - `relegation_average`: *promedios* (média de pontos de várias temporadas, decide o rebaixamento);
 * - `other`: tabela auxiliar sem cálculo próprio (guardada e exposta como vem do fornecedor).
 */
export const STANDINGS_TABLE_KINDS = ['phase', 'annual', 'relegation_average', 'other'] as const;
export type StandingsTableKind = (typeof STANDINGS_TABLE_KINDS)[number];

/** Nome localizado de uma tabela ou fase (`pt-BR` obrigatório; os demais caem nele). */
export interface TableName {
  'pt-BR': string;
  es?: string;
  en?: string;
}

/**
 * Uma tabela da temporada no regulamento (`tables:` do YAML): quais grupos de `core.standing` são dela, quais
 * rodadas contam no recálculo e o nome exibido. A ordem das fases no YAML é a ordem cronológica.
 */
export interface StandingsTableRule {
  key: string;
  kind: StandingsTableKind;
  name: TableName;
  /** Grupos de `core.standing` (nome do fornecedor, ex.: "Apertura - Group A") que pertencem à tabela. */
  groups: RegExp;
  /** Grupos que casam com `groups` mas não são desta tabela. */
  exclude: RegExp | null;
  /** Rodadas (`core.stage.provider_label`, ex.: "Apertura - 7") que contam no recálculo; null: não recalcula. */
  rounds: RegExp | null;
  /** Como chamar o subgrupo no nome exibido ("Apertura · Zona A"); padrão: Grupo / Grupo / Group. */
  subgroupLabel: TableName | null;
  /** Grupo gravado pelo recálculo quando o fornecedor ainda não mandou a tabela (tabela única da fase). */
  groupName: string | null;
  /**
   * Jogo entre times de grupos diferentes da fase conta na tabela de cada um (fecha interzonal da Argentina);
   * falso: só jogos dentro do grupo entram.
   */
  crossGroupMatches: boolean;
  /**
   * Grupos de `core.standing` que são as divisões desta tabela (NHL: "Atlantic Division"): os times de cada um
   * têm de estar todos nela. Usados pelas zonas com `division`.
   */
  divisions: RegExp | null;
  /**
   * A tabela é a soma de todos os grupos que casam com `groups` (NFL: o fornecedor só manda as divisões, e a
   * conferência é a união delas). A ordem sai dos pontos, e o empate em pontos fica sem desempate.
   */
  mergeGroups?: boolean;
  /**
   * Times da tabela pelo país do clube (`core.participant.country_code`), sem depender dos grupos do
   * fornecedor: Leagues Cup, uma tabela da MLS (US, CA) e outra da Liga MX (MX), com jogos só entre as duas
   * ligas. Grava no grupo `group_name`; cada time soma os seus jogos, todos contra a outra tabela.
   */
  countries: string[] | null;
  /** O recálculo grava esta tabela (falso: só a do fornecedor é guardada e exposta, ex.: promedios). */
  computed: boolean;
  /** Matemática própria da tabela (times, jogos, zonas); ausente: a de `league`. */
  league: LeagueRules | null;
}

export interface CompetitionRules {
  slug: string;
  name: string;
  format: CompetitionFormat;
  /** Temporada para a qual as exceções (`overrides`) foram resolvidas, se informada. */
  season: number | null;
  standings: StandingsRules;
  league: LeagueRules | null;
  knockout: KnockoutRules | null;
  /** Tabelas da temporada por fase e auxiliares (vazio: um conjunto de grupos sem papel definido). */
  tables: StandingsTableRule[];
  /**
   * Grupos que o recálculo grava pelo nome do time, quando o fornecedor não manda os grupos (MLB: as ligas e as
   * divisões, #1762). Cada time do grupo é uma expressão que casa com exatamente um time da temporada.
   */
  teamGroups?: TeamGroup[];
  sources: string[];
}

/** Um grupo do recálculo pelo nome dos times (`team_groups` do YAML). */
export interface TeamGroup {
  group: string;
  teams: RegExp[];
}
