import type { CompetitionContext } from '@galaxie/contracts';
import Link from 'next/link';

import { Card, CardContent } from '@/components/ui/card';
import { getI18n } from '@/lib/i18n/server';
import { fill, plural } from '@/lib/i18n/text';

import { Crest } from './crest';
import { EventCard } from './event-card';

const MAX_DECISIVE = 6;

type Group = CompetitionContext['groups'][number];

/** Tabela com zonas ou com líder que já jogou; antes da 1ª rodada o "líder" é só a ordem alfabética. */
const shown = (g: Group) => g.zones.length > 0 || (g.leader?.played ?? 0) > 0;

/** Há algo a mostrar? Sem tabela nem jogo decisivo, a seção não aparece. */
export const hasStakes = (c: CompetitionContext): boolean =>
  c.decisive_events.length > 0 || c.groups.some(shown);

/** Contexto competitivo (#66): líder e zonas de cada tabela, e os próximos jogos decisivos. */
export async function CompetitionStakes({ context }: { context: CompetitionContext }) {
  const { locale, t } = await getI18n();
  const tx = t.pages.competition.stakes;
  const groups = context.groups.filter(shown);
  const decisive = context.decisive_events.slice(0, MAX_DECISIVE);
  return (
    <>
      {groups.length ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {groups.map((g, i) => (
            <Card key={g.name ?? i} size="sm">
              <CardContent className="flex flex-col gap-3 text-sm">
                {g.name && groups.length > 1 ? (
                  <span className="text-muted-foreground text-xs">{g.name}</span>
                ) : null}
                {g.leader && g.leader.played > 0 ? (
                  <div className="flex items-center gap-2">
                    <Crest src={g.leader.participant.logo} name={g.leader.participant.name} size="sm" />
                    <div className="flex min-w-0 flex-col">
                      <span className="text-muted-foreground text-xs">{tx.leader}</span>
                      <Link
                        href={`/teams/${g.leader.participant.id}`}
                        className="truncate font-medium hover:underline"
                      >
                        {g.leader.participant.name}
                      </Link>
                    </div>
                    <span className="text-muted-foreground ml-auto text-xs">
                      {plural(locale, g.leader.points, tx.points)}
                    </span>
                  </div>
                ) : null}
                {g.zones.map((z) => (
                  <div key={`${z.id}-${z.from}`} className="flex flex-col gap-1">
                    <span className="text-xs">
                      <span className="font-medium">
                        {fill(z.from === z.to ? tx.position : tx.positions, { from: z.from, to: z.to })}
                      </span>{' '}
                      <span className="text-muted-foreground">{z.label}</span>
                    </span>
                    <div className="flex flex-wrap gap-x-3 gap-y-1">
                      {z.teams.map((team) => (
                        <Link
                          key={team.participant.id}
                          href={`/teams/${team.participant.id}`}
                          className="hover:underline"
                        >
                          {team.participant.short_name ?? team.participant.name}
                        </Link>
                      ))}
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          ))}
        </div>
      ) : null}
      {decisive.length ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-muted-foreground text-xs font-medium">{tx.decisive}</h3>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {decisive.map((e) => (
              <EventCard key={e.id} event={e} showCompetition={false} />
            ))}
          </div>
        </div>
      ) : null}
    </>
  );
}
