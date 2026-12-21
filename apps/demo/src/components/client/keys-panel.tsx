'use client';

import { KeyRound, Plus, ShieldAlert } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import { toast } from 'sonner';
import { SUPPORTED_LOCALES } from '@galaxie/contracts';

import {
  createKey,
  revokeKey,
  setDefaultLocale,
  setKeyLocale,
  setPrivacyUrl,
} from '@/app/[locale]/(app)/client/actions';
import { Alert, AlertDescription } from '@/components/reui/alert';
import { Badge } from '@/components/reui/badge';
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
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
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { PUBLISHABLE_KEY_ENV } from '@/lib/builder/config';
import { useFormatters, useI18n } from '@/lib/i18n/client';
import { fill } from '@/lib/i18n/text';

import { CodeSnippet } from './code-snippet';

export interface KeyRow {
  id: string;
  name: string;
  env: 'live' | 'test';
  prefix: string;
  allowedOrigins: string[];
  /** Chave de app (#703): ids dos pacotes; vazia = chave de site. */
  allowedApps?: string[];
  widgetId: string | null;
  /** Screen a que a chave está presa (#2539). */
  screenId?: string | null;
  /** Idioma padrão das respostas desta chave (#1445); null = o do tenant. */
  defaultLocale: string | null;
  createdAt: string;
  revokedAt: string | null;
}

const ANY = '__any__';
/** Valor do select para "sem idioma próprio" (herda: a chave herda o do tenant; o tenant, o da API). */
const INHERIT = '__inherit__';

/** Nome de cada locale da API no idioma da tela ("espanhol (Argentina)"), para os selects de idioma. */
function useLocaleLabels(): (locale: string) => string {
  const { locale } = useI18n();
  const names = useMemo(() => new Intl.DisplayNames([locale], { type: 'language' }), [locale]);
  return (l) => names.of(l) ?? l;
}

function LocaleSelect({
  id,
  value,
  inheritLabel,
  onChange,
  disabled,
}: {
  id: string;
  value: string | null;
  inheritLabel: string;
  onChange: (locale: string | null) => void;
  disabled?: boolean;
}) {
  const label = useLocaleLabels();
  const items = [
    { value: INHERIT, label: inheritLabel },
    ...SUPPORTED_LOCALES.map((l) => ({ value: l, label: label(l) })),
  ];
  return (
    <Select
      items={items}
      value={value ?? INHERIT}
      disabled={disabled}
      onValueChange={(v) => onChange(!v || v === INHERIT ? null : String(v))}
    >
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((i) => (
          <SelectItem key={i.value} value={i.value}>
            {i.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Idioma padrão das respostas de todas as chaves do tenant (#1445). */
export function TenantLanguagePanel({ value }: { value: string | null }) {
  const router = useRouter();
  const { t } = useI18n();
  const k = t.client.keys;
  const [current, setCurrent] = useState(value);
  const [pending, startTransition] = useTransition();
  function change(locale: string | null) {
    const previous = current;
    setCurrent(locale);
    startTransition(async () => {
      const res = await setDefaultLocale(locale);
      if (!res.ok) {
        setCurrent(previous);
        return void toast.error(res.error ?? t.client.errors.generic);
      }
      toast.success(k.tenantLanguageSaved);
      router.refresh();
    });
  }
  return (
    <Frame>
      <FramePanel>
        <FrameHeader className="p-0 pb-3">
          <FrameTitle>{k.tenantLanguageTitle}</FrameTitle>
          <FrameDescription>{k.tenantLanguageDescription}</FrameDescription>
        </FrameHeader>
        <div className="max-w-sm">
          <LocaleSelect
            id="tenant-language"
            value={current}
            inheritLabel={k.tenantLanguageApi}
            onChange={change}
            disabled={pending}
          />
        </div>
      </FramePanel>
    </Frame>
  );
}

/**
 * Política de privacidade do cliente (#1855): citada no aviso da verificação de idade e na página do responsável. Sem
 * ela, a verificação e o pedido de autorização do responsável ficam desligados na API (#1113).
 */
export function TenantPrivacyPanel({ value }: { value: string | null }) {
  const router = useRouter();
  const { t } = useI18n();
  const k = t.client.keys;
  const [url, setUrl] = useState(value ?? '');
  const [pending, startTransition] = useTransition();
  function save() {
    startTransition(async () => {
      const res = await setPrivacyUrl(url);
      if (!res.ok) return void toast.error(res.error ?? t.client.errors.generic);
      toast.success(k.privacySaved);
      router.refresh();
    });
  }
  return (
    <Frame>
      <FramePanel>
        <FrameHeader className="p-0 pb-3">
          <FrameTitle>{k.privacyTitle}</FrameTitle>
          <FrameDescription>{k.privacyDescription}</FrameDescription>
        </FrameHeader>
        <FieldGroup className="max-w-xl">
          {!value ? (
            <Alert variant="warning">
              <ShieldAlert />
              <AlertDescription>{k.privacyMissing}</AlertDescription>
            </Alert>
          ) : null}
          <Field>
            <FieldLabel htmlFor="tenant-privacy-url">{k.privacyLabel}</FieldLabel>
            <Input
              id="tenant-privacy-url"
              type="url"
              inputMode="url"
              placeholder={k.privacyPlaceholder}
              value={url}
              onChange={(e) => setUrl(e.currentTarget.value)}
              disabled={pending}
            />
          </Field>
          <div>
            <Button onClick={save} disabled={pending || url.trim() === (value ?? '')}>
              {pending ? <Spinner /> : null}
              {k.privacySave}
            </Button>
          </div>
        </FieldGroup>
      </FramePanel>
    </Frame>
  );
}

type Target = { id: string; name: string };

/** Valor do seletor para uma Screen (o do widget é o próprio id). */
const SCREEN_PREFIX = 'screen:';

function CreateKeyDialog({ widgets, screens }: { widgets: Target[]; screens: Target[] }) {
  const router = useRouter();
  const { t } = useI18n();
  const k = t.client.keys;
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [origins, setOrigins] = useState('');
  const [kind, setKind] = useState<'site' | 'app'>('site');
  const [apps, setApps] = useState('');
  const [widgetId, setWidgetId] = useState(ANY);
  const [env, setEnv] = useState<'live' | 'test'>('live');
  const [language, setLanguage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const items = [
    { value: ANY, label: k.widgetAny },
    ...widgets.map((w) => ({ value: w.id, label: w.name })),
    ...screens.map((s) => ({
      value: `${SCREEN_PREFIX}${s.id}`,
      label: fill(k.screenOption, { name: s.name }),
    })),
  ];
  const envItems = [
    { value: 'live', label: k.envLive },
    { value: 'test', label: k.envTest },
  ];
  const kindItems = [
    { value: 'site', label: k.kindSite },
    { value: 'app', label: k.kindApp },
  ];

  function reset() {
    setName('');
    setOrigins('');
    setKind('site');
    setApps('');
    setWidgetId(ANY);
    setEnv('live');
    setLanguage(null);
    setError(null);
    setKey(null);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await createKey({
        name,
        origins,
        kind,
        apps,
        env,
        widgetId: widgetId === ANY || widgetId.startsWith(SCREEN_PREFIX) ? null : widgetId,
        screenId: widgetId.startsWith(SCREEN_PREFIX) ? widgetId.slice(SCREEN_PREFIX.length) : null,
        defaultLocale: language,
      });
      if (!res.ok || !res.key) return void setError(res.error ?? t.client.errors.generic);
      setKey(res.key);
      router.refresh();
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) reset();
      }}
    >
      <DialogTrigger render={<Button />}>
        <Plus />
        {k.create}
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{key ? k.createdTitle : k.createTitle}</DialogTitle>
          <DialogDescription>{k.createDescription}</DialogDescription>
        </DialogHeader>
        {key ? (
          <div className="flex flex-col gap-3">
            <Alert variant="warning">
              <ShieldAlert />
              <AlertDescription>{k.onceWarning}</AlertDescription>
            </Alert>
            <CodeSnippet code={key} />
            <p className="text-muted-foreground text-sm">{fill(k.envHint, { env: PUBLISHABLE_KEY_ENV })}</p>
            <CodeSnippet code={`${PUBLISHABLE_KEY_ENV}=${key}`} />
            <DialogFooter>
              <Button
                onClick={() => {
                  setOpen(false);
                  reset();
                }}
              >
                {k.done}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-4">
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="key-name">{k.name}</FieldLabel>
                <Input
                  id="key-name"
                  required
                  autoFocus
                  maxLength={80}
                  placeholder={k.namePlaceholder}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="key-env">{k.env}</FieldLabel>
                <Select
                  items={envItems}
                  value={env}
                  onValueChange={(v) => setEnv(v === 'test' ? 'test' : 'live')}
                >
                  <SelectTrigger id="key-env" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {envItems.map((i) => (
                      <SelectItem key={i.value} value={i.value}>
                        {i.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription>{env === 'test' ? k.envTestHint : k.envLiveHint}</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="key-kind">{k.kind}</FieldLabel>
                <Select
                  items={kindItems}
                  value={kind}
                  onValueChange={(v) => setKind(v === 'app' ? 'app' : 'site')}
                >
                  <SelectTrigger id="key-kind" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {kindItems.map((i) => (
                      <SelectItem key={i.value} value={i.value}>
                        {i.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {kind === 'app' ? <FieldDescription>{k.kindAppHint}</FieldDescription> : null}
              </Field>
              {kind === 'app' ? (
                <Field>
                  <FieldLabel htmlFor="key-apps">{k.apps}</FieldLabel>
                  <Textarea
                    id="key-apps"
                    required
                    rows={3}
                    spellCheck={false}
                    className="font-mono text-xs"
                    placeholder={k.appsPlaceholder}
                    value={apps}
                    onChange={(e) => setApps(e.target.value)}
                  />
                  <FieldDescription>{k.appsHint}</FieldDescription>
                </Field>
              ) : (
                <Field>
                  <FieldLabel htmlFor="key-origins">{k.origins}</FieldLabel>
                  <Textarea
                    id="key-origins"
                    required
                    rows={4}
                    spellCheck={false}
                    className="font-mono text-xs"
                    placeholder={env === 'test' ? k.originsPlaceholderTest : k.originsPlaceholder}
                    value={origins}
                    onChange={(e) => setOrigins(e.target.value)}
                  />
                  <FieldDescription>{env === 'test' ? k.originsHintTest : k.originsHint}</FieldDescription>
                </Field>
              )}
              <Field>
                <FieldLabel htmlFor="key-widget">{k.widget}</FieldLabel>
                <Select items={items} value={widgetId} onValueChange={(v) => setWidgetId(String(v ?? ANY))}>
                  <SelectTrigger id="key-widget" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {items.map((i) => (
                      <SelectItem key={i.value} value={i.value}>
                        {i.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription>{k.widgetHint}</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="key-language">{k.language}</FieldLabel>
                <LocaleSelect
                  id="key-language"
                  value={language}
                  inheritLabel={k.languageInherit}
                  onChange={setLanguage}
                />
                <FieldDescription>{k.languageHint}</FieldDescription>
              </Field>
            </FieldGroup>
            {error ? (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
            <DialogFooter>
              <Button type="submit" disabled={pending}>
                {pending ? <Spinner /> : <KeyRound />}
                {k.submit}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Idioma de uma chave ativa, trocável na linha (#1445); revogada só mostra o valor. */
function KeyLanguageCell({ row }: { row: KeyRow }) {
  const router = useRouter();
  const { t } = useI18n();
  const k = t.client.keys;
  const [current, setCurrent] = useState(row.defaultLocale);
  const [pending, startTransition] = useTransition();
  function change(locale: string | null) {
    const previous = current;
    setCurrent(locale);
    startTransition(async () => {
      const res = await setKeyLocale({ id: row.id, locale });
      if (!res.ok) {
        setCurrent(previous);
        return void toast.error(res.error ?? t.client.errors.generic);
      }
      toast.success(k.keyLanguageSaved);
      router.refresh();
    });
  }
  return (
    <div className="w-48" aria-label={fill(k.keyLanguageLabel, { name: row.name })}>
      <LocaleSelect
        id={`key-language-${row.id}`}
        value={current}
        inheritLabel={k.languageInherit}
        onChange={change}
        disabled={pending}
      />
    </div>
  );
}

function RevokeButton({ row }: { row: KeyRow }) {
  const router = useRouter();
  const { t } = useI18n();
  const k = t.client.keys;
  const [pending, startTransition] = useTransition();
  return (
    <AlertDialog>
      <AlertDialogTrigger render={<Button variant="outline" size="sm" disabled={pending} />}>
        {pending ? <Spinner /> : null}
        {k.revoke}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{fill(k.revokeTitle, { name: row.name })}</AlertDialogTitle>
          <AlertDialogDescription>{k.revokeDescription}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{k.cancel}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() =>
              startTransition(async () => {
                const res = await revokeKey(row.id);
                if (!res.ok) return void toast.error(res.error ?? t.client.errors.generic);
                toast.success(k.revokedToast);
                router.refresh();
              })
            }
          >
            {k.revoke}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Chaves publicáveis do tenant: criar (a chave aparece uma vez), listar e revogar. */
export function KeysPanel({
  keys,
  widgets,
  screens = [],
  timeZone,
}: {
  keys: KeyRow[];
  widgets: Target[];
  /** Screens do tenant (#2539): a chave pode ficar presa a uma delas. */
  screens?: Target[];
  timeZone: string;
}) {
  const { t } = useI18n();
  const f = useFormatters(timeZone);
  const k = t.client.keys;
  const localeLabel = useLocaleLabels();
  const widgetName = (row: KeyRow) =>
    row.screenId
      ? fill(k.screenOption, {
          name: screens.find((s) => s.id === row.screenId)?.name ?? row.screenId.slice(0, 8),
        })
      : row.widgetId
        ? (widgets.find((w) => w.id === row.widgetId)?.name ?? row.widgetId.slice(0, 8))
        : k.anyWidget;
  return (
    <Frame>
      <FramePanel className="p-0">
        <FrameHeader className="flex flex-row items-start justify-between gap-4 p-4">
          <div className="flex flex-col gap-1">
            <FrameTitle>{k.title}</FrameTitle>
            <FrameDescription>{k.description}</FrameDescription>
          </div>
          <CreateKeyDialog widgets={widgets} screens={screens} />
        </FrameHeader>
        {keys.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">{k.columns.name}</TableHead>
                <TableHead>{k.columns.key}</TableHead>
                <TableHead>{k.columns.origins}</TableHead>
                <TableHead>{k.columns.widget}</TableHead>
                <TableHead>{k.languageColumn}</TableHead>
                <TableHead>{k.columns.created}</TableHead>
                <TableHead>{k.columns.status}</TableHead>
                <TableHead className="pr-4" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {keys.map((row) => (
                <TableRow key={row.id} className={row.revokedAt ? 'opacity-60' : undefined}>
                  <TableCell className="pl-4 font-medium">{row.name}</TableCell>
                  <TableCell>
                    <code className="bg-muted rounded px-1.5 py-0.5 font-mono text-xs">{row.prefix}…</code>
                  </TableCell>
                  <TableCell>
                    <div className="flex max-w-72 flex-wrap gap-1">
                      {[...row.allowedOrigins, ...(row.allowedApps ?? [])].map((o) => (
                        <Badge key={o} variant="outline" className="font-mono text-[11px]">
                          {o}
                        </Badge>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell className="text-sm">{widgetName(row)}</TableCell>
                  <TableCell className="text-sm">
                    {row.revokedAt ? (
                      row.defaultLocale ? (
                        localeLabel(row.defaultLocale)
                      ) : (
                        k.languageInherit
                      )
                    ) : (
                      <KeyLanguageCell key={`${row.id}:${row.defaultLocale ?? ''}`} row={row} />
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground text-sm">{f.date(row.createdAt)}</TableCell>
                  <TableCell>
                    {row.revokedAt ? (
                      <Badge variant="secondary" radius="full">
                        {k.revoked} · {f.date(row.revokedAt)}
                      </Badge>
                    ) : (
                      <Badge variant="success-light" radius="full">
                        {k.active}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="pr-4 text-right">
                    {row.revokedAt ? null : <RevokeButton row={row} />}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="text-muted-foreground px-4 pb-6 text-sm">{k.empty}</p>
        )}
      </FramePanel>
    </Frame>
  );
}
