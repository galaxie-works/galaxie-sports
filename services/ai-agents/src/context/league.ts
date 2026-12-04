import { stakeText, zoneLabel, type Stake } from '@galaxie/rules';
import {
  AGENT_LOCALES,
  FactSheetBuilder,
  guardrailSystemRules,
  inLanguage,
  type AgentLocale,
  type FactSheet,
} from '../guardrails/index.js';

/**
 * Cenário e resumo de IA fora do futebol, parte 3 (#1491, épico #731): os esportes de liga (basquete, NBA, vôlei,
 * handebol, hóquei, futebol americano, beisebol, rúgbi e AFL). O cenário parte da tabela (posição, pontos ou campanha
 * de cada time) e da forma recente; o resumo, do placar e das parciais por período. "O que está em jogo" (título, vaga,
 * playoff, rebaixamento) vem do motor de regras (#1490) no campo `stakes`, quando a liga tem regulamento; sem ele, o
 * texto não fala disso.
 *
 * Este módulo monta os fatos (nada de IA), o `FactSheet` do validador, o texto determinístico e o prompt; a leitura do
 * banco e a gravação ficam em `league-run.ts`.
 */

/** Versão do prompt/fatos: mudar invalida o cache (força regenerar). */
export const LEAGUE_PROMPT_VERSION = 'league@v2';

/** Esportes com gerador aqui (o futebol tem o agente próprio; F1 e MMA, o `individual`). */
export const LEAGUE_SPORTS = [
  'basketball',
  'nba',
  'baseball',
  'american-football',
  'volleyball',
  'hockey',
  'handball',
  'rugby',
  'afl',
] as const;
export type LeagueSport = (typeof LEAGUE_SPORTS)[number];
export const isLeagueSport = (sport: string): sport is LeagueSport =>
  (LEAGUE_SPORTS as readonly string[]).includes(sport);

type Words = { pt: string; es: string; en: string };

/** Como cada esporte fala do jogo: o placar (pontos, sets, corridas, gols) e o período. */
interface SportTerms {
  /** Placar em sets (vôlei): "3 sets a 1". */
  sets: boolean;
  /** Nome das parciais no resumo ("Quartos: 28-20, ..."); null = o resumo não lista as parciais. */
  periods: Words | null;
  overtime: Words;
  /** Desempate depois da prorrogação (pênaltis no hóquei, tiros de 7 metros no handebol). */
  shootout: Words;
}

const OVERTIME: Words = { pt: 'na prorrogação', es: 'en la prórroga', en: 'in overtime' };
const QUARTERS: Words = { pt: 'Quartos', es: 'Cuartos', en: 'By quarter' };
const SHOOTOUT: Words = { pt: 'nos pênaltis', es: 'en la tanda de penales', en: 'in a shootout' };

const TERMS: Record<LeagueSport, SportTerms> = {
  basketball: { sets: false, periods: QUARTERS, overtime: OVERTIME, shootout: SHOOTOUT },
  nba: { sets: false, periods: QUARTERS, overtime: OVERTIME, shootout: SHOOTOUT },
  'american-football': { sets: false, periods: QUARTERS, overtime: OVERTIME, shootout: SHOOTOUT },
  // nove entradas (e extras) não cabem num texto de TV
  baseball: {
    sets: false,
    periods: null,
    overtime: { pt: 'nas entradas extras', es: 'en entradas extra', en: 'in extra innings' },
    shootout: SHOOTOUT,
  },
  volleyball: {
    sets: true,
    periods: { pt: 'Sets', es: 'Sets', en: 'By set' },
    overtime: OVERTIME,
    shootout: SHOOTOUT,
  },
  hockey: {
    sets: false,
    periods: { pt: 'Períodos', es: 'Períodos', en: 'By period' },
    overtime: OVERTIME,
    shootout: SHOOTOUT,
  },
  handball: {
    sets: false,
    periods: { pt: 'Tempos', es: 'Tiempos', en: 'By half' },
    overtime: OVERTIME,
    shootout: { pt: 'nos tiros de 7 metros', es: 'en los lanzamientos de 7 metros', en: 'on 7-metre throws' },
  },
  rugby: {
    sets: false,
    periods: { pt: 'Tempos', es: 'Tiempos', en: 'By half' },
    overtime: OVERTIME,
    shootout: SHOOTOUT,
  },
  // a parcial da AFL soma gols e behinds: fica de fora do texto
  afl: { sets: false, periods: null, overtime: OVERTIME, shootout: SHOOTOUT },
};

/** Termos de cada esporte para o prompt (o LLM usa os do esporte, não os do futebol). */
const PROMPT_TERMS: Record<LeagueSport, string> = {
  basketball:
    'pt-BR "quarto, cesta, pontos, prorrogação"; es "cuarto, canasta, puntos, prórroga"; en "quarter, points, overtime"',
  nba: 'pt-BR "quarto, cesta, pontos, prorrogação"; es "cuarto, canasta, puntos, prórroga"; en "quarter, points, overtime"',
  'american-football':
    'pt-BR "quarto, touchdown, pontos, prorrogação"; es "cuarto, touchdown, puntos, tiempo extra"; en "quarter, touchdown, points, overtime"',
  baseball: 'pt-BR "entrada, corridas, rebatidas"; es "entrada, carreras, hits"; en "inning, runs, hits"',
  volleyball: 'pt-BR "set, tie-break"; es "set, tie-break"; en "set, tiebreak"',
  hockey:
    'pt-BR "período, gols, prorrogação, disputa de pênaltis"; es "período, goles, prórroga, tanda de penales"; en "period, goals, overtime, shootout"',
  handball: 'pt-BR "tempo, gols"; es "tiempo, goles"; en "half, goals"',
  rugby: 'pt-BR "tempo, try, pontos"; es "tiempo, try, puntos"; en "half, try, points"',
  afl: 'pt-BR "quarto, gols, behinds, pontos"; es "cuarto, goles, behinds, puntos"; en "quarter, goals, behinds, points"',
};

// ─── fatos ───────────────────────────────────────────────────────────────────────────────────────

export interface LeagueTeamInput {
  name: string;
  /** Nome curto do fornecedor ("Lakers"), citável também. */
  shortName: string | null;
  /** Linha da tabela da temporada (cenário): só quando o time aparece na classificação. */
  standing: { rank: number; points: number; played: number; won: number; drawn: number; lost: number } | null;
  /** Últimos jogos encerrados da temporada, do mais recente ao mais antigo: V(itória), E(mpate), D(errota). */
  form: readonly ('W' | 'D' | 'L')[];
}

export interface LeagueInput {
  sport: LeagueSport;
  competition: string;
  /** A tabela da liga conta pontos (vôlei, hóquei, handebol, rúgbi); sem pontos, a campanha (vitórias e derrotas). */
  tableUsesPoints: boolean;
  home: LeagueTeamInput;
  away: LeagueTeamInput;
  /** Cenário: os stakes salientes do motor de regras (#1490); ausente ou vazio = sem regulamento ou sem briga. */
  stakes?: readonly Stake[];
  /** Resumo: o placar final, as parciais na ordem (`q1`, `s1`, `p1`...) e se foi além do tempo normal. */
  result?: {
    home: number;
    away: number;
    periods: readonly { code: string; home: number; away: number }[];
    /** Situação final do fornecedor: AOT/AET = depois da prorrogação, AP = depois dos pênaltis. */
    statusDetail?: string | null;
  };
}

interface TeamFacts {
  name: string;
  short_name: string | null;
  rank: number | null;
  points: number | null;
  won: number | null;
  drawn: number | null;
  lost: number | null;
  /** Vitórias nos últimos `last_games` jogos da temporada. */
  recent_wins: number | null;
  last_games: number | null;
}

export interface LeagueStakeFact {
  team: Stake['team'];
  code: string;
  /** Rótulo fixo por locale (o significado exato do código); o prompt leva só os locales pedidos. */
  labels: Partial<Record<AgentLocale, string>>;
  /** Números e zonas que o rótulo cita, para o validador. */
  n?: number;
  zone?: Partial<Record<AgentLocale, string>>;
}

export interface LeagueFacts {
  sport: LeagueSport;
  competition: string;
  home: TeamFacts;
  away: TeamFacts;
  /** "O que está em jogo" (#1490): os fatos calculados pelo motor de regras, quando houver. */
  stakes: LeagueStakeFact[] | null;
  result: {
    home: number;
    away: number;
    winner: 'home' | 'away' | null;
    /** Só as parciais do tempo normal, na ordem; vazio quando o esporte não lista parciais. */
    periods: { home: number; away: number }[];
    /** ot = prorrogação (ou entradas extras); so = disputa de pênaltis (hóquei). */
    extra: 'ot' | 'so' | null;
  } | null;
}

/** Forma recente só com pelo menos 3 jogos (menos que isso não diz nada). */
const MIN_FORM = 3;

function teamFacts(t: LeagueTeamInput, kind: 'scenario' | 'recap', usesPoints: boolean): TeamFacts {
  const st = kind === 'scenario' ? t.standing : null;
  const form = kind === 'scenario' && t.form.length >= MIN_FORM ? t.form : null;
  return {
    name: t.name,
    short_name: t.shortName && t.shortName !== t.name ? t.shortName : null,
    rank: st?.rank ?? null,
    points: st && usesPoints ? st.points : null,
    won: st ? st.won : null,
    drawn: st && st.drawn > 0 ? st.drawn : null,
    lost: st ? st.lost : null,
    recent_wins: form ? form.filter((r) => r === 'W').length : null,
    last_games: form ? form.length : null,
  };
}

/** Além do tempo normal: prorrogações (`ot`, `ot2`, `ot3`...), `et`, pênaltis (`so`) e as entradas extras (`extra`). */
export const isExtraPeriod = (code: string) => /^(ot\d*|et|so|extra)$/.test(code);

export function buildLeagueFacts(input: LeagueInput, kind: 'scenario' | 'recap'): LeagueFacts | null {
  const r = input.result;
  if (kind === 'recap' && !r) return null;
  const terms = TERMS[input.sport];
  const regular = (r?.periods ?? []).filter((p) => !isExtraPeriod(p.code));
  const codes = new Set((r?.periods ?? []).map((p) => p.code));
  // a AFL não traz parciais e o handebol decide nos tiros de 7 metros sem período próprio: vale a situação final
  const detail = (r?.statusDetail ?? '').toUpperCase();
  const shootout = codes.has('so') || detail === 'AP';
  const overtime =
    [...codes].some((c) => c !== 'so' && isExtraPeriod(c)) || detail === 'AOT' || detail === 'AET';
  return {
    sport: input.sport,
    competition: input.competition,
    home: teamFacts(input.home, kind, input.tableUsesPoints),
    away: teamFacts(input.away, kind, input.tableUsesPoints),
    stakes:
      kind === 'scenario' && input.stakes?.length
        ? input.stakes.map((st) => ({
            team: st.team,
            code: st.code,
            labels: Object.fromEntries(AGENT_LOCALES.map((l) => [l, stakeText(st, l)])),
            ...(st.params?.n !== undefined ? { n: st.params.n } : {}),
            ...(st.params?.zone
              ? { zone: Object.fromEntries(AGENT_LOCALES.map((l) => [l, zoneLabel(st.params!.zone!, l)])) }
              : {}),
          }))
        : null,
    result:
      kind === 'recap' && r
        ? {
            home: r.home,
            away: r.away,
            winner: r.home > r.away ? 'home' : r.away > r.home ? 'away' : null,
            periods:
              terms.periods && regular.length >= 2 && regular.length <= 5
                ? regular.map((p) => ({ home: p.home, away: p.away }))
                : [],
            extra: shootout ? 'so' : overtime ? 'ot' : null,
          }
        : null,
  };
}

// ─── validador ───────────────────────────────────────────────────────────────────────────────────

const teamNames = (t: TeamFacts) => [t.name, ...(t.short_name ? [t.short_name] : [])];

export function leagueFactSheet(facts: LeagueFacts): FactSheet {
  const b = new FactSheetBuilder().name(
    facts.competition,
    ...teamNames(facts.home),
    ...teamNames(facts.away),
  );
  for (const t of [facts.home, facts.away]) {
    b.number(t.rank, t.points, t.won, t.drawn, t.lost, t.recent_wins, t.last_games);
    // campanha "40-12" (inglês)
    if (t.won != null && t.lost != null) b.score(t.won, t.lost);
  }
  for (const st of facts.stakes ?? []) {
    b.name(...Object.values(st.labels), ...Object.values(st.zone ?? {}));
    b.number(st.n);
  }
  const r = facts.result;
  if (r) {
    // o rótulo das parciais abre a frase ("Sets (...): 25-20, ...")
    const periods = TERMS[facts.sport].periods;
    if (periods && r.periods.length) b.name(periods.pt, periods.es, periods.en);
    b.score(r.home, r.away, { result: true });
    r.periods.forEach((p, i) => b.score(p.home, p.away).number(i + 1));
    b.number(r.periods.length);
    // quem venceu não pode aparecer como derrotado (nem o contrário)
    if (r.winner) {
      const loser = r.winner === 'home' ? 'away' : 'home';
      // "venceu/perdeu" vale como resultado; "venceu o segundo set" fala de uma parcial e não conta (guardrail)
      b.outcome(teamNames(facts[r.winner]), teamNames(facts[loser]), { duel: true });
    }
  }
  return b.build();
}

// ─── texto determinístico ────────────────────────────────────────────────────────────────────────

/** 1st, 2nd, 3rd, 4th, 11th, 21st... */
function ordinalEn(n: number): string {
  const tens = n % 100;
  const suffix =
    tens >= 11 && tens <= 13
      ? 'th'
      : (({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th');
  return `${n}${suffix}`;
}

function standingText(t: TeamFacts, locale: AgentLocale): string | null {
  if (t.rank == null) return null;
  if (t.points != null)
    return inLanguage(locale, {
      pt: `${t.rank}º, com ${t.points} pontos`,
      es: `${t.rank}º, con ${t.points} puntos`,
      en: `${ordinalEn(t.rank)} with ${t.points} points`,
    });
  if (t.won == null || t.lost == null) return null;
  return inLanguage(locale, {
    pt: `${t.rank}º, com ${t.won} vitórias e ${t.lost} derrotas`,
    es: `${t.rank}º, con ${t.won} victorias y ${t.lost} derrotas`,
    en: `${ordinalEn(t.rank)} at ${t.won}-${t.lost}`,
  });
}

/** "Boston Celtics: briga pelo título; Milwaukee Bucks: ..." com os rótulos fixos do motor de regras. */
function stakesSentence(f: LeagueFacts, locale: AgentLocale): string | null {
  const list = f.stakes ?? [];
  const label = (st: LeagueStakeFact) => lowerFirst(st.labels[locale] ?? '');
  const side = (team: 'home' | 'away') => {
    const labels = list
      .filter((st) => st.team === team)
      .map(label)
      .filter(Boolean);
    return labels.length ? `${f[team].name}: ${labels.join(', ')}` : null;
  };
  const both = list
    .filter((st) => st.team === 'both')
    .map(label)
    .filter(Boolean);
  const parts = [side('home'), side('away'), both.length ? both.join(', ') : null].filter(
    (x): x is string => !!x,
  );
  return parts.length ? `${upperFirst(parts.join('; '))}.` : null;
}

const lowerFirst = (s: string) => (s ? s.charAt(0).toLocaleLowerCase() + s.slice(1) : s);
const upperFirst = (s: string) => (s ? s.charAt(0).toLocaleUpperCase() + s.slice(1) : s);

function scenarioFallback(f: LeagueFacts, locale: AgentLocale): string[] {
  const { home, away } = f;
  const out = [
    inLanguage(locale, {
      pt: `${f.competition}: ${home.name} recebe ${away.name}.`,
      es: `${f.competition}: ${home.name} recibe a ${away.name}.`,
      en: `${f.competition}: ${away.name} visit ${home.name}.`,
    }),
  ];
  const hs = standingText(home, locale);
  const as = standingText(away, locale);
  if (hs && as)
    out.push(
      inLanguage(locale, {
        pt: `Na tabela, ${home.name} é ${hs}; ${away.name} é ${as}.`,
        es: `En la tabla, ${home.name} es ${hs}; ${away.name} es ${as}.`,
        en: `In the standings, ${home.name} are ${hs}; ${away.name} are ${as}.`,
      }),
    );
  const stakes = stakesSentence(f, locale);
  if (stakes) out.push(stakes);
  else if (home.recent_wins != null && away.recent_wins != null && home.last_games === away.last_games)
    out.push(
      inLanguage(locale, {
        pt: `Nos últimos ${home.last_games} jogos, ${home.name} venceu ${home.recent_wins} e ${away.name}, ${away.recent_wins}.`,
        es: `En los últimos ${home.last_games} partidos, ${home.name} ganó ${home.recent_wins} y ${away.name}, ${away.recent_wins}.`,
        en: `Over the last ${home.last_games} games, ${home.name} won ${home.recent_wins} and ${away.name} ${away.recent_wins}.`,
      }),
    );
  return out;
}

function recapFallback(f: LeagueFacts, locale: AgentLocale): string[] {
  const r = f.result!;
  const terms = TERMS[f.sport];
  const extra =
    r.extra === 'so'
      ? ` ${inLanguage(locale, terms.shootout)}`
      : r.extra === 'ot'
        ? ` ${inLanguage(locale, terms.overtime)}`
        : '';
  const out: string[] = [];
  if (r.winner) {
    const w = f[r.winner];
    const l = f[r.winner === 'home' ? 'away' : 'home'];
    const ws = r.winner === 'home' ? r.home : r.away;
    const ls = r.winner === 'home' ? r.away : r.home;
    out.push(
      terms.sets
        ? inLanguage(locale, {
            pt: `${w.name} venceu ${l.name} por ${ws} sets a ${ls} (${f.competition}).`,
            es: `${w.name} venció a ${l.name} por ${ws} sets a ${ls} (${f.competition}).`,
            en: `${w.name} beat ${l.name} ${ws} sets to ${ls} (${f.competition}).`,
          })
        : inLanguage(locale, {
            pt: `${w.name} venceu ${l.name} por ${ws} a ${ls}${extra} (${f.competition}).`,
            es: `${w.name} venció a ${l.name} por ${ws} a ${ls}${extra} (${f.competition}).`,
            en: `${w.name} beat ${l.name} ${ws}-${ls}${extra} (${f.competition}).`,
          }),
    );
  } else {
    out.push(
      inLanguage(locale, {
        pt: `${f.home.name} e ${f.away.name} empataram em ${r.home} a ${r.away} (${f.competition}).`,
        es: `${f.home.name} y ${f.away.name} empataron ${r.home} a ${r.away} (${f.competition}).`,
        en: `${f.home.name} and ${f.away.name} drew ${r.home}-${r.away} (${f.competition}).`,
      }),
    );
  }
  if (r.periods.length && terms.periods) {
    const list = r.periods.map((p) => `${p.home}-${p.away}`);
    const joined = inLanguage(locale, {
      pt: `${list.slice(0, -1).join(', ')} e ${list.at(-1)}`,
      es: `${list.slice(0, -1).join(', ')} y ${list.at(-1)}`,
      en: `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`,
    });
    out.push(`${inLanguage(locale, terms.periods)} (${f.home.name} x ${f.away.name}): ${joined}.`);
  }
  return out;
}

export function leagueFallback(
  facts: LeagueFacts,
  kind: 'scenario' | 'recap',
  locale: AgentLocale,
): string[] {
  return kind === 'scenario' ? scenarioFallback(facts, locale) : recapFallback(facts, locale);
}

// ─── prompt ──────────────────────────────────────────────────────────────────────────────────────

export function leagueSystemPrompt(sport: LeagueSport, kind: 'scenario' | 'recap'): string {
  const task =
    kind === 'scenario'
      ? 'escrever o CENÁRIO PRÉ-JOGO: como os dois times chegam (tabela e forma recente).'
      : 'escrever o RESUMO PÓS-JOGO: quem venceu, o placar e como o jogo se desenhou nas parciais.';
  return [
    'Você é redator esportivo de uma API de dados esportivos para a América Latina e os Estados Unidos.',
    `Tarefa: ${task}`,
    '',
    'Como ler os fatos:',
    '- `home` é o mandante e `away` o visitante. `rank`: posição na tabela; `points`: pontos (só nas ligas que contam',
    '  pontos); `won`/`drawn`/`lost`: vitórias, empates e derrotas na temporada. Campo ausente = não fale dele.',
    '- `recent_wins` de `last_games`: vitórias nos últimos jogos da temporada.',
    '- `stakes`: o que está em jogo para cada time (`team`: home, away ou both), calculado pelo regulamento; use o',
    '  sentido do rótulo (`labels`) do locale, sem exagerar nem somar nada. `stakes` ausente: não fale de título,',
    '  vaga, playoff ou rebaixamento garantidos ou em risco.',
    '- `result` (resumo): placar final (`home`, `away`), `winner`, as parciais na ordem (`periods`, do mandante e do',
    '  visitante) e `extra`: `ot` = foi à prorrogação (ou entradas extras), `so` = decidido nos pênaltis.',
    `- Termos do esporte: ${PROMPT_TERMS[sport]}. Não use termos do futebol (gol, escanteio) onde não cabem.`,
    '',
    'Regras:',
    guardrailSystemRules(),
    '- Não invente números, resultados, recordes, jogadores ou fatos que não estejam nos fatos.',
    '- Para cada locale pedido, escreva de 1 a 3 frases curtas (até 320 caracteres no total; texto lido em TV).',
    '- Escreva no idioma e na variante regional do locale; não traduza literalmente.',
    '- Cite times e competições exatamente como nos fatos. Não mencione data, horário, odds ou apostas.',
  ].join('\n');
}

export function leagueUserPrompt(facts: LeagueFacts, locales: readonly AgentLocale[]): string {
  const pick = (m: Partial<Record<AgentLocale, string>>) =>
    Object.fromEntries(locales.flatMap((l) => (m[l] ? [[l, m[l]]] : [])));
  const shown = {
    ...facts,
    stakes:
      facts.stakes?.map((st) => ({
        ...st,
        labels: pick(st.labels),
        ...(st.zone ? { zone: pick(st.zone) } : {}),
      })) ?? null,
  };
  return [`Locales: ${locales.join(', ')}`, 'Fatos (JSON):', JSON.stringify(shown)].join('\n');
}

/** Resumo curto do item no relatório da execução. */
export function leagueSummary(facts: LeagueFacts): string {
  const r = facts.result;
  if (r)
    return `${facts.home.name} ${r.home} x ${r.away} ${facts.away.name}${r.extra ? ` (${r.extra})` : ''}`;
  const pos = (t: TeamFacts) => (t.rank != null ? ` (${t.rank}º)` : '');
  const stakes = facts.stakes?.length
    ? ` · ${facts.stakes.map((st) => `${st.team}:${st.code}`).join(', ')}`
    : '';
  return `${facts.home.name}${pos(facts.home)} x ${facts.away.name}${pos(facts.away)}${stakes}`;
}
