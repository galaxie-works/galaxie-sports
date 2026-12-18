/**
 * Soma dos complementos em `core.sport_event_detail.detail`, com uma data por parte.
 *
 * Um jogo recebe partes de endpoints diferentes (AFL: `quarters`, `box_score`, `team_stats`; F1: `results`,
 * `startinggrid`). Com uma data só por evento, a parte buscada um minuto antes e processada depois era descartada
 * inteira, mesmo sem existir no espelho. A data de cada parte fica em `detail._fetched_at`, e só perde quem chega mais
 * velho do que a mesma parte já gravada.
 */
export const DETAIL_FETCHED_AT_KEY = '_fetched_at';

type Detail = Record<string, unknown>;

const stampsOf = (detail: Detail | null): Record<string, string> => {
  const s = detail?.[DETAIL_FETCHED_AT_KEY];
  return s && typeof s === 'object' && !Array.isArray(s) ? (s as Record<string, string>) : {};
};

/**
 * Detalhe com as partes novas, ou `null` quando nenhuma entra. Parte gravada antes das datas por parte vale a data do
 * evento (`legacyFetchedAt`).
 */
export function mergeSupplementDetail(
  current: Detail | null,
  legacyFetchedAt: Date | null,
  parts: Detail,
  observedAt: Date,
): Detail | null {
  const stamps = stampsOf(current);
  const fresh = Object.keys(parts).filter((key) => {
    if (key === DETAIL_FETCHED_AT_KEY) return false;
    if (!current || !(key in current)) return true;
    const known = stamps[key] ? new Date(stamps[key]) : legacyFetchedAt;
    return !known || observedAt >= known;
  });
  if (!fresh.length) return null;
  const at = observedAt.toISOString();
  return {
    ...current,
    ...Object.fromEntries(fresh.map((key) => [key, parts[key]])),
    [DETAIL_FETCHED_AT_KEY]: { ...stamps, ...Object.fromEntries(fresh.map((key) => [key, at])) },
  };
}
