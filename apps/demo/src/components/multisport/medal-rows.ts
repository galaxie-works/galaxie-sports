import type { MedalTable } from '@galaxie/contracts';

type Row = MedalTable['data'][number];

export type MedalSort = 'gold' | 'total';

/** Tira acentos e caixa para a busca de país ("Mexico" acha "México"). */
const fold = (s: string, locale: string) =>
  s.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase(locale);

/**
 * Linhas do quadro na ordem pedida, com o recorte da região e a busca (#70). A posição de cada país continua a do
 * quadro inteiro (`rank_by_gold` ou `rank_by_total`); o desempate dentro da mesma posição é pelo nome.
 */
export function medalRows(
  rows: readonly Row[],
  opts: {
    sort: MedalSort;
    region: 'all' | 'latam';
    latam: ReadonlySet<string>;
    query: string;
    locale: string;
  },
): Row[] {
  const q = fold(opts.query.trim(), opts.locale);
  const rank = (r: Row) => (opts.sort === 'gold' ? r.rank_by_gold : r.rank_by_total);
  return rows
    .filter((r) => opts.region === 'all' || opts.latam.has(r.noc.code))
    .filter((r) => !q || fold(r.noc.name, opts.locale).includes(q) || r.noc.code.toLowerCase().includes(q))
    .toSorted((a, b) => rank(a) - rank(b) || a.noc.name.localeCompare(b.noc.name, opts.locale));
}
