import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import { REPORT_FLAGGED_MAX, type ReportPlay, type RoomReport } from '@/lib/chat/room-report';
import type { Formatters } from '@/lib/i18n/format';
import { fill } from '@/lib/i18n/text';

type ReportTexts = {
  title: string;
  description: string;
  totals: string;
  rules: string;
  cases: string;
  repeat: string;
  truncated: string;
  peaks: string;
  peakAt: string;
  peakAfter: string;
  play: Record<string, string>;
  playMinute: string;
  playTeam: string;
  spend: string;
  spendValue: string;
  spendNone: string;
  none: string;
  reasons: Record<string, string>;
};

/** Relatório de fim de jogo da sala (#981, parte 2), no painel do cliente: sem texto de mensagem, só contagens. */
export function RoomReportPanel({
  report,
  T,
  unknown,
  f,
}: {
  report: RoomReport;
  T: ReportTexts;
  /** Rótulo do torcedor sem apelido (ou com o Perfil excluído). */
  unknown: string;
  f: Formatters;
}) {
  const reason = (r: string) => T.reasons[r] ?? r;
  const play = (p: ReportPlay) => {
    const name = T.play[p.kind] ?? p.kind;
    // início, intervalo e fim não têm minuto que ajude
    const timed = !['kickoff', 'half_time', 'full_time'].includes(p.kind);
    const minute =
      timed && p.minute !== null
        ? fill(T.playMinute, { play: name, minute: p.extra ? `${p.minute}+${p.extra}` : p.minute })
        : name;
    return p.team ? fill(T.playTeam, { play: minute, team: p.team }) : minute;
  };
  const blocked = report.counts.shadow + report.counts.hidden;
  return (
    <Frame>
      <FramePanel>
        <FrameHeader>
          <FrameTitle>{T.title}</FrameTitle>
          <FrameDescription>{T.description}</FrameDescription>
        </FrameHeader>
        <div className="flex flex-col gap-4 p-4 text-sm">
          <p>
            {fill(T.totals, {
              total: f.number(report.total),
              public: f.number(report.counts.public),
              shadow: f.number(report.counts.shadow),
              hidden: f.number(report.counts.hidden),
            })}
          </p>
          {blocked === 0 && report.caseReasons.length === 0 ? (
            <p className="text-muted-foreground">{T.none}</p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <Counts
                title={T.rules}
                rows={report.ruleReasons.map((r) => [reason(r.reason), r.count])}
                f={f}
              />
              <Counts
                title={T.cases}
                rows={report.caseReasons.map((r) => [reason(r.reason), r.count])}
                f={f}
              />
              <Counts
                title={T.repeat}
                rows={report.repeat.map((r) => [r.nickname ?? unknown, r.count])}
                f={f}
              />
              <section className="flex flex-col gap-1">
                <h3 className="font-medium">{T.peaks}</h3>
                {report.peaks.length === 0 ? (
                  <p className="text-muted-foreground">—</p>
                ) : (
                  <ul className="flex flex-col gap-1">
                    {report.peaks.map((p) => (
                      <li key={p.from.toISOString()}>
                        {fill(T.peakAt, { time: f.time(p.from.toISOString()), count: f.number(p.count) })}
                        {p.play ? (
                          <span className="text-muted-foreground">
                            {' '}
                            · {fill(T.peakAfter, { play: play(p.play) })}
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          )}
          {report.truncated ? (
            <p className="text-muted-foreground">
              {fill(T.truncated, { count: f.number(REPORT_FLAGGED_MAX) })}
            </p>
          ) : null}
          {/* gasto da Cosmos: só para quem vê o extrato (cosmos.view) */}
          {report.spend ? (
            <p>
              <span className="font-medium">{T.spend}: </span>
              {report.spend.batches > 0
                ? fill(T.spendValue, {
                    credits: f.number(report.spend.credits),
                    batches: f.number(report.spend.batches),
                  })
                : T.spendNone}
            </p>
          ) : null}
        </div>
      </FramePanel>
    </Frame>
  );
}

function Counts({ title, rows, f }: { title: string; rows: [string, number][]; f: Formatters }) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="font-medium">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">—</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {rows.map(([label, n], i) => (
            <li key={`${label}-${i}`} className="flex justify-between gap-2">
              <span className="truncate">{label}</span>
              <span className="text-muted-foreground tabular-nums">{f.number(n)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
