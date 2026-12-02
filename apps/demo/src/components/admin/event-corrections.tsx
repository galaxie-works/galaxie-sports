'use client';

import { FilePen, Search, Undo2 } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { toast } from 'sonner';

import { createCorrection, revokeCorrection } from '@/app/[locale]/(app)/settings/corrections/actions';
import { Alert, AlertDescription } from '@/components/reui/alert';
import { Badge } from '@/components/reui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
  CORRECTION_FILTERS,
  CORRECTION_REASON_MAX,
  CORRECTION_STATUSES,
  formatScore,
  isCorrectionScore,
  type CorrectionEvent,
  type CorrectionField,
  type CorrectionFilter,
  type CorrectionRow,
  type CorrectionScore,
  type CorrectionStatus,
} from '@/lib/event-overrides/types';
import { useFormatters, useI18n } from '@/lib/i18n/client';
import { fill } from '@/lib/i18n/text';

type Result = { ok: boolean; error?: string };

/** "Fortaleza x Vila Real · Cearense U20 · 23/05 16:00" */
function EventTitle({ event, timeZone }: { event: CorrectionEvent; timeZone: string }) {
  const { t } = useI18n();
  const f = useFormatters(timeZone);
  const C = t.eventCorrections;
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="font-medium">
        {fill(C.vs, { home: event.home ?? C.unknownTeam, away: event.away ?? C.unknownTeam })}
      </span>
      <span className="text-muted-foreground text-xs">
        {[event.competition, f.dateTime(event.startsAt)].filter(Boolean).join(' · ')}
        {event.providerId ? ` · ${fill(C.list.providerId, { id: event.providerId })}` : ''}
      </span>
    </div>
  );
}

/** Status traduzido ou placar, como a tela mostra o valor de uma correção. */
function useValueText() {
  const { t } = useI18n();
  return (value: unknown) =>
    typeof value === 'string'
      ? (t.sport.status[value] ?? value)
      : isCorrectionScore(value)
        ? formatScore(value)
        : '–';
}

/** Motivo obrigatório, com o limite do histórico. */
function ReasonField({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  const { t } = useI18n();
  const F = t.eventCorrections.form;
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{F.reason}</Label>
      <Textarea
        id={id}
        value={value}
        maxLength={CORRECTION_REASON_MAX}
        placeholder={F.reasonPlaceholder}
        onChange={(e) => onChange(e.target.value)}
        rows={2}
      />
    </div>
  );
}

function ErrorNote({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <Alert variant="destructive">
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  );
}

/** Roda a ação, mostra o erro na linha ou avisa e recarrega os dados do servidor. */
function useRun(done: string, onDone: () => void) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (fn: () => Promise<Result>) => {
    setError(null);
    startTransition(async () => {
      const res = await fn();
      if (!res.ok) return void setError(res.error ?? t.eventCorrections.errors.generic);
      toast.success(done);
      onDone();
      router.refresh();
    });
  };
  return { run, pending, error };
}

/** O formulário de uma correção nova: status ou placar, e o motivo. */
function CorrectionForm({ event, onClose }: { event: CorrectionEvent; onClose: () => void }) {
  const { t } = useI18n();
  const C = t.eventCorrections;
  const F = C.form;
  const [field, setField] = useState<CorrectionField>('status');
  const [status, setStatus] = useState<CorrectionStatus | null>(null);
  const [home, setHome] = useState(event.score?.home?.toString() ?? '');
  const [away, setAway] = useState(event.score?.away?.toString() ?? '');
  const [reason, setReason] = useState('');
  const { run, pending, error } = useRun(F.saved, onClose);
  const base = `correction-${event.id}`;
  const statusItems = CORRECTION_STATUSES.map((s) => ({ value: s, label: t.sport.status[s] ?? s }));

  const goals = (v: string) => (/^\d{1,3}$/.test(v.trim()) ? Number(v.trim()) : -1);
  const submit = () => {
    const value: CorrectionStatus | CorrectionScore | null =
      field === 'status' ? status : { home: goals(home), away: goals(away) };
    run(() => createCorrection({ eventId: event.id, field, value, reason }));
  };

  return (
    <form
      className="bg-muted/40 flex flex-col gap-3 rounded-md border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">{F.field}</span>
        <ToggleGroup
          variant="outline"
          size="sm"
          spacing={0}
          value={[field]}
          onValueChange={(next) => {
            const v = next[0];
            if (v === 'status' || v === 'score') setField(v);
          }}
        >
          <ToggleGroupItem value="status">{C.list.field.status}</ToggleGroupItem>
          <ToggleGroupItem value="score">{C.list.field.score}</ToggleGroupItem>
        </ToggleGroup>
      </div>
      {field === 'status' ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${base}-status`}>{F.status}</Label>
          <Select
            items={statusItems}
            value={status}
            onValueChange={(v) => setStatus((v as CorrectionStatus | null) ?? null)}
          >
            <SelectTrigger id={`${base}-status`} size="sm" className="w-48">
              <SelectValue placeholder={F.statusPlaceholder} />
            </SelectTrigger>
            <SelectContent>
              {statusItems.map((i) => (
                <SelectItem key={i.value} value={i.value}>
                  {i.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="text-sm font-medium">{F.score}</legend>
          <div className="flex items-end gap-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${base}-home`} className="text-muted-foreground text-xs">
                {F.home}
              </Label>
              <Input
                id={`${base}-home`}
                inputMode="numeric"
                className="w-20"
                value={home}
                onChange={(e) => setHome(e.target.value)}
              />
            </div>
            <span aria-hidden="true" className="pb-2">
              ×
            </span>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${base}-away`} className="text-muted-foreground text-xs">
                {F.away}
              </Label>
              <Input
                id={`${base}-away`}
                inputMode="numeric"
                className="w-20"
                value={away}
                onChange={(e) => setAway(e.target.value)}
              />
            </div>
          </div>
        </fieldset>
      )}
      <ReasonField id={`${base}-reason`} value={reason} onChange={setReason} />
      <ErrorNote error={error} />
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          size="sm"
          disabled={pending || !reason.trim() || (field === 'status' && !status)}
        >
          {pending ? <Spinner /> : <FilePen />}
          {F.submit}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={onClose}>
          {F.cancel}
        </Button>
      </div>
    </form>
  );
}

/** Um jogo achado na busca, com o estado de hoje e o botão de corrigir. */
function EventItem({ event, timeZone }: { event: CorrectionEvent; timeZone: string }) {
  const { t } = useI18n();
  const F = t.eventCorrections.form;
  const valueText = useValueText();
  const [open, setOpen] = useState(false);
  return (
    <li className="flex flex-col gap-3 border-b py-3 last:border-b-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <EventTitle event={event} timeZone={timeZone} />
          <span className="text-muted-foreground text-xs">
            {fill(F.now, { status: valueText(event.status), score: formatScore(event.score) })}
          </span>
        </div>
        {!open ? (
          <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
            <FilePen />
            {F.correct}
          </Button>
        ) : null}
      </div>
      {open ? <CorrectionForm event={event} onClose={() => setOpen(false)} /> : null}
    </li>
  );
}

function StateBadge({ row }: { row: CorrectionRow }) {
  const { t } = useI18n();
  const S = t.eventCorrections.list.states;
  if (row.revoked) return <Badge variant="secondary">{S.revoked}</Badge>;
  if (!row.active) return <Badge variant="secondary">{S.replaced}</Badge>;
  if (row.divergedAt) return <Badge variant="warning-light">{S.divergent}</Badge>;
  return <Badge variant="success-light">{S.active}</Badge>;
}

/** Uma correção do histórico: o valor imposto, quem e por quê, o que o fornecedor manda e o desfazer. */
function CorrectionItem({ row, timeZone }: { row: CorrectionRow; timeZone: string }) {
  const { t } = useI18n();
  const f = useFormatters(timeZone);
  const L = t.eventCorrections.list;
  const valueText = useValueText();
  const [undo, setUndo] = useState(false);
  const [reason, setReason] = useState('');
  const { run, pending, error } = useRun(L.revoked, () => setUndo(false));

  return (
    <li className="flex flex-col gap-2 border-b py-3 last:border-b-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <EventTitle event={row.event} timeZone={timeZone} />
        <div className="flex items-center gap-2">
          <StateBadge row={row} />
          {row.active && !undo ? (
            <Button type="button" size="sm" variant="ghost" onClick={() => setUndo(true)}>
              <Undo2 />
              {L.revoke}
            </Button>
          ) : null}
        </div>
      </div>
      <p className="text-sm">
        <span className="text-muted-foreground">{L.field[row.field]}: </span>
        <span>{L.corrected} </span>
        <span className="font-medium tabular-nums">{valueText(row.value)}</span>
      </p>
      <p className="text-sm">{row.reason}</p>
      <p className="text-muted-foreground text-xs">
        {fill(L.by, { who: row.createdBy, date: f.dateTime(row.createdAt) })}
      </p>
      {row.divergedAt && row.active ? (
        <p className="text-warning-foreground dark:text-warning text-xs">
          {fill(L.providerSays, {
            value: valueText(row.providerValue),
            date: f.dateTime(row.divergedAt),
          })}
        </p>
      ) : null}
      {row.revoked ? (
        <p className="text-muted-foreground text-xs">
          {fill(L.revokedBy, {
            who: row.revoked.by,
            date: f.dateTime(row.revoked.at),
            reason: row.revoked.reason,
          })}
        </p>
      ) : null}
      {undo ? (
        <form
          className="bg-muted/40 flex flex-col gap-3 rounded-md border p-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => revokeCorrection({ overrideId: row.id, reason }));
          }}
        >
          <p className="text-sm font-medium">{L.revokeTitle}</p>
          <p className="text-muted-foreground text-xs">{L.revokeHint}</p>
          <ReasonField id={`revoke-${row.id}`} value={reason} onChange={setReason} />
          <ErrorNote error={error} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" variant="destructive" disabled={pending || !reason.trim()}>
              {pending ? <Spinner /> : <Undo2 />}
              {L.revokeConfirm}
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => setUndo(false)}>
              {t.eventCorrections.form.cancel}
            </Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}

/**
 * Ajustes → Correções de jogos (#1690): achar o jogo e corrigir o status ou o placar com motivo; a lista mostra as
 * correções valendo, as que o fornecedor contesta (para revisão) e o histórico, com o desfazer.
 */
export function EventCorrections({
  rows,
  filter,
  divergent,
  query,
  events,
  searching,
  timeZone,
}: {
  rows: CorrectionRow[];
  filter: CorrectionFilter;
  /** Quantas correções valendo o fornecedor contesta. */
  divergent: number;
  query: string;
  events: CorrectionEvent[];
  searching: boolean;
  timeZone: string;
}) {
  const { t } = useI18n();
  const C = t.eventCorrections;
  const router = useRouter();
  const pathname = usePathname();
  const [text, setText] = useState(query);
  const [pending, startTransition] = useTransition();

  const go = (q: string, show: CorrectionFilter) => {
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (show !== 'active') params.set('show', show);
    const qs = params.toString();
    startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname));
  };

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-medium">{C.search.title}</h2>
        <form
          role="search"
          className="flex flex-col gap-2 sm:flex-row sm:items-center"
          onSubmit={(e) => {
            e.preventDefault();
            go(text, filter);
          }}
        >
          <Input
            type="search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={C.search.placeholder}
            aria-label={C.search.label}
            className="sm:max-w-sm"
          />
          <Button type="submit" size="sm" disabled={pending}>
            {pending ? <Spinner /> : <Search />}
            {C.search.submit}
          </Button>
        </form>
        <p className="text-muted-foreground text-xs">{C.search.hint}</p>
        {searching ? (
          events.length ? (
            <div className="flex flex-col">
              <p className="text-muted-foreground text-xs">
                {fill(C.search.results, { count: events.length })}
              </p>
              <ul>
                {events.map((e) => (
                  <EventItem key={e.id} event={e} timeZone={timeZone} />
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-muted-foreground text-sm">{fill(C.search.empty, { query })}</p>
          )
        ) : null}
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-medium">{C.list.title}</h2>
          <ToggleGroup
            variant="outline"
            size="sm"
            spacing={0}
            aria-label={C.filters.label}
            value={[filter]}
            onValueChange={(next) => {
              const v = next[0] as CorrectionFilter | undefined;
              if (v && CORRECTION_FILTERS.includes(v)) go(query, v);
            }}
          >
            {CORRECTION_FILTERS.map((k) => (
              <ToggleGroupItem key={k} value={k}>
                {C.filters[k]}
                {k === 'divergent' && divergent ? (
                  <Badge variant="warning-light" size="sm" radius="full" className="tabular-nums">
                    {divergent}
                  </Badge>
                ) : null}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        {rows.length ? (
          <ul>
            {rows.map((r) => (
              <CorrectionItem key={r.id} row={r} timeZone={timeZone} />
            ))}
          </ul>
        ) : (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>{C.list.empty[filter]}</EmptyTitle>
              <EmptyDescription>{C.search.hint}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </section>
    </div>
  );
}
