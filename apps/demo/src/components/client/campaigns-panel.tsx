'use client';

import {
  CAMPAIGN_TEMPLATES,
  campaignTemplate,
  countryTimeZone,
  templatePeriod,
  templateTitle,
} from '@galaxie/game-rules';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { toast } from 'sonner';

import {
  addPrizeCodesAction,
  cancelCampaignAction,
  classifyCampaignAction,
  createCampaignAction,
  exportAwardsAction,
  markPrizeDeliveredAction,
  publishCampaignAction,
  removePrizeAction,
  savePrizeAction,
  type CampaignActionResult,
} from '@/app/[locale]/(app)/client/gamification/campaigns/actions';
import { Badge } from '@/components/reui/badge';
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import type { CampaignRow, CampaignsOverview } from '@/lib/client/campaigns';
import { useFormatters, useI18n } from '@/lib/i18n/client';
import { numberFormat } from '@/lib/i18n/format';
import { fill } from '@/lib/i18n/text';

type Lang = 'pt' | 'es' | 'en';
const LANGS: readonly Lang[] = ['pt', 'es', 'en'];
/** Idioma dos textos da Campanha (gravados em pt, es e en). */
const UI_LANG: Record<string, Lang> = { 'pt-BR': 'pt', en: 'en', es: 'es' };
const BASES = ['ranking_month', 'ranking_year', 'achievements'] as const;
const KINDS = ['physical', 'coupon', 'ticket', 'experience', 'badge'] as const;
const STATUS_VARIANT = {
  draft: 'secondary',
  published: 'success-light',
  closed: 'info-light',
  cancelled: 'destructive-light',
} as const;

/** Seletor simples sobre o Select do design system (itens com rótulo). */
function Choice({
  id,
  value,
  items,
  onChange,
  disabled,
}: {
  id: string;
  value: string;
  items: { value: string; label: string }[];
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <Select items={items} value={value} disabled={disabled} onValueChange={(v) => onChange(String(v ?? ''))}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((x) => (
          <SelectItem key={x.value} value={x.value}>
            {x.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint ? <p className="text-muted-foreground text-xs">{hint}</p> : null}
    </div>
  );
}

/**
 * Cliente → Gamificação → Campanhas e Prêmios (#941, #945): a lista do programa, o rascunho passo a passo (tipo e
 * período, Prêmios, passo jurídico, regulamento do modelo e publicação), os códigos dos Prêmios e os ganhadores com a
 * exportação. O servidor confere tudo de novo ao gravar e gera o regulamento publicado.
 */
export function CampaignsPanel({ data }: { data: CampaignsOverview }) {
  const { t, locale, region } = useI18n();
  const T = t.campaigns;
  const selected = data.selected;
  // datas no fuso do país do programa (o mesmo do regulamento)
  const f = useFormatters(countryTimeZone(selected ?? ''));
  const router = useRouter();
  const [pending, start] = useTransition();
  const lang = UI_LANG[locale] ?? 'pt';
  const policy = data.policy;
  const pick = (v: Partial<Record<Lang, string>>) => v[lang] ?? v.pt ?? v.es ?? v.en ?? '';
  const money = (v: number, currency: string) => {
    try {
      return numberFormat({ locale, region }, { style: 'currency', currency }).format(v);
    } catch {
      return `${currency} ${v}`;
    }
  };
  const countryName = (code: string) => {
    try {
      return new Intl.DisplayNames([locale], { type: 'region' }).of(code) ?? code;
    } catch {
      return code;
    }
  };

  function run<R extends CampaignActionResult>(
    action: () => Promise<R>,
    ok: string | ((r: R) => string),
    after?: (r: R) => void,
  ) {
    start(async () => {
      const r = await action();
      if (!r.ok) {
        toast.error(r.error ?? T.errors.generic);
        return;
      }
      toast.success(typeof ok === 'string' ? ok : ok(r));
      after?.(r);
      router.refresh();
    });
  }

  const href = (campaign?: string) =>
    `?country=${selected ?? ''}${campaign ? `&campaign=${encodeURIComponent(campaign)}` : ''}`;
  const periodLabel = (c: CampaignRow) =>
    c.basis === 'achievements'
      ? // o fim é exclusivo (meia-noite do dia seguinte): mostra o último dia da Campanha
        `${c.startsAt ? f.date(c.startsAt) : ''} – ${c.endsAt ? f.date(new Date(new Date(c.endsAt).getTime() - 1).toISOString()) : ''}`
      : (c.period ?? '');
  const open = data.open ? (data.campaigns.find((c) => c.id === data.open!.id) ?? null) : null;

  if (!selected) return <p className="text-muted-foreground rounded-md border p-4 text-sm">{T.noProgram}</p>;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <p className="text-muted-foreground max-w-3xl text-sm">{T.intro}</p>
        {data.programs.filter((p) => p.active).length > 1 ? (
          <div className="w-56">
            <Choice
              id="campaign-program"
              value={selected}
              items={data.programs
                .filter((p) => p.active)
                .map((p) => ({ value: p.country, label: countryName(p.country) }))}
              onChange={(v) => router.push(`?country=${v}`)}
            />
          </div>
        ) : null}
      </div>
      {policy?.missing ? (
        <p className="border-warning/40 bg-warning/10 rounded-md border p-3 text-sm">{T.noPolicy}</p>
      ) : policy ? (
        <p className="text-muted-foreground text-xs">
          {policy.maxValue === null
            ? T.noCap
            : fill(T.cap, { value: money(policy.maxValue, policy.currency) })}
          {policy.showValueToFan ? null : ` ${T.valueHidden}`}
        </p>
      ) : null}

      <Frame>
        <FramePanel className="p-0">
          <FrameHeader className="p-4">
            <FrameTitle>{T.list.title}</FrameTitle>
          </FrameHeader>
          {data.campaigns.length === 0 ? (
            <p className="text-muted-foreground border-t p-4 text-sm">{T.list.empty}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{T.list.name}</TableHead>
                  <TableHead>{T.list.type}</TableHead>
                  <TableHead>{T.list.status}</TableHead>
                  <TableHead className="text-right">{T.list.prizes}</TableHead>
                  <TableHead className="text-right">{T.list.winners}</TableHead>
                  <TableHead className="w-24" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.campaigns.map((c) => {
                  const w = c.awards;
                  return (
                    <TableRow key={c.id} data-state={c.id === open?.id ? 'selected' : undefined}>
                      <TableCell className="font-medium">{pick(c.title)}</TableCell>
                      <TableCell className="text-sm">
                        {T.basis[c.basis]} · <span className="tabular-nums">{periodLabel(c)}</span>
                      </TableCell>
                      <TableCell>
                        <Badge variant={STATUS_VARIANT[c.status]}>{T.status[c.status]}</Badge>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{f.number(c.prizes.length)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {f.number(w.awarded + w.pendingClient + w.delivered)}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={c.id === open?.id}
                          onClick={() => router.push(href(c.id))}
                        >
                          {T.list.open}
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </FramePanel>
      </Frame>

      {open && data.open ? (
        <CampaignDetail
          key={open.id}
          campaign={open}
          detail={data.open}
          data={data}
          lang={lang}
          pending={pending}
          run={run}
          money={money}
          periodLabel={periodLabel(open)}
          onClose={() => router.push(href())}
        />
      ) : (
        <CreateCampaign data={data} pending={pending} run={run} onCreated={(id) => router.push(href(id))} />
      )}
    </div>
  );
}

type Run = <R extends CampaignActionResult>(
  action: () => Promise<R>,
  ok: string | ((r: R) => string),
  after?: (r: R) => void,
) => void;

function CreateCampaign({
  data,
  pending,
  run,
  onCreated,
}: {
  data: CampaignsOverview;
  pending: boolean;
  run: Run;
  onCreated: (id: string) => void;
}) {
  const { t, locale } = useI18n();
  const T = t.campaigns;
  const lang = UI_LANG[locale] ?? 'pt';
  const now = new Date();
  const [basis, setBasis] = useState<(typeof BASES)[number]>('ranking_month');
  const [month, setMonth] = useState(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);
  const [year, setYear] = useState(String(now.getFullYear()));
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [title, setTitle] = useState<Record<Lang, string>>({ pt: '', es: '', en: '' });
  const [sponsor, setSponsor] = useState('');
  const [league, setLeague] = useState('');
  const [template, setTemplate] = useState('');

  /** Modelo (#972): preenche tipo, período e nome; o cliente ainda pode mudar tudo antes de criar. */
  const applyTemplate = (id: string) => {
    setTemplate(id);
    const tpl = campaignTemplate(id);
    if (!tpl) return;
    // mês de hoje no fuso do país do programa
    const [y, m] = new Intl.DateTimeFormat('en-CA', {
      timeZone: countryTimeZone(data.selected ?? 'US'),
      year: 'numeric',
      month: '2-digit',
    })
      .format(now)
      .split('-')
      .map(Number) as [number, number];
    const period = templatePeriod(tpl, { year: y, month: m });
    setBasis(tpl.basis);
    if (tpl.basis === 'ranking_month') setMonth(period);
    else setYear(period);
    setTitle(templateTitle(tpl, period));
    // a liga do modelo, se estiver na lista (#1962); o modelo do ano fica com o Ranking do programa
    setLeague(
      tpl.league
        ? (data.leagues.find(
            (l) =>
              l.sport === tpl.sport && (l.slug === tpl.league!.toLowerCase() || l.names.en === tpl.league),
          )?.id ?? '')
        : '',
    );
  };

  return (
    <Frame>
      <FramePanel className="p-0">
        <FrameHeader className="flex flex-col gap-1 p-4">
          <FrameTitle>{T.create.title}</FrameTitle>
          <FrameDescription>{T.create.description}</FrameDescription>
        </FrameHeader>
        <form
          className="grid gap-4 border-t p-4 md:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                createCampaignAction({
                  country: data.selected!,
                  basis,
                  period: basis === 'ranking_month' ? month : basis === 'ranking_year' ? year : undefined,
                  // dia do calendário; o servidor põe no fuso do país do programa
                  startsAt: startsAt || undefined,
                  endsAt: endsAt || undefined,
                  title,
                  sponsorId: sponsor || undefined,
                  competitionId: basis !== 'achievements' && league ? league : undefined,
                }),
              T.create.created,
              (r) => (r as CampaignActionResult & { id?: string }).id && onCreated((r as { id: string }).id),
            );
          }}
        >
          <Field id="campaign-template" label={T.create.template} hint={T.create.templateHint}>
            <Choice
              id="campaign-template"
              value={template}
              items={[
                { value: '', label: T.create.noTemplate },
                ...CAMPAIGN_TEMPLATES.map((tpl) => ({
                  value: tpl.id,
                  label: tpl.league
                    ? fill(T.create.leagueTemplate, { league: tpl.league })
                    : T.create.yearTemplate,
                })),
              ]}
              onChange={applyTemplate}
            />
          </Field>
          <Field id="campaign-basis" label={T.create.basis}>
            <Choice
              id="campaign-basis"
              value={basis}
              items={BASES.map((b) => ({ value: b, label: T.basis[b] }))}
              onChange={(v) => setBasis(v as (typeof BASES)[number])}
            />
          </Field>
          {basis === 'ranking_month' ? (
            <Field id="campaign-month" label={T.create.month}>
              <Input
                id="campaign-month"
                type="month"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
              />
            </Field>
          ) : basis === 'ranking_year' ? (
            <Field id="campaign-year" label={T.create.year}>
              <Input
                id="campaign-year"
                inputMode="numeric"
                pattern="\d{4}"
                value={year}
                onChange={(e) => setYear(e.target.value)}
              />
            </Field>
          ) : (
            <div className="grid grid-cols-2 gap-4">
              <Field id="campaign-starts" label={T.create.startsAt}>
                <Input
                  id="campaign-starts"
                  type="date"
                  value={startsAt}
                  onChange={(e) => setStartsAt(e.target.value)}
                />
              </Field>
              <Field id="campaign-ends" label={T.create.endsAt}>
                <Input
                  id="campaign-ends"
                  type="date"
                  value={endsAt}
                  onChange={(e) => setEndsAt(e.target.value)}
                />
              </Field>
            </div>
          )}
          {LANGS.map((l) => (
            <Field
              key={l}
              id={`campaign-title-${l}`}
              label={fill(T.create.name, { lang: T.langs[l] })}
              hint={l === 'pt' ? T.create.nameHint : undefined}
            >
              <Input
                id={`campaign-title-${l}`}
                maxLength={120}
                value={title[l]}
                onChange={(e) => setTitle({ ...title, [l]: e.target.value })}
              />
            </Field>
          ))}
          <Field id="campaign-sponsor" label={T.create.sponsor}>
            <Choice
              id="campaign-sponsor"
              value={sponsor}
              items={[
                { value: '', label: T.create.noSponsor },
                ...data.sponsors.map((s) => ({ value: s.id, label: s.name })),
              ]}
              onChange={setSponsor}
            />
          </Field>
          {basis !== 'achievements' ? (
            <Field id="campaign-league" label={T.create.league} hint={T.create.leagueHint}>
              <Choice
                id="campaign-league"
                value={league}
                items={[
                  { value: '', label: T.create.noLeague },
                  ...data.leagues.map((l) => ({ value: l.id, label: l.names[lang] })),
                ]}
                onChange={setLeague}
              />
            </Field>
          ) : null}
          <div className="flex items-end justify-end md:col-span-2">
            <Button type="submit" disabled={pending || data.policy?.missing}>
              {T.create.submit}
            </Button>
          </div>
        </form>
      </FramePanel>
    </Frame>
  );
}

function CampaignDetail({
  campaign: c,
  detail,
  data,
  lang,
  pending,
  run,
  money,
  periodLabel,
  onClose,
}: {
  campaign: CampaignRow;
  detail: NonNullable<CampaignsOverview['open']>;
  data: CampaignsOverview;
  lang: Lang;
  pending: boolean;
  run: Run;
  money: (v: number, currency: string) => string;
  periodLabel: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const T = t.campaigns;
  const P = T.prizes;
  const f = useFormatters(countryTimeZone(c.programCountry));
  const pick = (v: Partial<Record<Lang, string>>) => v[lang] ?? v.pt ?? v.es ?? v.en ?? '';
  const draft = c.status === 'draft';
  const achievementName = (id: string | null) =>
    id ? pick(data.achievements.find((a) => a.id === id)?.name ?? {}) || id : '';
  const where = (p: CampaignRow['prizes'][number]) =>
    p.trigger === 'rank'
      ? p.rankFrom === p.rankTo
        ? fill(P.where.rankOne, { from: String(p.rankFrom) })
        : fill(P.where.rank, { from: String(p.rankFrom), to: String(p.rankTo) })
      : p.trigger === 'level'
        ? fill(P.where.level, { n: String(p.level) })
        : fill(P.where.step, { name: achievementName(p.achievementId), n: String(p.step) });
  const sponsor = data.sponsors.find((s) => s.id === c.sponsorId)?.name ?? null;
  const league = c.competitionId
    ? (data.leagues.find((l) => l.id === c.competitionId)?.names[lang] ?? null)
    : null;
  const prizeName = (id: string) => pick(c.prizes.find((p) => p.id === id)?.name ?? {}) || id.slice(0, 8);

  const [codes, setCodes] = useState<Record<string, string>>({});
  const [classification, setClassification] = useState(c.legalClassification ?? '');
  const [organizer, setOrganizer] = useState(c.organizerAccepted);
  // itens da lista de checagem do país que só o organizador confirma (#1730)
  const [confirmed, setConfirmed] = useState<string[]>([]);
  const K = T.checklist;
  const checks = detail.checklist.map((i) => ({
    ...i,
    state: i.confirm && i.state === 'pending' && confirmed.includes(i.key) ? ('done' as const) : i.state,
  }));
  const checklistPending = checks.some((i) => i.state === 'pending');
  const regions = (data.policy?.excludedRegions ?? []).join(', ');

  return (
    <div className="flex flex-col gap-4">
      <Frame>
        <FramePanel className="p-0">
          <FrameHeader className="flex flex-col gap-2 p-4 md:flex-row md:items-start md:justify-between">
            <div className="flex flex-col gap-1">
              <FrameTitle className="flex items-center gap-2">
                {pick(c.title)}
                <Badge variant={STATUS_VARIANT[c.status]}>{T.status[c.status]}</Badge>
              </FrameTitle>
              <FrameDescription>
                {T.basis[c.basis]} · {T.detail.period}: <span className="tabular-nums">{periodLabel}</span>
                {sponsor ? ` · ${T.detail.sponsor}: ${sponsor}` : ''}
                {league ? ` · ${T.detail.league}: ${league}` : ''}
              </FrameDescription>
            </div>
            <div className="flex gap-2">
              {c.status === 'draft' || c.status === 'published' ? (
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={pending}
                  onClick={() => {
                    if (!window.confirm(T.detail.cancelAsk)) return;
                    run(() => cancelCampaignAction({ campaignId: c.id }), T.detail.cancelled);
                  }}
                >
                  {T.detail.cancel}
                </Button>
              ) : null}
              <Button variant="outline" size="sm" onClick={onClose}>
                {T.detail.close}
              </Button>
            </div>
          </FrameHeader>
        </FramePanel>
      </Frame>

      <Frame>
        <FramePanel className="p-0">
          <FrameHeader className="flex flex-col gap-1 p-4">
            <FrameTitle>{P.title}</FrameTitle>
            <FrameDescription>{P.description}</FrameDescription>
          </FrameHeader>
          {c.prizes.length === 0 ? (
            <p className="text-muted-foreground border-t p-4 text-sm">{P.empty}</p>
          ) : (
            <ul className="flex flex-col divide-y border-t">
              {c.prizes.map((p) => {
                const pool = c.codes[p.id];
                const takesCodes = p.kind === 'coupon' || p.kind === 'ticket';
                return (
                  <li key={p.id} className="flex flex-col gap-2 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-col gap-0.5">
                        <span className="font-medium">{pick(p.name)}</span>
                        <span className="text-muted-foreground text-xs">
                          {P.kinds[p.kind]} · {where(p)}
                          {p.unitValue !== null ? ` · ${money(p.unitValue, c.currency)}` : ''}
                          {p.quantity !== null ? ` · ${P.quantity}: ${f.number(p.quantity)}` : ''}
                          {takesCodes
                            ? ` · ${P.codes}: ${fill(P.codesCount, {
                                free: f.number(pool?.free ?? 0),
                                used: f.number(pool?.used ?? 0),
                              })}`
                            : ''}
                        </span>
                      </div>
                      {draft ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={pending}
                          onClick={() =>
                            run(() => removePrizeAction({ campaignId: c.id, prizeId: p.id }), P.removed)
                          }
                        >
                          {P.remove}
                        </Button>
                      ) : null}
                    </div>
                    {takesCodes && (draft || c.status === 'published') ? (
                      <div className="flex flex-col gap-2 md:flex-row md:items-end">
                        <Textarea
                          aria-label={P.codesUpload}
                          placeholder={P.codesPlaceholder}
                          rows={3}
                          className="font-mono text-xs"
                          value={codes[p.id] ?? ''}
                          onChange={(e) => setCodes({ ...codes, [p.id]: e.target.value })}
                        />
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={pending || !(codes[p.id] ?? '').trim()}
                          onClick={() =>
                            run(
                              () => addPrizeCodesAction({ prizeId: p.id }, codes[p.id] ?? ''),
                              (r) => fill(P.codesAdded, { n: f.number(r.added ?? 0) }),
                              () => setCodes({ ...codes, [p.id]: '' }),
                            )
                          }
                        >
                          {P.codesUpload}
                        </Button>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
          {draft ? <PrizeForm campaign={c} data={data} lang={lang} pending={pending} run={run} /> : null}
        </FramePanel>
      </Frame>

      {draft ? (
        <Frame>
          <FramePanel className="p-0">
            <FrameHeader className="flex flex-col gap-1 p-4">
              <FrameTitle>{T.legal.title}</FrameTitle>
              <FrameDescription>{T.legal.description}</FrameDescription>
            </FrameHeader>
            <div className="flex flex-col gap-4 border-t p-4">
              <Field
                id="campaign-legal"
                label={T.legal.classification}
                hint={data.policy?.legalClassificationRequired ? T.legal.required : T.legal.optional}
              >
                <Input
                  id="campaign-legal"
                  maxLength={200}
                  value={classification}
                  onChange={(e) => setClassification(e.target.value)}
                />
              </Field>
              <label className="flex items-start gap-2 text-sm">
                <Checkbox checked={organizer} onCheckedChange={(v) => setOrganizer(v === true)} />
                <span>{fill(T.legal.organizer, { org: data.organizer })}</span>
              </label>
              <div className="flex justify-end">
                <Button
                  variant="outline"
                  // a declaração do organizador vale sozinha onde a ficha não exige classificação
                  disabled={
                    pending ||
                    (data.policy?.legalClassificationRequired === true && !classification.trim()) ||
                    (!classification.trim() && !organizer)
                  }
                  onClick={() =>
                    run(
                      () =>
                        classifyCampaignAction({
                          campaignId: c.id,
                          legalClassification: classification,
                          organizerAccepted: organizer,
                        }),
                      T.legal.saved,
                    )
                  }
                >
                  {T.legal.save}
                </Button>
              </div>
            </div>
          </FramePanel>
        </Frame>
      ) : null}

      {draft ? (
        <Frame>
          <FramePanel className="p-0">
            <FrameHeader className="flex flex-col gap-1 p-4">
              <FrameTitle>{K.title}</FrameTitle>
              <FrameDescription>{K.description}</FrameDescription>
            </FrameHeader>
            <ul className="flex flex-col divide-y border-t">
              {checks.map((i) => {
                const text = fill(K.items[i.key], { regions });
                return (
                  <li key={i.key} className="flex items-start justify-between gap-3 p-4 text-sm">
                    {i.confirm && i.state !== 'not_applicable' ? (
                      <label className="flex items-start gap-2">
                        <Checkbox
                          checked={confirmed.includes(i.key)}
                          onCheckedChange={(v) =>
                            setConfirmed((prev) =>
                              v === true ? [...prev, i.key] : prev.filter((k) => k !== i.key),
                            )
                          }
                        />
                        <span>{text}</span>
                      </label>
                    ) : (
                      <span className={i.state === 'not_applicable' ? 'text-muted-foreground' : undefined}>
                        {text}
                      </span>
                    )}
                    <Badge
                      className="shrink-0"
                      variant={
                        i.state === 'done'
                          ? 'success-light'
                          : i.state === 'pending'
                            ? 'warning-light'
                            : 'secondary'
                      }
                    >
                      {i.state === 'done' ? K.done : i.state === 'pending' ? K.pending : K.na}
                    </Badge>
                  </li>
                );
              })}
            </ul>
          </FramePanel>
        </Frame>
      ) : null}

      <Frame>
        <FramePanel className="p-0">
          <FrameHeader className="flex flex-col gap-1 p-4">
            <FrameTitle>{T.regulation.title}</FrameTitle>
            <FrameDescription>{T.regulation.description}</FrameDescription>
          </FrameHeader>
          <div className="border-t p-4">
            <Tabs defaultValue={lang}>
              <TabsList>
                {LANGS.map((l) => (
                  <TabsTrigger key={l} value={l}>
                    {T.langs[l]}
                  </TabsTrigger>
                ))}
              </TabsList>
              {LANGS.map((l) => (
                <TabsContent key={l} value={l}>
                  <pre className="bg-muted/40 mt-2 max-h-96 overflow-auto rounded-md p-3 text-xs whitespace-pre-wrap">
                    {detail.regulation[l]}
                  </pre>
                </TabsContent>
              ))}
            </Tabs>
            {draft ? (
              <div className="mt-4 flex justify-end">
                <Button
                  disabled={pending || c.prizes.length === 0 || data.policy?.missing || checklistPending}
                  onClick={() => {
                    if (!window.confirm(T.publish.ask)) return;
                    run(() => publishCampaignAction({ campaignId: c.id, confirmed }), T.publish.published);
                  }}
                >
                  {T.publish.button}
                </Button>
              </div>
            ) : null}
          </div>
        </FramePanel>
      </Frame>

      {c.status !== 'draft' ? (
        <Frame>
          <FramePanel className="p-0">
            <FrameHeader className="flex flex-col gap-2 p-4 md:flex-row md:items-start md:justify-between">
              <div className="flex flex-col gap-1">
                <FrameTitle>{T.winners.title}</FrameTitle>
                <FrameDescription>{T.winners.description}</FrameDescription>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={pending || detail.awards.length === 0}
                onClick={() =>
                  run(
                    () => exportAwardsAction({ campaignId: c.id }),
                    T.winners.export,
                    (r) => {
                      const csv = (r as { csv?: string }).csv ?? '';
                      const url = URL.createObjectURL(
                        new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' }),
                      );
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `campaign-${c.id}.csv`;
                      a.click();
                      URL.revokeObjectURL(url);
                    },
                  )
                }
              >
                {T.winners.export}
              </Button>
            </FrameHeader>
            {detail.awards.length === 0 ? (
              <p className="text-muted-foreground border-t p-4 text-sm">{T.winners.empty}</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{T.winners.account}</TableHead>
                    <TableHead>{T.winners.position}</TableHead>
                    <TableHead>{T.winners.prize}</TableHead>
                    <TableHead>{T.winners.status}</TableHead>
                    <TableHead className="w-36" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {detail.awards.map((w) => (
                    <TableRow key={w.awardId}>
                      <TableCell className="font-mono text-xs">{w.externalAccountId}</TableCell>
                      <TableCell className="tabular-nums">{w.position ?? ''}</TableCell>
                      <TableCell>{prizeName(w.prizeId)}</TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            w.status === 'delivered'
                              ? 'success-light'
                              : w.status === 'pending_client'
                                ? 'warning-light'
                                : 'secondary'
                          }
                        >
                          {T.winners.statuses[w.status as keyof typeof T.winners.statuses] ?? w.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        {w.status === 'awarded' || w.status === 'pending_client' ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={pending}
                            onClick={() => {
                              // pendente = idade do Titular desconhecida: Prêmio é só para maior de 18
                              if (w.status === 'pending_client' && !window.confirm(T.winners.confirmAdult))
                                return;
                              run(
                                () => markPrizeDeliveredAction({ awardId: w.awardId }),
                                T.winners.delivered,
                              );
                            }}
                          >
                            {T.winners.deliver}
                          </Button>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </FramePanel>
        </Frame>
      ) : null}
    </div>
  );
}

function PrizeForm({
  campaign: c,
  data,
  lang,
  pending,
  run,
}: {
  campaign: CampaignRow;
  data: CampaignsOverview;
  lang: Lang;
  pending: boolean;
  run: Run;
}) {
  const { t } = useI18n();
  const P = t.campaigns.prizes;
  const T = t.campaigns;
  const ranking = c.basis !== 'achievements';
  // sem Conquista ligada no Catálogo, o gatilho de Degrau não tem o que escolher
  const triggers = ranking
    ? (['rank'] as const)
    : data.achievements.length
      ? (['level', 'achievement_step'] as const)
      : (['level'] as const);
  const [kind, setKind] = useState<(typeof KINDS)[number]>('physical');
  const [name, setName] = useState<Record<Lang, string>>({ pt: '', es: '', en: '' });
  const [unitValue, setUnitValue] = useState('');
  const [trigger, setTrigger] = useState<string>(triggers[0]);
  const [rankFrom, setRankFrom] = useState('1');
  const [rankTo, setRankTo] = useState('1');
  const [level, setLevel] = useState('2');
  const [achievement, setAchievement] = useState(data.achievements[0]?.id ?? '');
  const [step, setStep] = useState('1');
  const [quantity, setQuantity] = useState('');
  const steps = data.achievements.find((a) => a.id === achievement)?.steps ?? 1;
  const pick = (v: Partial<Record<Lang, string>>) => v[lang] ?? v.pt ?? v.es ?? v.en ?? '';

  return (
    <form
      className="grid gap-4 border-t p-4 md:grid-cols-3"
      onSubmit={(e) => {
        e.preventDefault();
        run(
          () =>
            savePrizeAction({
              campaignId: c.id,
              prize: {
                kind,
                name,
                unitValue: kind === 'badge' ? null : unitValue || null,
                trigger,
                rankFrom: trigger === 'rank' ? rankFrom : null,
                rankTo: trigger === 'rank' ? rankTo : null,
                level: trigger === 'level' ? level : null,
                achievementId: trigger === 'achievement_step' ? achievement : null,
                step: trigger === 'achievement_step' ? step : null,
                quantity: trigger === 'rank' ? null : quantity || null,
              },
            }),
          P.added,
          () => {
            setName({ pt: '', es: '', en: '' });
            setUnitValue('');
          },
        );
      }}
    >
      <Field id="prize-kind" label={P.kind}>
        <Choice
          id="prize-kind"
          value={kind}
          items={KINDS.map((k) => ({ value: k, label: P.kinds[k] }))}
          onChange={(v) => setKind(v as (typeof KINDS)[number])}
        />
      </Field>
      {kind !== 'badge' ? (
        <Field id="prize-value" label={fill(P.unitValue, { currency: c.currency })}>
          <Input
            id="prize-value"
            inputMode="decimal"
            value={unitValue}
            onChange={(e) => setUnitValue(e.target.value.replace(',', '.'))}
          />
        </Field>
      ) : (
        <div />
      )}
      <Field id="prize-trigger" label={P.trigger}>
        <Choice
          id="prize-trigger"
          value={trigger}
          items={triggers.map((x) => ({ value: x, label: P.triggers[x] }))}
          onChange={setTrigger}
        />
      </Field>
      {LANGS.map((l) => (
        <Field key={l} id={`prize-name-${l}`} label={fill(P.name, { lang: T.langs[l] })}>
          <Input
            id={`prize-name-${l}`}
            maxLength={120}
            value={name[l]}
            onChange={(e) => setName({ ...name, [l]: e.target.value })}
          />
        </Field>
      ))}
      {trigger === 'rank' ? (
        <>
          <Field id="prize-rank-from" label={P.rankFrom}>
            <Input
              id="prize-rank-from"
              type="number"
              min={1}
              max={1000}
              value={rankFrom}
              onChange={(e) => setRankFrom(e.target.value)}
            />
          </Field>
          <Field id="prize-rank-to" label={P.rankTo}>
            <Input
              id="prize-rank-to"
              type="number"
              min={1}
              max={1000}
              value={rankTo}
              onChange={(e) => setRankTo(e.target.value)}
            />
          </Field>
        </>
      ) : trigger === 'level' ? (
        <Field id="prize-level" label={P.level}>
          <Input
            id="prize-level"
            type="number"
            min={2}
            max={100}
            value={level}
            onChange={(e) => setLevel(e.target.value)}
          />
        </Field>
      ) : (
        <>
          <Field id="prize-achievement" label={P.achievement}>
            <Choice
              id="prize-achievement"
              value={achievement}
              items={data.achievements.map((a) => ({ value: a.id, label: pick(a.name) || a.id }))}
              onChange={(v) => {
                setAchievement(v);
                setStep('1');
              }}
            />
          </Field>
          <Field id="prize-step" label={P.step}>
            <Choice
              id="prize-step"
              value={step}
              items={Array.from({ length: steps }, (_, i) => ({
                value: String(i + 1),
                label: String(i + 1),
              }))}
              onChange={setStep}
            />
          </Field>
        </>
      )}
      {trigger !== 'rank' ? (
        <Field id="prize-quantity" label={P.quantity} hint={P.quantityHint}>
          <Input
            id="prize-quantity"
            type="number"
            min={1}
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
        </Field>
      ) : null}
      <div className="flex items-end justify-end md:col-span-3">
        <Button type="submit" variant="outline" disabled={pending}>
          {P.add}
        </Button>
      </div>
    </form>
  );
}
