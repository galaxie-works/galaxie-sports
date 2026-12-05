'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/reui/badge';
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import { Button } from '@/components/ui/button';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  decideLegalExportAction,
  generateLegalExportAction,
  requestLegalExportAction,
} from '@/lib/chat/legal-export-actions';
import type { LegalExportIssue } from '@/lib/chat/legal-export-utils';
import { useI18n } from '@/lib/i18n/client';
import { fill } from '@/lib/i18n/text';

/** Um pedido, com as datas já no fuso e no idioma da tela. */
export interface LegalExportItem {
  id: string;
  caseRef: string;
  authority: string;
  status: 'pending' | 'delivered' | 'rejected';
  requested: string;
  from: string;
  to: string;
  holdUntil: string;
  holdActive: boolean;
  exportedRows: number | null;
  decisionNote: string | null;
}

const STATUS_VARIANT = {
  pending: 'warning-light',
  delivered: 'success-light',
  rejected: 'secondary',
} as const;

/** Baixa o texto como arquivo no navegador (o CSV vem da ação do servidor). */
function download(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Exportação judicial na ficha do torcedor (#975): o Dono pede; a equipe Galaxie gera o arquivo e marca entregue ou
 * recusa. Os dois lados veem a lista de pedidos e o estado.
 */
export function LegalExportPanel({
  profileId,
  requests,
  canRequest,
  galaxie,
  holdDays,
  today,
}: {
  profileId: string;
  requests: readonly LegalExportItem[];
  canRequest: boolean;
  galaxie: boolean;
  holdDays: number;
  /** `AAAA-MM-DD` no fuso da tela. */
  today: string;
}) {
  const { t } = useI18n();
  const T = t.chatPanel.legalExport;
  const router = useRouter();
  const [pending, start] = useTransition();
  const [form, setForm] = useState({ caseRef: '', authority: '', from: '', to: today, note: '' });
  const [issues, setIssues] = useState<LegalExportIssue[]>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  const bad = (k: LegalExportIssue) => issues.includes(k) || undefined;

  const submit = () =>
    start(async () => {
      const r = await requestLegalExportAction({ profileId, ...form });
      if (!r.ok) {
        setIssues(r.issues ?? []);
        return void toast.error(r.error ?? t.chatPanel.errors.generic);
      }
      setIssues([]);
      setForm({ caseRef: '', authority: '', from: '', to: today, note: '' });
      toast.success(T.sent);
      router.refresh();
    });
  const generate = (id: string) =>
    start(async () => {
      const r = await generateLegalExportAction({ id });
      if (!r.ok || !r.csv || !r.filename) return void toast.error(r.error ?? t.chatPanel.errors.generic);
      download(r.filename, r.csv);
      toast.success(fill(T.galaxie.generated, { count: r.rows ?? 0 }));
      router.refresh();
    });
  const decide = (id: string, status: 'delivered' | 'rejected') =>
    start(async () => {
      const r = await decideLegalExportAction({ id, status, note: reasons[id] ?? null });
      if (!r.ok) return void toast.error(r.error ?? t.chatPanel.errors.generic);
      toast.success(status === 'delivered' ? T.galaxie.delivered : T.galaxie.rejected);
      router.refresh();
    });

  return (
    <Frame>
      <FramePanel>
        <FrameHeader>
          <FrameTitle>{T.title}</FrameTitle>
          <FrameDescription>{fill(T.description, { days: holdDays })}</FrameDescription>
        </FrameHeader>

        {canRequest ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <FieldGroup className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="legal-case">{T.caseRef}</FieldLabel>
                <Input
                  id="legal-case"
                  value={form.caseRef}
                  onChange={set('caseRef')}
                  maxLength={120}
                  aria-invalid={bad('caseRef')}
                  aria-describedby={bad('caseRef') ? 'legal-case-err' : undefined}
                />
                {bad('caseRef') ? (
                  <p id="legal-case-err" className="text-destructive text-xs">
                    {T.issues.caseRef}
                  </p>
                ) : null}
              </Field>
              <Field>
                <FieldLabel htmlFor="legal-authority">{T.authority}</FieldLabel>
                <Input
                  id="legal-authority"
                  value={form.authority}
                  onChange={set('authority')}
                  maxLength={200}
                  aria-invalid={bad('authority')}
                  aria-describedby={bad('authority') ? 'legal-authority-err' : undefined}
                />
                {bad('authority') ? (
                  <p id="legal-authority-err" className="text-destructive text-xs">
                    {T.issues.authority}
                  </p>
                ) : null}
              </Field>
              <Field>
                <FieldLabel htmlFor="legal-from">{T.from}</FieldLabel>
                <Input
                  id="legal-from"
                  type="date"
                  value={form.from}
                  max={today}
                  onChange={set('from')}
                  aria-invalid={bad('period')}
                  aria-describedby={bad('period') ? 'legal-period-err' : undefined}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="legal-to">{T.to}</FieldLabel>
                <Input
                  id="legal-to"
                  type="date"
                  value={form.to}
                  max={today}
                  onChange={set('to')}
                  aria-invalid={bad('period')}
                  aria-describedby={bad('period') ? 'legal-period-err' : undefined}
                />
              </Field>
            </FieldGroup>
            {bad('period') ? (
              <p id="legal-period-err" className="text-destructive text-xs">
                {T.issues.period}
              </p>
            ) : null}
            <Field>
              <FieldLabel htmlFor="legal-note">{T.note}</FieldLabel>
              <Textarea
                id="legal-note"
                value={form.note}
                onChange={set('note')}
                rows={2}
                aria-invalid={bad('note')}
              />
              {bad('note') ? <p className="text-destructive text-xs">{T.issues.note}</p> : null}
            </Field>
            <div>
              <Button
                type="submit"
                size="sm"
                disabled={pending || !form.caseRef.trim() || !form.authority.trim() || !form.from || !form.to}
              >
                {T.submit}
              </Button>
            </div>
          </form>
        ) : null}

        <h3 className="mt-2 font-medium">{T.requests}</h3>
        {requests.length === 0 ? (
          <p className="text-muted-foreground text-sm">{T.noRequests}</p>
        ) : (
          <ul className="flex flex-col divide-y">
            {requests.map((r) => (
              <li key={r.id} className="flex flex-col gap-1 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{r.caseRef}</span>
                  <span className="text-muted-foreground">{r.authority}</span>
                  <Badge variant={STATUS_VARIANT[r.status]} radius="full">
                    {T.status[r.status]}
                  </Badge>
                </div>
                <p className="text-muted-foreground text-xs">
                  {fill(T.requested, { date: r.requested, from: r.from, to: r.to })}
                  {r.holdActive ? ` · ${fill(T.holdUntil, { date: r.holdUntil })}` : ''}
                  {r.exportedRows !== null ? ` · ${fill(T.rows, { count: r.exportedRows })}` : ''}
                </p>
                {r.decisionNote ? (
                  <p className="text-muted-foreground text-xs">
                    {fill(T.decision, { note: r.decisionNote })}
                  </p>
                ) : null}
                {galaxie && r.status !== 'rejected' ? (
                  <div className="mt-1 flex flex-col gap-2 rounded-md border p-2">
                    <p className="text-xs font-medium">{T.galaxie.title}</p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={pending}
                        onClick={() => generate(r.id)}
                      >
                        {T.galaxie.generate}
                      </Button>
                      {r.status === 'pending' ? (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            disabled={pending}
                            onClick={() => decide(r.id, 'delivered')}
                          >
                            {T.galaxie.deliver}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            disabled={pending || !(reasons[r.id] ?? '').trim()}
                            onClick={() => decide(r.id, 'rejected')}
                          >
                            {T.galaxie.reject}
                          </Button>
                        </>
                      ) : null}
                    </div>
                    {r.status === 'pending' ? (
                      <Field>
                        <FieldLabel htmlFor={`legal-reason-${r.id}`}>{T.galaxie.reasonLabel}</FieldLabel>
                        <Textarea
                          id={`legal-reason-${r.id}`}
                          rows={2}
                          value={reasons[r.id] ?? ''}
                          onChange={(e) => setReasons((x) => ({ ...x, [r.id]: e.target.value }))}
                        />
                      </Field>
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </FramePanel>
    </Frame>
  );
}
