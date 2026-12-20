import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SPORTS, type SportSlug } from '@galaxie/contracts/sports';
import { isMap, isSeq, LineCounter, parseDocument, type Document } from 'yaml';
import type {
  CompetitionEntry,
  CopyFile,
  CopyTemplateEntry,
  DerbyEntry,
  DerbyTextsEntry,
  DriverEditorialEntry,
  EditorialFile,
  HeadToHeadEntry,
  ParticipantsFile,
  GlossaryFile,
  GlossaryTermEntry,
  I18nFile,
  LiveryEntry,
  TeamEntry,
  TeamTextsEntry,
  TeamsFile,
  TextLocale,
} from './types.js';
import { DEFAULT_TEXT_LOCALE, TEXT_LOCALES } from './types.js';

/** data/knowledge na raiz do repositório (vale tanto para src/ quanto para dist/). */
export const DEFAULT_KNOWLEDGE_DIR = fileURLToPath(new URL('../../../data/knowledge', import.meta.url));

export type FileKind =
  | 'teams'
  | 'national-teams'
  | 'participants'
  | 'derbies'
  | 'head-to-head'
  | 'competitions'
  | 'copy'
  | 'glossary'
  | 'i18n'
  | 'liveries'
  | 'editorial'
  | 'unknown';

/**
 * Esportes com pasta própria em data/knowledge (`<esporte>/teams`, `<esporte>/derbies`,
 * `<esporte>/participants`). Os slugs são os do `core.sport`; a NBA fica em `basketball`.
 */
export type KnowledgeSport = Exclude<SportSlug, 'nba'>;
export const KNOWLEDGE_SPORTS: readonly KnowledgeSport[] = SPORTS.filter(
  (s): s is KnowledgeSport => s !== 'nba',
);

/** Tipo do participante de cada arquivo `<esporte>/participants/*.yaml` (campo `kind` no topo). */
export const PARTICIPANT_KINDS = ['driver', 'constructor', 'fighter', 'athlete'] as const;
export type ParticipantKind = (typeof PARTICIPANT_KINDS)[number];

export interface KnowledgeFile {
  /** Caminho absoluto. */
  path: string;
  /** Caminho relativo a data/knowledge, com "/" (ex.: football/teams/br.yaml). */
  rel: string;
  kind: FileKind;
  source: string;
  doc: Document;
  lineCounter: LineCounter;
  /** Mensagens de erro de sintaxe YAML (vazio quando o arquivo é válido). */
  yamlErrors: { message: string; line: number | null }[];
  data: unknown;
}

export interface Located<T> {
  /** Arquivo relativo (football/teams/br.yaml). */
  file: string;
  /** Posição do item na lista do arquivo. */
  index: number;
  entry: T;
}

export type LocatedTeam = Located<TeamEntry> & {
  countryCode: string;
  kind: 'club' | 'national_team' | ParticipantKind;
  /** Esporte da pasta do arquivo (football, basketball, volleyball, formula-1...). */
  sport: KnowledgeSport;
  /** Chave da lista no arquivo (`teams` ou `participants`), para localizar linhas. */
  listKey: 'teams' | 'participants';
  /** Idioma dos textos livres do item (`text_locale` do arquivo, padrão pt-BR). */
  textLocale: TextLocale;
};
export type LocatedDerby = Located<DerbyEntry> & { sport: KnowledgeSport; textLocale: TextLocale };
export type LocatedHeadToHead = Located<HeadToHeadEntry> & { sport: KnowledgeSport };
/** Tradução de um item (`i18n/<locale>.yaml`); `listKey` diz se é time ou clássico. */
export type LocatedTexts =
  | (Located<TeamTextsEntry> & { locale: TextLocale; listKey: 'teams' })
  | (Located<DerbyTextsEntry> & { locale: TextLocale; listKey: 'derbies' });
export type LocatedCopyTemplate = Located<CopyTemplateEntry> & { locale: string; sport: string };
export type LocatedGlossaryTerm = Located<GlossaryTermEntry> & { locale: string; sport: string };
/** Perfil editorial de piloto da F1 num idioma (`formula-1/editorial/<locale>.yaml`). */
export type LocatedEditorial = Located<DriverEditorialEntry> & { locale: string };

export interface KnowledgeBase {
  dir: string;
  files: KnowledgeFile[];
  teams: LocatedTeam[];
  derbies: LocatedDerby[];
  /** Pares que não são clássicos, com histórico geral curado (`<esporte>/head-to-head`). */
  headToHead: LocatedHeadToHead[];
  competitions: Located<CompetitionEntry>[];
  copyTemplates: LocatedCopyTemplate[];
  glossary: LocatedGlossaryTerm[];
  /** Traduções dos textos livres (i18n/<locale>.yaml). */
  texts: LocatedTexts[];
  /** Pinturas dos construtores da F1 por época (formula-1/liveries.yaml). */
  liveries: Located<LiveryEntry>[];
  /** Perfis editoriais dos pilotos da F1, por idioma (formula-1/editorial/<locale>.yaml). */
  editorial: LocatedEditorial[];
}

/** Classifica um arquivo pelo caminho relativo dentro de data/knowledge. */
export function fileKind(rel: string): FileKind {
  const sport = sportOf(rel);
  if (sport && /^[a-z0-9-]+\/teams\/[a-z0-9-]+\.ya?ml$/.test(rel)) return 'teams';
  if (rel === 'football/national-teams.yaml') return 'national-teams';
  if (sport && /^[a-z0-9-]+\/participants\/[a-z0-9-]+\.ya?ml$/.test(rel)) return 'participants';
  if (sport && /^[a-z0-9-]+\/derbies\/[a-z0-9-]+\.ya?ml$/.test(rel)) return 'derbies';
  if (sport && /^[a-z0-9-]+\/head-to-head\/[a-z0-9-]+\.ya?ml$/.test(rel)) return 'head-to-head';
  if (/^competitions\/[a-z0-9-]+\.ya?ml$/.test(rel)) return 'competitions';
  if (/^copy\/[A-Za-z-]+\.ya?ml$/.test(rel)) return 'copy';
  if (/^glossary\/[A-Za-z-]+\.ya?ml$/.test(rel)) return 'glossary';
  if (/^i18n\/[A-Za-z-]+\.ya?ml$/.test(rel)) return 'i18n';
  if (/^formula-1\/liveries\.ya?ml$/.test(rel)) return 'liveries';
  if (/^formula-1\/editorial\/[A-Za-z-]+\.ya?ml$/.test(rel)) return 'editorial';
  return 'unknown';
}

/** Esporte da primeira pasta do caminho relativo (`basketball/teams/br.yaml` → basketball), ou null. */
export function sportOf(rel: string): KnowledgeSport | null {
  const first = rel.split('/')[0] ?? '';
  return (KNOWLEDGE_SPORTS as readonly string[]).includes(first) ? (first as KnowledgeSport) : null;
}

/** Esportes do mais longo ao mais curto: `formula-1-x.yaml` casa com `formula-1`, nunca com um prefixo menor. */
const SPORTS_LONGEST_FIRST = [...KNOWLEDGE_SPORTS].sort((a, b) => b.length - a.length);

/**
 * Esporte de qualquer arquivo da base: a pasta (`football/teams/br.yaml`) ou, nas competições, o começo do nome do
 * arquivo (`competitions/football.yaml`, `competitions/football-europe-world.yaml`). É a mesma regra do
 * `sourceFileSport` (SQL, sobre o `source_file` gravado nos perfis). Null quando o arquivo não diz o esporte.
 */
export function sportOfKnowledgeFile(rel: string): KnowledgeSport | null {
  const folder = sportOf(rel);
  if (folder) return folder;
  const m = /^competitions\/([a-z0-9-]+)\.ya?ml$/.exec(rel);
  if (!m) return null;
  const base = m[1]!;
  return SPORTS_LONGEST_FIRST.find((s) => base === s || base.startsWith(`${s}-`)) ?? null;
}

/** Expressão regular do `sourceFileSport`: `data/knowledge/[competitions/]<esporte>` seguido de `/`, `-` ou `.`. */
export const SOURCE_FILE_SPORT_PATTERN = `^data/knowledge/(?:competitions/)?(${SPORTS_LONGEST_FIRST.join('|')})[-/.]`;

async function listYamlFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const out: string[] = [];
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await listYamlFiles(full)));
    else if (/\.ya?ml$/.test(e.name)) out.push(full);
  }
  return out.sort();
}

/** Faz o parse de um YAML guardando o documento (para localizar linhas e reescrever sem perder comentários). */
export function parseKnowledgeFile(path: string, rel: string, source: string): KnowledgeFile {
  const lineCounter = new LineCounter();
  // version 1.2 (padrão): datas ficam como string ISO, que é o que o schema espera.
  const doc = parseDocument(source, { lineCounter, prettyErrors: false, uniqueKeys: true });
  const yamlErrors = doc.errors.map((e) => ({
    message: e.message.split('\n')[0] ?? e.message,
    line: e.pos ? lineCounter.linePos(e.pos[0]).line : null,
  }));
  const data = yamlErrors.length ? null : doc.toJS();
  return { path, rel, kind: fileKind(rel), source, doc, lineCounter, yamlErrors, data };
}

/** Linha (1-based) do nó apontado por `path` no arquivo, ou null se não existir. */
export function lineOf(file: KnowledgeFile, path: (string | number)[]): number | null {
  let node: unknown = file.doc.contents;
  let lastRange: [number, number, number] | null = null;
  for (const key of path) {
    if (isMap(node)) {
      const pair = node.items.find((p) => (p.key as { value?: unknown } | null)?.value === key);
      if (!pair) break;
      node = pair.value;
    } else if (isSeq(node) && typeof key === 'number') {
      node = node.items[key];
    } else break;
    const range = (node as { range?: [number, number, number] } | undefined)?.range;
    if (range) lastRange = range;
  }
  return lastRange ? file.lineCounter.linePos(lastRange[0]).line : null;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function items<T>(file: KnowledgeFile, key: string): Located<T>[] {
  if (!isObject(file.data)) return [];
  const list = file.data[key];
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry, index) =>
    isObject(entry) && typeof entry['slug'] === 'string'
      ? [{ file: file.rel, index, entry: entry as T }]
      : [],
  );
}

/** Lê todos os YAML de data/knowledge e indexa times, clássicos, competições e templates de copy. */
export async function loadKnowledge(dir: string = DEFAULT_KNOWLEDGE_DIR): Promise<KnowledgeBase> {
  const paths = await listYamlFiles(dir);
  const files: KnowledgeFile[] = [];
  for (const path of paths) {
    const rel = relative(dir, path).split(sep).join('/');
    files.push(parseKnowledgeFile(path, rel, await readFile(path, 'utf8')));
  }
  return buildKnowledgeBase(dir, files);
}

/** `text_locale` do topo do arquivo (padrão pt-BR; valor inválido também cai no padrão — o schema acusa). */
export function textLocaleOf(file: KnowledgeFile): TextLocale {
  const declared = isObject(file.data) ? file.data['text_locale'] : undefined;
  return (TEXT_LOCALES as readonly unknown[]).includes(declared)
    ? (declared as TextLocale)
    : DEFAULT_TEXT_LOCALE;
}

/** `text_locale` do próprio item quando válido (#2082), senão o do arquivo. */
function entryLocale(entry: { text_locale?: unknown }, fileLocale: TextLocale): TextLocale {
  return (TEXT_LOCALES as readonly unknown[]).includes(entry.text_locale)
    ? (entry.text_locale as TextLocale)
    : fileLocale;
}

export function buildKnowledgeBase(dir: string, files: KnowledgeFile[]): KnowledgeBase {
  const kb: KnowledgeBase = {
    dir,
    files,
    teams: [],
    derbies: [],
    headToHead: [],
    competitions: [],
    copyTemplates: [],
    glossary: [],
    texts: [],
    liveries: [],
    editorial: [],
  };
  for (const file of files) {
    const textLocale = textLocaleOf(file);
    switch (file.kind) {
      case 'teams': {
        const country = String((file.data as Partial<TeamsFile> | null)?.country ?? '');
        for (const t of items<TeamEntry>(file, 'teams'))
          kb.teams.push({
            ...t,
            countryCode: t.entry.country ?? country,
            kind: 'club',
            sport: sportOf(file.rel)!,
            listKey: 'teams',
            // clube com voz própria no arquivo (o curador escreve em inglês num arquivo pt-BR, #2082)
            textLocale: entryLocale(t.entry, textLocale),
          });
        break;
      }
      case 'national-teams': {
        for (const t of items<TeamEntry>(file, 'teams'))
          kb.teams.push({
            ...t,
            countryCode: t.entry.country ?? '',
            kind: 'national_team',
            sport: sportOf(file.rel)!,
            listKey: 'teams',
            textLocale: entryLocale(t.entry, textLocale),
          });
        break;
      }
      case 'participants': {
        const declared = (file.data as Partial<ParticipantsFile> | null)?.kind;
        const kind = (PARTICIPANT_KINDS as readonly string[]).includes(String(declared))
          ? (declared as ParticipantKind)
          : 'athlete';
        for (const t of items<TeamEntry>(file, 'participants'))
          kb.teams.push({
            ...t,
            countryCode: t.entry.country ?? '',
            kind,
            sport: sportOf(file.rel)!,
            listKey: 'participants',
            textLocale: entryLocale(t.entry, textLocale),
          });
        break;
      }
      case 'derbies':
        kb.derbies.push(
          ...items<DerbyEntry>(file, 'derbies').map((d) => ({
            ...d,
            sport: sportOf(file.rel)!,
            // arquivo com vários países (south-america): cada clássico pode falar na voz do seu
            textLocale: (TEXT_LOCALES as readonly unknown[]).includes(d.entry.text_locale)
              ? d.entry.text_locale!
              : textLocale,
          })),
        );
        break;
      case 'head-to-head':
        kb.headToHead.push(
          ...items<HeadToHeadEntry>(file, 'pairs').map((p) => ({ ...p, sport: sportOf(file.rel)! })),
        );
        break;
      case 'competitions':
        kb.competitions.push(...items<CompetitionEntry>(file, 'competitions'));
        break;
      case 'copy': {
        const data = file.data as Partial<CopyFile> | null;
        const list = Array.isArray(data?.templates) ? data.templates : [];
        list.forEach((entry, index) => {
          if (isObject(entry) && typeof entry['key'] === 'string')
            kb.copyTemplates.push({
              file: file.rel,
              index,
              entry: entry as unknown as CopyTemplateEntry,
              locale: String(data?.locale ?? ''),
              sport: String(data?.sport ?? ''),
            });
        });
        break;
      }
      case 'glossary': {
        const data = file.data as Partial<GlossaryFile> | null;
        const list = Array.isArray(data?.terms) ? data.terms : [];
        list.forEach((entry, index) => {
          if (isObject(entry) && typeof entry['key'] === 'string')
            kb.glossary.push({
              file: file.rel,
              index,
              entry: entry as unknown as GlossaryTermEntry,
              locale: String(data?.locale ?? ''),
              sport: String(data?.sport ?? ''),
            });
        });
        break;
      }
      case 'i18n': {
        const locale = String((file.data as Partial<I18nFile> | null)?.locale ?? '') as TextLocale;
        for (const t of items<TeamTextsEntry>(file, 'teams'))
          kb.texts.push({ ...t, locale, listKey: 'teams' });
        for (const d of items<DerbyTextsEntry>(file, 'derbies'))
          kb.texts.push({ ...d, locale, listKey: 'derbies' });
        break;
      }
      case 'liveries':
        kb.liveries.push(...items<LiveryEntry>(file, 'constructors'));
        break;
      case 'editorial': {
        const locale = String((file.data as Partial<EditorialFile> | null)?.locale ?? '');
        for (const e of items<DriverEditorialEntry>(file, 'drivers')) kb.editorial.push({ ...e, locale });
        break;
      }
      default:
        break;
    }
  }
  return kb;
}

/**
 * Lê só data/knowledge/glossary (usado pela API em GET /v1/glossary, sem carregar a base inteira).
 * Pasta ausente = glossário vazio.
 */
export async function loadGlossary(dir: string = DEFAULT_KNOWLEDGE_DIR): Promise<LocatedGlossaryTerm[]> {
  let paths: string[];
  try {
    paths = await listYamlFiles(join(dir, 'glossary'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
  const files: KnowledgeFile[] = [];
  for (const path of paths) {
    const rel = relative(dir, path).split(sep).join('/');
    files.push(parseKnowledgeFile(path, rel, await readFile(path, 'utf8')));
  }
  return buildKnowledgeBase(dir, files).glossary;
}

/**
 * Lê só data/knowledge/formula-1/liveries.yaml (usado pela API na carreira da F1, sem carregar a base inteira).
 * Arquivo ausente = nenhuma pintura curada.
 */
export async function loadLiveries(dir: string = DEFAULT_KNOWLEDGE_DIR): Promise<LiveryEntry[]> {
  const rel = 'formula-1/liveries.yaml';
  const path = join(dir, rel);
  let source: string;
  try {
    source = await readFile(path, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
  return buildKnowledgeBase(dir, [parseKnowledgeFile(path, rel, source)]).liveries.map((l) => l.entry);
}

/**
 * Lê só data/knowledge/formula-1/editorial (usado pela API no perfil editorial do piloto, sem carregar a base
 * inteira). Pasta ausente = nenhum perfil.
 */
export async function loadEditorial(dir: string = DEFAULT_KNOWLEDGE_DIR): Promise<LocatedEditorial[]> {
  let paths: string[];
  try {
    paths = await listYamlFiles(join(dir, 'formula-1', 'editorial'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
  const files: KnowledgeFile[] = [];
  for (const path of paths) {
    const rel = relative(dir, path).split(sep).join('/');
    files.push(parseKnowledgeFile(path, rel, await readFile(path, 'utf8')));
  }
  return buildKnowledgeBase(dir, files).editorial;
}
