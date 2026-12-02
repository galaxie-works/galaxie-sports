import type { MmaMethod } from '@galaxie/providers';
import {
  FactSheetBuilder,
  guardrailSystemRules,
  inLanguage,
  languageOf,
  type AgentLocale,
  type FactSheet,
} from '../guardrails/index.js';

/**
 * Cenário e resumo de IA fora do futebol, parte 4 (#1492, épico #731): Fórmula 1 e MMA. Corrida e luta não têm
 * tabela por jogo: na F1 o que está em jogo vem do campeonato de pilotos e construtores (líder, distância, se o título
 * pode sair no fim de semana); no MMA, da luta em si (card, categoria, luta principal) e do cartel de cada lutador.
 * Este módulo monta os fatos (nada de IA), o `FactSheet` do validador, o texto determinístico e o prompt; a leitura do
 * banco e a gravação ficam em `individual-run.ts`.
 *
 * Ranking de MMA: a api-sports não tem endpoint de ranking por categoria (só o cartel em `fighters/records`), então o
 * texto não fala de posição no ranking.
 */

/** Versão do prompt/fatos: mudar invalida o cache (força regenerar). */
export const INDIVIDUAL_PROMPT_VERSION = 'individual@v1';

/** Esportes com gerador aqui. */
export const INDIVIDUAL_SPORTS = ['formula-1', 'mma'] as const;
export type IndividualSport = (typeof INDIVIDUAL_SPORTS)[number];
export const isIndividualSport = (sport: string): sport is IndividualSport =>
  (INDIVIDUAL_SPORTS as readonly string[]).includes(sport);

/** Pontos máximos de um piloto numa corrida e numa sprint (regulamento desde 2025, sem o ponto da volta mais rápida). */
export const F1_MAX_RACE_POINTS = 25;
export const F1_MAX_SPRINT_POINTS = 8;

// ─── F1 ─────────────────────────────────────────────────────────────────────────────────────────

export interface F1StandingRow {
  name: string;
  points: number;
  rank: number;
}

export interface F1Input {
  grandPrix: string;
  circuit: string | null;
  /** Corridas (sessão Race) da temporada no calendário, e a posição desta entre elas (1 = primeira). */
  round: number | null;
  totalRounds: number | null;
  /** Corridas e sprints que ainda faltam depois deste fim de semana. */
  racesAfter: number;
  sprintsAfter: number;
  /** Sprint deste fim de semana ainda por correr (antes da corrida). */
  sprintThisWeekend: boolean;
  /** Classificação de pilotos e construtores (só quando vale para o momento do texto). */
  drivers: readonly F1StandingRow[];
  constructors: readonly F1StandingRow[];
  /** Resultado da corrida (resumo): por posição final. */
  result?: readonly { position: number; name: string; team: string | null }[];
}

export type F1TitleStatus = 'decided' | 'can_be_decided' | 'open';

export interface F1Facts {
  sport: 'formula-1';
  grand_prix: string;
  circuit: string | null;
  round: number | null;
  total_rounds: number | null;
  races_left_after: number;
  championship: {
    leader: { name: string; points: number };
    second: { name: string; points: number; gap: number } | null;
    third: { name: string; points: number } | null;
    constructors_leader: { name: string; points: number } | null;
    /** decided: o líder já é campeão; can_be_decided: pode fechar neste fim de semana; open: ainda não. */
    title: F1TitleStatus;
  } | null;
  result: { winner: string; winner_team: string | null; podium: string[] } | null;
  /** As equipes do campeonato de construtores (citáveis: o texto pode nomear a equipe de um piloto). */
  teams: string[];
}

/** Pontos que ainda estão em jogo: corridas e sprints que faltam. */
export const f1PointsLeft = (races: number, sprints: number) =>
  races * F1_MAX_RACE_POINTS + sprints * F1_MAX_SPRINT_POINTS;

/**
 * O título de pilotos: já decidido (a vantagem passa de tudo o que falta, este fim de semana incluído), pode ser
 * decidido aqui (o líder vencendo tudo e o segundo sem pontos, a vantagem passa do que sobra depois) ou em aberto.
 * No resumo (`after`), só os pontos que faltam depois da corrida contam.
 */
export function f1TitleStatus(
  lead: number,
  input: Pick<F1Input, 'racesAfter' | 'sprintsAfter' | 'sprintThisWeekend'>,
  after = false,
): F1TitleStatus {
  const later = f1PointsLeft(input.racesAfter, input.sprintsAfter);
  if (after) return lead > later ? 'decided' : 'open';
  const weekend = F1_MAX_RACE_POINTS + (input.sprintThisWeekend ? F1_MAX_SPRINT_POINTS : 0);
  if (lead > weekend + later) return 'decided';
  return lead + weekend > later ? 'can_be_decided' : 'open';
}

export function buildF1Facts(input: F1Input, kind: 'scenario' | 'recap'): F1Facts | null {
  const [leader, second, third] = [...input.drivers].sort((a, b) => a.rank - b.rank);
  const constructor = [...input.constructors].sort((a, b) => a.rank - b.rank)[0];
  const ordered = [...(input.result ?? [])].sort((a, b) => a.position - b.position);
  const winner = ordered[0];
  if (kind === 'recap' && !winner) return null;
  if (kind === 'scenario' && !leader) return null;
  return {
    sport: 'formula-1',
    grand_prix: input.grandPrix,
    circuit: input.circuit,
    round: input.round,
    total_rounds: input.totalRounds,
    races_left_after: input.racesAfter,
    championship: leader
      ? {
          leader: { name: leader.name, points: leader.points },
          second: second
            ? { name: second.name, points: second.points, gap: leader.points - second.points }
            : null,
          third: third ? { name: third.name, points: third.points } : null,
          constructors_leader: constructor ? { name: constructor.name, points: constructor.points } : null,
          title: second ? f1TitleStatus(leader.points - second.points, input, kind === 'recap') : 'open',
        }
      : null,
    result: winner
      ? {
          winner: winner.name,
          winner_team: winner.team,
          podium: ordered.slice(0, 3).map((r) => r.name),
        }
      : null,
    teams: [...input.constructors].sort((a, b) => a.rank - b.rank).map((r) => r.name),
  };
}

/** O nome completo e o sobrenome (o texto costuma citar o atleta só pelo sobrenome). */
const nameForms = (name: string | null | undefined): string[] => {
  if (!name?.trim()) return [];
  const parts = name.trim().split(/\s+/);
  const last = parts.at(-1)!;
  return parts.length > 1 && last.length > 3 ? [name.trim(), last] : [name.trim()];
};

function f1FactSheet(facts: F1Facts): FactSheet {
  const b = new FactSheetBuilder().name(
    facts.grand_prix,
    'F1',
    'Fórmula 1',
    'Formula 1',
    'Mundial',
    'Mundial de Fórmula 1',
    'Formula 1 World Championship',
  );
  if (facts.circuit) b.name(facts.circuit);
  b.number(facts.round, facts.total_rounds, facts.races_left_after);
  b.name(...facts.teams);
  const c = facts.championship;
  if (c) {
    b.name(c.leader.name).number(c.leader.points);
    if (c.second) b.name(c.second.name).number(c.second.points, c.second.gap);
    if (c.third) b.name(c.third.name).number(c.third.points);
    if (c.constructors_leader) b.name(c.constructors_leader.name).number(c.constructors_leader.points);
    // campeão só com o título decidido; em aberto, ninguém do topo pode aparecer como campeão
    const top = [c.leader.name, c.second?.name, c.third?.name].flatMap(nameForms);
    if (c.title === 'decided')
      b.outcome(nameForms(c.leader.name), top.slice(nameForms(c.leader.name).length));
    else b.outcome([], top);
  }
  if (facts.result) {
    b.name(facts.result.winner, ...facts.result.podium);
    if (facts.result.winner_team) b.name(facts.result.winner_team);
    b.number(1, 2, 3);
  }
  return b.build();
}

const pts = (n: number, locale: AgentLocale) =>
  inLanguage(locale, {
    pt: n === 1 ? '1 ponto' : `${n} pontos`,
    es: n === 1 ? '1 punto' : `${n} puntos`,
    en: n === 1 ? '1 point' : `${n} points`,
  });

function f1ScenarioFallback(f: F1Facts, locale: AgentLocale): string[] {
  const out: string[] = [];
  const gp = f.grand_prix;
  out.push(
    f.round && f.total_rounds
      ? inLanguage(locale, {
          pt: `${gp}: etapa ${f.round} de ${f.total_rounds} do Mundial de Fórmula 1.`,
          es: `${gp}: fecha ${f.round} de ${f.total_rounds} del Mundial de Fórmula 1.`,
          en: `${gp}: round ${f.round} of ${f.total_rounds} of the Formula 1 World Championship.`,
        })
      : inLanguage(locale, {
          pt: `${gp}, etapa do Mundial de Fórmula 1.`,
          es: `${gp}, fecha del Mundial de Fórmula 1.`,
          en: `${gp}, a round of the Formula 1 World Championship.`,
        }),
  );
  const c = f.championship;
  if (!c) return out;
  const leader = c.leader.name;
  out.push(
    c.second && c.second.gap > 0
      ? inLanguage(locale, {
          pt: `${leader} lidera o campeonato com ${pts(c.leader.points, locale)}, ${pts(c.second.gap, locale)} à frente de ${c.second.name}.`,
          es: `${leader} lidera el campeonato con ${pts(c.leader.points, locale)}, ${pts(c.second.gap, locale)} por delante de ${c.second.name}.`,
          en: `${leader} leads the championship on ${pts(c.leader.points, locale)}, ${pts(c.second.gap, locale)} ahead of ${c.second.name}.`,
        })
      : c.second
        ? inLanguage(locale, {
            pt: `${leader} e ${c.second.name} dividem a liderança com ${pts(c.leader.points, locale)}.`,
            es: `${leader} y ${c.second.name} comparten la punta con ${pts(c.leader.points, locale)}.`,
            en: `${leader} and ${c.second.name} are level at the top on ${pts(c.leader.points, locale)}.`,
          })
        : inLanguage(locale, {
            pt: `${leader} lidera o campeonato com ${pts(c.leader.points, locale)}.`,
            es: `${leader} lidera el campeonato con ${pts(c.leader.points, locale)}.`,
            en: `${leader} leads the championship on ${pts(c.leader.points, locale)}.`,
          }),
  );
  if (c.title === 'decided')
    out.push(
      inLanguage(locale, {
        pt: `${leader} já garantiu o título.`,
        es: `${leader} ya aseguró el título.`,
        en: `${leader} has already clinched the title.`,
      }),
    );
  else if (c.title === 'can_be_decided')
    out.push(
      inLanguage(locale, {
        pt: `${leader} pode garantir o título neste fim de semana.`,
        es: `${leader} puede asegurar el título este fin de semana.`,
        en: `${leader} can clinch the title this weekend.`,
      }),
    );
  return out;
}

function f1RecapFallback(f: F1Facts, locale: AgentLocale): string[] {
  const r = f.result!;
  const out = [
    r.winner_team
      ? inLanguage(locale, {
          pt: `${r.winner} venceu o ${f.grand_prix}, com a ${r.winner_team}.`,
          es: `${r.winner} ganó el ${f.grand_prix}, con ${r.winner_team}.`,
          en: `${r.winner} won the ${f.grand_prix} for ${r.winner_team}.`,
        })
      : inLanguage(locale, {
          pt: `${r.winner} venceu o ${f.grand_prix}.`,
          es: `${r.winner} ganó el ${f.grand_prix}.`,
          en: `${r.winner} won the ${f.grand_prix}.`,
        }),
  ];
  const [, p2, p3] = r.podium;
  if (p2 && p3)
    out.push(
      inLanguage(locale, {
        pt: `${p2} e ${p3} completaram o pódio.`,
        es: `${p2} y ${p3} completaron el podio.`,
        en: `${p2} and ${p3} completed the podium.`,
      }),
    );
  const c = f.championship;
  if (c)
    out.push(
      c.title === 'decided'
        ? inLanguage(locale, {
            pt: `${c.leader.name} é campeão mundial, com ${pts(c.leader.points, locale)}.`,
            es: `${c.leader.name} es campeón mundial, con ${pts(c.leader.points, locale)}.`,
            en: `${c.leader.name} is the world champion, on ${pts(c.leader.points, locale)}.`,
          })
        : inLanguage(locale, {
            pt: `${c.leader.name} segue líder do campeonato, com ${pts(c.leader.points, locale)}.`,
            es: `${c.leader.name} sigue líder del campeonato, con ${pts(c.leader.points, locale)}.`,
            en: `${c.leader.name} still leads the championship on ${pts(c.leader.points, locale)}.`,
          }),
    );
  return out;
}

// ─── MMA ────────────────────────────────────────────────────────────────────────────────────────

export interface MmaRecord {
  wins: number;
  losses: number;
  draws: number;
}

export interface MmaInput {
  card: string | null;
  mainEvent: boolean;
  /** Categoria de peso por idioma (`mmaWeightClass`). */
  weightClass: { pt: string; es: string; en: string } | null;
  red: { name: string; record: MmaRecord | null };
  blue: { name: string; record: MmaRecord | null };
  /** Resumo: o desfecho (`mmaFightResult`) e quem venceu. */
  result?: {
    winner: 'red' | 'blue' | null;
    method: MmaMethod;
    round: number | null;
  } | null;
}

export interface MmaFacts {
  sport: 'mma';
  card: string | null;
  main_event: boolean;
  weight_class: { pt: string; es: string; en: string } | null;
  red: { name: string; record: MmaRecord | null };
  blue: { name: string; record: MmaRecord | null };
  result: {
    winner: string | null;
    loser: string | null;
    method: MmaMethod;
    method_label: Record<'pt' | 'es' | 'en', string>;
    round: number | null;
  } | null;
}

const METHOD_LABELS: Readonly<Record<MmaMethod, Record<'pt' | 'es' | 'en', string>>> = {
  ko: { pt: 'nocaute', es: 'nocaut', en: 'knockout' },
  submission: { pt: 'finalização', es: 'sumisión', en: 'submission' },
  decision_unanimous: { pt: 'decisão unânime', es: 'decisión unánime', en: 'unanimous decision' },
  decision_split: { pt: 'decisão dividida', es: 'decisión dividida', en: 'split decision' },
  decision_majority: { pt: 'decisão majoritária', es: 'decisión mayoritaria', en: 'majority decision' },
  disqualification: { pt: 'desclassificação', es: 'descalificación', en: 'disqualification' },
  draw: { pt: 'empate', es: 'empate', en: 'draw' },
  no_contest: { pt: 'luta sem resultado', es: 'pelea sin resultado', en: 'no contest' },
  other: { pt: 'decisão', es: 'decisión', en: 'decision' },
};

/** Decisão dos juízes: a luta foi até o fim, o round não entra no texto. */
const isDecision = (m: MmaMethod) => m.startsWith('decision_');

export function buildMmaFacts(input: MmaInput, kind: 'scenario' | 'recap'): MmaFacts | null {
  const r = input.result;
  if (kind === 'recap' && !r) return null;
  const name = (side: 'red' | 'blue' | null) => (side ? input[side].name : null);
  const other = (side: 'red' | 'blue' | null) => (side === 'red' ? 'blue' : side === 'blue' ? 'red' : null);
  // vitória sem vencedor (dado incompleto do fornecedor) não vira texto
  if (kind === 'recap' && r && !r.winner && r.method !== 'draw' && r.method !== 'no_contest') return null;
  return {
    sport: 'mma',
    card: input.card,
    main_event: input.mainEvent,
    weight_class: input.weightClass,
    red: input.red,
    blue: input.blue,
    result:
      kind === 'recap' && r
        ? {
            winner: name(r.winner),
            loser: name(other(r.winner)),
            method: r.method,
            method_label: METHOD_LABELS[r.method],
            round: isDecision(r.method) ? null : r.round,
          }
        : null,
  };
}

function mmaFactSheet(facts: MmaFacts): FactSheet {
  const b = new FactSheetBuilder().name(facts.red.name, facts.blue.name, 'MMA');
  if (facts.card) b.name(facts.card);
  if (facts.weight_class) b.name(facts.weight_class.pt, facts.weight_class.es, facts.weight_class.en);
  for (const rec of [facts.red.record, facts.blue.record])
    if (rec) b.number(rec.wins, rec.losses, rec.draws).score(rec.wins, rec.losses);
  if (facts.result) {
    b.name(...Object.values(facts.result.method_label)).number(facts.result.round);
    // quem venceu a luta não pode aparecer como derrotado (nem o contrário)
    if (facts.result.winner && facts.result.loser)
      b.outcome(nameForms(facts.result.winner), nameForms(facts.result.loser), { duel: true });
  }
  // o número do evento no nome do card ("UFC 300") é citável
  for (const n of (facts.card ?? '').match(/\d+/g) ?? []) b.number(Number(n));
  return b.build();
}

const recordText = (rec: MmaRecord, locale: AgentLocale) =>
  inLanguage(locale, {
    pt: `${rec.wins} vitórias e ${rec.losses} derrotas`,
    es: `${rec.wins} victorias y ${rec.losses} derrotas`,
    en: `${rec.wins}-${rec.losses}`,
  });

function mmaScenarioFallback(f: MmaFacts, locale: AgentLocale): string[] {
  const red = f.red.name;
  const blue = f.blue.name;
  const lang = languageOf(locale);
  const wc = f.weight_class?.[lang];
  const where = f.card
    ? inLanguage(locale, { pt: ` do ${f.card}`, es: ` de ${f.card}`, en: ` of ${f.card}` })
    : '';
  const cls = wc
    ? inLanguage(locale, { pt: `, na categoria ${wc}`, es: `, en la categoría ${wc}`, en: ` at ${wc}` })
    : '';
  const out = [
    f.main_event
      ? inLanguage(locale, {
          pt: `${red} e ${blue} fazem a luta principal${where}${cls}.`,
          es: `${red} y ${blue} protagonizan la pelea estelar${where}${cls}.`,
          en: `${red} and ${blue} headline the main event${where}${cls}.`,
        })
      : inLanguage(locale, {
          pt: `${red} enfrenta ${blue}${f.card ? ` no ${f.card}` : ''}${cls}.`,
          es: `${red} enfrenta a ${blue}${f.card ? ` en ${f.card}` : ''}${cls}.`,
          en: `${red} faces ${blue}${f.card ? ` at ${f.card}` : ''}${cls}.`,
        }),
  ];
  const a = f.red.record;
  const b = f.blue.record;
  if (a && b)
    out.push(
      inLanguage(locale, {
        pt: `${red} chega com ${recordText(a, locale)}; ${blue}, com ${recordText(b, locale)}.`,
        es: `${red} llega con ${recordText(a, locale)}; ${blue}, con ${recordText(b, locale)}.`,
        en: `${red} comes in at ${recordText(a, locale)}; ${blue}, at ${recordText(b, locale)}.`,
      }),
    );
  return out;
}

function mmaRecapFallback(f: MmaFacts, locale: AgentLocale): string[] {
  const r = f.result!;
  const lang = languageOf(locale);
  const red = f.red.name;
  const blue = f.blue.name;
  if (r.method === 'draw')
    return [
      inLanguage(locale, {
        pt: `${red} e ${blue} empataram${f.card ? ` no ${f.card}` : ''}.`,
        es: `${red} y ${blue} empataron${f.card ? ` en ${f.card}` : ''}.`,
        en: `${red} and ${blue} fought to a draw${f.card ? ` at ${f.card}` : ''}.`,
      }),
    ];
  if (r.method === 'no_contest' || !r.winner)
    return [
      inLanguage(locale, {
        pt: `A luta entre ${red} e ${blue} terminou sem resultado.`,
        es: `La pelea entre ${red} y ${blue} terminó sin resultado.`,
        en: `The fight between ${red} and ${blue} ended in a no contest.`,
      }),
    ];
  const how = r.method_label[lang];
  const round =
    r.round != null
      ? inLanguage(locale, {
          pt: ` no round ${r.round}`,
          es: ` en el asalto ${r.round}`,
          en: ` in round ${r.round}`,
        })
      : '';
  return [
    inLanguage(locale, {
      pt: `${r.winner} venceu ${r.loser} por ${how}${round}${f.card ? `, no ${f.card}` : ''}.`,
      es: `${r.winner} venció a ${r.loser} por ${how}${round}${f.card ? `, en ${f.card}` : ''}.`,
      en: `${r.winner} beat ${r.loser} by ${how}${round}${f.card ? ` at ${f.card}` : ''}.`,
    }),
  ];
}

// ─── comuns ─────────────────────────────────────────────────────────────────────────────────────

export type IndividualFacts = F1Facts | MmaFacts;

export function individualFactSheet(facts: IndividualFacts): FactSheet {
  return facts.sport === 'formula-1' ? f1FactSheet(facts) : mmaFactSheet(facts);
}

export function individualFallback(
  facts: IndividualFacts,
  kind: 'scenario' | 'recap',
  locale: AgentLocale,
): string[] {
  if (facts.sport === 'formula-1')
    return kind === 'scenario' ? f1ScenarioFallback(facts, locale) : f1RecapFallback(facts, locale);
  return kind === 'scenario' ? mmaScenarioFallback(facts, locale) : mmaRecapFallback(facts, locale);
}

export function individualSystemPrompt(sport: IndividualSport, kind: 'scenario' | 'recap'): string {
  const task =
    kind === 'scenario'
      ? sport === 'formula-1'
        ? 'escrever o CENÁRIO PRÉ-CORRIDA: em que pé está o campeonato e o que esta corrida pode mudar.'
        : 'escrever o CENÁRIO PRÉ-LUTA: quem luta, em que card e categoria, e com que cartel chega cada um.'
      : sport === 'formula-1'
        ? 'escrever o RESUMO PÓS-CORRIDA: quem venceu, o pódio e como fica o campeonato.'
        : 'escrever o RESUMO PÓS-LUTA: quem venceu, como e em que round.';
  const reading =
    sport === 'formula-1'
      ? [
          '- `championship`: classificação de pilotos (líder, segundo com `gap` = pontos atrás do líder, terceiro) e o',
          '  líder de construtores. `title`: `decided` = o líder já é campeão; `can_be_decided` = pode garantir o título',
          '  neste fim de semana; `open` = ainda não. Não fale em título garantido fora desses casos.',
          '- `round`/`total_rounds`: a etapa no calendário; `races_left_after`: corridas que faltam depois desta.',
          '- `result` (resumo): vencedor, equipe dele e o pódio na ordem. Sem `championship` no resumo, não fale do',
          '  campeonato depois da corrida.',
          '- Termos: pt-BR "corrida, etapa, pódio, pole, Grande Prêmio"; es "carrera, fecha, podio, Gran Premio";',
          '  en "race, round, podium, Grand Prix".',
        ]
      : [
          '- `main_event = true`: é a luta principal do card. `weight_class.<pt|es|en>`: a categoria, como está.',
          '- `red.record`/`blue.record` (quando houver): cartel da carreira (vitórias, derrotas, empates). Sem cartel,',
          '  não fale de cartel. Não há ranking da categoria nos fatos: não fale de ranking nem de cinturão.',
          '- `result` (resumo): `winner`, `loser`, `method_label` (como venceu, por idioma) e `round` (ausente nas',
          '  decisões dos juízes, que vão até o fim). Sem `winner`, a luta terminou empatada ou sem resultado.',
          '- Termos: pt-BR "luta, round, nocaute, finalização, card"; es "pelea, asalto, nocaut, sumisión, cartelera";',
          '  en "fight, round, knockout, submission, card".',
        ];
  return [
    'Você é redator esportivo de uma API de dados esportivos para a América Latina e os Estados Unidos.',
    `Tarefa: ${task}`,
    '',
    'Como ler os fatos:',
    ...reading,
    '',
    'Regras:',
    guardrailSystemRules(),
    '- Não invente números, resultados, recordes ou fatos que não estejam nos fatos.',
    '- Para cada locale pedido, escreva de 1 a 3 frases curtas (até 320 caracteres no total; texto lido em TV).',
    '- Escreva no idioma e na variante regional do locale; não traduza literalmente.',
    '- Cite pilotos, equipes, lutadores, cards e Grandes Prêmios exatamente como nos fatos. Não mencione data,',
    '  horário, odds ou apostas.',
  ].join('\n');
}

export function individualUserPrompt(facts: IndividualFacts, locales: readonly AgentLocale[]): string {
  return [`Locales: ${locales.join(', ')}`, 'Fatos (JSON):', JSON.stringify(facts)].join('\n');
}

/** Resumo curto do item no relatório da execução. */
export function individualSummary(facts: IndividualFacts): string {
  if (facts.sport === 'formula-1') {
    if (facts.result) return `vencedor: ${facts.result.winner}`;
    const c = facts.championship;
    return c ? `líder ${c.leader.name} ${c.leader.points} pts, título ${c.title}` : facts.grand_prix;
  }
  if (facts.result) return `${facts.result.winner ?? '-'} por ${facts.result.method}`;
  return `${facts.red.name} x ${facts.blue.name}${facts.main_event ? ' (principal)' : ''}`;
}
