'use client';

/**
 * Página do responsável legal (#1108): lê o segredo do fragmento da URL (nunca vai ao servidor no pedido da página nem
 * no `Referer`), mostra o pedido e manda a decisão. Recurso a recurso; `read` vem marcado e é obrigatório para
 * autorizar. Onde a ficha do país pede estimativa de idade do responsável (Brasil), só deixa negar por ora.
 */
import { useEffect, useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import type { Dictionary } from '@/lib/i18n/dictionary';
import type { Locale } from '@/lib/i18n/config';
import { fill } from '@/lib/i18n/text';

type T = Dictionary['guardian'];
const FEATURES = ['read', 'predict', 'earnPoints', 'ranking'] as const;
type Feature = (typeof FEATURES)[number];

interface Request {
  client: string;
  method: 'self_declared' | 'estimated';
  text_version: string;
  expires_at: string;
}

type State =
  | { step: 'loading' }
  | { step: 'invalid' }
  | { step: 'form'; token: string; request: Request }
  | { step: 'done'; decision: 'granted' | 'denied' };

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

async function post(action: 'view' | 'decide', body: object): Promise<{ status: number; json: unknown }> {
  const res = await fetch(`/api/guardian/${action}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

export function GuardianConsent({ t, locale }: { t: T; locale: Locale }) {
  const [state, setState] = useState<State>({ step: 'loading' });
  const [features, setFeatures] = useState<Set<Feature>>(new Set(['read']));
  const [legalGuardian, setLegalGuardian] = useState(false);
  const [adult, setAdult] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();

  useEffect(() => {
    const token = window.location.hash.slice(1);
    // o segredo sai da barra de endereço (e do histórico) assim que lido
    window.history.replaceState(null, '', window.location.pathname);
    if (!TOKEN.test(token)) {
      setState({ step: 'invalid' });
      return;
    }
    post('view', { token })
      .then(({ status, json }) => {
        if (status === 200 && json && typeof json === 'object' && 'data' in json)
          setState({ step: 'form', token, request: (json as { data: Request }).data });
        else setState({ step: 'invalid' });
      })
      .catch(() => setState({ step: 'invalid' }));
  }, []);

  if (state.step === 'loading')
    return (
      <p className="text-muted-foreground py-16" role="status">
        {t.loading}
      </p>
    );
  if (state.step === 'invalid')
    return (
      <section className="max-w-2xl py-12 sm:py-16">
        <h1 className="text-3xl font-semibold tracking-tight">{t.invalid.title}</h1>
        <p className="text-muted-foreground mt-4 text-lg leading-relaxed">{t.invalid.body}</p>
      </section>
    );
  if (state.step === 'done') {
    const done = state.decision === 'granted' ? t.granted : t.denied;
    return (
      <section className="max-w-2xl py-12 sm:py-16" role="status">
        <h1 className="text-3xl font-semibold tracking-tight">{done.title}</h1>
        <p className="text-muted-foreground mt-4 text-lg leading-relaxed">{done.body}</p>
      </section>
    );
  }

  const { token, request } = state;
  const estimated = request.method === 'estimated';
  const client = { client: request.client };
  const expires = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeStyle: 'short' }).format(
    new Date(request.expires_at),
  );

  const decide = async (decision: 'grant' | 'deny') => {
    setError(null);
    if (decision === 'grant') {
      if (!legalGuardian || !adult) return setError(t.errors.declaration);
      if (!features.has('read')) return setError(t.errors.features);
    }
    setSending(true);
    try {
      const { status, json } = await post('decide', {
        token,
        decision,
        features: decision === 'grant' ? [...features] : [],
        declaration: { legalGuardian, adult },
        textVersion: request.text_version,
      });
      if (status === 200 && json && typeof json === 'object' && 'data' in json) {
        setState({
          step: 'done',
          decision: (json as { data: { decision: 'granted' | 'denied' } }).data.decision,
        });
        return;
      }
      if (status === 404) return setState({ step: 'invalid' });
      const detail = (json as { detail?: string } | null)?.detail ?? '';
      if (status === 429) setError(t.errors.rateLimited);
      else if (status === 409 && /texto|text/i.test(detail)) setError(t.errors.textChanged);
      else if (status === 409) setError(t.errors.verification);
      else setError(t.errors.generic);
    } catch {
      setError(t.errors.generic);
    } finally {
      setSending(false);
    }
  };

  const toggle = (f: Feature, on: boolean) =>
    setFeatures((prev) => {
      const next = new Set(prev);
      if (on) next.add(f);
      else next.delete(f);
      return next;
    });

  return (
    <article className="max-w-2xl py-12 sm:py-16">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{t.title}</h1>
      <p className="text-muted-foreground mt-4 text-lg leading-relaxed">{fill(t.intro, client)}</p>

      <section className="mt-10" aria-labelledby={`${id}-can`}>
        <h2 id={`${id}-can`} className="text-xl font-semibold">
          {t.canTitle}
        </h2>
        <p className="text-muted-foreground mt-1 text-sm">{t.canHint}</p>
        <ul className="mt-4 flex flex-col gap-4">
          {FEATURES.map((f) => (
            <li key={f} className="flex items-start gap-3">
              <Checkbox
                id={`${id}-${f}`}
                checked={features.has(f)}
                disabled={estimated}
                onCheckedChange={(on) => toggle(f, on === true)}
                aria-describedby={`${id}-${f}-hint`}
                className="mt-1"
              />
              <label htmlFor={`${id}-${f}`} className="flex flex-col">
                <span className="font-medium">{t.features[f].label}</span>
                <span id={`${id}-${f}-hint`} className="text-muted-foreground text-sm">
                  {t.features[f].hint}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-10">
        <h2 className="text-xl font-semibold">{t.cannotTitle}</h2>
        <p className="text-muted-foreground mt-2 leading-relaxed">{t.cannot}</p>
      </section>

      <section className="mt-10">
        <h2 className="text-xl font-semibold">{t.dataTitle}</h2>
        <p className="text-muted-foreground mt-2 leading-relaxed">{t.data}</p>
        <p className="text-muted-foreground mt-2 leading-relaxed">{t.retention}</p>
        <p className="text-muted-foreground mt-2 leading-relaxed">{fill(t.revoke, client)}</p>
      </section>

      <section className="mt-10" aria-labelledby={`${id}-decl`}>
        <h2 id={`${id}-decl`} className="text-xl font-semibold">
          {t.declarationTitle}
        </h2>
        {estimated ? (
          <p className="mt-3 rounded-md border p-4 leading-relaxed">{t.estimated}</p>
        ) : (
          <div className="mt-4 flex flex-col gap-3">
            <div className="flex items-start gap-3">
              <Checkbox
                id={`${id}-guardian`}
                checked={legalGuardian}
                onCheckedChange={(on) => setLegalGuardian(on === true)}
                className="mt-1"
              />
              <label htmlFor={`${id}-guardian`}>{t.legalGuardian}</label>
            </div>
            <div className="flex items-start gap-3">
              <Checkbox
                id={`${id}-adult`}
                checked={adult}
                onCheckedChange={(on) => setAdult(on === true)}
                className="mt-1"
              />
              <label htmlFor={`${id}-adult`}>{t.adult}</label>
            </div>
          </div>
        )}
      </section>

      {error ? (
        <p className="text-destructive mt-6" role="alert">
          {error}
        </p>
      ) : null}

      <div className="mt-8 flex flex-col gap-3 sm:flex-row">
        {estimated ? null : (
          <Button size="lg" disabled={sending} onClick={() => void decide('grant')}>
            {sending ? t.sending : t.grant}
          </Button>
        )}
        <Button size="lg" variant="outline" disabled={sending} onClick={() => void decide('deny')}>
          {sending ? t.sending : t.deny}
        </Button>
      </div>

      <p className="text-muted-foreground mt-8 text-sm">{fill(t.expires, { date: expires })}</p>
      <p className="text-muted-foreground mt-1 text-xs">
        {fill(t.version, { version: request.text_version })}
      </p>
    </article>
  );
}
