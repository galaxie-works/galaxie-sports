import type { Bracket, BracketTie } from '@galaxie/contracts';
import Link from 'next/link';

import { getFormatters, getI18n } from '@/lib/i18n/server';
import { fill } from '@/lib/i18n/text';
import { cn } from '@/lib/utils';

import { Crest } from './crest';

type Side = 'home' | 'away';

/** Placar do lado do confronto: agregado na ida e volta, vitórias na série, o jogo no confronto único. */
function tieScore(tie: BracketTie, side: Side): number | null {
  if (tie.format === 'two_legs') return tie.aggregate?.[side] ?? null;
  if (tie.format === 'series') return tie.wins?.[side] ?? null;
  return tie.legs[0] ? legScore(tie, tie.legs[0], side) : null;
}

/** Placar de uma partida do ponto de vista do confronto: na volta, o mando está trocado. */
function legScore(tie: BracketTie, leg: BracketTie['legs'][number], side: Side): number | null {
  const swapped = !!leg.home_id && !!tie.home && leg.home_id !== tie.home.id;
  return (side === 'home') !== swapped ? leg.score.home : leg.score.away;
}

/** Chaveamento da temporada (#66): uma coluna por fase; o time leva à página dele e a data, ao jogo. */
export async function KnockoutBracket({ bracket }: { bracket: Bracket }) {
  const [{ t }, f] = await Promise.all([getI18n(), getFormatters()]);
  const tx = t.pages.competition.tie;
  return (
    <div className="flex gap-4 overflow-x-auto pb-2">
      {bracket.rounds.map((round) => (
        <section key={`${round.stage_id}-${round.kind}`} className="flex w-64 shrink-0 flex-col gap-3">
          <h3 className="text-muted-foreground text-xs font-medium">{round.name}</h3>
          <ul className="flex flex-1 flex-col justify-around gap-3">
            {round.ties.map((tie) => (
              <li key={tie.id} className="bg-card flex flex-col gap-1 rounded-lg border p-2 text-sm">
                {(['home', 'away'] as const).map((side) => {
                  const team = tie[side];
                  const won = !!team && tie.winner_id === team.id;
                  return (
                    <div key={side} className="flex items-center gap-2">
                      <Crest src={team?.logo} name={team?.name ?? tx.undecided} size="sm" />
                      {team ? (
                        <Link
                          href={`/teams/${team.id}`}
                          className={cn('min-w-0 flex-1 truncate hover:underline', won && 'font-semibold')}
                        >
                          {team.name}
                          {won ? <span className="sr-only"> ({tx.advanced})</span> : null}
                        </Link>
                      ) : (
                        <span className="text-muted-foreground flex-1 truncate">{tx.undecided}</span>
                      )}
                      <span className={cn('tabular-nums', won && 'font-semibold')}>
                        {tieScore(tie, side) ?? '–'}
                      </span>
                    </div>
                  );
                })}
                <div className="text-muted-foreground flex flex-wrap gap-x-2 text-xs">
                  {tie.legs.map((leg) => {
                    const home = legScore(tie, leg, 'home');
                    const away = legScore(tie, leg, 'away');
                    return (
                      <Link key={leg.event_id} href={`/events/${leg.event_id}`} className="hover:underline">
                        {f.shortDate(leg.starts_at)}
                        {tie.legs.length > 1 && home !== null && away !== null ? ` (${home}–${away})` : null}
                      </Link>
                    );
                  })}
                  {tie.penalties && tie.penalties.home !== null && tie.penalties.away !== null ? (
                    <span>{fill(tx.penalties, { home: tie.penalties.home, away: tie.penalties.away })}</span>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
