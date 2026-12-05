/**
 * TTLs por tipo de recurso, em segundos (docs/05 §7). Valem para o cache do Valkey,
 * para o `s-maxage` (CDN) e, limitados por `CLIENT_MAX_AGE_SEC`, para o `max-age` do cliente.
 */
export const CACHE_TTL = {
  /** Países, competições, times, venues. */
  catalog: 24 * 3600,
  /** Elencos e tabelas. */
  standings: 3600,
  /** Estatísticas do time na temporada: o espelho renova a cada 7 dias (tier 1) ou 14 (tier 2); 6 h bastam. */
  teamStats: 6 * 3600,
  /** Agenda do dia. */
  schedule: 5 * 60,
  /** Evento ao vivo. */
  live: 10,
  /** Onde assistir — correção propagada em ≤ 5 min via purge. */
  whereToWatch: 60,
  semantic: 24 * 3600,
  /** Cenário/resumo de IA — purgado ativamente por `event.context_published`. */
  context: 3600,
  /** Conteúdo relacionado — purgado por `event.related_content_changed`. */
  related: 3600,
} as const;

export type CacheResource = keyof typeof CACHE_TTL;

/**
 * Stale-while-revalidate das rotas quentes (`staleSec` do sendCached): por quanto tempo depois do TTL o valor
 * anterior ainda é servido enquanto uma única requisição recalcula. Vale também depois de um purge (#1831): a
 * entrada fica marcada e só as requisições que chegam durante o recálculo a recebem, como STALE (`no-cache`).
 */
export const STALE_SEC = {
  /** Placar ao vivo e detalhe do jogo. */
  live: 5,
  /** Agenda do dia. */
  schedule: 30,
  /** Tabela de classificação. */
  standings: 60,
} as const;

/** O navegador revalida em no máximo 5 min (ETag/304); a CDN segue o TTL cheio e é purgada ativamente. */
export const CLIENT_MAX_AGE_SEC = 300;

export function cacheControl(ttlSec: number): string {
  if (ttlSec <= 0) return 'no-cache';
  const maxAge = Math.min(ttlSec, CLIENT_MAX_AGE_SEC);
  return `public, max-age=${maxAge}, s-maxage=${ttlSec}, stale-while-revalidate=${Math.min(ttlSec, 60)}`;
}
