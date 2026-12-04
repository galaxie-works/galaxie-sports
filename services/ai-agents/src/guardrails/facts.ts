import { escapeRegExp, languageOf, normalizeText, splitSentences, type AgentLanguage } from './text.js';

/**
 * Validador factual determinístico (docs/07 §2.3): todo número, placar, minuto e nome próprio
 * citado no texto gerado precisa existir nos fatos fornecidos ao LLM. É heurístico e conservador —
 * na dúvida, reprova (o agente tenta de novo uma vez e depois cai no texto determinístico).
 */

export interface FactMinute {
  minute: number;
  extra: number | null;
}

export interface FactSheet {
  /** Números citáveis (placares, minutos, margens, rodada, pontos, posições...). */
  numbers: readonly number[];
  /** Placares citáveis ("2 a 1", "2x1", "2-1"); a ordem dos lados é indiferente. */
  scores: readonly (readonly [number, number])[];
  /**
   * Placares que podem aparecer como resultado (frases com verbo de resultado: venceu, empatou,
   * terminou...). Ausente = não checa (ex.: cenário pré-jogo).
   */
  resultScores?: readonly (readonly [number, number])[];
  /** Nomes próprios citáveis (times, pessoas, estádio, competição, fase, zonas, rótulos fixos). */
  names: readonly string[];
  /** Pessoas citáveis (subconjunto de `names`), usadas pela regra de autoria de gol. */
  people?: readonly string[];
  /**
   * Pessoas envolvidas em gols, por papel (regra de autoria de gol). Só o autor (gol contra incluído) vale
   * como quem marcou; assistência e pênalti perdido só valem em frase que fala disso.
   */
  goalRoles?: { scorers: readonly string[]; assists: readonly string[]; missedPenalties: readonly string[] };
  /**
   * Desfecho do confronto decidido (mata-mata): nomes de quem passou/foi campeão e de quem caiu. Ausente =
   * não checa (confronto em aberto ou fora do mata-mata).
   */
  /**
   * `duel`: confronto de um contra um (luta): "venceu", "derrotou" e "perdeu" também contam como desfecho. Fora
   * dele não contam (no futebol, vencer o jogo não é passar no confronto).
   */
  outcome?: { winners: readonly string[]; losers: readonly string[]; duel?: boolean };
  /** Minutos citáveis (resumo). Ausente = minutos só são checados como números. */
  minutes?: readonly FactMinute[];
}

export const FACT_VIOLATION_KINDS = [
  'unknown_number',
  'unknown_score',
  'wrong_result',
  'unknown_name',
  'unknown_minute',
  'wrong_scorer',
  'wrong_outcome',
] as const;
export type FactViolationKind = (typeof FACT_VIOLATION_KINDS)[number];

export interface FactViolation {
  kind: FactViolationKind;
  /** Valor encontrado no texto (número, placar, nome...). */
  value: string;
  sentence: string;
}

// ─── vocabulário ─────────────────────────────────────────────────────────────────────────────────

/**
 * Números por extenso (sem "um/uma/un/una/uno/one", que são artigos ou pronomes; sem "dos" em pt, que é contração).
 */
const NUMBER_WORDS: Record<AgentLanguage, Record<string, number>> = {
  pt: {
    zero: 0,
    dois: 2,
    duas: 2,
    tres: 3,
    quatro: 4,
    cinco: 5,
    seis: 6,
    sete: 7,
    oito: 8,
    nove: 9,
    dez: 10,
    onze: 11,
    doze: 12,
    treze: 13,
    catorze: 14,
    quatorze: 14,
    quinze: 15,
    vinte: 20,
    trinta: 30,
  },
  es: {
    cero: 0,
    dos: 2,
    tres: 3,
    cuatro: 4,
    cinco: 5,
    seis: 6,
    siete: 7,
    ocho: 8,
    nueve: 9,
    diez: 10,
    once: 11,
    doce: 12,
    trece: 13,
    catorce: 14,
    quince: 15,
    veinte: 20,
    treinta: 30,
  },
  en: {
    zero: 0,
    nil: 0,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
    ten: 10,
    eleven: 11,
    twelve: 12,
    thirteen: 13,
    fourteen: 14,
    fifteen: 15,
    twenty: 20,
    thirty: 30,
  },
};

/** Conectores que unem partes de um nome próprio ("Vasco da Gama", "Atlético de Madrid"). */
const CONNECTORS = new Set([
  'de',
  'da',
  'do',
  'das',
  'dos',
  'del',
  'la',
  'las',
  'los',
  'di',
  'van',
  'von',
  'of',
]);

/**
 * Palavras que podem aparecer com inicial maiúscula sem serem nomes próprios (início de frase,
 * siglas comuns). Normalizadas (sem acento).
 */
const STOPWORDS: Record<AgentLanguage, ReadonlySet<string>> = {
  pt: new Set(
    (
      'o a os as um uma uns umas de do da dos das no na nos nas num numa em com sem por pela pelo pelas pelos ' +
      'para pra e ou mas que se ja ainda nao sim mesmo tambem so apenas depois antes agora hoje amanha ontem ' +
      'aqui ali la entao assim porem contudo enquanto quando onde como caso isso isto esse essa este esta ' +
      'aquele aquela ele ela eles elas seu sua seus suas qualquer cada todo toda todos todas outro outra ambos ' +
      'ambas nem quem qual quais ate apos desde sobre entre contra durante segundo segunda primeiro primeira ' +
      'terceiro terceira ultimo ultima final semifinal vitoria vitorias empate empates derrota derrotas jogo ' +
      'jogos partida partidas gol gols placar classificacao vaga rodada turno returno ida volta mandante ' +
      'visitante time times equipe equipes casa fora tempo tempos intervalo inicio fim penaltis penalti ' +
      'prorrogacao decisao disputa campeonato copa taca liga fase grupo grupos tabela lider lideranca ' +
      'rebaixamento acesso titulo zona pontos ponto saldo agregado confronto duelo cartao cartoes amarelo ' +
      'vermelho expulsao var vence venceu vencer vencendo ganhou ganha ganhar empata empatou empatar perde ' +
      'perdeu perder precisa precisam pode podem basta avanca avancam garante garantem leva levou decide ' +
      'decidem fica ficou segue seguem chega chegou entra entrou abre abriu fecha fechou marcou fez nesta ' +
      'neste nessa nesse naquela naquele com mais menos muito pouco bem mal sao foi era sera tem teve ha ' +
      'houve gol-contra fim-de-jogo resultado classificado classificada eliminado eliminada campeao ' +
      'rebaixado rebaixada destaque destaques estatisticas posse chutes finalizacoes expulso expulsos ' +
      'fim aos restam faltam'
    ).split(/\s+/),
  ),
  es: new Set(
    (
      'el la los las un una unos unas uno de del al en con sin por para y e o u pero que si ya aun todavia ' +
      'no mismo tambien solo despues antes ahora hoy manana ayer aqui alli entonces asi mientras cuando donde ' +
      'como eso esto ese esa este esta aquel aquella el ella ellos ellas su sus cualquier cada todo toda ' +
      'todos todas otro otra ambos ni quien cual hasta tras desde sobre entre contra durante segundo segunda ' +
      'primero primera tercero tercera ultimo ultima final semifinal victoria victorias triunfo empate ' +
      'empates derrota derrotas partido partidos encuentro gol goles marcador clasificacion cupo fecha ' +
      'jornada ida vuelta local visitante equipo equipos casa tiempo tiempos entretiempo descanso inicio ' +
      'penales penal alargue prorroga extra suplementario definicion serie llave campeonato copa liga torneo ' +
      'fase grupo grupos tabla lider descenso ascenso titulo zona puntos punto diferencia global tarjeta ' +
      'tarjetas amarilla roja expulsion var gana gano ganar gane empata empato empatar pierde perdio perder ' +
      'necesita necesitan puede pueden basta avanza avanzan asegura aseguran lleva llevo define definen ' +
      'sigue siguen llega llego abre abrio cierra cerro marco hizo con mas menos muy poco bien mal es fue era ' +
      'sera tiene tuvo hay hubo le les lo se resultado clasificado clasificada eliminado eliminada campeon ' +
      'descendido destacado estadisticas posesion remates tiros expulsado expulsados fin ' +
      'gracias luego ademas asimismo posteriormente ante frente pese ambas cualquiera ubicado ubicada ' +
      'vencio vencieron anoto anotaron marcaron convirtio convirtieron quedan restan faltan fueron vieron'
    ).split(/\s+/),
  ),
  // em inglês, rótulos de jogo levam maiúscula ("Matchday 34", "Extra Time"): também não são nomes
  en: new Set(
    (
      'the a an of in on at to for from by with without and or but if as so that this these those it its following ' +
      'their they he she his her them who which what when where while after before during since until into ' +
      'over under against between through still also only just even now today tomorrow yesterday then there ' +
      'here both each every all any another other no not nor yes first second third fourth fifth last next ' +
      'previous final finals semifinal semifinals semi quarterfinal quarterfinals round rounds matchday ' +
      'week leg legs first-leg second-leg win wins won winning victory victories draw draws drew loss losses ' +
      'lost lose defeat defeats beat beats game games match matches goal goals score scored scores scoring ' +
      'result final-score fulltime full-time halftime half-time half time extra overtime penalty penalties ' +
      'shootout kick kicks aggregate tie series home away team teams side sides club clubs table standings ' +
      'leader leaders top bottom relegation relegated promotion promoted title titles champion champions ' +
      'championship cup league conference division group groups stage zone points point spot place position ' +
      'card cards yellow red sent off var needs need can could will would must may might is are was were be ' +
      'been has have had does did with remains stays moves moved climbs climbed drops dropped clinches ' +
      'clinched secures secured keeps kept sits holds held statistics possession shots fans full one ' +
      'one-match single-match missed sent there whoever takes took winner winners equalizer equaliser ' +
      'behind coming stoppage aggregate overall season regular playoff playoffs ' +
      // dias, meses e gentílicos levam maiúscula em inglês e não são nomes de time ou pessoa
      'monday tuesday wednesday thursday friday saturday sunday january february march april may june july ' +
      'august september october november december brazilian argentine argentinian mexican colombian chilean ' +
      'peruvian uruguayan ecuadorian paraguayan bolivian venezuelan american canadian english spanish ' +
      'portuguese italian german french dutch european south north latin'
    ).split(/\s+/),
  ),
};

const RESULT_VERBS: Record<AgentLanguage, RegExp> = {
  pt: /\b(venceu|vence|ganhou|derrotou|bateu|goleou|empatou|perdeu|terminou|acabou|placar final|resultado final|fim de jogo)\b/,
  es: /\b(gano|vencio|derroto|supero|goleo|empato|perdio|termino|finalizo|cayo|resultado final|marcador final|final del partido)\b/,
  en: /\b(won|wins|beat|beats|defeated|defeats|edged|drew|draws|lost|loses|fell|finished|ended|final score|full time|full-time)\b/,
};
/** Frases sobre outro recorte do jogo (intervalo, ida, agregado) não são o resultado final. */
const PARTIAL_CONTEXT =
  /\b(intervalo|primeiro tempo|primer tiempo|entretiempo|descanso|ida|agregado|global|parcial|half ?time|half-time|first half|first leg|aggregate)\b/;

const GOAL_VERBS: Record<AgentLanguage, RegExp> = {
  pt: /\b(marc(ou|a|ar|ando)|fez (o|os|um|dois|tres) gols?|anotou|balancou|abriu o placar|ampliou|descontou|virou|converteu|gol de|gols de|assistencia|gol contra|cabecada)\b/,
  es: /\b(marco|marca|anoto|convirtio|abrio el marcador|amplio|desconto|igualo|gol de|goles de|asistencia|gol en contra|de cabeza|de penal)\b/,
  en: /\b(scored|scores|scoring|netted|nets|converted|opened the scoring|doubled|equali[sz]ed|pulled one back|goals? (?:from|by)|assist(?:ed|s)?|own goal|header|headed|from the (?:penalty )?spot|brace|hat-trick|hat trick)\b/,
};

/** Verbo que faz da pessoa citada logo antes a autora do gol ("X marcou", "X anotó"). */
const SCORED_AFTER: Record<AgentLanguage, string> = {
  pt: '(?:marcou|marca|anotou|converteu|abriu o placar|ampliou|descontou|empatou|virou|balancou as redes|fez (?:o |os |um |dois |tres |seu |o seu )?(?:(?:primeiro|segundo|terceiro|quarto|quinto|ultimo) )?gols?)',
  es: '(?:marco|marca|anoto|convirtio|abrio el marcador|amplio|desconto|igualo|empato|hizo (?:el |los |un |dos |tres |su )?(?:(?:primer|segundo|tercer|cuarto|quinto|ultimo) )?gol(?:es)?)',
  en: '(?:scored|scores|netted|nets|converted|opened the scoring|doubled the lead|equali[sz]ed|pulled one back|headed in|struck|found the net|got (?:the |a |his |two |three )?(?:(?:first|second|third|opening|winning|equali[sz]ing|late) )?goals?)',
};
/** Expressão que faz da pessoa citada logo depois a autora do gol ("gol de X", "convertido por X"). */
const SCORED_BEFORE: Record<AgentLanguage, string> = {
  pt: '(?:gols? de|gols? marcados? por|marcado por|convertido por|anotado por|feito por)',
  es: '(?:goles? de|tanto de|marcado por|anotado por|convertido por)',
  en: '(?:goals? (?:from|by)|scored by|netted by|converted by|a brace from|a header from|strike from|an? (?:own )?goal from)',
};

/** Fase alcançada ("a final", "as semifinais", "la siguiente fase"): o desfecho só vale com ela no texto. */
const STAGE_PT =
  '(?:a |as |o )?(?:grande )?(?:final|semifinal|semifinais|quartas(?: de final)?|oitavas(?: de final)?|proxima fase|fase seguinte|proxima etapa|decisao)\\b';
const STAGE_ES =
  '(?:la |las |los |el )?(?:gran )?(?:final|semifinal|semifinales|cuartos(?: de final)?|octavos(?: de final)?|siguiente fase|proxima fase|siguiente ronda|definicion)\\b';
const STAGE_EN =
  '(?:the )?(?:grand )?(?:final|finals|semifinals?|semi-finals?|quarterfinals?|quarter-finals?|round of (?:16|32|64)|last (?:16|32)|next round|next stage|knockout stage|playoffs?|decider)\\b';
const ORDINAL_PREFIX = '(?:bi|tri|tetra|penta|hexa|hepta|octa|enea|deca)?';

/**
 * Verbos de desfecho do confronto: quem passou ou foi campeão (`advance`) e quem caiu (`out`), presos ao contexto
 * ("passou para a final", "conquistou o título"; não "passou à frente", "conquistou a vitória"). O sujeito é o time
 * citado mais perto antes do verbo (fora os que são objeto: "eliminou o X", "perdeu para o X"). Na dúvida, não
 * reprova: derrubar um resumo bom custa mais do que deixar passar um caso raro.
 */
const OUTCOME_VERBS: Record<AgentLanguage, { advance: RegExp; out: RegExp; objectMarker: RegExp }> = {
  pt: {
    advance: new RegExp(
      [
        '(?:se )?classific(?:ou|a|am|aram)\\b',
        'classificad[oa]s?\\b',
        `avanc(?:ou|a|am|aram) (?:para |ate )?${STAGE_PT}`,
        'avanc(?:ou|a|am|aram) de fase\\b',
        'avanc(?:ou|aram)(?=\\s*(?:[,.;!]|$))',
        `passou (?:para |as? )?${STAGE_PT}`,
        'passou de fase\\b',
        'garantiu (?:a )?vaga\\b',
        'carimbou (?:a )?vaga\\b',
        `(?:esta|estara) na ${STAGE_PT.replace('(?:a |as |o )?', '')}`,
        `(?:e|foi|sera|sagrou-se|se sagrou|tornou-se|se tornou) (?:o |a )?${ORDINAL_PREFIX}campe(?:ao|a|oes)\\b`,
        'eliminou\\b',
        'despachou\\b',
        `conquist(?:ou|a) (?:o |a )?(?:titulo|taca|vaga|trofeu|copa|${ORDINAL_PREFIX}campeonato|\\S+ titulo)\\b`,
        'levantou a taca\\b',
        'ergueu a taca\\b',
        'fic(?:ou|a) com (?:o titulo|o trofeu|o terceiro lugar|a vaga|a taca)\\b',
      ]
        .map((x) => `\\b${x}`)
        .join('|'),
      'g',
    ),
    out: /\b(eliminad[oa]s?|se despediu|ficou fora|ficou pelo caminho|deu adeus|vice-?campe(?:ao|a|oes))\b/g,
    objectMarker:
      /\b(eliminou|eliminar|eliminando|despachou|despachar|bateu|bater|batendo|venceu|vencer|vencendo|derrotou|derrotar|derrotando|superou|superar|superando|goleou|tirou|tirando|deixou|deixando|perdeu para|perder para|perdendo para|para|de|do|da|diante|contra|sobre|com)\s+(?:(?:o|a|os|as)\s+)?$/,
  },
  es: {
    advance: new RegExp(
      [
        '(?:se )?clasific(?:o|a|an|aron)\\b',
        'clasificad[oa]s?\\b',
        `avanz(?:o|a|an|aron) (?:a |hasta )?${STAGE_ES}`,
        'avanz(?:o|a|an|aron) de (?:fase|ronda)\\b',
        'avanz(?:o|aron)(?=\\s*(?:[,.;!]|$))',
        `paso a ${STAGE_ES}`,
        'paso de (?:fase|ronda)\\b',
        `se metio en ${STAGE_ES}`,
        `(?:esta|estara) en ${STAGE_ES}`,
        `(?:es|fue|sera|se consagro|se corono|salio) (?:el |la )?${ORDINAL_PREFIX}campeon(?:a|es)?\\b`,
        'se consagro\\b',
        'elimino\\b',
        'despacho\\b',
        `conquisto (?:el |la |su )?(?:titulo|copa|trofeo|clasificacion|cupo|${ORDINAL_PREFIX}campeonato|\\S+ titulo)\\b`,
        'gana su titulo\\b',
        'levanto la copa\\b',
        'alzo la copa\\b',
        'se quedo con (?:el titulo|el trofeo|el tercer puesto|la copa)\\b',
      ]
        .map((x) => `\\b${x}`)
        .join('|'),
      'g',
    ),
    out: /\b(eliminad[oa]s?|quedo afuera|quedo fuera|se despidio|quedo en el camino|dijo adios|subcampeon(?:a|es)?)\b/g,
    objectMarker:
      /\b(elimino|eliminar|eliminando|despacho|vencio|vencer|venciendo|derroto|derrotar|derrotando|supero|superar|superando|goleo|gano a|dejo|dejando|dejar|perdio con|perdio ante|a|al|de|del|ante|contra|sobre|con|frente a)\s+(?:(?:el|la|los|las)\s+)?$/,
  },
  en: {
    advance: new RegExp(
      [
        'qualif(?:ied|ies|y)\\b',
        `advanc(?:ed|es) (?:to|into) ${STAGE_EN}`,
        'advanc(?:ed|es)(?=\\s*(?:[,.;!]|$))',
        `(?:moved|moves|went|goes|progressed|progresses|marched|reached|reaches|booked (?:a|their|its) (?:place|spot|ticket) in) (?:on )?(?:to |into )?${STAGE_EN}`,
        `(?:is|are|will be) (?:in|into) ${STAGE_EN}`,
        'went through\\b',
        'goes through\\b',
        `(?:is|are|was|were|became|become|crowned|will be) (?:the )?champions?\\b`,
        'won the (?:title|cup|trophy|championship|final|series)\\b',
        'wins the (?:title|cup|trophy|championship|final|series)\\b',
        'lifted the (?:trophy|cup)\\b',
        'clinched the (?:title|cup|trophy|championship)\\b',
        'claimed (?:the |its |their )?(?:title|cup|trophy|third place)\\b',
        'eliminated\\b(?=\\s+(?:the\\s+)?\\p{L})',
        'knocked out\\b(?=\\s+(?:the\\s+)?\\p{L})',
        't(?:ook|akes) third place\\b',
        'finished third\\b',
      ]
        .map((x) => `\\b${x}`)
        .join('|'),
      'gu',
    ),
    out: /\b(were eliminated|was eliminated|is eliminated|are eliminated|bowed out|bows out|crashed out|crashes out|went out|goes out|knocked out of|runners?-up)\b/g,
    objectMarker:
      /\b(eliminated|eliminating|eliminate|knocked out|knocking out|beat|beating|defeated|defeating|edged|edging|past|over|against|to|by|from|of|with|for|on)\s+(?:the\s+)?$/,
  },
};
/**
 * Verbo que não afirma o desfecho de quem vem antes: negação ("não se classificou"), infinitivo ("perto de ser
 * eliminado", "evitou ser eliminado") e clivada ("quem avançou foi o X", o sujeito vem depois).
 */
/** Desfecho de um duelo (`outcome.duel`): quem venceu a luta (`win`) e quem perdeu (`lose`). */
/** Logo depois do verbo, uma parcial (set, quarto, período, tempo, entrada, round), nos três idiomas, já sem acento. */
const PARTIAL_OBJECT =
  /^\s+(?:o|a|os|as|el|la|los|las|the|um|uma|un|una)\s+(?:(?:primeir[oa]|segund[oa]|terceir[oa]|quart[oa]|quint[oa]|ultim[oa]|primer|primera|tercer|tercera|first|second|third|fourth|fifth|last|opening|final|\d+(?:o|a|st|nd|rd|th)?)\s+)?(?:sets?|quartos?|cuartos?|quarters?|periodos?|periods?|tempos?|tiempos?|half|halves|entradas?|innings?|parciais|parciales|parcial|rounds?|assaltos?)\b/u;

const DUEL_VERBS: Record<AgentLanguage, { win: RegExp; lose: RegExp }> = {
  pt: {
    win: /\b(?:venceu|vence|derrotou|derrota|bateu|superou|finalizou|nocauteou|ganhou (?:de|a luta|por))\b/g,
    lose: /\b(?:perdeu|perde|foi derrotad[oa]|foi finalizad[oa]|foi nocautead[oa])\b/g,
  },
  es: {
    win: /\b(?:vencio|vence|derroto|derrota|supero|finalizo|noqueo|gano (?:a|la pelea|por))\b/g,
    lose: /\b(?:perdio|pierde|fue derrotad[oa]|fue finalizad[oa]|fue noquead[oa])\b/g,
  },
  en: {
    win: /\b(?:beat|beats|defeated|defeats|submitted|stopped|knocked out|won (?:the fight|by|over))\b/g,
    lose: /\b(?:lost|loses|was defeated|was submitted|was stopped|was knocked out)\b/g,
  },
};

const NOT_AN_OUTCOME =
  /\b(nao|no|nunca|sem|sin|ser|evitou|evitar|evito|quase|casi|quem|quien|not|never|without|be|avoided|avoid|nearly|almost|who|failed to|could|can|would|might|may|chance to|hopes? to)\s+(?:(?:se|foi|fue|esta|esteve|ser|be|been|have|has)\s+)?$/;
/** Oração relativa entre o time e o verbo: "o Corinthians, que foi eliminado", "…nos pênaltis, que acabou eliminado". */
const RELATIVE = /^(?:\s+[^,;.]{0,25})?\s*,?\s*(?:que|quien|el cual|la cual|who|which)\b[^,;]*$/;

// ─── extração ────────────────────────────────────────────────────────────────────────────────────

const WORD_RE = /[\p{L}\p{M}\d][\p{L}\p{M}\d'’.-]*/gu;

function cleanToken(token: string): string {
  // possessivo inglês ("Fluminense's") é o próprio nome
  return token.replace(/['’]s$/u, '').replace(/[.'’-]+$/u, '');
}

function tokensOf(text: string): string[] {
  return (text.match(WORD_RE) ?? []).map(cleanToken).map(normalizeText).filter(Boolean);
}

function isCapitalized(token: string): boolean {
  return /^\p{Lu}/u.test(token);
}

/**
 * Só no início de frase, e não na lista geral: em espanhol "A Cúcuta le alcanzó" começa com preposição, mas
 * "a" na lista geral deixaria passar "Serie A" (as duas palavras seriam comuns) sem estar nos fatos.
 */
const INITIAL_ONLY: Partial<Record<AgentLanguage, ReadonlySet<string>>> = { es: new Set(['a']) };

/** Sequências de palavras com inicial maiúscula (com conectores internos) por frase. */
function nameRuns(sentence: string, lang: AgentLanguage): string[][] {
  const runs: string[][] = [];
  const words: { text: string; start: number }[] = [];
  for (const m of sentence.matchAll(WORD_RE)) words.push({ text: cleanToken(m[0]), start: m.index });
  const sentenceInitial = (start: number) => {
    const before = sentence.slice(0, start).trimEnd();
    return before === '' || /[.!?:;"«(—–]$/u.test(before);
  };
  // A vírgula separa nomes ("En el Estadio El Sadar, Osasuna ganó"); sem isso os dois viram um nome inexistente.
  const afterComma = (start: number) => sentence.slice(0, start).trimEnd().endsWith(',');
  let current: string[] = [];
  let currentInitial = false;
  const flush = () => {
    while (current.length && CONNECTORS.has(normalizeText(current.at(-1)!))) current.pop();
    if (currentInitial) {
      while (current.length) {
        const first = normalizeText(current[0]!);
        if (!STOPWORDS[lang].has(first) && !INITIAL_ONLY[lang]?.has(first)) break;
        current.shift();
      }
    }
    // Siglas e palavras comuns isoladas (VAR, Gols:) também saem.
    if (current.length && current.every((t) => STOPWORDS[lang].has(normalizeText(t)))) current = [];
    if (current.length) runs.push(current);
    current = [];
    currentInitial = false;
  };
  words.forEach((w, i) => {
    const cap = isCapitalized(w.text);
    if (cap) {
      const initial = sentenceInitial(w.start);
      if (current.length && (initial || afterComma(w.start))) flush();
      if (!current.length) currentInitial = initial;
      current.push(w.text);
      return;
    }
    const next = words[i + 1];
    if (current.length && CONNECTORS.has(normalizeText(w.text)) && next && isCapitalized(next.text)) {
      current.push(w.text);
      return;
    }
    flush();
  });
  flush();
  return runs;
}

function isSubsequence(candidate: readonly string[], allowed: readonly string[]): boolean {
  if (candidate.length === 0 || candidate.length > allowed.length) return false;
  outer: for (let i = 0; i + candidate.length <= allowed.length; i++) {
    for (let j = 0; j < candidate.length; j++) if (allowed[i + j] !== candidate[j]) continue outer;
    return true;
  }
  return false;
}

/** Remove os nomes permitidos do texto normalizado (para não ler números de dentro de nomes). */
function stripNames(normalized: string, names: readonly string[]): string {
  let out = ` ${normalized} `;
  const sorted = [...new Set(names.map(normalizeText).filter((n) => n.length > 1))].sort(
    (a, b) => b.length - a.length,
  );
  for (const n of sorted) {
    out = out.replace(new RegExp(`(?<![\\p{L}\\d])${escapeRegExp(n)}(?![\\p{L}\\d])`, 'gu'), ' ');
  }
  return out;
}

function hasPair(list: readonly (readonly [number, number])[] | undefined, a: number, b: number): boolean {
  return (list ?? []).some(([x, y]) => (x === a && y === b) || (x === b && y === a));
}

const SCORE_RE =
  /(?<![\d:+]|\d[.,])(\d{1,2})\s*(?:a|x|×|-|–|—)\s*(\d{1,2})(?![\d:%'′+]|[.,]\d|\s*(?:min|minutos?)\b)/g;
const MINUTE_RE =
  /(?<![\d,.+])(\d{1,3})(?:\s*\+\s*(\d{1,2}))?\s*(?:'|′|min\b|minutos?\b)|(?<![\d,.+])(\d{1,3})\s*\+\s*(\d{1,2})(?!\d)|\b(?:aos|a los)\s+(\d{1,3})(?:\s*\+\s*(\d{1,2}))?(?![\d+])(?!\s*(?:a|x|-)\s*\d)/g;
const NUMBER_RE = /(?<![\d])(\d+(?:[.,]\d+)?)(?!\d)/g;
/**
 * Ordinais de título ("tetracampeão", "penta", "bicampeonato", "tetracampeón"): valem como número (4, 5, 2...).
 * Só o prefixo sozinho ou seguido de "campe...", para não pegar "tricolor".
 */
const TITLE_ORDINALS: Record<string, number> = {
  bi: 2,
  tri: 3,
  tetra: 4,
  penta: 5,
  hexa: 6,
  hepta: 7,
  octa: 8,
  enea: 9,
  deca: 10,
};
const TITLE_ORDINAL_RE = /(?<![a-z])(bi|tri|tetra|penta|hexa|hepta|octa|enea|deca)(?:campe[a-z]*)?(?![a-z])/g;

// ─── validação ───────────────────────────────────────────────────────────────────────────────────

/** O termo (normalizado) como palavra inteira. */
const wordRe = (term: string, flags = '') =>
  new RegExp(`(?<![\\p{L}\\d])${escapeRegExp(term)}(?![\\p{L}\\d])`, `u${flags}`);

/** Confere o texto contra os fatos. Lista vazia = nenhuma divergência encontrada. */
export function checkFacts(text: string, facts: FactSheet, locale: string): FactViolation[] {
  const lang = languageOf(locale);
  const out: FactViolation[] = [];
  const numbers = new Set(facts.numbers);
  const allowedTokens = facts.names.map(tokensOf).filter((t) => t.length > 0);
  const people = (facts.people ?? []).map(normalizeText).filter(Boolean);
  const roles = facts.goalRoles && {
    scorers: new Set(facts.goalRoles.scorers.map(normalizeText)),
    assists: new Set(facts.goalRoles.assists.map(normalizeText)),
    missed: new Set(facts.goalRoles.missedPenalties.map(normalizeText)),
  };

  const nameAllowed = (tokens: string[]): boolean => {
    const norm = tokens.map(normalizeText);
    if (norm.every((t) => STOPWORDS[lang].has(t))) return true;
    return allowedTokens.some((a) => isSubsequence(norm, a));
  };

  for (const sentence of splitSentences(text)) {
    const normalized = normalizeText(sentence);
    const stripped = stripNames(normalized, facts.names);

    // nomes próprios
    for (const run of nameRuns(sentence, lang)) {
      if (nameAllowed(run)) continue;
      // tenta as partes separadas pelos conectores ("Palmeiras de Abel" → "Palmeiras", "Abel")
      const parts: string[][] = [[]];
      for (const t of run) {
        if (CONNECTORS.has(normalizeText(t))) parts.push([]);
        else parts.at(-1)!.push(t);
      }
      for (const part of parts.filter((p) => p.length)) {
        if (!nameAllowed(part)) out.push({ kind: 'unknown_name', value: part.join(' '), sentence });
      }
    }

    // placares
    const scorePairs: [number, number][] = [];
    for (const m of stripped.matchAll(SCORE_RE)) {
      const a = Number(m[1]);
      const b = Number(m[2]);
      scorePairs.push([a, b]);
      if (!hasPair(facts.scores, a, b)) out.push({ kind: 'unknown_score', value: `${a}-${b}`, sentence });
    }
    if (facts.resultScores && RESULT_VERBS[lang].test(normalized) && !PARTIAL_CONTEXT.test(normalized)) {
      for (const [a, b] of scorePairs) {
        if (hasPair(facts.scores, a, b) && !hasPair(facts.resultScores, a, b))
          out.push({ kind: 'wrong_result', value: `${a}-${b}`, sentence });
      }
    }

    // minutos
    if (facts.minutes) {
      for (const m of stripped.matchAll(MINUTE_RE)) {
        const minute = Number(m[1] ?? m[3] ?? m[5]);
        const extraRaw = m[2] ?? m[4] ?? m[6];
        const extra = extraRaw === undefined ? null : Number(extraRaw);
        const ok = facts.minutes.some(
          (f) =>
            (f.minute === minute && (extra === null || f.extra === extra)) ||
            (extra === null && f.extra !== null && f.minute + f.extra === minute),
        );
        if (!ok)
          out.push({
            kind: 'unknown_minute',
            value: extra === null ? `${minute}'` : `${minute}+${extra}'`,
            sentence,
          });
      }
    }

    // números (algarismos e por extenso)
    for (const m of stripped.matchAll(NUMBER_RE)) {
      const value = Number(m[1]!.replace(',', '.'));
      if (!numbers.has(value)) out.push({ kind: 'unknown_number', value: m[1]!, sentence });
    }
    for (const m of stripped.matchAll(TITLE_ORDINAL_RE)) {
      if (!numbers.has(TITLE_ORDINALS[m[1]!]!)) out.push({ kind: 'unknown_number', value: m[0], sentence });
    }
    for (const [word, value] of Object.entries(NUMBER_WORDS[lang])) {
      if (new RegExp(`(?<![a-z])${word}(?![a-z])`).test(stripped) && !numbers.has(value))
        out.push({ kind: 'unknown_number', value: word, sentence });
    }

    // autoria de gol: em frase sobre gol, toda pessoa citada precisa ter participado de um gol; quem só deu a
    // assistência ou perdeu o pênalti pode ser citado, mas não como autor ("X marcou", "gol de X")
    if (roles && GOAL_VERBS[lang].test(normalized)) {
      for (const p of people) {
        if (roles.scorers.has(p)) continue;
        // menção dentro do nome mais longo de outra pessoa ("Raphael Veiga" em "Raphael Veiga Jr") não conta
        let text = normalized;
        for (const q of people)
          if (q.length > p.length && q.includes(p)) text = text.replace(wordRe(q, 'g'), ' # ');
        const name = escapeRegExp(p);
        if (!wordRe(p).test(text)) continue;
        const otherRole = roles.assists.has(p) || roles.missed.has(p);
        const claimsGoal = new RegExp(
          `(?<![\\p{L}\\d])${name}(?:,[^,]{0,40},)?\\s+${SCORED_AFTER[lang]}(?![\\p{L}])|${SCORED_BEFORE[lang]}\\s+${name}(?![\\p{L}\\d])`,
          'u',
        ).test(text);
        if (!otherRole || claimsGoal) out.push({ kind: 'wrong_scorer', value: p, sentence });
      }
    }

    // desfecho do confronto: quem caiu não pode aparecer como quem passou/foi campeão, nem o contrário
    if (facts.outcome) {
      for (const name of outcomeViolations(normalized, facts.outcome, lang))
        out.push({ kind: 'wrong_outcome', value: name, sentence });
    }
  }
  return dedupe(out);
}

/**
 * Times trocados no desfecho: verbo de classificação/título com quem caiu como sujeito, ou verbo de eliminação
 * com quem passou. O sujeito é o time citado mais perto antes do verbo, pulando os que são objeto ("eliminou o
 * X", "perdeu para o X"), salvo quando o verbo vem logo depois dele numa oração relativa ("X, que avançou").
 */
function outcomeViolations(
  normalized: string,
  outcome: NonNullable<FactSheet['outcome']>,
  lang: AgentLanguage,
): string[] {
  // siglas de 3 letras ("SAO", "PAL") casariam palavras comuns ("são"): ficam de fora
  const winners = new Set(outcome.winners.map(normalizeText).filter((n) => n.length > 3));
  const losers = new Set(outcome.losers.map(normalizeText).filter((n) => n.length > 3));
  // nome dos dois lados (ex.: "Atlético") não identifica ninguém
  for (const n of [...winners]) if (losers.delete(n)) winners.delete(n);
  const mentions: { start: number; end: number; name: string; winner: boolean }[] = [];
  const all = [
    ...[...winners].map((n) => [n, true] as const),
    ...[...losers].map((n) => [n, false] as const),
  ];
  for (const [name, winner] of all.sort((a, b) => b[0].length - a[0].length)) {
    const re = new RegExp(`(?<![\\p{L}\\d])${escapeRegExp(name)}(?![\\p{L}\\d])`, 'gu');
    for (const m of normalized.matchAll(re)) {
      const start = m.index;
      const end = start + name.length;
      if (mentions.some((x) => start < x.end && end > x.start)) continue;
      mentions.push({ start, end, name, winner });
    }
  }
  if (!mentions.length) return [];
  const verbs = OUTCOME_VERBS[lang];
  const subjectBefore = (at: number) => {
    const before = mentions.filter((x) => x.end <= at).sort((a, b) => b.end - a.end);
    const nearest = before[0];
    if (nearest && RELATIVE.test(normalized.slice(nearest.end, at))) return nearest;
    return before.find((x) => !verbs.objectMarker.test(normalized.slice(0, x.start)));
  };
  const out: string[] = [];
  const checks: (readonly [RegExp, boolean])[] = [
    [verbs.advance, false],
    [verbs.out, true],
  ];
  const duel = outcome.duel ? [DUEL_VERBS[lang].win, DUEL_VERBS[lang].lose] : [];
  checks.push(...duel.map((re, i) => [re, i === 0] as const).map(([re, win]) => [re, !win] as const));
  for (const [re, wrongIfWinner] of checks) {
    for (const m of normalized.matchAll(re)) {
      if (NOT_AN_OUTCOME.test(normalized.slice(0, m.index))) continue;
      // "venceu o segundo set", "lost the third quarter": uma parcial, não o resultado
      if (duel.includes(re) && PARTIAL_OBJECT.test(normalized.slice(m.index + m[0].length))) continue;
      const subject = subjectBefore(m.index);
      if (subject && subject.winner === wrongIfWinner) out.push(subject.name);
    }
  }
  return out;
}

function dedupe(list: FactViolation[]): FactViolation[] {
  const seen = new Set<string>();
  return list.filter((v) => {
    const key = `${v.kind}|${v.value}|${v.sentence}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Papel de uma pessoa num gol: autor (gol contra incluído), assistência ou pênalti perdido. */
export type GoalRole = 'scorer' | 'assist' | 'missed_penalty';

/** Acumula números e placares para montar um `FactSheet` sem repetição. */
export class FactSheetBuilder {
  private readonly numbers = new Set<number>();
  private readonly scores: [number, number][] = [];
  private readonly resultScores: [number, number][] = [];
  private readonly names = new Set<string>();
  private readonly people = new Set<string>();
  private readonly goalRoles = {
    scorer: new Set<string>(),
    assist: new Set<string>(),
    missed_penalty: new Set<string>(),
  };
  private outcomeSides: { winners: string[]; losers: string[]; duel?: boolean } | null = null;
  private readonly minutes: FactMinute[] = [];
  private withResults = false;
  private withMinutes = false;
  private withGoals = false;

  number(...values: (number | null | undefined)[]): this {
    for (const v of values) if (typeof v === 'number' && Number.isFinite(v)) this.numbers.add(v);
    return this;
  }

  score(a: number | null | undefined, b: number | null | undefined, opts: { result?: boolean } = {}): this {
    if (typeof a !== 'number' || typeof b !== 'number') return this;
    this.number(a, b);
    if (!hasPair(this.scores, a, b)) this.scores.push([a, b]);
    if (opts.result) {
      this.withResults = true;
      if (!hasPair(this.resultScores, a, b)) this.resultScores.push([a, b]);
    }
    return this;
  }

  /** Liga a regra de resultado mesmo sem placar marcado (ex.: só o placar final). */
  expectResults(): this {
    this.withResults = true;
    return this;
  }

  name(...values: (string | null | undefined)[]): this {
    for (const v of values) if (v && v.trim()) this.names.add(v.trim());
    return this;
  }

  /** Pessoa citável; `goal` = o papel dela num gol (autor, assistência ou pênalti perdido). */
  person(name: string | null | undefined, opts: { goal?: GoalRole } = {}): this {
    if (!name || !name.trim()) return this;
    this.name(name);
    this.people.add(name.trim());
    if (opts.goal) this.goalRoles[opts.goal].add(name.trim());
    return this;
  }

  /** Liga a regra de desfecho: nomes de quem passou/foi campeão e de quem caiu. */
  outcome(
    winners: readonly (string | null | undefined)[],
    losers: readonly (string | null | undefined)[],
    opts: { duel?: boolean } = {},
  ): this {
    const clean = (list: readonly (string | null | undefined)[]) => [
      ...new Set(list.filter((v): v is string => !!v && !!v.trim()).map((v) => v.trim())),
    ];
    this.outcomeSides = {
      winners: clean(winners),
      losers: clean(losers),
      ...(opts.duel ? { duel: true } : {}),
    };
    return this;
  }

  /** Liga a regra de autoria de gol. */
  expectGoals(): this {
    this.withGoals = true;
    return this;
  }

  minute(minute: number | null | undefined, extra: number | null | undefined): this {
    this.withMinutes = true;
    if (typeof minute !== 'number') return this;
    this.number(minute, extra);
    if (typeof extra === 'number') this.number(minute + extra);
    this.minutes.push({ minute, extra: typeof extra === 'number' ? extra : null });
    return this;
  }

  build(): FactSheet {
    const sheet: FactSheet = {
      numbers: [...this.numbers],
      scores: this.scores,
      names: [...this.names],
      people: [...this.people],
    };
    if (this.withResults) sheet.resultScores = this.resultScores;
    if (this.withMinutes) sheet.minutes = this.minutes;
    if (this.withGoals)
      sheet.goalRoles = {
        scorers: [...this.goalRoles.scorer],
        assists: [...this.goalRoles.assist],
        missedPenalties: [...this.goalRoles.missed_penalty],
      };
    if (this.outcomeSides) sheet.outcome = this.outcomeSides;
    return sheet;
  }
}
