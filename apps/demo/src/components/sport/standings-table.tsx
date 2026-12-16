import type { Standings } from '@galaxie/contracts';
import Link from 'next/link';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { aflPercentage } from '@/lib/afl';
import { hockeySplit } from '@/lib/hockey-standings';
import { getFormatters, getT } from '@/lib/i18n/server';
import { rugbyBonusPoints } from '@/lib/rugby-standings';
import { winPct, zoneClass, zoneLabel } from '@/lib/standings';
import { cn } from '@/lib/utils';

import { Crest } from './crest';
import { FormChips, formFromString } from './form-chips';

type Row = Standings['groups'][number]['rows'][number];

/** Esportes em que a tabela conta sets (pró/contra/saldo) e não há empate. */
const SET_SPORTS = new Set(['volleyball']);
/** Esportes sem empate e com placar em pontos: a tabela troca gols por pontos e esconde a coluna E. */
const POINT_SPORTS = new Set(['basketball', 'nba']);
/** Futebol americano: pontos pró/contra como no basquete, mas com empate e aproveitamento (PCT) no lugar dos pontos. */
const PCT_SPORTS = new Set(['american-football']);
/** Beisebol: aproveitamento (PCT) como no futebol americano, mas sem empate e com corridas pró/contra. */
const RUN_SPORTS = new Set(['baseball']);

export async function StandingsTable({
  rows,
  highlightTeamId,
  sport,
}: {
  rows: Row[];
  highlightTeamId?: string;
  sport?: string;
}) {
  const [
    {
      sport: { standings },
    },
    f,
  ] = await Promise.all([getT(), getFormatters()]);
  const sets = sport != null && SET_SPORTS.has(sport);
  const byPoints = sport != null && POINT_SPORTS.has(sport);
  const runs = sport != null && RUN_SPORTS.has(sport);
  const byPct = runs || (sport != null && PCT_SPORTS.has(sport));
  const decimalOrDash = (v: number | null | undefined, digits: number) =>
    v == null ? '–' : f.decimal(v, digits);
  const rugby = sport === 'rugby';
  const afl = sport === 'afl';
  // hóquei: V · VP · DP · D quando o fornecedor separa a prorrogação; empate só em amistoso e torneio curto.
  // Futebol com pênaltis valendo ponto (Leagues Cup, tabela calculada): a mesma divisão
  const ot = sport === 'hockey' || sport === 'football' ? hockeySplit(rows) : null;
  const t = sets
    ? { ...standings, ...standings.sets }
    : byPoints
      ? { ...standings, ...standings.byPoints }
      : runs
        ? { ...standings, ...standings.runs }
        : byPct
          ? { ...standings, ...standings.byPoints, ...standings.byPct }
          : rugby
            ? { ...standings, ...standings.rugby }
            : afl
              ? { ...standings, ...standings.afl }
              : ot
                ? { ...standings, ...standings.hockey }
                : standings;
  const noDraws =
    sets || byPoints || runs || ((sport === 'hockey' || ot != null) && rows.every((r) => r.drawn === 0));
  const bonus = rugby ? rugbyBonusPoints(rows) : null;
  // uma entrada por nome exibido (como no widget); zona sem nome no idioma fica só com a cor, fora da legenda
  const zones = [
    ...new Map(
      rows
        .filter((r) => r.description)
        .map((r) => [zoneLabel(r.description!, standings.zones), r.description!] as const)
        .filter(([label]) => label)
        .reverse(),
    ).values(),
  ].reverse();

  return (
    <div className="flex flex-col gap-3">
      {/* colunas de largura fixa (iguais em todos os grupos); a largura mínima guarda espaço para o nome do time e
          faz a tabela rolar na horizontal quando falta espaço, em vez de espremer o nome a zero */}
      <Table className="min-w-[22rem] table-fixed sm:min-w-[30rem] md:min-w-[40rem] lg:min-w-[48rem]">
        <TableHeader>
          <TableRow>
            <TableHead className="w-10 text-right">#</TableHead>
            <TableHead>{t.team}</TableHead>
            <TableHead className="w-12 text-right">
              <abbr title={t.pointsTitle} className="no-underline">
                {t.points}
              </abbr>
            </TableHead>
            <TableHead className="w-12 text-right">
              <abbr title={t.playedTitle} className="no-underline">
                {t.played}
              </abbr>
            </TableHead>
            <TableHead className="hidden w-12 text-right sm:table-cell">
              <abbr title={t.wonTitle} className="no-underline">
                {t.won}
              </abbr>
            </TableHead>
            {ot ? (
              <>
                <TableHead className="hidden w-12 text-right sm:table-cell">
                  <abbr title={standings.hockey.otWonTitle} className="no-underline">
                    {standings.hockey.otWon}
                  </abbr>
                </TableHead>
                <TableHead className="hidden w-12 text-right sm:table-cell">
                  <abbr title={standings.hockey.otLostTitle} className="no-underline">
                    {standings.hockey.otLost}
                  </abbr>
                </TableHead>
              </>
            ) : null}
            {noDraws ? null : (
              <TableHead className="hidden w-12 text-right sm:table-cell">
                <abbr title={t.drawnTitle} className="no-underline">
                  {t.drawn}
                </abbr>
              </TableHead>
            )}
            <TableHead className="hidden w-12 text-right sm:table-cell">
              <abbr title={t.lostTitle} className="no-underline">
                {t.lost}
              </abbr>
            </TableHead>
            {bonus ? (
              <TableHead className="hidden w-12 text-right sm:table-cell">
                <abbr title={standings.rugby.bonusTitle} className="no-underline">
                  {standings.rugby.bonus}
                </abbr>
              </TableHead>
            ) : null}
            <TableHead className="hidden w-12 text-right md:table-cell">
              <abbr title={t.goalsForTitle} className="no-underline">
                {t.goalsFor}
              </abbr>
            </TableHead>
            <TableHead className="hidden w-12 text-right md:table-cell">
              <abbr title={t.goalsAgainstTitle} className="no-underline">
                {t.goalsAgainst}
              </abbr>
            </TableHead>
            <TableHead className="w-14 text-right">
              <abbr title={t.goalDiffTitle} className="no-underline">
                {t.goalDiff}
              </abbr>
            </TableHead>
            <TableHead className="hidden w-36 lg:table-cell">{t.form}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r, i) => (
            <TableRow
              key={r.participant.id}
              className={cn(r.participant.id === highlightTeamId && 'bg-primary/10 hover:bg-primary/15')}
            >
              <TableCell className="relative text-right tabular-nums">
                <span
                  className={cn('absolute inset-y-1 left-0 w-0.5 rounded-full', zoneClass(r.description))}
                  title={(r.description && zoneLabel(r.description, standings.zones)) || undefined}
                />
                {r.rank}
              </TableCell>
              <TableCell>
                <Link
                  href={`/teams/${r.participant.id}`}
                  className="flex min-w-0 items-center gap-2 font-medium hover:underline"
                >
                  <Crest src={r.participant.logo} name={r.participant.name} size="xs" />
                  <span className="truncate">{r.participant.name}</span>
                </Link>
              </TableCell>
              <TableCell className="text-right font-semibold tabular-nums">
                {byPct ? winPct(r.won, r.drawn, r.played, f.locale) : r.points}
              </TableCell>
              <TableCell className="text-right tabular-nums">{r.played}</TableCell>
              <TableCell className="hidden text-right tabular-nums sm:table-cell">
                {ot ? ot[i]!.won : r.won}
              </TableCell>
              {ot ? (
                <>
                  <TableCell className="hidden text-right tabular-nums sm:table-cell">
                    {ot[i]!.otWon}
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums sm:table-cell">
                    {ot[i]!.otLost}
                  </TableCell>
                </>
              ) : null}
              {noDraws ? null : (
                <TableCell className="hidden text-right tabular-nums sm:table-cell">{r.drawn}</TableCell>
              )}
              <TableCell className="hidden text-right tabular-nums sm:table-cell">
                {ot ? ot[i]!.lost : r.lost}
              </TableCell>
              {bonus ? (
                <TableCell className="hidden text-right tabular-nums sm:table-cell">{bonus[i]}</TableCell>
              ) : null}
              <TableCell className="hidden text-right tabular-nums md:table-cell">{r.goals_for}</TableCell>
              <TableCell className="hidden text-right tabular-nums md:table-cell">
                {r.goals_against}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {afl
                  ? decimalOrDash(aflPercentage(r.goals_for, r.goals_against), 1)
                  : r.goal_diff > 0
                    ? `+${r.goal_diff}`
                    : r.goal_diff}
              </TableCell>
              <TableCell className="hidden lg:table-cell">
                <FormChips items={formFromString(r.form)} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {zones.length ? (
        <ul className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {zones.map((z) => (
            <li key={z} className="flex items-center gap-1.5">
              <span className={cn('size-2 rounded-full', zoneClass(z))} />
              {zoneLabel(z, standings.zones)}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
