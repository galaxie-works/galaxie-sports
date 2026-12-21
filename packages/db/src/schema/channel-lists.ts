import { integer, jsonb, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { createdAt, updatedAt } from './_shared.js';
import { api, tenant } from './api.js';

/**
 * exact · generic_feed (pan-regional, sem o feed do país) · name_mismatch (mesma marca, outro
 * sufixo) · not_in_list. Praça e afiliada não são modeladas: a geolocalização é da operadora.
 */
export const CHANNEL_MATCH_KINDS = ['exact', 'generic_feed', 'name_mismatch', 'not_in_list'] as const;
export type ChannelMatchKind = (typeof CHANNEL_MATCH_KINDS)[number];

export const CHANNEL_LIST_STATUSES = ['review', 'confirmed'] as const;
export type ChannelListStatus = (typeof CHANNEL_LIST_STATUSES)[number];

/** not_needed = sem sobras · pending = sobras esperando a IA · done · failed (tenta de novo no próximo job). */
/** Formato da lista enviada: M3U, CSV com cabeçalho (#702) ou nomes colados. */
export type ChannelListSource = 'm3u' | 'csv' | 'text';

export const CHANNEL_LIST_AI_STATUSES = ['not_needed', 'pending', 'done', 'failed'] as const;
export type ChannelListAiStatus = (typeof CHANNEL_LIST_AI_STATUSES)[number];

/**
 * Canal da lista do cliente: o nome (e o `group-title` do M3U) e, quando a lista traz, o id e o número
 * do canal na operadora (#702). Nunca URL nem a programação do EPG.
 */
export interface StoredClientChannel {
  idx: number;
  name: string;
  group: string | null;
  /** Id do canal na operadora (`tvg-id` do M3U, coluna `id` do CSV); ausente quando a lista não traz. */
  operatorId?: string | undefined;
  /** Número do canal na grade da operadora (`tvg-chno`, coluna `number`). */
  number?: string | undefined;
}

/** Casamento de um direito (emissora × país) com os canais da lista. */
export interface StoredChannelMatch {
  country: string;
  broadcasterId: string;
  name: string;
  access: 'linear' | 'streaming';
  match: ChannelMatchKind;
  channels: number[];
  origin: 'code' | 'ai' | 'client';
  /** Nota de auditoria em inglês. */
  note: string | null;
  /** Código da nota, para o portal traduzir (#2042); ausente nas gravações antigas. */
  noteCode?: string | null;
  noteParams?: Record<string, string> | null;
}

/** Correção do cliente num direito: os canais (chave normalizada do nome); [] = nenhum. */
export interface StoredChannelOverride {
  country: string;
  broadcasterId: string;
  channelKeys: string[];
}

/** O que a API serve: a lista e os casamentos no momento da confirmação. */
export interface ConfirmedChannelList {
  channels: StoredClientChannel[];
  matches: StoredChannelMatch[];
}

/**
 * Lista de canais do cliente (uma por tenant) casada com os direitos de transmissão (docs/07
 * §2.2.3). `proposed` é o casamento atual (código, IA validada e correções do cliente), revisado no
 * portal; `confirmed` é o que a API serve no onde assistir (`client_channels`) até a próxima confirmação.
 */
export const tenantChannelList = api.table('tenant_channel_list', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => tenant.id, { onDelete: 'cascade' }),
  source: text('source').$type<ChannelListSource>().notNull(),
  /** País dos canais sem país no nome nem no grupo (opcional). */
  defaultCountry: text('default_country'),
  /** Países dos direitos considerados (mercados do tenant no processamento). */
  markets: text('markets').array().notNull(),
  channels: jsonb('channels').$type<StoredClientChannel[]>().notNull(),
  proposed: jsonb('proposed').$type<StoredChannelMatch[]>().notNull(),
  overrides: jsonb('overrides').$type<StoredChannelOverride[]>().notNull().default([]),
  confirmed: jsonb('confirmed').$type<ConfirmedChannelList>(),
  status: text('status').$type<ChannelListStatus>().notNull().default('review'),
  aiStatus: text('ai_status').$type<ChannelListAiStatus>().notNull().default('not_needed'),
  /** Resumo da última passada da IA (violações do validador, erro). */
  aiNote: text('ai_note'),
  processedAt: timestamp('processed_at', { withTimezone: true }).notNull().defaultNow(),
  /**
   * Sobe a cada correção do cliente (`setChannelListOverrides`). O job da IA e a confirmação só gravam
   * se ela e `processedAt` forem os que leram (a correção feita no meio não se perde).
   */
  revision: integer('revision').notNull().default(0),
  uploadedBy: text('uploaded_by'),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  confirmedBy: text('confirmed_by'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
