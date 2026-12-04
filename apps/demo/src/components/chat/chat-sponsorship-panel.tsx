'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { toast } from 'sonner';

import { EmptyState } from '@/components/app-shell/empty-state';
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
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { ChatCompetitionOption, ChatSponsorOption, ChatSponsorshipRow } from '@/lib/chat/sponsorship';
import { deleteChatSponsorshipAction, saveChatSponsorshipAction } from '@/lib/chat/sponsorship-actions';
import {
  PINNED_TEXT_MAX,
  type ChatSponsorshipIssue,
  type ChatSponsorshipScope,
} from '@/lib/chat/sponsorship-utils';
import { endDayOf, endsAtOf, startDayOf, startsAtOf } from '@/lib/client/sponsor-dates';
import { useFormatters, useI18n } from '@/lib/i18n/client';
import { fill } from '@/lib/i18n/text';

/** Cor de partida do seletor quando o patrocínio ainda não tem cor (a mesma do exemplo do campo de texto). */
const COLOR_START = '#1a73e8';

/** A sala de um jogo, quando o painel está na página da sala: o patrocínio só pode ser desta sala. */
export interface ChatSponsorshipRoom {
  eventId: string;
  title: string;
}

/**
 * Patrocínio do Chat ao vivo (#985): a faixa do patrocinador no topo da sala, a mensagem fixada e a cor da marca. Na
 * lista das salas, vale para todas as salas ou para uma competição; na página da sala, só para aquele jogo. Vale o
 * mais específico (sala, competição, todas as salas).
 */
export function ChatSponsorshipPanel({
  items,
  sponsors,
  competitions,
  room,
  timeZone,
}: {
  items: ChatSponsorshipRow[];
  sponsors: ChatSponsorOption[];
  competitions: ChatCompetitionOption[];
  room: ChatSponsorshipRoom | null;
  timeZone: string;
}) {
  const { t } = useI18n();
  const T = t.chatPanel.sponsorship;
  const f = useFormatters(timeZone);
  const [editing, setEditing] = useState<ChatSponsorshipRow | 'new' | null>(null);
  const [removing, setRemoving] = useState<ChatSponsorshipRow | null>(null);
  const [pending, start] = useTransition();

  const placeOf = (s: ChatSponsorshipRow) => {
    if (s.scope === 'tenant') return T.scope.tenant;
    if (s.scope === 'competition') return s.competitionName ?? T.scope.competition;
    return s.eventHome && s.eventAway
      ? fill(t.chatPanel.rooms.versus, { home: s.eventHome, away: s.eventAway })
      : T.scope.room;
  };
  // o fim é exclusivo (00:00 do dia seguinte): mostra o último dia que conta
  const runOf = (s: ChatSponsorshipRow) =>
    s.startsAt || s.endsAt
      ? `${s.startsAt ? f.date(s.startsAt) : '…'} – ${s.endsAt ? f.date(new Date(Date.parse(s.endsAt) - 1).toISOString()) : '…'}`
      : T.always;

  const remove = (s: ChatSponsorshipRow) =>
    start(async () => {
      const r = await deleteChatSponsorshipAction({ id: s.id, version: s.version });
      if (!r.ok) return void toast.error(r.error ?? T.errors.generic);
      setEditing((e) => (e !== 'new' && e?.id === s.id ? null : e));
      toast.success(T.removed);
    });

  return (
    <Frame>
      <FramePanel>
        <FrameHeader>
          <FrameTitle>{T.title}</FrameTitle>
          <FrameDescription>{room ? T.descriptionRoom : T.description}</FrameDescription>
        </FrameHeader>
        {sponsors.length === 0 && items.length === 0 ? (
          <EmptyState title={T.noSponsors} description={T.noSponsorsHint}>
            <Button variant="outline" render={<Link href="/client/sponsors" />} nativeButton={false}>
              {T.goSponsors}
            </Button>
          </EmptyState>
        ) : (
          <>
            {items.length === 0 ? (
              <p className="text-muted-foreground text-sm">{room ? T.emptyRoom : T.empty}</p>
            ) : (
              <ul className="flex flex-col divide-y">
                {items.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="flex min-w-0 items-start gap-3">
                      {s.brandColor ? (
                        <span
                          aria-hidden
                          className="mt-1 size-3 shrink-0 rounded-full border"
                          style={{ background: s.brandColor }}
                        />
                      ) : null}
                      <div className="min-w-0">
                        <p className="font-medium">
                          {s.sponsorName}
                          {s.sponsorArchived ? (
                            <Badge variant="warning-light" radius="full" className="ms-2">
                              {T.archived}
                            </Badge>
                          ) : null}
                        </p>
                        <p className="text-muted-foreground text-xs">
                          {placeOf(s)} · {runOf(s)}
                        </p>
                        {s.pinnedText ? <p className="mt-1 text-sm break-words">{s.pinnedText}</p> : null}
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" variant="outline" disabled={pending} onClick={() => setEditing(s)}>
                        {T.edit}
                      </Button>
                      <Button size="sm" variant="ghost" disabled={pending} onClick={() => setRemoving(s)}>
                        {T.remove}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {editing ? (
              <SponsorshipForm
                key={editing === 'new' ? 'new' : editing.id}
                current={editing === 'new' ? null : editing}
                sponsors={sponsors}
                competitions={competitions}
                room={room}
                timeZone={timeZone}
                onDone={() => setEditing(null)}
              />
            ) : sponsors.length > 0 ? (
              <div className="mt-4 flex justify-end">
                <Button onClick={() => setEditing('new')}>{T.add}</Button>
              </div>
            ) : null}
          </>
        )}
      </FramePanel>
      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{T.remove}</AlertDialogTitle>
            <AlertDialogDescription>
              {removing
                ? fill(T.confirmRemove, { name: removing.sponsorName, place: placeOf(removing) })
                : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t.common.cancel}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (removing) remove(removing);
                setRemoving(null);
              }}
            >
              {T.remove}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Frame>
  );
}

function SponsorshipForm({
  current,
  sponsors,
  competitions,
  room,
  timeZone,
  onDone,
}: {
  current: ChatSponsorshipRow | null;
  sponsors: ChatSponsorOption[];
  competitions: ChatCompetitionOption[];
  room: ChatSponsorshipRoom | null;
  timeZone: string;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const T = t.chatPanel.sponsorship;
  // na página da sala o lugar é a sala; na lista, todas as salas ou uma competição (o jogo se escolhe na sala dele)
  const [scope, setScope] = useState<ChatSponsorshipScope>(current?.scope ?? (room ? 'room' : 'tenant'));
  const [sponsorId, setSponsorId] = useState(current?.sponsorId ?? '');
  const [competitionId, setCompetitionId] = useState(current?.competitionId ?? '');
  const [startsAt, setStartsAt] = useState(startDayOf(current?.startsAt ?? null, timeZone));
  const [endsAt, setEndsAt] = useState(endDayOf(current?.endsAt ?? null, timeZone));
  const [pinnedText, setPinnedText] = useState(current?.pinnedText ?? '');
  const [brandColor, setBrandColor] = useState(current?.brandColor ?? '');
  const [issues, setIssues] = useState<ChatSponsorshipIssue[]>([]);
  const [pending, start] = useTransition();
  // patrocinador arquivado depois de escolhido: aparece na lista para a tela não esconder o que está gravado
  const sponsorOptions =
    current && !sponsors.some((s) => s.id === current.sponsorId)
      ? [...sponsors, { id: current.sponsorId, name: current.sponsorName }]
      : sponsors;
  const has = (i: ChatSponsorshipIssue) => issues.includes(i);
  // na lista, o patrocínio de uma sala mostra o jogo dela
  const roomTitle =
    room?.title ??
    (current?.eventHome && current.eventAway
      ? fill(t.chatPanel.rooms.versus, { home: current.eventHome, away: current.eventAway })
      : null);
  const scopes: ChatSponsorshipScope[] = room
    ? ['room']
    : current?.scope === 'room'
      ? ['room']
      : ['tenant', 'competition'];

  const save = () =>
    start(async () => {
      const r = await saveChatSponsorshipAction({
        id: current?.id ?? null,
        version: current?.version ?? null,
        sponsorship: {
          sponsorId,
          scope,
          eventId: scope === 'room' ? (room?.eventId ?? current?.eventId ?? null) : null,
          competitionId: scope === 'competition' ? competitionId : null,
          startsAt: startsAtOf(startsAt, timeZone),
          endsAt: endsAtOf(endsAt, timeZone),
          pinnedText,
          brandColor,
        },
      });
      setIssues(r.issues ?? []);
      if (!r.ok) return void toast.error(r.error ?? T.errors.generic);
      toast.success(T.saved);
      onDone();
    });

  return (
    <div className="mt-4 flex flex-col gap-4 border-t pt-4">
      <FieldGroup className="grid gap-4 sm:grid-cols-2">
        <Field data-invalid={has('sponsor') || undefined}>
          <FieldLabel htmlFor="chat-sponsor">{T.sponsor}</FieldLabel>
          <Select value={sponsorId} onValueChange={(v) => setSponsorId(v ?? '')}>
            <SelectTrigger id="chat-sponsor" aria-invalid={has('sponsor') || undefined}>
              <SelectValue placeholder={T.sponsorPlaceholder}>
                {(v: string) => sponsorOptions.find((s) => s.id === v)?.name ?? T.sponsorPlaceholder}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {sponsorOptions.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {has('sponsor') ? <FieldError>{T.errors.sponsor}</FieldError> : null}
        </Field>
        <Field>
          <FieldLabel htmlFor="chat-sponsor-scope">{T.place}</FieldLabel>
          <Select
            value={scope}
            onValueChange={(v) => setScope((v as ChatSponsorshipScope) ?? scope)}
            disabled={scopes.length === 1}
          >
            <SelectTrigger id="chat-sponsor-scope">
              <SelectValue>
                {(v: ChatSponsorshipScope) => (v === 'room' && roomTitle ? roomTitle : T.scope[v])}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {scopes.map((s) => (
                <SelectItem key={s} value={s}>
                  {s === 'room' && roomTitle ? roomTitle : T.scope[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {scope === 'competition' ? (
          <Field data-invalid={has('target') || undefined}>
            <FieldLabel htmlFor="chat-sponsor-competition">{T.competition}</FieldLabel>
            <Select value={competitionId} onValueChange={(v) => setCompetitionId(v ?? '')}>
              <SelectTrigger id="chat-sponsor-competition" aria-invalid={has('target') || undefined}>
                <SelectValue placeholder={T.competitionPlaceholder}>
                  {(v: string) => competitions.find((c) => c.id === v)?.name ?? T.competitionPlaceholder}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {competitions.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {has('target') ? <FieldError>{T.errors.target}</FieldError> : null}
          </Field>
        ) : null}
        <Field data-invalid={has('color') || undefined}>
          <FieldLabel htmlFor="chat-sponsor-color">{T.color}</FieldLabel>
          <div className="flex items-center gap-2">
            <input
              type="color"
              aria-label={T.color}
              className="h-9 w-12 shrink-0 cursor-pointer rounded-md border bg-transparent"
              value={/^#[0-9a-f]{6}$/i.test(brandColor) ? brandColor : COLOR_START}
              // sem cor, o seletor abre numa cor de partida; escolher essa mesma cor não dispara o onChange do
              // navegador, então a partida já fica gravada no campo ao abrir (#1778). Apagar o texto tira a cor.
              onClick={() => setBrandColor((c) => (/^#[0-9a-f]{6}$/i.test(c) ? c : COLOR_START))}
              onChange={(e) => setBrandColor(e.target.value)}
            />
            <Input
              id="chat-sponsor-color"
              value={brandColor}
              placeholder="#1a73e8"
              maxLength={7}
              aria-invalid={has('color') || undefined}
              onChange={(e) => setBrandColor(e.target.value)}
            />
          </div>
          <FieldDescription>{T.colorHint}</FieldDescription>
          {has('color') ? <FieldError>{T.errors.color}</FieldError> : null}
        </Field>
        <Field data-invalid={has('dates') || undefined}>
          <FieldLabel htmlFor="chat-sponsor-starts">{T.startsAt}</FieldLabel>
          <Input
            id="chat-sponsor-starts"
            type="date"
            value={startsAt}
            onChange={(e) => setStartsAt(e.target.value)}
          />
        </Field>
        <Field data-invalid={has('dates') || undefined}>
          <FieldLabel htmlFor="chat-sponsor-ends">{T.endsAt}</FieldLabel>
          <Input
            id="chat-sponsor-ends"
            type="date"
            value={endsAt}
            onChange={(e) => setEndsAt(e.target.value)}
          />
          {has('dates') ? (
            <FieldError>{T.errors.dates}</FieldError>
          ) : (
            <FieldDescription>{T.datesHint}</FieldDescription>
          )}
        </Field>
      </FieldGroup>
      <Field data-invalid={has('text') || has('textHidden') || has('textRefused') || undefined}>
        <FieldLabel htmlFor="chat-sponsor-text">{T.pinnedText}</FieldLabel>
        <Input
          id="chat-sponsor-text"
          value={pinnedText}
          maxLength={PINNED_TEXT_MAX}
          placeholder={T.pinnedTextPlaceholder}
          aria-invalid={has('text') || has('textHidden') || has('textRefused') || undefined}
          onChange={(e) => setPinnedText(e.target.value)}
        />
        {has('textRefused') ? (
          <FieldError>{T.errors.refused}</FieldError>
        ) : has('textHidden') ? (
          <FieldError>{T.errors.textHidden}</FieldError>
        ) : has('text') ? (
          <FieldError>{T.errors.text}</FieldError>
        ) : (
          <FieldDescription>{fill(T.pinnedTextHint, { max: PINNED_TEXT_MAX })}</FieldDescription>
        )}
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone} disabled={pending}>
          {t.common.cancel}
        </Button>
        <Button onClick={save} disabled={pending || !sponsorId}>
          {T.save}
        </Button>
      </div>
    </div>
  );
}
