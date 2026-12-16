import { VAR_DETAILS } from '@galaxie/contracts';
import { describe, expect, it } from 'vitest';

import { LOCALES } from './config';
import { NAMESPACES } from './dictionary';
import { placeholdersOf } from './text';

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
const PROPER_NAMES = /Brasileirão/g;

describe('vereditos do VAR (#641)', () => {
  it.each(LOCALES)('%s traduz todo detail de VAR que a api-sports manda', (locale) => {
    const known = (NAMESPACES.live[locale] as { timeline: { var: Record<string, string> } }).timeline.var;
    expect(Object.keys(VAR_DETAILS).filter((d) => !known[d])).toEqual([]);
  });
});
