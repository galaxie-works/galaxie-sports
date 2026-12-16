'use client';

import { Pencil } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState, useTransition } from 'react';
import { toast } from 'sonner';

import {
  saveCatalogTextAction,
  saveStepThresholdAction,
  setCatalogActiveAction,
  type CurationActionResult,
} from '@/app/[locale]/(app)/settings/gamification/actions';
import { Badge } from '@/components/reui/badge';
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useFormatters, useI18n } from '@/lib/i18n/client';
import { fill } from '@/lib/i18n/text';

type Lang = 'pt' | 'es' | 'en';
const LANGS: Lang[] = ['pt', 'es', 'en'];
type I18n = Partial<Record<Lang, string>>;

export interface CurationStepView {
  step: number;
  threshold: number;
  bonusPoints: number;
  cardKey: string | null;
  granted: number;
  curatedAt: string | null;
}

export interface CurationItemView {
  id: string;
  sport: string | null;
  category: string;
  family: string;
  stepped: boolean;
  seasonal: boolean;
  active: boolean;
  inactiveReason: string | null;
  inactiveSource: 'engine' | 'data' | 'curation' | null;
  name: I18n;
  description: I18n;
  curatedAt: string | null;
  updatedAt: string;
  steps: CurationStepView[];
}

export interface CurationLogView {
  id: string;
  achievementId: string;
  step: number | null;
  actor: string;
  reason: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  createdAt: string;
}

const STATUSES = ['all', 'active', 'inactive', 'curated'] as const;
const COMMON = '__common';

/** Nome no idioma da tela (pt, es ou en), com o pt de reserva. */
function useText() {
  const { locale } = useI18n();
  const lang: Lang = locale === 'en' ? 'en' : locale.startsWith('es') ? 'es' : 'pt';
  return useCallback((v: I18n) => v[lang] ?? v.pt ?? v.es ?? v.en ?? '', [lang]);
}

/** Curada quando a Conquista ou algum Degrau dela passou pela curadoria. */
const isCurated = (a: CurationItemView) => a.curatedAt !== null || a.steps.some((s) => s.curatedAt !== null);

/**
 * Ajustes → Engajamento → Gamificação (#910): o Catálogo de Conquistas com filtros (esporte, situação e busca), em
 * ordem alfabética do idioma, a edição de uma Conquista (texto, ligada e limites) e o histórico da curadoria.
 */
export function CatalogCurationPanel({
  items,
  log,
  timeZone,
}: {
  items: CurationItemView[];
  log: CurationLogView[];
  timeZone: string;
}) {
  const { t, locale } = useI18n();
  const T = t.catalogCuration;
  const f = useFormatters(timeZone);
  const text = useText();
  const [query, setQuery] = useState('');
  const [sport, setSport] = useState('all');
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('all');
  const [editing, setEditing] = useState<string | null>(null);
  const sportLabel = (s: string | null) =>
    s === null ? T.list.common : ((t.nav.sports as Record<string, string>)[s] ?? s);
  const familyLabel = (fam: string) =>
    (t.gamification.catalog.families as Record<string, string>)[fam] ?? fam;

  const collator = useMemo(() => new Intl.Collator(locale, { sensitivity: 'base' }), [locale]);
  const sports = useMemo(() => {
    const keys = [...new Set(items.map((a) => a.sport ?? COMMON))];
    return keys
      .map((k) => ({ key: k, label: sportLabel(k === COMMON ? null : k) }))
      .sort((a, b) => collator.compare(a.label, b.label));
  }, [items, collator]);
  const visible = useMemo(() => {
    const q = query.trim().toLocaleLowerCase(locale);
    return items
      .filter((a) => sport === 'all' || (a.sport ?? COMMON) === sport)
      .filter((a) =>
        status === 'all'
          ? true
          : status === 'active'
            ? a.active
            : status === 'inactive'
              ? !a.active
              : isCurated(a),
      )
      .filter(
        (a) =>
          !q ||
          a.id.includes(q) ||
          LANGS.some((l) => (a.name[l] ?? '').toLocaleLowerCase(locale).includes(q)),
      )
      .sort((a, b) => collator.compare(text(a.name), text(b.name)));
  }, [items, sport, status, query, locale, collator, text]);
  const open = editing ? items.find((a) => a.id === editing) : undefined;
  const nameOf = (id: string) => {
    const a = items.find((x) => x.id === id);
    return a ? text(a.name) : id;
  };

  return (
    <div className="flex flex-col gap-4">
      <Frame>
        <FramePanel className="p-0">
          <FrameHeader className="flex flex-col gap-3 p-4">
            <div className="flex flex-col gap-1">
              <FrameTitle>{T.list.title}</FrameTitle>
              <FrameDescription>{T.list.description}</FrameDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                className="w-64"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={T.list.search}
                aria-label={T.list.search}
              />
              <Select value={sport} onValueChange={(v) => setSport(v ?? 'all')}>
                <SelectTrigger className="w-52" aria-label={T.list.sport}>
                  <SelectValue>
                    {sport === 'all' ? T.list.allSports : sportLabel(sport === COMMON ? null : sport)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{T.list.allSports}</SelectItem>
                  {sports.map((s) => (
                    <SelectItem key={s.key} value={s.key}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select
                value={status}
                onValueChange={(v) => setStatus((v as (typeof STATUSES)[number] | null) ?? 'all')}
              >
                <SelectTrigger className="w-40" aria-label={T.list.status}>
                  <SelectValue>{T.list.statuses[status]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {T.list.statuses[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <span className="text-muted-foreground text-xs">
                {fill(T.list.count, { n: f.number(visible.length), total: f.number(items.length) })}
              </span>
            </div>
          </FrameHeader>
          {visible.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{T.list.name}</TableHead>
                  <TableHead>{T.list.sport}</TableHead>
                  <TableHead>{T.list.family}</TableHead>
                  <TableHead>{T.list.steps}</TableHead>
                  <TableHead>{T.list.state}</TableHead>
                  <TableHead className="sr-only">{T.list.actions}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell>
                      <div className="flex flex-col">
                        <span className="font-medium">{text(a.name)}</span>
                        <span className="text-muted-foreground font-mono text-xs">{a.id}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-xs">{sportLabel(a.sport)}</TableCell>
                    <TableCell className="text-xs">{familyLabel(a.family)}</TableCell>
                    <TableCell className="text-xs tabular-nums">
                      {a.steps.map((s) => s.threshold).join(' · ')}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {a.active ? (
                          <Badge variant="success-light">{T.list.on}</Badge>
                        ) : (
                          <Badge variant="secondary" title={a.inactiveReason ?? undefined}>
                            {T.list.off}
                            {!a.active && a.inactiveSource ? ` · ${T.sources[a.inactiveSource]}` : ''}
                          </Badge>
                        )}
                        {isCurated(a) ? <Badge variant="info-light">{T.list.curated}</Badge> : null}
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setEditing(a.id)}
                        aria-label={fill(T.list.edit, { name: text(a.name) })}
                      >
                        <Pencil />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <p className="text-muted-foreground p-4 text-sm">{T.list.empty}</p>
          )}
        </FramePanel>
      </Frame>

      <Frame>
        <FramePanel className="p-0">
          <FrameHeader className="p-4">
            <FrameTitle>{T.log.title}</FrameTitle>
            <FrameDescription>{T.log.description}</FrameDescription>
          </FrameHeader>
          {log.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{T.log.when}</TableHead>
                  <TableHead>{T.list.name}</TableHead>
                  <TableHead>{T.log.what}</TableHead>
                  <TableHead>{T.log.who}</TableHead>
                  <TableHead>{T.log.reason}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {log.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="text-xs" title={f.dateTime(r.createdAt)}>
                      {f.relative(r.createdAt)}
                    </TableCell>
                    <TableCell className="text-xs">{nameOf(r.achievementId)}</TableCell>
                    <TableCell className="text-xs">
                      {r.step !== null
                        ? fill(T.log.step, {
                            step: r.step,
                            before: String(r.before.threshold ?? ''),
                            after: String(r.after.threshold ?? ''),
                          })
                        : 'active' in r.after
                          ? r.after.active
                            ? T.log.on
                            : T.log.off
                          : T.log.text}
                    </TableCell>
                    <TableCell className="text-muted-foreground font-mono text-xs">
                      {r.actor.replace(/^galaxie:/, '').slice(0, 8)}
                    </TableCell>
                    <TableCell className="max-w-xs truncate text-xs" title={r.reason}>
                      {r.reason}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <p className="text-muted-foreground p-4 text-sm">{T.log.empty}</p>
          )}
        </FramePanel>
      </Frame>

      <Dialog open={!!open} onOpenChange={(v) => (v ? null : setEditing(null))}>
        {open ? <CurationDialog key={open.id} item={open} /> : null}
      </Dialog>
    </div>
  );
}

function useSave() {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const save = (fn: () => Promise<CurationActionResult>, onOk?: () => void) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) {
        toast.error(r.error ?? t.catalogCuration.errors.generic);
        // versão velha (outra pessoa mudou): a lista recarrega e o diálogo pega a versão nova
        router.refresh();
        return;
      }
      toast.success(t.catalogCuration.edit.saved);
      onOk?.();
      router.refresh();
    });
  return { pending, save };
}

function ReasonField({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  const { t } = useI18n();
  const T = t.catalogCuration.edit;
  return (
    <Field>
      <FieldLabel htmlFor={id}>{T.reason}</FieldLabel>
      <Input id={id} value={value} maxLength={500} onChange={(e) => onChange(e.target.value)} />
      <FieldDescription>{T.reasonHint}</FieldDescription>
    </Field>
  );
}

function CurationDialog({ item }: { item: CurationItemView }) {
  const { t } = useI18n();
  const T = t.catalogCuration;
  const text = useText();
  const { pending, save } = useSave();
  // a versão anda a cada gravação: a próxima confere a nova (a lista recarrega por trás)
  const [version, setVersion] = useState(item.updatedAt);
  // a lista recarregada traz a versão do banco (também depois de um erro de versão velha)
  useEffect(() => setVersion(item.updatedAt), [item.updatedAt]);
  const [name, setName] = useState<Record<Lang, string>>({
    pt: item.name.pt ?? '',
    es: item.name.es ?? '',
    en: item.name.en ?? '',
  });
  const [description, setDescription] = useState<Record<Lang, string>>({
    pt: item.description.pt ?? '',
    es: item.description.es ?? '',
    en: item.description.en ?? '',
  });
  const [reason, setReason] = useState('');
  const [thresholds, setThresholds] = useState<Record<number, string>>(
    Object.fromEntries(item.steps.map((s) => [s.step, String(s.threshold)])),
  );
  const done = (r: CurationActionResult) => {
    if (r.ok && r.updatedAt) setVersion(r.updatedAt);
    return r;
  };
  const canTurnOn = !item.active && item.inactiveSource === 'curation';

  return (
    <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>{fill(T.edit.title, { name: text(item.name) })}</DialogTitle>
        <DialogDescription>
          <span className="font-mono">{item.id}</span> · {T.edit.readOnly}
        </DialogDescription>
      </DialogHeader>
      <Tabs defaultValue="text">
        <TabsList>
          <TabsTrigger value="text">{T.edit.tabText}</TabsTrigger>
          <TabsTrigger value="state">{T.edit.tabState}</TabsTrigger>
          <TabsTrigger value="steps">{T.edit.tabSteps}</TabsTrigger>
        </TabsList>

        <TabsContent value="text">
          <FieldGroup>
            {LANGS.map((l) => (
              <div key={l} className="grid gap-2 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor={`name-${l}`}>
                    {T.edit.name} · {T.edit.langs[l]}
                  </FieldLabel>
                  <Input
                    id={`name-${l}`}
                    value={name[l]}
                    maxLength={60}
                    onChange={(e) => setName({ ...name, [l]: e.target.value })}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`desc-${l}`}>
                    {T.edit.description} · {T.edit.langs[l]}
                  </FieldLabel>
                  <Textarea
                    id={`desc-${l}`}
                    rows={2}
                    value={description[l]}
                    maxLength={240}
                    onChange={(e) => setDescription({ ...description, [l]: e.target.value })}
                  />
                </Field>
              </div>
            ))}
            <div>
              <Button
                disabled={pending}
                onClick={() =>
                  save(
                    async () =>
                      done(
                        await saveCatalogTextAction({
                          achievementId: item.id,
                          expectedUpdatedAt: version,
                          name,
                          description,
                          reason,
                        }),
                      ),
                    () => setReason(''),
                  )
                }
              >
                {pending ? <Spinner /> : null}
                {T.edit.save}
              </Button>
            </div>
          </FieldGroup>
        </TabsContent>

        <TabsContent value="state">
          <FieldGroup>
            <p className="text-sm">
              {item.active ? T.edit.isOn : fill(T.edit.isOff, { reason: item.inactiveReason ?? '' })}
            </p>
            {!item.active && !canTurnOn && item.inactiveSource ? (
              <p className="text-muted-foreground text-sm">
                {fill(T.edit.lockedOn, { source: T.sources[item.inactiveSource] })}
              </p>
            ) : null}
            {item.active || canTurnOn ? (
              <>
                {item.active ? <p className="text-muted-foreground text-sm">{T.edit.offHint}</p> : null}
                <div>
                  <Button
                    variant={item.active ? 'destructive' : 'default'}
                    disabled={pending}
                    onClick={() =>
                      save(
                        async () =>
                          done(
                            await setCatalogActiveAction({
                              achievementId: item.id,
                              expectedUpdatedAt: version,
                              active: !item.active,
                              reason,
                            }),
                          ),
                        () => setReason(''),
                      )
                    }
                  >
                    {pending ? <Spinner /> : null}
                    {item.active ? T.edit.turnOff : T.edit.turnOn}
                  </Button>
                </div>
              </>
            ) : null}
          </FieldGroup>
        </TabsContent>

        <TabsContent value="steps">
          <FieldGroup>
            <p className="text-muted-foreground text-sm">{T.edit.stepsHint}</p>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{T.edit.step}</TableHead>
                  <TableHead>{T.edit.threshold}</TableHead>
                  <TableHead>{T.edit.bonus}</TableHead>
                  <TableHead>{T.edit.card}</TableHead>
                  <TableHead>{T.edit.holders}</TableHead>
                  <TableHead className="sr-only">{T.edit.save}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {item.steps.map((s) => {
                  const locked = s.granted > 0;
                  return (
                    <TableRow key={s.step}>
                      <TableCell className="text-xs">{s.step}</TableCell>
                      <TableCell>
                        <Input
                          type="number"
                          min={1}
                          className="w-24"
                          aria-label={fill(t.common.labelWithNumber, {
                            label: T.edit.threshold,
                            name: s.step,
                          })}
                          value={thresholds[s.step] ?? ''}
                          disabled={locked}
                          title={locked ? T.edit.lockedStep : undefined}
                          onChange={(e) => setThresholds({ ...thresholds, [s.step]: e.target.value })}
                        />
                      </TableCell>
                      <TableCell className="text-xs tabular-nums">{s.bonusPoints}</TableCell>
                      <TableCell className="text-muted-foreground font-mono text-xs">
                        {s.cardKey ?? '—'}
                      </TableCell>
                      <TableCell className="text-xs tabular-nums">{s.granted}</TableCell>
                      <TableCell className="text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={pending || locked || thresholds[s.step] === String(s.threshold)}
                          aria-label={fill(T.edit.saveStep, { step: s.step })}
                          onClick={() =>
                            save(
                              async () =>
                                done(
                                  await saveStepThresholdAction({
                                    achievementId: item.id,
                                    expectedUpdatedAt: version,
                                    step: s.step,
                                    threshold: Number(thresholds[s.step]),
                                    reason,
                                  }),
                                ),
                              () => setReason(''),
                            )
                          }
                        >
                          {T.edit.save}
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </FieldGroup>
        </TabsContent>
      </Tabs>
      <ReasonField id="curation-reason" value={reason} onChange={setReason} />
    </DialogContent>
  );
}
