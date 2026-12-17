/** Leitura pública do onde assistir (GET /v1/events/{id}/where-to-watch, docs/05 §4). */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { broadcastOption, competition, event, matchChannel, season, type Database } from '@galaxie/db';
import type { WtwConfig } from './config/directory.js';
import type { AccessModel, BroadcastMedium, Evidence, SourceKind } from '@galaxie/db';
import { listBroadcasters, type BroadcasterRow } from './library.js';
import {
  currentMatchChannels,
  MATCH_CHANNEL_PRODUCER,
  matchChannelState,
  matchPhaseOf,
  type MatchChannelRow,
  type MatchChannelState,
  type MatchPhase,
} from './match-channel.js';
import { isHttpUrl } from './normalize.js';

/**
 * Host da fonte como o portal mostra (hostname do URL, sem tirar o www); null para URL que não abre (#2046): uma fonte
 * malformada sai da lista em vez de derrubar a resposta inteira.
 */
export function publisherOf(url: string): string | null {
  if (!isHttpUrl(url)) return null;
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}
import { channelKey } from './official-logos.js';
import { currentResearchedRights, ResearchedRightsIndex } from './rights-research.js';
import { effectiveRights, NO_MATCH_FACTS, rightsAnswer } from './rights.js';
import { confirmedWithMatchChannels, sameChannel } from './match-precedence.js';
import type { BroadcastOptionRow } from './store.js';

/** Mensagem quando não há informação confiável — o evento continua existindo. */
export const UNKNOWN_MESSAGES: Record<string, string> = {
  'pt-BR': 'Não temos as informações de transmissão ainda.',
  'es-AR': 'Todavía no tenemos la información de transmisión.',
  'es-MX': 'Todavía no tenemos la información de transmisión.',
  'es-CO': 'Todavía no tenemos la información de transmisión.',
  'es-CL': 'Todavía no tenemos la información de transmisión.',
  'es-PE': 'Todavía no tenemos la información de transmisión.',
  'es-UY': 'Todavía no tenemos la información de transmisión.',
  'es-EC': 'Todavía no tenemos la información de transmisión.',
  en: "We don't have the broadcast details yet.",
};

/** Locale fora da lista: a família (es, pt); sem família conhecida, inglês (#2042), nunca português. */
export function unknownMessage(locale: string): string {
  return (
    UNKNOWN_MESSAGES[locale] ??
    (locale.startsWith('es')
      ? UNKNOWN_MESSAGES['es-AR']!
      : locale.startsWith('pt')
        ? UNKNOWN_MESSAGES['pt-BR']!
        : UNKNOWN_MESSAGES.en!)
  );
}

/** Ordem de exibição sugerida por meio (a ordenação final por direito de acesso é do cliente). */
export const MEDIUM_ORDER = [
  'free_tv',
  'youtube',
  'streaming_free',
  'pay_tv',
  'streaming_svod',
  'official_app',
  'radio',
] as const;

export interface PublicSource {
  publisher: string;
  url: string;
}

/**
 * Logo da emissora (biblioteca) — o do canal da opção quando o acervo oficial tem um: chave no nosso
 * storage, versão para fundo escuro e URL de origem (só http; o acervo oficial não tem URL pública).
 */
export interface PublicLogo {
  storageKey: string | null;
  darkStorageKey: string | null;
  sourceUrl: string | null;
}

export interface PublicOption {
  row: BroadcastOptionRow;
  sources: PublicSource[];
  logo: PublicLogo | null;
}

/** Fonte do canal confirmado: oficial (emissora/organizador), imprensa, editorial ou a tabela de direitos. */
export type ConfirmedChannelSourceKind = 'official' | 'press' | 'editorial' | 'rights';

export interface ConfirmedChannelSource {
  publisher: string;
  url: string;
  excerpt: string;
  kind: ConfirmedChannelSourceKind;
}

/** Canal confirmado do jogo (opção publicada), com a melhor fonte e quando foi confirmado. */
export interface PublicConfirmedChannel {
  option: PublicOption;
  confirmedAt: Date;
  /** Confirmado também depois do jogo (quem de fato transmitiu). */
  postMatch: boolean;
  source: ConfirmedChannelSource | null;
}

/** Canal do jogo por momento: antes, ao vivo ou encerrado (docs/05 §4, `availability.match_channel`). */
export interface PublicMatchChannel {
  phase: MatchPhase;
  state: MatchChannelState;
  channels: PublicConfirmedChannel[];
}

export interface PublicWhereToWatch {
  eventId: string;
  country: string;
  matchChannel: PublicMatchChannel;
  status: 'resolved' | 'unknown';
  options: PublicOption[];
  /** Detentores de direitos sem o jogo confirmado ("canal a confirmar", status `probable`). */
  toConfirm: PublicOption[];
  /**
   * Sem nenhuma opção gravada (o jogo ainda não passou por nenhuma janela no país — mercado novo,
   * jogo distante): os detentores dos direitos efetivos, ou os incertos quando só eles existem,
   * "a confirmar". Nunca "sem informações" quando a curadoria ou a pesquisa sabem quem pode passar.
   */
  fromRights: PublicRightsOption[];
  updatedAt: Date | null;
}

/** Detentor de direitos sem opção gravada: entra em `to_confirm` com as fontes da linha de direitos. */
export interface PublicRightsOption {
  providerName: string;
  broadcasterId: string;
  medium: BroadcastMedium;
  accessModel: AccessModel;
  sources: PublicSource[];
  logo: PublicLogo | null;
}

/**
 * Detentores dos direitos efetivos do evento no país (curadoria vence): os que têm todos os jogos; sem
 * nenhum, todos os detentores; sem detentor, os incertos.
 */
async function rightsToConfirm(
  db: Database,
  config: WtwConfig,
  eventId: string,
  country: string,
): Promise<Omit<PublicRightsOption, 'logo'>[]> {
  if (!config.has(country)) return [];
  const [ev] = await db
    .select({ slug: competition.slug, startsAt: event.startsAt, year: season.year })
    .from(event)
    .innerJoin(competition, eq(competition.id, event.competitionId))
    .leftJoin(season, eq(season.id, event.seasonId))
    .where(eq(event.id, eventId));
  if (!ev) return [];
  const year = ev.year ?? ev.startsAt.getUTCFullYear();
  const researched = new ResearchedRightsIndex(
    await currentResearchedRights(db, { competitions: [ev.slug], countries: [country] }),
  );
  const directory = config.directory(country);
  const entry = effectiveRights(
    directory.rightsFor(ev.slug, ev.startsAt),
    researched.get(ev.slug, year, country),
  );
  if (!entry) return [];
  // Detentor com todos os jogos (exclusive, all_matches) basta; os de jogos escolhidos só entram quando
  // ninguém tem todos, senão o Disney+ viria acompanhado de ESPN e CazéTV em todo jogo (#1400).
  const certain = rightsAnswer(entry, NO_MATCH_FACTS).deterministic;
  const ids = certain.length ? certain : entry.holders.length ? entry.holders : entry.uncertainHolders;
  const sources = entry.sources.flatMap((url) => {
    const publisher = publisherOf(url);
    return publisher ? [{ publisher, url }] : [];
  });
  return ids.flatMap((id) => {
    const b = directory.byIdOrNull(id);
    return b
      ? [{ providerName: b.name, broadcasterId: b.id, medium: b.medium, accessModel: b.accessModel, sources }]
      : [];
  });
}

/**
 * Opções publicadas (`confirmed`, versão vigente) de um evento × país. Com `region`, devolve as
 * nacionais + as daquela região; sem `region`, todas (cada uma com seu campo `region`).
 * Retorna null se o evento não existe.
 */
export async function getPublicWhereToWatch(
  db: Database,
  params: { eventId: string; country: string; region?: string | null },
  /** Com a configuração, o país sem nenhuma opção gravada mostra os detentores dos direitos. */
  config?: WtwConfig | null,
): Promise<PublicWhereToWatch | null> {
  const [ev] = await db
    .select({ id: event.id, status: event.status })
    .from(event)
    .where(eq(event.id, params.eventId));
  if (!ev) return null;
  const country = params.country.toUpperCase();
  const rows = await db
    .select()
    .from(broadcastOption)
    .where(
      and(
        eq(broadcastOption.eventId, params.eventId),
        eq(broadcastOption.countryCode, country),
        isNull(broadcastOption.supersededBy),
      ),
    );

  const region = params.region?.trim().toUpperCase() || null;
  const inRegion = (r: BroadcastOptionRow) =>
    !region || r.region === null || r.region.toUpperCase() === region;
  const order = (a: BroadcastOptionRow, b: BroadcastOptionRow) =>
    MEDIUM_ORDER.indexOf(a.medium) - MEDIUM_ORDER.indexOf(b.medium) ||
    Number(b.confidence) - Number(a.confidence) ||
    a.providerName.localeCompare(b.providerName) ||
    (a.region ?? '').localeCompare(b.region ?? '');
  const matchChannels = (await currentMatchChannels(db, params.eventId, country)).filter(
    (m) => m.status === 'confirmed',
  );
  const { published, toPromote } = confirmedWithMatchChannels(rows, matchChannels, inRegion);
  const promoted = await promoteMatchChannels(db, rows, toPromote, config?.has(country) ? config : null);
  const confirmed = [...published, ...promoted].sort(order);
  // "a confirmar" só aparece enquanto nenhuma opção estiver confirmada
  const probable = confirmed.length ? [] : probableToShow(rows.filter(inRegion)).sort(order);

  const fallback =
    config && !confirmed.length && !probable.length
      ? await rightsToConfirm(db, config, params.eventId, country)
      : [];
  const ids = [
    ...new Set([
      ...[...confirmed, ...probable].flatMap((r) => (r.broadcasterId ? [r.broadcasterId] : [])),
      ...fallback.map((f) => f.broadcasterId),
    ]),
  ];
  const library = new Map((await listBroadcasters(db, { ids })).map((b) => [b.id, b]));
  const logoOf = (row: LogoRef): PublicLogo | null => logoFrom(library, row);

  const toPublic = (row: BroadcastOptionRow): PublicOption => {
    const seen = new Set<string>();
    const sources: PublicSource[] = [];
    for (const e of row.evidence) {
      if (e.stance === 'denies' || seen.has(e.url)) continue;
      seen.add(e.url);
      const host = publisherOf(e.url);
      if (host) sources.push({ publisher: e.publisher ?? host, url: e.url });
    }
    return { row, sources, logo: logoOf(row) };
  };
  const options = confirmed.map(toPublic);
  const toConfirm = probable.map(toPublic);
  const phase = matchPhaseOf(ev.status);
  const channels = confirmedChannels(options, matchChannels);

  const stamps = [
    ...rows.flatMap((r) => [r.createdAt.getTime(), r.lastVerifiedAt.getTime()]),
    ...matchChannels.map((m) => m.updatedAt.getTime()),
  ];
  return {
    eventId: params.eventId,
    country,
    matchChannel: { phase, state: matchChannelState(phase, channels.length), channels },
    status: options.length ? 'resolved' : 'unknown',
    options,
    toConfirm,
    fromRights: fallback.map((f) => ({ ...f, logo: logoOf(f) })),
    updatedAt: stamps.length ? new Date(Math.max(...stamps)) : null,
  };
}

/**
 * Canais do jogo confirmados pelo job `wtw-channel` (enrich.match_channel) que ainda não estão entre as
 * opções publicadas viram opções `confirmed` na leitura (a gravação versionada das opções não muda).
 * A correção editorial vence: emissora retirada/omitida pela editoria não volta por aqui.
 */
type LogoRef = Pick<BroadcastOptionRow, 'broadcasterId'> & { channelName?: string | null };

/** Logo de uma opção: o do canal no acervo oficial, senão o da emissora (storage ou origem). */
function logoFrom(library: ReadonlyMap<string, BroadcasterRow>, row: LogoRef): PublicLogo | null {
  const b = row.broadcasterId ? library.get(row.broadcasterId) : undefined;
  if (!b) return null;
  const channel = row.channelName ? b.channelLogoKeys[channelKey(row.channelName)] : undefined;
  if (channel?.storageKey)
    return { storageKey: channel.storageKey, darkStorageKey: channel.darkStorageKey, sourceUrl: null };
  const sourceUrl = isHttpUrl(b.logoSourceUrl) ? b.logoSourceUrl : null;
  if (!b.logoStorageKey && !sourceUrl) return null;
  return { storageKey: b.logoStorageKey, darkStorageKey: b.logoDarkStorageKey, sourceUrl };
}

/**
 * As `probable` que aparecem como "a confirmar": o detentor com o jogo garantido pela tabela, mas sem fonte
 * do jogo (`rights_only`, #1723), basta; os de jogos escolhidos só entram quando ninguém o tem, senão o
 * Disney+ viria com ESPN e CazéTV (#1400).
 */
function probableToShow<R extends Pick<BroadcastOptionRow, 'status' | 'flags'>>(rows: readonly R[]): R[] {
  const all = rows.filter((r) => r.status === 'probable');
  const certain = all.filter((r) => r.flags.includes('rights_only'));
  return certain.length ? certain : all;
}

/** Canal de um jogo no resumo da lista de eventos. */
export interface BroadcastSummaryChannel {
  /** Emissora na biblioteca; sem ela, o id da opção (como no detalhe). */
  id: string;
  name: string;
  medium: BroadcastMedium;
  logo: PublicLogo | null;
}

/** Resumo do onde assistir de um jogo num país (lista de eventos, `include=broadcasts`, #676). */
export interface BroadcastSummary {
  status: 'confirmed' | 'to_confirm' | 'unknown';
  channels: BroadcastSummaryChannel[];
}

/**
 * Resumo do onde assistir de vários jogos num país, em poucas consultas (sem uma por jogo): as opções
 * confirmadas com o canal do jogo (a mesma precedência do detalhe); sem nenhuma, as "a confirmar". O status
 * olha todas as regiões, como o detalhe sem `region`; os canais são os nacionais, ou os regionais quando o
 * jogo só tem esses. Fontes, plataformas e os detentores sem opção gravada ficam no detalhe
 * (`getPublicWhereToWatch`). Jogo sem nada gravado vem `unknown`.
 */
export async function getBroadcastSummaries(
  db: Database,
  params: { eventIds: readonly string[]; country: string },
  config?: WtwConfig | null,
): Promise<Map<string, BroadcastSummary>> {
  const ids = [...new Set(params.eventIds)];
  const out = new Map<string, BroadcastSummary>();
  if (!ids.length) return out;
  const country = params.country.toUpperCase();
  const [rows, channels] = await Promise.all([
    db
      .select()
      .from(broadcastOption)
      .where(
        and(
          inArray(broadcastOption.eventId, ids),
          eq(broadcastOption.countryCode, country),
          isNull(broadcastOption.supersededBy),
        ),
      ),
    db
      .select()
      .from(matchChannel)
      .where(
        and(
          inArray(matchChannel.eventId, ids),
          eq(matchChannel.countryCode, country),
          eq(matchChannel.status, 'confirmed'),
        ),
      ),
  ]);
  // nacionais primeiro; os regionais só quando o jogo não tem nacional
  const preferNational = (list: BroadcastOptionRow[]) => {
    const national = list.filter((r) => r.region === null);
    return national.length ? national : list;
  };
  const rowsOf = groupByEvent(rows);
  const channelsOf = groupByEvent(channels);
  const wtw = config?.has(country) ? config : null;
  const published = new Map<string, BroadcastOptionRow[]>();
  for (const id of ids) {
    const own = rowsOf.get(id) ?? [];
    const r = confirmedWithMatchChannels(own, channelsOf.get(id) ?? []);
    // o canal do jogo promovido herda nome e meio das opções do próprio jogo, não de outro da página
    const promoted = r.toPromote.length ? await promoteMatchChannels(db, own, r.toPromote, wtw) : [];
    published.set(id, [...r.published, ...promoted]);
  }

  const order = (a: BroadcastOptionRow, b: BroadcastOptionRow) =>
    MEDIUM_ORDER.indexOf(a.medium) - MEDIUM_ORDER.indexOf(b.medium) ||
    Number(b.confidence) - Number(a.confidence) ||
    a.providerName.localeCompare(b.providerName);
  const chosen = new Map<string, { status: BroadcastSummary['status']; rows: BroadcastOptionRow[] }>();
  for (const id of ids) {
    const confirmed = published.get(id) ?? [];
    const probable = confirmed.length ? [] : probableToShow(rowsOf.get(id) ?? []);
    chosen.set(id, {
      status: confirmed.length ? 'confirmed' : probable.length ? 'to_confirm' : 'unknown',
      rows: preferNational(confirmed.length ? confirmed : probable).sort(order),
    });
  }
  const broadcasterIds = new Set<string>();
  for (const c of chosen.values())
    for (const r of c.rows) if (r.broadcasterId) broadcasterIds.add(r.broadcasterId);
  const library = new Map((await listBroadcasters(db, { ids: [...broadcasterIds] })).map((b) => [b.id, b]));
  for (const [id, c] of chosen) {
    const seen = new Set<string>();
    const list: BroadcastSummaryChannel[] = [];
    for (const r of c.rows) {
      const name = r.channelName ?? r.providerName;
      const key = `${r.broadcasterId ?? ''}|${name.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({ id: r.broadcasterId ?? r.id, name, medium: r.medium, logo: logoFrom(library, r) });
    }
    out.set(id, { status: c.status, channels: list });
  }
  return out;
}

function groupByEvent<T extends { eventId: string }>(items: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const list = out.get(item.eventId);
    if (list) list.push(item);
    else out.set(item.eventId, [item]);
  }
  return out;
}

async function promoteMatchChannels(
  db: Database,
  rows: BroadcastOptionRow[],
  todo: MatchChannelRow[],
  config: WtwConfig | null,
): Promise<BroadcastOptionRow[]> {
  if (!todo.length) return [];
  const library = new Map(
    (await listBroadcasters(db, { ids: todo.map((m) => m.broadcasterId) })).map((b) => [b.id, b]),
  );
  return todo.flatMap((m) => {
    const country = m.countryCode;
    const entry = config?.directory(country).byIdOrNull(m.broadcasterId) ?? null;
    const lib = library.get(m.broadcasterId);
    const market = lib?.markets[country];
    const base = rows.find((r) => r.broadcasterId === m.broadcasterId && r.status !== 'retracted');
    const name = entry?.name ?? market?.name ?? base?.providerName ?? lib?.name;
    const medium =
      entry?.medium ?? market?.medium ?? base?.medium ?? (lib ? MEDIUM_OF_KIND[lib.kind] : undefined);
    if (!name || !medium) return [];
    const evidence: Evidence[] = m.evidence.map((e) => ({
      url: e.url,
      excerpt: e.excerpt,
      publisher: e.publisher,
      fetchedAt: e.fetchedAt,
      sourceKind: e.sourceKind,
      publishedAt: e.publishedAt,
      stance: 'confirms',
    }));
    const row: BroadcastOptionRow = {
      id: m.id,
      eventId: m.eventId,
      countryCode: country,
      region: null,
      providerName: name,
      broadcasterId: m.broadcasterId,
      channelName: m.channelName,
      medium,
      accessModel: entry?.accessModel ?? market?.accessModel ?? base?.accessModel ?? 'unknown',
      url: base?.url ?? null,
      language: base?.language ?? null,
      status: 'confirmed',
      confidence: m.confidence,
      evidence,
      sourceKind: evidence[0]?.sourceKind ?? null,
      conflict: false,
      flags: ['match_channel'],
      firstSeenAt: m.firstConfirmedAt,
      lastVerifiedAt: m.confirmedAt,
      producedBy: MATCH_CHANNEL_PRODUCER,
      runId: null,
      createdAt: m.createdAt,
      supersededBy: null,
      supersededAt: null,
    };
    return [row];
  });
}

/** Meio a partir do tipo da biblioteca (só quando o dicionário do país não diz). */
const MEDIUM_OF_KIND: Record<string, BroadcastMedium> = {
  free_tv: 'free_tv',
  pay_tv: 'pay_tv',
  streaming: 'streaming_svod',
  radio: 'radio',
};

const SOURCE_KIND_PUBLIC: Record<SourceKind, ConfirmedChannelSourceKind> = {
  broadcaster: 'official',
  organizer: 'official',
  editorial: 'editorial',
  rights: 'rights',
  press: 'press',
  aggregator: 'press',
  unknown: 'press',
};

/** Canais confirmados do jogo (uma entrada por emissora), com a melhor fonte de cada um. */
function confirmedChannels(options: PublicOption[], channels: MatchChannelRow[]): PublicConfirmedChannel[] {
  const byBroadcaster = new Map(channels.map((m) => [m.broadcasterId, m]));
  const seen = new Set<string>();
  const out: PublicConfirmedChannel[] = [];
  for (const option of options) {
    const key = option.row.broadcasterId ?? option.row.id;
    if (seen.has(key)) continue;
    seen.add(key);
    const m = option.row.broadcasterId ? byBroadcaster.get(option.row.broadcasterId) : undefined;
    // a fonte do canal do jogo só quando ela sustenta o canal exibido (a editoria pode ter outro)
    const fromMatch = !!m && (!m.channelName || sameChannel(m.channelName, option.row.channelName));
    const source: ConfirmedChannelSource | null = fromMatch
      ? {
          url: m.sourceUrl,
          publisher: m.sourcePublisher,
          excerpt: m.sourceExcerpt,
          kind: m.sourceKind === 'editorial' ? 'editorial' : m.sourceKind,
        }
      : bestEvidence(option.row.evidence);
    out.push({
      option,
      confirmedAt: m?.firstConfirmedAt ?? option.row.firstSeenAt,
      postMatch: !!m?.postConfirmedAt,
      source,
    });
  }
  return out;
}

const KIND_ORDER: ConfirmedChannelSourceKind[] = ['editorial', 'official', 'press', 'rights'];

function bestEvidence(evidence: Evidence[]): ConfirmedChannelSource | null {
  const top = evidence
    .filter((e) => e.stance !== 'denies' && isHttpUrl(e.url))
    .map((e) => ({ e, kind: SOURCE_KIND_PUBLIC[e.sourceKind ?? 'unknown'] }))
    .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind))[0];
  if (!top) return null;
  return {
    url: top.e.url,
    publisher: top.e.publisher ?? publisherOf(top.e.url) ?? top.e.url,
    excerpt: top.e.excerpt,
    kind: top.kind,
  };
}
