/**
 * Pico da sala e relatório de fim de jogo no painel (#987). Componente de servidor: só números, nenhum texto de
 * mensagem nem torcedor. O relatório aparece depois que a sala fecha; antes, só o pico.
 */
import { CHAT_REACTIONS, REACTION_EMOJI, type ChatReaction } from '@galaxie/engage';

import type { RoomStats } from '@/lib/chat/panel-data';
import type { Locale } from '@/lib/i18n/config';
import type { Dictionary } from '@/lib/i18n/dictionary';
import { fill } from '@/lib/i18n/text';
import { dateTimeFormat, hourOptions, numberFormat } from '@/lib/i18n/format';

type Play = NonNullable<NonNullable<RoomStats['report']>['moments'][number]['play']>;

export function RoomStatsSummary({
  stats,
  locale,
  timeZone,
  t,
}: {
  stats: RoomStats;
  locale: Locale;
  timeZone: string;
  t: Dictionary;
}) {
  const T = t.chatPanel.room;
  const R = T.report;
  const num = numberFormat(locale);
  const clock = dateTimeFormat(locale, {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone,
    hourCycle: hourOptions(locale).hourCycle,
  });
  const hour = dateTimeFormat(locale, {
    timeStyle: 'short',
    timeZone,
    hourCycle: hourOptions(locale).hourCycle,
  });
  // singular só para 1: o CLDR do português põe o 0 em `one` ("0 mensagem"), e aqui o zero é comum
  const count = (n: number, forms: { one: string; other: string }, vars: Record<string, string> = {}) =>
    fill(n === 1 ? forms.one : forms.other, { n: num.format(n), ...vars });
  const kinds = t.chatPanel.settings.kinds as Record<string, string>;
  const playText = (p: Play) => {
    const kind = kinds[p.kind] ?? p.kind;
    if (p.minute === null) return p.team ? `${kind} (${p.team})` : kind;
    const minute = p.extra ? `${p.minute}+${p.extra}′` : `${p.minute}′`;
    return p.team ? fill(R.playTeam, { kind, team: p.team, minute }) : fill(R.play, { kind, minute });
  };
  const report = stats.report;
  const reactions = report?.reactions
    ? CHAT_REACTIONS.filter((r) => (report.reactions?.[r] ?? 0) > 0).map((r: ChatReaction) => ({
        r,
        n: report.reactions![r]!,
      }))
    : null;

  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex flex-col gap-1">
        <p className="text-muted-foreground">
          {count(stats.peak, T.peak, { time: stats.peakAt ? clock.format(new Date(stats.peakAt)) : '–' })}
        </p>
        {stats.overflow > 0 ? (
          <p className="text-destructive">
            {count(stats.overflow, T.overflow, {
              time: stats.firstOverflowAt ? clock.format(new Date(stats.firstOverflowAt)) : '–',
            })}
          </p>
        ) : null}
      </div>
      <section aria-label={R.title} className="flex flex-col gap-2 rounded-md border p-3">
        <p className="font-medium">{R.title}</p>
        {report ? (
          <>
            {report.messages === null ? (
              <p className="text-muted-foreground">{R.noCounts}</p>
            ) : (
              <ul className="flex flex-wrap gap-x-4 gap-y-1">
                <li>{count(report.messages, R.messages)}</li>
                <li>{count(report.writers ?? 0, R.writers)}</li>
                <li className="text-muted-foreground">{count(report.held ?? 0, R.held)}</li>
              </ul>
            )}
            {reactions === null ? (
              <p className="text-muted-foreground">{R.noReactions}</p>
            ) : reactions.length ? (
              <p>
                <span className="text-muted-foreground">{R.reactions}: </span>
                {reactions.map(({ r, n }) => (
                  <span key={r} className="mr-3 whitespace-nowrap">
                    {REACTION_EMOJI[r]} {num.format(n)}
                  </span>
                ))}
              </p>
            ) : null}
            {report.moments.length ? (
              <div className="flex flex-col gap-1">
                <p className="text-muted-foreground">{R.moments}</p>
                <ol className="flex flex-col gap-0.5">
                  {report.moments.map((m) => (
                    <li key={m.at}>
                      {count(m.messages, R.moment, { time: hour.format(new Date(m.at)) })}
                      {' · '}
                      <span className="text-muted-foreground">{m.play ? playText(m.play) : R.noPlay}</span>
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
            <p className="text-muted-foreground text-xs">{R.note}</p>
          </>
        ) : (
          <p className="text-muted-foreground">{R.pending}</p>
        )}
      </section>
    </div>
  );
}
