/**
 * Leitura da lista de canais do cliente: um M3U (o nome do `#EXTINF`, o `group-title`, o `tvg-id` e o
 * `tvg-chno`), um CSV com cabeçalho (nome, id e número do canal na operadora) ou nomes colados, um por
 * linha. Além do nome, só o id e o número do canal na operadora são guardados (#702), para o app do
 * cliente sintonizar: URLs de stream, logos e a programação do EPG são descartados na leitura.
 */
import type { ClientChannel } from './types.js';

/** Limites da lista (o portal e a API recusam acima disso). */
export const CHANNEL_LIST_MAX_CHANNELS = 5000;
export const CHANNEL_LIST_MAX_BYTES = 2 * 1024 * 1024;
export const CHANNEL_NAME_MAX = 120;
export const CHANNEL_OPERATOR_ID_MAX = 64;
export const CHANNEL_NUMBER_MAX = 16;

export type ChannelListFormat = 'm3u' | 'csv' | 'text';

export interface ParsedChannelList {
  format: ChannelListFormat;
  channels: ClientChannel[];
  /** Nomes repetidos (mesmo nome e grupo) descartados. */
  duplicates: number;
  /** Linhas acima do limite de canais. */
  truncated: number;
}

export class ChannelListError extends Error {
  constructor(
    message: string,
    readonly code: 'empty' | 'too_large' | 'no_channels' | 'csv_header',
  ) {
    super(message);
    this.name = 'ChannelListError';
  }
}

const attr = (line: string, name: string) => {
  const m = new RegExp(`${name}="([^"]*)"`, 'i').exec(line);
  return m?.[1]?.trim() || null;
};

const clean = (s: string) =>
  s
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, CHANNEL_NAME_MAX);

/** Nome de exibição do `#EXTINF` (depois da última vírgula fora de aspas), ou o `tvg-name`. */
function extinfName(line: string): string | null {
  let inQuotes = false;
  let comma = -1;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inQuotes = !inQuotes;
    else if (c === ',' && !inQuotes) comma = i;
  }
  const display = comma >= 0 ? line.slice(comma + 1).trim() : '';
  return display || attr(line, 'tvg-name');
}

const looksLikeUrl = (s: string) => /^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /^(www\.|\/)/i.test(s);

/**
 * Id ou número do canal na operadora: sem controle e com os espaços juntados; nada com cara de endereço (URL, `www.`,
 * caminho ou barra, como `cdn.exemplo.com/live/1.m3u8`); vazio = ausente.
 */
const ref = (s: string | null | undefined, max: number): string | undefined => {
  const v = clean(s ?? '').slice(0, max);
  return v && !looksLikeUrl(v) && !/[/\\]/.test(v) ? v : undefined;
};

/** Grupo do canal: sem URL (o nome já passa pela mesma regra). */
const groupOf = (s: string | null | undefined): string | null => {
  const v = clean(s ?? '');
  return v && !looksLikeUrl(v) ? v : null;
};

const operatorFields = (operatorId: string | null | undefined, number: string | null | undefined) => {
  const id = ref(operatorId, CHANNEL_OPERATOR_ID_MAX);
  const n = ref(number, CHANNEL_NUMBER_MAX);
  return { ...(id ? { operatorId: id } : {}), ...(n ? { number: n } : {}) };
};

/**
 * Colunas do CSV reconhecidas no cabeçalho (sem acento, minúsculas). "Canal" e "channel" só são o nome quando não há
 * coluna de nome explícita; com ela ("Canal;Nome;Grupo", comum nas grades), "Canal" é o número.
 */
const CSV_NAME_LOOSE = ['canal', 'channel'] as const;
const CSV_COLUMNS = {
  name: ['name', 'nome', 'nombre', 'channel_name', 'nome_do_canal', 'nombre_del_canal', 'canal_nome'],
  operatorId: ['id', 'tvg-id', 'tvg_id', 'channel_id', 'id_canal', 'id_do_canal', 'operator_id'],
  number: ['number', 'numero', 'num', 'tvg-chno', 'tvg_chno', 'channel_number', 'numero_do_canal', 'lcn'],
  group: ['group', 'grupo', 'group-title', 'group_title', 'categoria'],
} as const;

const fold = (s: string) =>
  s.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase().replace(/\s+/g, '_');

/** Separa uma linha do CSV (aspas duplas, `""` dentro das aspas). */
function splitCsv(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"' && !cur.trim()) quoted = true;
    else if (c === sep) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out.map((v) => v.trim());
}

/** Quantas vezes o separador aparece fora das aspas. */
const countOutsideQuotes = (line: string, sep: string) => splitCsv(line, sep).length - 1;

/** Separador e colunas do cabeçalho do CSV; null quando a 1ª linha não é um cabeçalho com a coluna do nome. */
function csvHeader(line: string): { sep: string; cols: Record<keyof typeof CSV_COLUMNS, number> } | null {
  // o separador que mais aparece fora das aspas primeiro (";" com vírgula dentro de um campo entre aspas)
  const seps = [',', ';', '\t']
    .map((sep) => ({ sep, n: countOutsideQuotes(line, sep) }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n);
  for (const { sep } of seps) {
    const head = splitCsv(line, sep).map(fold);
    const at = (names: readonly string[]) => head.findIndex((h) => names.includes(h));
    const explicit = at(CSV_COLUMNS.name);
    const loose = at(CSV_NAME_LOOSE);
    const number = at(CSV_COLUMNS.number);
    const cols = {
      name: explicit >= 0 ? explicit : loose,
      operatorId: at(CSV_COLUMNS.operatorId),
      number: number >= 0 ? number : explicit >= 0 ? loose : -1,
      group: at(CSV_COLUMNS.group),
    };
    if (cols.name >= 0 && (cols.operatorId >= 0 || cols.number >= 0 || cols.group >= 0)) return { sep, cols };
  }
  return null;
}

/**
 * Detecta o formato e lê os canais: nome, grupo e, quando a lista traz, o id e o número do canal na
 * operadora (URLs, logos e programação ficam de fora).
 */
export function parseChannelList(text: string, format?: ChannelListFormat): ParsedChannelList {
  if (new TextEncoder().encode(text).length > CHANNEL_LIST_MAX_BYTES)
    throw new ChannelListError('Lista acima de 2 MB.', 'too_large');
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (!body.trim()) throw new ChannelListError('Lista vazia.', 'empty');
  const lines = body.split(/\r?\n/);
  const firstLine = lines.find((l) => l.trim()) ?? '';
  const fmt: ChannelListFormat =
    format ??
    (lines.some((l) => /^#EXT(M3U|INF)/i.test(l.trim())) ? 'm3u' : csvHeader(firstLine) ? 'csv' : 'text');

  type Raw = { name: string; group: string | null; operatorId?: string | null; number?: string | null };
  const raw: Raw[] = [];
  if (fmt === 'm3u') {
    let group: string | null = null;
    for (const l of lines) {
      const line = l.trim();
      if (/^#EXTGRP:/i.test(line)) group = clean(line.slice(8)) || null;
      if (!/^#EXTINF/i.test(line)) continue;
      const name = extinfName(line);
      if (name)
        raw.push({
          name: clean(name),
          group: attr(line, 'group-title') ?? group,
          operatorId: attr(line, 'tvg-id'),
          number: attr(line, 'tvg-chno') ?? attr(line, 'channel-number'),
        });
      group = null;
    }
  } else if (fmt === 'csv') {
    const header = csvHeader(firstLine);
    if (!header)
      throw new ChannelListError(
        'CSV without a header row: the first row needs a name column and an id, number or group column.',
        'csv_header',
      );
    const { sep, cols } = header;
    const cell = (row: string[], i: number) => (i >= 0 ? (row[i] ?? null) : null);
    for (const l of lines.slice(lines.indexOf(firstLine) + 1)) {
      if (!l.trim() || l.trim().startsWith('#')) continue;
      const row = splitCsv(l, sep);
      const name = clean(cell(row, cols.name) ?? '');
      if (!name || looksLikeUrl(name)) continue;
      raw.push({
        name,
        group: groupOf(cell(row, cols.group)),
        operatorId: cell(row, cols.operatorId),
        number: cell(row, cols.number),
      });
    }
  } else {
    for (const l of lines) {
      const name = clean(l);
      if (name && !name.startsWith('#') && !looksLikeUrl(name)) raw.push({ name, group: null });
    }
  }

  const seen = new Set<string>();
  const seenBase = new Set<string>();
  const channels: ClientChannel[] = [];
  let duplicates = 0;
  let truncated = 0;
  for (const r of raw) {
    if (!r.name) continue;
    const group = groupOf(r.group);
    const op = operatorFields(r.operatorId, r.number);
    // mesmo nome com outro id ou número na operadora (SD e HD, duas praças) é outro canal; a linha repetida sem id
    // nem número (cópia de reserva no M3U) é repetição do que já entrou
    const base = `${r.name.toLowerCase()}\u0000${(group ?? '').toLowerCase()}`;
    const key =
      op.operatorId || op.number ? `${base}\u0000${op.operatorId ?? ''}\u0000${op.number ?? ''}` : base;
    if (seen.has(key) || (key === base && seenBase.has(base))) {
      duplicates++;
      continue;
    }
    seen.add(key);
    seenBase.add(base);
    if (channels.length >= CHANNEL_LIST_MAX_CHANNELS) {
      truncated++;
      continue;
    }
    channels.push({
      idx: channels.length,
      name: r.name,
      group,
      ...op,
    });
  }
  if (!channels.length) throw new ChannelListError('Nenhum nome de canal na lista.', 'no_channels');
  return { format: fmt, channels, duplicates, truncated };
}
