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

/**
 * Espanhol neutro de interface (decisão de 16/12/2026, #2207): tratamento por "tú", plural "ustedes", sem voseo e sem
 * termo de um país só. A lista pega as formas que mais apareciam; nome próprio que caia aqui vai para PROPER_NAMES.
 * `word`: palavra inteira, com fronteira que entende acento (o `\b` do JavaScript não entende).
 */
const word = (w: string, flags = 'iu') => new RegExp(`(?<![\\p{L}\\p{N}])${w}(?![\\p{L}\\p{N}])`, flags);

const VOSEO = [
  // voseo (presente e imperativo)
  ...[
    'probá',
    'elegí',
    'usá',
    'podés',
    'querés',
    'tenés',
    'sabés',
    'hablá',
    'escribí',
    'revisá',
    'mirá',
    'fijate',
  ],
  ...[
    'creá',
    'guardá',
    'enviá',
    'mandá',
    'contanos',
    'pedí',
    'esperá',
    'recargá',
    'ingresá',
    'completá',
    'marcá',
  ],
  ...['subí', 'armá', 'cifrá', 'corré', 'respondé', 'registrá'],
  // termos de um país só (rioplatense, Espanha) e o glossário dos esportes (Baloncesto, Voleibol, Balonmano)
  ...[
    'acá',
    'grilla',
    'alargue',
    'entretiempo',
    'campera',
    'celu',
    'vosotros',
    'ordenador',
    'móvil',
    'coger',
  ],
  ...['básquet', 'basquet', 'vóley', 'voley', 'handball'],
]
  .map((w) => word(w))
  // "vos" e "sos" só em minúscula: "SOS" (pedido de socorro) não é voseo
  .concat([word('vos', 'u'), word('sos', 'u')]);

/** Formas de "tú" que não se confundem com a 3ª pessoa: a página do responsável fala com um adulto por "usted". */
const TUTEO = [
  'tú',
  'tu',
  'tus',
  'te',
  'ti',
  'contigo',
  'puedes',
  'tienes',
  'quieres',
  'sabes',
  'eres',
  'estás',
].map((w) => word(w));

const namespaces = Object.entries(NAMESPACES) as [string, Record<(typeof LOCALES)[number], Tree>][];
const translations = LOCALES.filter((l) => l !== 'pt-BR');

describe.each(namespaces)('dicionário %s', (_name, messages) => {
  const base = leaves(messages['pt-BR']);

  it.each(translations)('%s tem exatamente as chaves do pt-BR', (locale) => {
    expect([...leaves(messages[locale]).keys()].sort()).toEqual([...base.keys()].sort());
  });

  it.each(LOCALES)('%s não marca gênero com parênteses, como "convidado(a)" (#2224)', (locale) => {
    const marked = [...leaves(messages[locale])]
      .filter(([, text]) => /\p{L}\((?:a|as|o|os)\)/u.test(text))
      .map(([k]) => k);
    expect(marked).toEqual([]);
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

  it('es é neutro: sem voseo nem regionalismo rioplatense (#2207, #2208)', () => {
    const voseo = [...leaves(messages.es)]
      .filter(([, text]) => VOSEO.some((re) => re.test(text)))
      .map(([key, text]) => `${key}: ${text}`);
    expect(voseo).toEqual([]);
  });
});

describe('página do responsável legal em usted (#2208)', () => {
  const guardian = leaves(NAMESPACES.guardian.es as Tree);

  it('não tem forma de tú no es', () => {
    const tuteo = [...guardian]
      .filter(([, text]) => TUTEO.some((re) => re.test(text)))
      .map(([key, text]) => `${key}: ${text}`);
    expect(tuteo).toEqual([]);
  });

  it('fala por usted (usted, su, Indique, Elija, Confirme, Marque…)', () => {
    const usted =
      /(?<![\p{L}])(usted|su|sus|Indique|Elija|Hable|Intente|Ingrese|Confirme|Marque|Recargue|Espere)(?![\p{L}])/u;
    expect([...guardian.values()].filter((text) => usted.test(text)).length).toBeGreaterThan(10);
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

/**
 * Glossário único do espanhol da interface (#2220): um termo por conceito, o mesmo dos widgets e do catálogo de
 * Conquistas. À esquerda o que não entra; o comentário diz o termo que vale.
 */
const SPANISH_LEXICON: [RegExp, string][] = [
  [/(?<![\p{L}<{/])[Cc]ompetencias?(?!\p{L})/u, 'competición'],
  // `<link>` e `{link}` são marcação e variável, não texto
  [/(?<![\p{L}<{/])[Ll]inks?(?![\p{L}}>])/u, 'enlace'],
  [/fuera de juego/i, 'fuera de lugar'],
];

function spanishLexiconIssues(text: string): string[] {
  return SPANISH_LEXICON.flatMap(([re, term]) => {
    const hit = text.match(re);
    return hit ? [`${hit[0]} → ${term}`] : [];
  });
}

describe('léxico único do espanhol (#2220)', () => {
  it.each(namespaces)('%s usa o termo do glossário', (name, messages) => {
    const spanish = LOCALES.find((l) => l.startsWith('es'))!;
    const found = [...leaves(messages[spanish])]
      .map(([key, text]) => [key, spanishLexiconIssues(text)] as const)
      .filter(([, issues]) => issues.length > 0)
      .map(([key, issues]) => `${name}.${key}: ${issues.join(', ')}`);
    expect(found).toEqual([]);
  });

  it('a guarda pega o termo fora do glossário e deixa marcação e variável em paz', () => {
    expect(spanishLexiconIssues('Copia el link y elige la competencia.')).toEqual([
      'competencia → competición',
      'link → enlace',
    ]);
    expect(spanishLexiconIssues('El VAR anula el gol por fuera de juego')).toEqual([
      'fuera de juego → fuera de lugar',
    ]);
    expect(spanishLexiconIssues('vino de <link>{path}</link> con {link}')).toEqual([]);
  });
});

// Nomes próprios que se escrevem igual em todo idioma (o campeonato chama Brasileirão em inglês e espanhol).
const PROPER_NAMES = /Brasileirão|São Paulo/g;

describe('vereditos do VAR (#641)', () => {
  it.each(LOCALES)('%s traduz todo detail de VAR que a api-sports manda', (locale) => {
    const known = (NAMESPACES.live[locale] as { timeline: { var: Record<string, string> } }).timeline.var;
    expect(Object.keys(VAR_DETAILS).filter((d) => !known[d])).toEqual([]);
  });
});
