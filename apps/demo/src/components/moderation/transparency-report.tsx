import Link from 'next/link';

import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import type { Dictionary } from '@/lib/i18n/dictionary';
import { fill } from '@/lib/i18n/text';
import type { TransparencyReport } from '@/lib/moderation/transparency';
import { durationParts, type ReportMonth } from '@/lib/moderation/transparency-utils';
import { dateTimeFormat } from '@/lib/i18n/format';
import type { Locale } from '@/lib/i18n/config';

type T = Dictionary['moderation'];

/** O mês por extenso no idioma da tela (`dezembro de 2026`). */
export function monthLabel(month: ReportMonth, locale: Locale): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return dateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, 15)),
  );
}

function List({ rows, empty }: { rows: Array<{ label: string; count: number }>; empty: string }) {
  if (!rows.length) return <p className="text-muted-foreground text-sm">{empty}</p>;
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-sm">
      {rows.map((r) => (
        <div key={r.label} className="contents">
          <dt>{r.label}</dt>
          <dd className="text-right tabular-nums">{r.count}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Relatório de transparência mensal da moderação (#975): só números do tenant, sem torcedor identificado. O mês fica
 * na URL (`?tab=transparency&month=AAAA-MM`).
 */
export function TransparencyReportView({
  report,
  months,
  current,
  locale,
  t,
}: {
  report: TransparencyReport;
  months: readonly ReportMonth[];
  /** O mês corrente (parcial). */
  current: ReportMonth;
  locale: Locale;
  t: T;
}) {
  const T = t.transparency;
  const modules = t.queue.modules as Record<string, string>;
  const sources = t.queue.sources as Record<string, string>;
  const categories = t.history.categories as Record<string, string>;
  const levels = T.sanctions.levels as Record<string, string>;
  const time = (s: number | null) => {
    if (s === null) return null;
    const d = durationParts(s);
    return fill(T.duration[d.unit], { value: d.value });
  };
  const label = (m: ReportMonth) =>
    m === current ? fill(T.current, { month: monthLabel(m, locale) }) : monthLabel(m, locale);
  const totalCases = report.cases.reduce((a, c) => a + c.count, 0);
  const totalReports = report.reports.reduce((a, c) => a + c.count, 0);
  const resolved = report.outcomes.find((o) => o.status === 'resolved')!;
  const dismissed = report.outcomes.find((o) => o.status === 'dismissed')!;
  const decidedMedian = time(report.decisionMedianSeconds);
  const appeal = (status: 'upheld' | 'overturned') =>
    report.appeals.decided.find((d) => d.status === status)!.count;
  const appealMedian = time(report.appeals.medianSeconds);
  return (
    <Frame>
      <FramePanel>
        <FrameHeader>
          <FrameTitle>{T.title}</FrameTitle>
          <FrameDescription>{T.description}</FrameDescription>
        </FrameHeader>
        <nav aria-label={T.month} className="flex flex-wrap gap-2">
          {months.map((m) => (
            <Link
              key={m}
              href={`?tab=transparency&month=${m}`}
              aria-current={m === report.month ? 'page' : undefined}
              className={
                m === report.month
                  ? 'bg-primary text-primary-foreground rounded-full px-3 py-1 text-xs'
                  : 'text-muted-foreground hover:text-foreground rounded-full border px-3 py-1 text-xs transition-colors'
              }
            >
              {label(m)}
            </Link>
          ))}
        </nav>

        <div className="grid gap-6 md:grid-cols-2">
          <section aria-labelledby="tr-cases" className="flex flex-col gap-2">
            <h3 id="tr-cases" className="font-medium">
              {T.cases.title}
            </h3>
            {totalCases ? (
              <>
                <p className="text-muted-foreground text-sm">{fill(T.cases.total, { count: totalCases })}</p>
                <table className="w-full text-sm">
                  <thead className="text-muted-foreground text-left text-xs">
                    <tr>
                      <th scope="col" className="font-normal">
                        {T.cases.module}
                      </th>
                      <th scope="col" className="font-normal">
                        {T.cases.source}
                      </th>
                      <th scope="col" className="text-right font-normal">
                        {T.cases.count}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.cases.map((c) => (
                      <tr key={`${c.module}:${c.source}`}>
                        <td>{modules[c.module] ?? c.module}</td>
                        <td>{sources[c.source] ?? c.source}</td>
                        <td className="text-right tabular-nums">{c.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            ) : (
              <p className="text-muted-foreground text-sm">{T.cases.empty}</p>
            )}
          </section>

          <section aria-labelledby="tr-reasons" className="flex flex-col gap-2">
            <h3 id="tr-reasons" className="font-medium">
              {T.reasons.title}
            </h3>
            <List
              rows={report.reasons.map((r) => ({ label: categories[r.reason] ?? r.reason, count: r.count }))}
              empty={T.reasons.empty}
            />
          </section>

          <section aria-labelledby="tr-outcomes" className="flex flex-col gap-2">
            <h3 id="tr-outcomes" className="font-medium">
              {T.outcomes.title}
            </h3>
            <List
              rows={[
                { label: T.outcomes.resolved, count: resolved.count },
                { label: T.outcomes.dismissed, count: dismissed.count },
              ]}
              empty={T.outcomes.noMedian}
            />
            <p className="text-muted-foreground text-sm">
              {decidedMedian ? fill(T.outcomes.median, { time: decidedMedian }) : T.outcomes.noMedian}
            </p>
            <p className="text-muted-foreground text-sm">
              {fill(T.outcomes.open, { count: report.openAtEnd })}
            </p>
          </section>

          <section aria-labelledby="tr-sanctions" className="flex flex-col gap-2">
            <h3 id="tr-sanctions" className="font-medium">
              {T.sanctions.title}
            </h3>
            <List
              rows={report.sanctions.map((s) => ({ label: levels[s.level] ?? s.level, count: s.count }))}
              empty={T.sanctions.empty}
            />
          </section>

          <section aria-labelledby="tr-reports" className="flex flex-col gap-2">
            <h3 id="tr-reports" className="font-medium">
              {T.reports.title}
            </h3>
            {totalReports ? (
              <p className="text-muted-foreground text-sm">
                {fill(T.reports.total, { count: totalReports })}
              </p>
            ) : null}
            <List
              rows={report.reports.map((r) => ({ label: categories[r.reason] ?? r.reason, count: r.count }))}
              empty={T.reports.empty}
            />
          </section>

          <section aria-labelledby="tr-appeals" className="flex flex-col gap-1 text-sm">
            <h3 id="tr-appeals" className="mb-1 text-base font-medium">
              {T.appeals.title}
            </h3>
            <p>{fill(T.appeals.filed, { count: report.appeals.filed })}</p>
            <p>{fill(T.appeals.upheld, { count: appeal('upheld') })}</p>
            <p>{fill(T.appeals.overturned, { count: appeal('overturned') })}</p>
            <p>{fill(T.appeals.onTime, { count: report.appeals.onTime })}</p>
            <p>{fill(T.appeals.late, { count: report.appeals.late })}</p>
            {appealMedian ? <p>{fill(T.appeals.median, { time: appealMedian })}</p> : null}
            <p className={report.appeals.overdue ? 'text-destructive' : undefined}>
              {fill(T.appeals.overdue, { count: report.appeals.overdue })}
            </p>
          </section>
        </div>
        <p className="text-muted-foreground text-xs">{T.note}</p>
      </FramePanel>
    </Frame>
  );
}
