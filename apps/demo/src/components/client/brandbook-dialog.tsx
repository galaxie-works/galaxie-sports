'use client';

import { Sparkles } from 'lucide-react';
import { useRef, useState } from 'react';

import { Alert, AlertDescription } from '@/components/reui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { WidgetTheme } from '@/lib/builder/types';
import { useI18n } from '@/lib/i18n/client';
import { fill } from '@/lib/i18n/text';

const MAX_BYTES = 20 * 1024 * 1024;

/** O que a Cosmos devolve: as duas versões, os ajustes de contraste, a nota e as fontes lidas. */
export interface BrandbookResult {
  light: WidgetTheme;
  dark: WidgetTheme;
  adjusted: { mode: 'light' | 'dark'; from: string; to: string }[];
  notes: string;
  fonts: string[];
  charged: number;
}

type Quote = { credits: number; pages: number; host?: string };
type Source = 'pdf' | 'site';

/**
 * "Criar com a Cosmos" (#1004): envia o PDF ou o endereço do site da marca (#1377), mostra o custo estimado e, com a
 * confirmação, devolve os temas para o editor. O mesmo arquivo ou endereço vai nas duas etapas (o servidor não guarda
 * nada entre elas).
 */
export function BrandbookDialog({
  onResult,
  staff = false,
}: {
  onResult: (r: BrandbookResult) => void;
  /** Equipe Galaxie: a leitura sai da conta da Galaxie, não dos créditos do cliente (#1392). */
  staff?: boolean;
}) {
  const { t } = useI18n();
  const c = t.client.themes.cosmos;
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState<Source>('pdf');
  const [file, setFile] = useState<File | null>(null);
  const [address, setAddress] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState<'estimar' | 'criar' | null>(null);
  const [error, setError] = useState<string | null>(null);
  // corta o envio e a leitura quando a pessoa cancela ou fecha (o servidor devolve a reserva)
  const abort = useRef<AbortController | null>(null);

  const message = (code: unknown) =>
    (typeof code === 'string' && (c.errors as Record<string, string>)[code]) || c.errors.generic;

  const ready = source === 'pdf' ? file !== null : address.trim().length > 3;

  async function send(step: 'estimar' | 'criar') {
    if (!ready) return;
    setBusy(step);
    setError(null);
    const ctl = new AbortController();
    abort.current = ctl;
    try {
      const body = new FormData();
      if (source === 'pdf') body.set('arquivo', file!);
      else body.set('endereco', address.trim());
      if (step === 'criar' && quote) body.set('creditos', String(quote.credits));
      const res = await fetch(`/api/client/cosmos/theme?step=${step}`, {
        method: 'POST',
        body,
        signal: ctl.signal,
      });
      const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!json?.ok) {
        if (json?.error === 'quote_changed') setQuote(null);
        // "não é um manual": a nota do modelo explica o que ele viu no PDF
        const notes = typeof json?.notes === 'string' && json.notes ? ` ${json.notes}` : '';
        return setError(message(json?.error) + notes);
      }
      if (step === 'estimar')
        return setQuote({
          credits: Number(json.credits),
          pages: Number(json.pages),
          ...(typeof json.host === 'string' ? { host: json.host } : {}),
        });
      onResult(json as unknown as BrandbookResult);
      close();
    } catch {
      if (!ctl.signal.aborted) setError(c.errors.generic);
    } finally {
      if (abort.current === ctl) abort.current = null;
      setBusy(null);
    }
  }

  /** Fecha e limpa: ao reabrir, nada do arquivo anterior fica valendo. */
  function close() {
    abort.current?.abort();
    setOpen(false);
    setFile(null);
    setAddress('');
    setQuote(null);
    setError(null);
  }

  function choose(f: File | null) {
    setQuote(null);
    setError(f && f.size > MAX_BYTES ? c.errors.too_large : null);
    setFile(f && f.size <= MAX_BYTES ? f : null);
  }

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? setOpen(true) : close())}>
      <DialogTrigger render={<Button variant="outline" size="sm" />}>
        <Sparkles />
        {c.open}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{c.title}</DialogTitle>
          <DialogDescription>{c.description}</DialogDescription>
        </DialogHeader>
        <ToggleGroup
          variant="outline"
          size="sm"
          spacing={0}
          value={[source]}
          disabled={busy !== null}
          onValueChange={(next) => {
            const v = next[0] as Source | undefined;
            if (v !== 'pdf' && v !== 'site') return;
            setSource(v);
            setQuote(null);
            setError(null);
          }}
        >
          <ToggleGroupItem value="pdf">{c.sourcePdf}</ToggleGroupItem>
          <ToggleGroupItem value="site">{c.sourceSite}</ToggleGroupItem>
        </ToggleGroup>
        {source === 'pdf' ? (
          <Field>
            <FieldLabel htmlFor="brandbook-file">{c.file}</FieldLabel>
            <Input
              id="brandbook-file"
              type="file"
              accept="application/pdf,.pdf"
              disabled={busy !== null}
              onChange={(e) => choose(e.target.files?.[0] ?? null)}
            />
            <FieldDescription>{c.privacy}</FieldDescription>
          </Field>
        ) : (
          <Field>
            <FieldLabel htmlFor="brandbook-site">{c.site}</FieldLabel>
            <Input
              id="brandbook-site"
              type="url"
              inputMode="url"
              autoComplete="url"
              placeholder={c.sitePlaceholder}
              value={address}
              disabled={busy !== null}
              onChange={(e) => {
                setAddress(e.target.value);
                setQuote(null);
                setError(null);
              }}
            />
            <FieldDescription>{c.sitePrivacy}</FieldDescription>
          </Field>
        )}
        {quote ? (
          <Alert>
            <AlertDescription>
              {quote.host
                ? fill(staff ? c.staffCostSite : c.costSite, { credits: quote.credits, host: quote.host })
                : fill(staff ? c.staffCost : c.cost, { credits: quote.credits, pages: quote.pages })}
            </AlertDescription>
          </Alert>
        ) : null}
        {busy === 'criar' ? (
          <Alert>
            <Spinner />
            <AlertDescription>{source === 'site' ? c.creatingSite : c.creating}</AlertDescription>
          </Alert>
        ) : null}
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <DialogFooter>
          {busy === 'criar' ? (
            <Button variant="outline" onClick={close}>
              {c.cancel}
            </Button>
          ) : null}
          {quote ? (
            <Button onClick={() => send('criar')} disabled={!ready || busy !== null}>
              {busy === 'criar' ? <Spinner /> : <Sparkles />}
              {c.confirm}
            </Button>
          ) : (
            <Button onClick={() => send('estimar')} disabled={!ready || busy !== null}>
              {busy === 'estimar' ? <Spinner /> : null}
              {busy === 'estimar' ? c.estimating : c.estimate}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
