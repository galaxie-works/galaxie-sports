import { VAR_DETAILS } from '@galaxie/contracts';
import { describe, expect, it } from 'vitest';

import { LOCALES } from './config';
import { NAMESPACES } from './dictionary';
import { fill, placeholdersOf } from './text';

type Tree = { [key: string]: string | Tree };

/** Folhas do dicionário como `caminho.da.chave → texto`. */
function leaves(tree: Tree, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') out.set(path, value);
    else for (const [k, v] of leaves(value, path)) out.set(k, v);
  }
  return out;
}

const namespaces = Object.entries(NAMESPACES) as [string, Record<(typeof LOCALES)[number], Tree>][];
const translations = LOCALES.filter((l) => l !== 'pt-BR');

describe.each(namespaces)('dicionário %s', (_name, messages) => {
  const base = leaves(messages['pt-BR']);

  it.each(translations)('%s tem exatamente as chaves do pt-BR', (locale) => {
    expect([...leaves(messages[locale]).keys()].sort()).toEqual([...base.keys()].sort());
  });

  it.each(LOCALES)('%s não tem texto vazio', (locale) => {
    const empty = [...leaves(messages[locale])].filter(([, text]) => !text.trim()).map(([k]) => k);
    expect(empty).toEqual([]);
  });

  it.each(translations)('%s usa as mesmas variáveis {x} e tags <x> do pt-BR', (locale) => {
    const other = leaves(messages[locale]);
    const diff = [...base]
      .filter(([key, text]) => placeholdersOf(text).join() !== placeholdersOf(other.get(key) ?? '').join())
      .map(([key]) => key);
    expect(diff).toEqual([]);
  });

  it.each(translations)('%s não ficou em português (sem ã, õ, ç)', (locale) => {
    const leftovers = [...leaves(messages[locale])]
      .filter(([, text]) => /[ãõçÃÕÇ]/.test(text.replace(PROPER_NAMES, '')))
      .map(([key, text]) => `${key}: ${text}`);
    expect(leftovers).toEqual([]);
  });
});

/**
 * Espanhol neutro com tú (#2207, #2208): nada de voseo ("probá", "podés", "guardalo"), de usted ("Indique", "su
 * cuenta") nem de regionalismo rioplatense ("acá", "grilla", "alargue"). As formas genéricas pegam o imperativo do
 * vos (palavra terminada em á/é/í tônico) e o presente do vos (-ás/-és/-ís); as listas ao lado liberam as palavras
 * do espanhol neutro que terminam igual.
 */
const SPANISH_ALLOWED_STRESSED = new Set([
  'está',
  'esté',
  'aquí',
  'allá',
  'allí',
  'ahí',
  'acullá',
  'caché',
  'degradé',
  'pedigrí',
  'canadá',
  'panamá',
  'copié',
  'marqué',
  'encontré',
  'jugué',
  'busqué',
]);
const SPANISH_ALLOWED_STRESSED_S = new Set([
  'país',
  'inglés',
  'portugués',
  'francés',
  'japonés',
  'holandés',
  'irlandés',
  'escocés',
  'galés',
  'interés',
  'través',
  'después',
  'estás',
  'demás',
  'además',
  'atrás',
  'detrás',
  'quizás',
  'jamás',
  'más',
  'cortés',
  'revés',
  'adiós',
  'tomás',
  'nicolás',
  'matías',
  'andrés',
  'inés',
  'jesús',
  'compás',
  'anís',
  'maíz',
]);
const SPANISH_REGIONAL =
  /(?<!\p{L})([Vv]os|[Ss]os|[Aa]cá|[Gg]rillas?|[Aa]largue|[Ii]nscript[oa]s?|[Cc]ontanos|[Gg]uardal[oa]s?|[Pp]robal[oa]|[Uu]sal[oa]|[Ff]ijate|[Rr]egistrate|[Ss]uscribite|[Pp]edil[eo]|[Mm]andal[eo])(?!\p{L})/u;
const SPANISH_USTED =
  /(?<!\p{L})([Uu]sted|[Uu]stedes|Indique|Intente|Elija|Recargue|Pruebe|Pida|Haga|Ponga|Ingrese|Seleccione|Verifique|Comuníquese|Asegúrese|Marque|Escriba|Confirme|Espere|Vuelva|Revise)(?!\p{L})/u;
/**
 * A página do responsável fala com o adulto por usted, como o e-mail que leva até ela (`apps/api/src/guardian/texts.ts`,
 * #1113): o texto é versionado com o advogado e o fluxo não mistura registros.
 */
const USTED_NAMESPACES = new Set(['guardian']);

function spanishVoiceIssues(text: string, allowUsted = false): string[] {
  const issues: string[] = [];
  const regional = text.match(SPANISH_REGIONAL);
  if (regional) issues.push(regional[1]!);
  const usted = allowUsted ? null : text.match(SPANISH_USTED);
  if (usted) issues.push(usted[1]!);
  for (const [word] of text.matchAll(/(?<!\p{L})\p{L}{4,}(?!\p{L})/gu)) {
    const lower = word.toLowerCase();
    if (/[áéí]$/.test(lower) && !/rá$/.test(lower) && !SPANISH_ALLOWED_STRESSED.has(lower)) issues.push(word);
    if (/[áéí]s$/.test(lower) && !/rás$/.test(lower) && !SPANISH_ALLOWED_STRESSED_S.has(lower))
      issues.push(word);
  }
  return [...new Set(issues)];
}

describe('espanhol neutro com tú (#2207, #2208)', () => {
  it.each(namespaces)(
    '%s não usa voseo nem regionalismo (nem usted, fora a página do responsável)',
    (name, messages) => {
      const spanish = LOCALES.find((l) => l.startsWith('es'))!;
      const found = [...leaves(messages[spanish])]
        .map(([key, text]) => [key, spanishVoiceIssues(text, USTED_NAMESPACES.has(name))] as const)
        .filter(([, issues]) => issues.length > 0)
        .map(([key, issues]) => `${name}.${key}: ${issues.join(', ')}`);
      expect(found).toEqual([]);
    },
  );

  it('a guarda pega as formas do vos e do usted e libera o espanhol neutro', () => {
    expect(spanishVoiceIssues('Probá de nuevo: podés elegir acá.')).toEqual(['acá', 'Probá', 'podés']);
    expect(spanishVoiceIssues('Indique su nombre.')).toEqual(['Indique']);
    expect(spanishVoiceIssues('Guardalo antes de salir.')).toEqual(['Guardalo']);
    expect(
      spanishVoiceIssues('Después de esto, el país está aquí y la caché aparecerá. ¿Estás listo?'),
    ).toEqual([]);
  });
});

/**
 * Contagem seguida de substantivo precisa de forma plural (#2214): objeto `{ one, other }` ou a forma
 * em linha `{count} {count|dia|dias}`. Sem isso a tela mostra "1 dias". Ficam de fora as unidades
 * (h, min, s, px, pts), as palavras que não flexionam e os números que nunca valem 1 (prazos e
 * tetos de configuração).
 */
const COUNT_VARS =
  'count|n|days|hours|minutes|seconds|months|credits|matches|draws|laps|calls|searches|issues|notices|events|likes|comments|created|reactivated|archived|rooms';
const COUNT_THEN_WORD = new RegExp(
  `\\{(${COUNT_VARS})\\} +(?!(?:h|s|min|px|pts|d|de|a|até|no|na|em|por|e|com|con|with|of|da|do|in|at|on|to|from|esperando|awaiting|previsto|expected|held|new|approved|created|reactivated|archived|left|likes|me|waiting|past|decided|del|ao|en|more|más|live|vivo|desde|since|queued)(?![\\p{L}\\p{N}]))[\\p{L}]`,
  'gu',
);
/** Números de configuração (nunca 1) e textos longos em que a contagem é exemplo. */
const PLURAL_EXEMPT = new Set([
  'client.planStore.trialDays',
  'client.planStore.startTrial',
  'client.members.inviteTtl',
  'email.otp.validity',
  'signup.shell.subtitle',
  'cosmos.overview.enableSafety',
  'cosmos.overview.emptyDescription',
  'ops.modules.measuredWindow',
  'ops.tasks.limit',
  'client.editor.liveList.limitItem',
  'client.overview.rate',
  'client.overview.quota',
  'landing.bento.profile.form',
  'landing.markets.summaryWatch',
  'landing.markets.summaryVoices',
  'live.board.finished',
  'live.filters.windowOption',
  'live.filters.finishedEmpty',
  'pages.competition.eventsCapped',
  'lineup.admin.verification.commitment',
  'equestrian.recent.latam',
  'race.bio.diedAge',
  'auth.code.sent',
  'chatPanel.legalExport.description',
  'ops.modules.intro',
]);

describe.each(namespaces)('formas plurais em %s (#2214)', (name, messages) => {
  it.each(LOCALES)('%s não escreve contagem com substantivo sem forma plural', (locale) => {
    const missing = [...leaves(messages[locale])]
      .filter(([key]) => !PLURAL_EXEMPT.has(`${name}.${key}`) && !/\.(one|other)$/.test(key))
      .filter(([, text]) => [...text.matchAll(COUNT_THEN_WORD)].some((m) => !text.includes(`{${m[1]}|`)))
      .map(([key, text]) => `${name}.${key}: ${text}`);
    expect(missing).toEqual([]);
  });
});

describe('fill com plural em linha (#2214)', () => {
  it('escolhe singular só quando o valor é 1', () => {
    expect(fill('{count} {count|dia|dias}', { count: 1 })).toBe('1 dia');
    expect(fill('{count} {count|dia|dias}', { count: 0 })).toBe('0 dias');
    expect(fill('{count} {count|dia|dias}', { count: 3 })).toBe('3 dias');
    expect(fill('{count} {count|dia|dias}', { count: '1' })).toBe('1 dia');
    expect(fill('{count} {count|dia|dias}', { count: '1.000' })).toBe('1.000 dias');
    expect(fill('{n|widget usa|widgets usam}', { n: -1 })).toBe('widget usa');
    expect(fill('{n|a|b}', {})).toBe('{n|a|b}');
  });
});

// Nomes próprios que se escrevem igual em todo idioma (o campeonato chama Brasileirão em inglês e espanhol).
const PROPER_NAMES = /Brasileirão/g;

describe('vereditos do VAR (#641)', () => {
  it.each(LOCALES)('%s traduz todo detail de VAR que a api-sports manda', (locale) => {
    const known = (NAMESPACES.live[locale] as { timeline: { var: Record<string, string> } }).timeline.var;
    expect(Object.keys(VAR_DETAILS).filter((d) => !known[d])).toEqual([]);
  });
});
