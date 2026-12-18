'use client';

/**
 * Página do responsável legal (#1108): lê o segredo do fragmento da URL (nunca vai ao servidor no pedido da página nem
 * no `Referer`), mostra o pedido e manda a decisão. Recurso a recurso; `read` vem marcado e é obrigatório para
 * autorizar. Onde a ficha do país pede estimativa de idade do responsável (Brasil), ela vem antes: o segredo fica na
 * aba (`sessionStorage`) enquanto o responsável vai à tela do provedor, que nunca o recebe, e a página espera a decisão
 * chegar pelo webhook. Sem o módulo do cliente, só deixa negar. Depois de autorizar, o mesmo link mostra o que vale e
 * deixa revogar (#1112).
 */
import { useEffect, useId, useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import type { Dictionary } from '@/lib/i18n/dictionary';
import type { Locale } from '@/lib/i18n/config';
import guardianFrCA from '@/lib/i18n/messages/guardian-fr-ca';
import { guardianContentLang, guardianSpanishFor } from '@/lib/i18n/guardian-regional';
import { fill } from '@/lib/i18n/text';
import { formatLocale, hourOptions } from '@/lib/i18n/format';

type T = Dictionary['guardian'];
const FEATURES = ['read', 'predict', 'earnPoints', 'ranking'] as const;
type Feature = (typeof FEATURES)[number];

interface Request {
  client: string;
  /** Idioma do Perfil que pediu: em francês, a página troca para o fr-CA (#1113). */
  locale?: string;
  method: 'self_declared' | 'estimated';
  verification: 'not_needed' | 'required' | 'done' | 'unavailable';
  /** Caminhos da confirmação (#1842): `document` é o de quem recusa o rosto. Ausente na API antiga. */
  verification_methods?: ('face' | 'document')[];
  /** Política de privacidade do cliente (#1855); null ou ausente = o item de direitos não aparece. */
  privacy_url?: string | null;
  /** País do Perfil (ISO 3166-1 alfa-2): escolhe os termos do espanhol (#2096). */
  country?: string;
  text_version: string;
  expires_at: string;
  status?: 'pending' | 'granted';
  granted?: {
    at: string;
    features: Feature[];
    /** O que foi autorizado no texto aceito: o painel não passa disso. */
    authorized_features?: Feature[];
    daily_minutes: number | null;
    /** Resumo da atividade (#1111): só números. Ausente na API antiga. */
    summary?: {
      points: number;
      achievements: number;
      predictions_7d: number;
      reports_received_30d: number;
      reports_made_30d: number;
      active_sanctions: number;
      used_minutes_today?: number | null;
    };
  } | null;
  /** #1751: como terminou a última estimativa e quantas sobram (ausente em API antiga). */
  estimation?: {
    last: 'pending' | 'review' | 'approved' | 'declined' | 'abandoned' | 'expired' | null;
    attempts_left: number;
  } | null;
}

type State =
  | { step: 'loading' }
  | { step: 'invalid' }
  | { step: 'form'; token: string; request: Request; returning: boolean }
  | { step: 'done'; decision: 'granted' | 'denied' | 'revoked' | 'ended' };

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
/** O segredo na aba enquanto o responsável faz a estimativa no provedor (some ao decidir ou ao fechar a aba). */
const STORE = 'galaxie:guardian-link';
/** O pedido é em francês (`?lang=fr` do link), guardado na aba como o segredo. */
const FRENCH = 'galaxie:guardian-fr';
const store = {
  get: () => {
    try {
      return window.sessionStorage.getItem(STORE);
    } catch {
      return null;
    }
  },
  set: (token: string) => {
    try {
      window.sessionStorage.setItem(STORE, token);
    } catch {
      // sem armazenamento: a volta do provedor pede o link do e-mail de novo
    }
  },
  clear: () => {
    try {
      window.sessionStorage.removeItem(STORE);
    } catch {
      // nada guardado
    }
  },
};
/** Limites diários que o painel oferece (minutos); `none` = sem limite. */
const DAILY_OPTIONS = [30, 60, 120, 180, 240] as const;
/**
 * Espera a decisão da estimativa enquanto a última está sem decisão (`pending`, ao voltar do provedor) ou com o
 * documento em análise (`review`): leituras a cada 3 s por até 5 minutos. Depois disso a página avisa que a decisão
 * ainda vai chegar, em vez de dizer que deu errado (#1751).
 */
const POLL_MS = 3_000;
const POLL_TRIES = 100;
// sessão ainda `pending` ao voltar: o responsável pode ter fechado a tela do provedor sem terminar,
// então espera pouco (~1 min) e devolve o botão enquanto houver tentativa
const PENDING_POLL_TRIES = 20;

const viewData = (status: number, json: unknown): Request | null =>
  status === 200 && json && typeof json === 'object' && 'data' in json
    ? (json as { data: Request }).data
    : null;

async function post(
  action: 'view' | 'verify' | 'decide' | 'revoke' | 'settings',
  body: object,
): Promise<{ status: number; json: unknown }> {
  const res = await fetch(`/api/guardian/${action}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

export function GuardianConsent({ t: siteT, locale: siteLocale }: { t: T; locale: Locale }) {
  const [state, setState] = useState<State>({ step: 'loading' });
  // o pedido de um Perfil em francês abre a página em fr-CA, mesmo com a demo em outro idioma (#1113, decisão de 05/12)
  const [french, setFrench] = useState(false);
  // espanhol: o termo do país do pedido, como no e-mail (#2096)
  const country = state.step === 'form' ? state.request.country : undefined;
  const t = useMemo(
    () => (french ? guardianFrCA : guardianSpanishFor(siteT, siteLocale, country)),
    [french, siteT, siteLocale, country],
  );
  const locale: string = french ? 'fr-CA' : siteLocale;
  // formato de número e data: o fr-CA como está; o idioma do site pelo mercado (`es` → es-419, #2757)
  const intlLocale = french ? 'fr-CA' : formatLocale(siteLocale);
  useEffect(() => {
    // `?lang=fr` no link do e-mail: francês desde o carregamento, inclusive no link vencido; guardado na aba para a
    // volta da tela do provedor
    try {
      if (new URLSearchParams(window.location.search).get('lang') === 'fr')
        window.sessionStorage.setItem(FRENCH, '1');
      if (window.sessionStorage.getItem(FRENCH) === '1') setFrench(true);
    } catch {
      // sem sessionStorage: o idioma vem do pedido
    }
  }, []);
  // idioma do conteúdo: fr-CA no pedido em francês; no espanhol, o do país do pedido (es-MX...), não o es do site (#2439)
  const contentLang = guardianContentLang(french, siteLocale, country);
  useEffect(() => {
    if (!contentLang) return;
    // leitores de tela pronunciam o conteúdo no idioma do pedido; cabeçalho e rodapé seguem no idioma do site
    const main = document.getElementById('conteudo');
    if (!main) return;
    const before = main.getAttribute('lang');
    main.setAttribute('lang', contentLang);
    return () => {
      if (before === null) main.removeAttribute('lang');
      else main.setAttribute('lang', before);
    };
  }, [contentLang]);
  const [features, setFeatures] = useState<Set<Feature>>(new Set(['read']));
  const [legalGuardian, setLegalGuardian] = useState(false);
  const [adult, setAdult] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();

  const [biometric, setBiometric] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // painel (#1111): o ajuste em edição; null = o que vale hoje
  const [panel, setPanel] = useState<{ features: Set<Feature>; minutes: number | null } | null>(null);
  const [saved, setSaved] = useState(false);
  const [polls, setPolls] = useState(0);

  useEffect(() => {
    const fromLink = window.location.hash.slice(1);
    // o segredo sai da barra de endereço (e do histórico) assim que lido
    // só o `?lang=` fica (o idioma do pedido, que o proxy lê de novo num recarregamento, #1983); o que o provedor
    // pendura na volta sai junto com o segredo
    const lang = new URLSearchParams(window.location.search).get('lang');
    window.history.replaceState(
      null,
      '',
      window.location.pathname + (lang ? `?${new URLSearchParams({ lang })}` : ''),
    );
    // sem fragmento: a volta da tela do provedor, com o segredo guardado na aba
    const token = TOKEN.test(fromLink) ? fromLink : store.get();
    const returning = !TOKEN.test(fromLink) && token !== null;
    if (!token || !TOKEN.test(token)) {
      setState({ step: 'invalid' });
      return;
    }
    post('view', { token })
      .then(({ status, json }) => {
        const request = viewData(status, json);
        if (request) {
          if (request.locale?.toLowerCase().startsWith('fr')) setFrench(true);
          setState({ step: 'form', token, request, returning });
        } else {
          // só o link que a API diz não existir (ou não valer mais) sai da aba; erro passageiro (429, 503) guarda
          // para tentar de novo
          if (status === 404 || status === 409) store.clear();
          // 409: a autorização dada por este link acabou (#1983); a página diz isso, não "link inválido"
          setState(status === 409 ? { step: 'done', decision: 'ended' } : { step: 'invalid' });
        }
      })
      .catch(() => setState({ step: 'invalid' }));
  }, []);

  // de volta do provedor e a decisão ainda não chegou: relê o pedido por um tempo
  const last = state.step === 'form' ? (state.request.estimation?.last ?? null) : null;
  const deciding =
    state.step === 'form' &&
    state.request.verification === 'required' &&
    // sem `estimation` (API antiga): espera como antes, ao voltar do provedor
    (last === 'review' ||
      (state.returning && (last === 'pending' || state.request.estimation === undefined)));
  const left = state.step === 'form' ? state.request.estimation?.attempts_left : undefined;
  const waiting = deciding && polls < (last === 'review' ? POLL_TRIES : PENDING_POLL_TRIES);
  // depois da espera, só fica sem botão quando a decisão ainda vai chegar e não há como tentar de novo
  const stuck = last === 'review' || (last === 'pending' && left === 0);
  useEffect(() => {
    if (!waiting || state.step !== 'form') return;
    const { token } = state;
    const timer = window.setTimeout(() => {
      post('view', { token })
        .then(({ status, json }) => {
          const request = viewData(status, json);
          if (!request) {
            // erro passageiro (limite por IP do proxy, 503): conta como tentativa e relê depois
            if (status !== 404 && status !== 409) {
              setPolls((n) => n + 1);
              return;
            }
            store.clear();
            // 409: a autorização dada por este link acabou (#1983)
            setState(status === 409 ? { step: 'done', decision: 'ended' } : { step: 'invalid' });
            return;
          }
          setState((prev) => (prev.step === 'form' ? { ...prev, request } : prev));
          setPolls((n) => n + 1);
        })
        .catch(() => setPolls((n) => n + 1));
    }, POLL_MS);
    return () => window.clearTimeout(timer);
  }, [waiting, polls, state]);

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
    const done =
      state.decision === 'granted'
        ? t.granted
        : state.decision === 'revoked'
          ? t.revoked
          : state.decision === 'ended'
            ? t.ended
            : t.denied;
    return (
      <section className="max-w-2xl py-12 sm:py-16" role="status">
        <h1 className="text-3xl font-semibold tracking-tight">{done.title}</h1>
        <p className="text-muted-foreground mt-4 text-lg leading-relaxed">{done.body}</p>
      </section>
    );
  }

  const { token, request } = state;

  if (request.status === 'granted' && request.granted) {
    const granted = request.granted;
    const at = new Intl.DateTimeFormat(intlLocale, { dateStyle: 'long' }).format(new Date(granted.at));
    const current = panel ?? { features: new Set(granted.features), minutes: granted.daily_minutes };
    const dirty =
      panel !== null &&
      (panel.minutes !== granted.daily_minutes ||
        FEATURES.some((f) => panel.features.has(f) !== granted.features.includes(f)));
    const edit = (next: Partial<{ features: Set<Feature>; minutes: number | null }>) => {
      setSaved(false);
      setPanel({ ...current, ...next });
    };
    const save = async () => {
      setError(null);
      setSending(true);
      try {
        const { status, json } = await post('settings', {
          token,
          features: [...current.features],
          dailyMinutes: current.minutes,
        });
        const data = (json as { data?: { features: Feature[]; daily_minutes: number | null } } | null)?.data;
        if (status === 200 && data) {
          setState((prev) =>
            prev.step === 'form' && prev.request.granted
              ? {
                  ...prev,
                  request: {
                    ...prev.request,
                    granted: {
                      ...prev.request.granted,
                      features: data.features,
                      daily_minutes: data.daily_minutes,
                    },
                  },
                }
              : prev,
          );
          setPanel(null);
          setSaved(true);
          return;
        }
        if (status === 404) return setState({ step: 'invalid' });
        setError(status === 429 ? t.errors.rateLimited : t.errors.generic);
      } catch {
        setError(t.errors.generic);
      } finally {
        setSending(false);
      }
    };
    const revoke = async () => {
      setError(null);
      setSending(true);
      try {
        const { status } = await post('revoke', { token });
        if (status === 200) return setState({ step: 'done', decision: 'revoked' });
        if (status === 404) return setState({ step: 'invalid' });
        setError(status === 429 ? t.errors.rateLimited : t.errors.generic);
      } catch {
        setError(t.errors.generic);
      } finally {
        setSending(false);
      }
    };
    return (
      <article className="max-w-2xl py-12 sm:py-16">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{t.manage.title}</h1>
        <p className="text-muted-foreground mt-4 text-lg leading-relaxed">
          {fill(t.manage.intro, { client: request.client, date: at })}
        </p>
        {granted.summary ? (
          <section className="mt-6 rounded-md border p-4" aria-labelledby={`${id}-summary`}>
            <h2 id={`${id}-summary`} className="font-semibold">
              {t.manage.summaryTitle}
            </h2>
            <p className="text-muted-foreground mt-1 text-sm">{t.manage.summaryHint}</p>
            <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
              {(
                [
                  [t.manage.points, granted.summary.points],
                  [t.manage.achievements, granted.summary.achievements],
                  [t.manage.predictions, granted.summary.predictions_7d],
                  [t.manage.reportsReceived, granted.summary.reports_received_30d],
                  [t.manage.reportsMade, granted.summary.reports_made_30d],
                  [t.manage.sanctions, granted.summary.active_sanctions],
                  ...(granted.summary.used_minutes_today != null && granted.daily_minutes !== null
                    ? ([[t.manage.usedToday, granted.summary.used_minutes_today]] as const)
                    : []),
                ] as const
              ).map(([label, value]: readonly [string, number]) => (
                <div key={label} className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="font-semibold tabular-nums">
                    {new Intl.NumberFormat(intlLocale).format(value)}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ) : null}
        <p className="text-muted-foreground mt-4 text-sm">{t.manage.onlyAuthorized}</p>
        <ul className="mt-4 flex flex-col gap-4">
          {FEATURES.filter((f) => granted.authorized_features?.includes(f) ?? true).map((f) => (
            <li key={f} className="flex items-start gap-3">
              <Checkbox
                id={`${id}-panel-${f}`}
                checked={current.features.has(f)}
                // ler é a base da autorização: para tirar, revogue
                disabled={f === 'read' || sending}
                onCheckedChange={(on) => {
                  const next = new Set(current.features);
                  if (on === true) next.add(f);
                  else next.delete(f);
                  edit({ features: next });
                }}
                aria-describedby={`${id}-panel-${f}-hint`}
                className="mt-1"
              />
              <label htmlFor={`${id}-panel-${f}`} className="flex flex-col">
                <span className="font-medium">{t.features[f].label}</span>
                <span id={`${id}-panel-${f}-hint`} className="text-muted-foreground text-sm">
                  {t.features[f].hint}
                </span>
              </label>
            </li>
          ))}
        </ul>
        <div className="mt-8 flex flex-col gap-2">
          <label htmlFor={`${id}-daily`} className="font-medium">
            {t.manage.dailyLabel}
          </label>
          <select
            id={`${id}-daily`}
            className="border-input bg-background h-11 rounded-md border px-3 sm:max-w-xs"
            value={current.minutes === null ? 'none' : String(current.minutes)}
            disabled={sending}
            onChange={(e) => edit({ minutes: e.target.value === 'none' ? null : Number(e.target.value) })}
            aria-describedby={`${id}-daily-hint`}
          >
            {DAILY_OPTIONS.map((m) => (
              <option key={m} value={m}>
                {m < 60
                  ? fill(t.manage.minutes, { count: String(m) })
                  : fill(t.manage.hours, { count: String(m / 60) })}
              </option>
            ))}
            <option value="none">{t.manage.noLimit}</option>
          </select>
          <p id={`${id}-daily-hint`} className="text-muted-foreground text-sm">
            {t.manage.dailyHint}
          </p>
        </div>
        <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
          <Button size="lg" disabled={!dirty || sending} onClick={() => void save()}>
            {sending ? t.sending : t.manage.save}
          </Button>
          {saved ? (
            <p role="status" className="text-muted-foreground">
              {t.manage.saved}
            </p>
          ) : null}
        </div>
        <p className="text-muted-foreground mt-10 leading-relaxed">{t.manage.body}</p>
        {error ? (
          <p className="text-destructive mt-6" role="alert">
            {error}
          </p>
        ) : null}
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          {confirming ? (
            <>
              <Button size="lg" variant="destructive" disabled={sending} onClick={() => void revoke()}>
                {sending ? t.manage.sending : t.manage.confirm}
              </Button>
              <Button size="lg" variant="outline" disabled={sending} onClick={() => setConfirming(false)}>
                {t.manage.cancel}
              </Button>
            </>
          ) : (
            <Button size="lg" variant="outline" onClick={() => setConfirming(true)}>
              {t.manage.button}
            </Button>
          )}
        </div>
        <p className="text-muted-foreground mt-8 text-xs">
          {fill(t.version, { version: request.text_version })}
        </p>
      </article>
    );
  }
  // ainda sem poder autorizar: falta a estimativa, ou ela não existe para este pedido
  const estimated = request.verification === 'required' || request.verification === 'unavailable';
  const client = { client: request.client };
  const expires = new Intl.DateTimeFormat(intlLocale, {
    dateStyle: 'long',
    timeStyle: 'short',
    ...(french ? {} : { hourCycle: hourOptions(siteLocale).hourCycle }),
  }).format(new Date(request.expires_at));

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
        store.clear();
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

  const startVerification = async (method: 'face' | 'document' = 'face') => {
    setError(null);
    // o documento não usa biometria: não pede a concordância do rosto (#1842)
    if (method === 'face' && !biometric) return setError(t.verify.consentRequired);
    setSending(true);
    try {
      const { status, json } = await post(
        'verify',
        method === 'document'
          ? { token, method: 'document' }
          : { token, consent: { givenAt: new Date().toISOString(), textVersion: request.text_version } },
      );
      const url = (json as { data?: { url?: unknown } } | null)?.data?.url;
      if (status === 201 && typeof url === 'string' && url.startsWith('https://')) {
        store.set(token);
        window.location.assign(url);
        return;
      }
      if (status === 404) return setState({ step: 'invalid' });
      if (status === 409) {
        // 409 é "sem tentativa" ou "pedido já resolvido" (o webhook aprovou enquanto a página estava aberta):
        // relê o pedido e redesenha pelo que a API diz agora
        const again = await post('view', { token });
        const fresh = viewData(again.status, again.json);
        if (fresh) {
          setState({ step: 'form', token, request: fresh, returning: false });
          if (fresh.estimation?.attempts_left === 0 && fresh.verification !== 'done')
            setError(t.verify.noAttempts);
        } else setError(t.errors.generic);
      } else setError(status === 429 ? t.errors.rateLimited : t.errors.generic);
    } catch {
      setError(t.errors.generic);
    }
    setSending(false);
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
        {request.verification === 'done' ? (
          <p role="status" className="mt-3">
            {t.verify.done}
          </p>
        ) : null}
        {request.verification === 'unavailable' ? (
          <p className="mt-3 rounded-md border p-4 leading-relaxed">
            {request.estimation?.attempts_left === 0 ? t.verify.noAttempts : fill(t.estimated, client)}
          </p>
        ) : request.verification === 'required' ? (
          <div className="mt-3 flex flex-col gap-4 rounded-md border p-4" aria-labelledby={`${id}-verify`}>
            <h3 id={`${id}-verify`} className="font-semibold">
              {t.verify.title}
            </h3>
            <p className="leading-relaxed">{fill(t.verify.notice, client)}</p>
            {/* aviso v2 (#1855): o que é feito, o que fica, que o rosto não é obrigatório e onde ver os direitos */}
            <ul className="list-disc space-y-1 pl-5 leading-relaxed">
              <li>{t.verify.noticeFace}</li>
              <li>{t.verify.noticeKeep}</li>
              <li>
                {t.verify.noticeOptional}
                {request.verification_methods?.includes('document') ? ` ${t.verify.noticeDocument}` : ''}
              </li>
              {request.privacy_url?.startsWith('https://') ? (
                <li>
                  {t.verify.noticeRights}{' '}
                  <a
                    href={request.privacy_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline underline-offset-4"
                  >
                    {fill(t.verify.noticePrivacyLink, client)}
                  </a>
                </li>
              ) : null}
            </ul>
            {waiting ? (
              <p role="status" className="text-muted-foreground">
                {last === 'review' ? t.verify.review : t.verify.waiting}
              </p>
            ) : stuck ? (
              // a decisão ainda vai chegar: sem botão (não gasta tentativa) e sem dizer que deu errado
              <p role="status">{t.verify.slow}</p>
            ) : (
              <>
                {last === 'pending' ? (
                  <p role="status">{t.verify.slow}</p>
                ) : last === 'declined' ||
                  last === 'abandoned' ||
                  last === 'expired' ||
                  last === 'approved' ? (
                  <p role="status">
                    {t.verify.failed}{' '}
                    {fill(t.verify.left, { left: String(request.estimation?.attempts_left ?? 0) })}
                  </p>
                ) : state.returning && request.estimation === undefined ? (
                  <p role="status">{t.verify.failed}</p>
                ) : null}
                {/* consentimento destacado (LGPD art. 11, I): em bloco próprio, nunca marcado de início */}
                <div className="flex items-start gap-3 rounded-md border p-3">
                  <Checkbox
                    id={`${id}-biometric`}
                    checked={biometric}
                    onCheckedChange={(on) => setBiometric(on === true)}
                    className="mt-1"
                  />
                  <label htmlFor={`${id}-biometric`}>{fill(t.verify.consent, client)}</label>
                </div>
                <Button
                  size="lg"
                  className="self-start"
                  disabled={sending}
                  onClick={() => void startVerification()}
                >
                  {sending ? t.verify.opening : t.verify.button}
                </Button>
                {request.verification_methods?.includes('document') ? (
                  <div className="flex flex-col gap-2 border-t pt-4">
                    <p className="font-semibold">{t.verify.documentTitle}</p>
                    <p className="leading-relaxed">{t.verify.documentNotice}</p>
                    {/* o mesmo peso do caminho com o rosto: a escolha é livre (#1113) */}
                    <Button
                      size="lg"
                      className="self-start"
                      disabled={sending}
                      onClick={() => void startVerification('document')}
                    >
                      {t.verify.documentButton}
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </div>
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
