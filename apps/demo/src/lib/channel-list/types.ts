/**
 * Formato da lista de canais no portal (serializável para o navegador). Nomes de canais e o id e o
 * número do canal na operadora (#702): nunca URL de stream nem a programação do EPG.
 */
import { WTW_MARKET_CODES } from '@galaxie/runtime-config';

export const MATCH_KINDS = ['exact', 'generic_feed', 'name_mismatch', 'not_in_list'] as const;
export type MatchKind = (typeof MATCH_KINDS)[number];

export interface ChannelView {
  idx: number;
  name: string;
  group: string | null;
  /** Id do canal na operadora (`tvg-id`, coluna `id` do CSV), quando a lista traz. */
  operatorId?: string | undefined;
  /** Número do canal na grade da operadora (`tvg-chno`, coluna `number`). */
  number?: string | undefined;
}

/** Uma emissora num país (direito) e os canais da lista que a levam. */
export interface RightView {
  country: string;
  broadcasterId: string;
  name: string;
  access: 'linear' | 'streaming';
  match: MatchKind;
  channels: number[];
  origin: 'code' | 'ai' | 'client';
  note: string | null;
  /** Código da nota (#2042): o portal traduz; sem código (gravações antigas), mostra `note`. */
  noteCode?: string | null;
  noteParams?: Record<string, string> | null;
}

export interface ChannelListView {
  status: 'review' | 'confirmed';
  aiStatus: 'not_needed' | 'pending' | 'done' | 'failed';
  aiNote: string | null;
  source: 'm3u' | 'csv' | 'text';
  defaultCountry: string | null;
  markets: string[];
  processedAt: string;
  confirmedAt: string | null;
  channels: ChannelView[];
  rights: RightView[];
}

/** Envio do portal: o conteúdo (já sem as URLs, cortadas no navegador) e o país padrão opcional. */
export interface UploadInput {
  content: string;
  format?: 'm3u' | 'csv' | 'text';
  defaultCountry?: string | null;
}

/** Limite do envio (o mesmo do pacote; o navegador corta as URLs antes). */
export const UPLOAD_MAX_BYTES = 2 * 1024 * 1024;

/**
 * Tira do M3U tudo que não é nome de canal antes de mandar ao servidor: só as linhas `#EXT...` ficam
 * (as URLs de stream nem saem do navegador).
 */
export function stripStreamUrls(text: string): string {
  if (!/^\s*#EXT(M3U|INF)/im.test(text)) return text;
  return text
    .split(/\r?\n/)
    .filter((l) => /^\s*#EXT/i.test(l))
    .join('\n');
}

/** Canais sem emissora no casamento (só informativo no portal). */
export function unmatchedChannels(view: Pick<ChannelListView, 'channels' | 'rights'>): ChannelView[] {
  const used = new Set(view.rights.flatMap((r) => r.channels));
  return view.channels.filter((c) => !used.has(c.idx));
}

/** Mercados do onde assistir (`wtw_markets` de config/geo, pelo espelho do runtime-config, que roda no navegador). */
export const WTW_MARKETS = WTW_MARKET_CODES;
