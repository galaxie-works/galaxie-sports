'use client';

import { Check, X } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { toast } from 'sonner';

import { decideContextReview } from '@/app/[locale]/(app)/settings/review/contexts/actions';
import { Alert, AlertDescription } from '@/components/reui/alert';
import { Badge } from '@/components/reui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader } from '@/components/ui/empty';
import { Spinner } from '@/components/ui/spinner';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
  CONTEXT_REVIEW_FILTERS,
  CONTEXT_REVIEWS_LIMIT,
  type ContextReviewFilter,
  type ContextReviewRow,
} from '@/lib/context-review/types';
import { useFormatters, useI18n } from '@/lib/i18n/client';
import { fill } from '@/lib/i18n/text';

function Text({ label, children }: { label: string; children: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-muted-foreground text-xs font-medium">{label}</span>
      <p className="text-sm">{children}</p>
    </div>
  );
}

/** Um texto reprovado: o jogo, o rascunho ao lado do que está no ar, o que o validador apontou e a decisão. */
function ReviewItem({
  row,
  filter,
  timeZone,
}: {
  row: ContextReviewRow;
  filter: ContextReviewFilter;
  timeZone: string;
}) {
  const { t } = useI18n();
  const f = useFormatters(timeZone);
  const C = t.review.contexts;
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const { event } = row;

  const decide = (decision: 'approve' | 'discard') => {
    setError(null);
    startTransition(async () => {
      const res = await decideContextReview({ id: row.id, decision, seenAt: row.updatedAt });
      if (!res.ok) return void setError(res.error ?? C.errors.failed);
      toast.success(C.done[decision]);
      router.refresh();
    });
  };

  return (
    <li className="flex flex-col gap-3 border-b py-4 last:border-b-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="font-medium">
            {/* prova sem mandante e visitante (F1): só a competição */}
            {event.home || event.away
              ? fill(C.vs, { home: event.home ?? C.unknownTeam, away: event.away ?? C.unknownTeam })
              : (event.competition ?? C.unknownTeam)}
          </span>
          <span className="text-muted-foreground text-xs">
            {[event.competition, f.dateTime(event.startsAt)].filter(Boolean).join(' · ')}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">{C.kinds[row.kind]}</Badge>
          <Badge variant="outline">{row.locale}</Badge>
          {row.status === 'approved' ? <Badge variant="success-light">{C.approved}</Badge> : null}
          {row.status === 'discarded' ? <Badge variant="secondary">{C.discarded}</Badge> : null}
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Text label={C.draft}>{row.draft}</Text>
        {row.status === 'pending_review' ? <Text label={C.current}>{row.current ?? C.none}</Text> : null}
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-muted-foreground text-xs font-medium">{C.violationsLabel}</span>
        <ul className="flex flex-wrap gap-1.5">
          {row.violations.map((v) => (
            <li key={`${v.kind}|${v.value}`}>
              <Badge variant="warning-light" className="h-auto whitespace-normal">
                {C.violations[v.kind as keyof typeof C.violations] ?? v.kind}
                {v.value ? `: ${v.value}` : ''}
              </Badge>
            </li>
          ))}
        </ul>
      </div>
      {row.decidedBy && row.decidedAt ? (
        <p className="text-muted-foreground text-xs">
          {fill(C.decidedBy, { who: row.decidedBy, date: f.dateTime(row.decidedAt) })}
        </p>
      ) : null}
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {row.status === 'pending_review' ? (
        <div className="flex flex-wrap gap-2">
          {filter === 'pending' ? (
            <Button type="button" size="sm" disabled={pending} onClick={() => decide('approve')}>
              {pending ? <Spinner /> : <Check />}
              {C.approve}
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => decide('discard')}
          >
            <X />
            {C.discard}
          </Button>
        </div>
      ) : null}
    </li>
  );
}

/** Ajustes → Revisão → Textos de contexto (#2641): aprovar publica o rascunho; descartar mantém o que está no ar. */
export function ContextReviews({
  rows,
  filter,
  timeZone,
}: {
  rows: ContextReviewRow[];
  filter: ContextReviewFilter;
  timeZone: string;
}) {
  const { t } = useI18n();
  const C = t.review.contexts;
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();

  return (
    <div className="flex flex-col gap-4">
      <ToggleGroup
        variant="outline"
        size="sm"
        spacing={0}
        aria-label={C.filters.label}
        value={[filter]}
        disabled={pending}
        onValueChange={(next) => {
          const show = CONTEXT_REVIEW_FILTERS.find((x) => x === next[0]);
          if (show)
            startTransition(() => router.replace(show === 'pending' ? pathname : `${pathname}?show=${show}`));
        }}
      >
        {CONTEXT_REVIEW_FILTERS.map((x) => (
          <ToggleGroupItem key={x} value={x}>
            {C.filters[x]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {filter === 'outdated' ? <p className="text-muted-foreground text-sm">{C.outdatedHint}</p> : null}
      {rows.length === CONTEXT_REVIEWS_LIMIT ? (
        <p className="text-muted-foreground text-sm">{fill(C.limit, { n: String(CONTEXT_REVIEWS_LIMIT) })}</p>
      ) : null}
      {rows.length ? (
        <ul>
          {rows.map((row) => (
            <ReviewItem key={row.id} row={row} filter={filter} timeZone={timeZone} />
          ))}
        </ul>
      ) : (
        <Empty className="border">
          <EmptyHeader>
            <EmptyDescription>{C.empty[filter]}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </div>
  );
}
