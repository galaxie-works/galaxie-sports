'use client';

import { Plus, X } from 'lucide-react';
import { useEffect, useState, useTransition } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/reui/badge';
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  closeRoomPollAction,
  launchRoomPollAction,
  roomPollsAction,
  type RoomPollsData,
} from '@/lib/chat/room-polls';
import {
  ROOM_POLL_DURATIONS,
  ROOM_POLL_MAX_OPTIONS,
  isRoomPollDuration,
  type RoomPollDuration,
} from '@/lib/chat/room-poll-utils';
import { useFormatters, useI18n } from '@/lib/i18n/client';
import { fill } from '@/lib/i18n/text';

const POLL_MS = 5_000;
const NONE = 'none';

/**
 * Enquetes da sala no painel (#984): lança (de um modelo do esporte ou do zero) e fecha a votação. O resultado
 * atualiza a cada 5 s; para os torcedores, a enquete chega ao vivo pelo stream da sala.
 */
export function RoomPollsPanel({
  fixtureId,
  initial,
  canLaunch,
  timeZone,
}: {
  fixtureId: string;
  initial: RoomPollsData;
  canLaunch: boolean;
  timeZone: string;
}) {
  const { t } = useI18n();
  const T = t.chatPolls;
  const f = useFormatters(timeZone);
  const [data, setData] = useState(initial);
  const [template, setTemplate] = useState<string>(NONE);
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState<string[]>(['', '']);
  const [duration, setDuration] = useState<RoomPollDuration>(10);
  const [pending, start] = useTransition();

  // uma consulta por vez e nada com a aba escondida, como as mensagens da sala
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (!document.hidden) {
        const next = await roomPollsAction(fixtureId).catch(() => null);
        if (alive && next) setData(next);
      }
      if (alive) timer = setTimeout(tick, POLL_MS);
    };
    timer = setTimeout(tick, POLL_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [fixtureId]);

  const refresh = async () => {
    const next = await roomPollsAction(fixtureId).catch(() => null);
    if (next) setData(next);
  };

  const pick = (id: string) => {
    setTemplate(id);
    const tpl = data.templates.find((x) => x.id === id);
    if (!tpl) return;
    setQuestion(tpl.question);
    setOptions(tpl.options.slice(0, ROOM_POLL_MAX_OPTIONS));
  };

  const launch = () =>
    start(async () => {
      const r = await launchRoomPollAction({ fixtureId, question, options, duration });
      if (!r.ok) return void toast.error(r.error ?? T.errors.generic);
      toast.success(T.launched);
      setTemplate(NONE);
      setQuestion('');
      setOptions(['', '']);
      await refresh();
    });

  const close = (pollId: string) =>
    start(async () => {
      const r = await closeRoomPollAction({ fixtureId, pollId });
      if (!r.ok) return void toast.error(r.error ?? T.errors.generic);
      toast.success(T.closedOk);
      await refresh();
    });

  const filled = question.trim() && options.filter((o) => o.trim()).length >= 2;

  return (
    <Frame>
      <FramePanel>
        <FrameHeader>
          <FrameTitle>{T.title}</FrameTitle>
          <FrameDescription>{T.description}</FrameDescription>
        </FrameHeader>
        <div className="flex flex-col gap-6">
          {canLaunch ? (
            <form
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                launch();
              }}
            >
              <div className="flex flex-wrap gap-3">
                <div className="flex flex-col gap-1.5">
                  <Label>{T.template}</Label>
                  <Select value={template} onValueChange={(v) => pick(v ?? NONE)}>
                    <SelectTrigger aria-label={T.template} className="w-56">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>{T.templateNone}</SelectItem>
                      {data.templates.map((x) => (
                        <SelectItem key={x.id} value={x.id}>
                          {T.templates[x.id]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label>{T.duration}</Label>
                  <Select
                    value={String(duration)}
                    onValueChange={(v) => {
                      const next = v === 'game' ? 'game' : Number(v);
                      if (isRoomPollDuration(next)) setDuration(next);
                    }}
                  >
                    <SelectTrigger aria-label={T.duration} className="w-44">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ROOM_POLL_DURATIONS.map((d) => (
                        <SelectItem key={d} value={String(d)}>
                          {T.durations[String(d) as keyof typeof T.durations]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`poll-q-${fixtureId}`}>{T.question}</Label>
                <Input
                  id={`poll-q-${fixtureId}`}
                  value={question}
                  maxLength={200}
                  onChange={(e) => setQuestion(e.target.value)}
                />
              </div>
              {options.map((o, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Input
                    aria-label={fill(T.option, { n: i + 1 })}
                    placeholder={fill(T.option, { n: i + 1 })}
                    value={o}
                    maxLength={80}
                    onChange={(e) => setOptions(options.map((x, j) => (j === i ? e.target.value : x)))}
                  />
                  {options.length > 2 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={T.removeOption}
                      onClick={() => setOptions(options.filter((_, j) => j !== i))}
                    >
                      <X />
                    </Button>
                  ) : null}
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                {options.length < ROOM_POLL_MAX_OPTIONS ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setOptions([...options, ''])}
                  >
                    <Plus /> {T.addOption}
                  </Button>
                ) : null}
                <Button type="submit" size="sm" disabled={pending || !filled}>
                  {T.launch}
                </Button>
              </div>
            </form>
          ) : null}

          {data.polls.length === 0 ? (
            <p className="text-sm text-muted-foreground">{T.empty}</p>
          ) : (
            <ul className="flex flex-col gap-4">
              {data.polls.map((p) => (
                <li key={p.id} className="flex flex-col gap-2 rounded-lg border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{p.question}</span>
                    <div className="flex items-center gap-2">
                      <Badge variant={p.open ? 'success-light' : 'secondary'} radius="full">
                        {p.open ? T.open : T.closed}
                      </Badge>
                      {p.open && p.closesAt ? (
                        <span className="text-xs text-muted-foreground">
                          {fill(T.closesAt, { time: f.time(p.closesAt) })}
                        </span>
                      ) : null}
                      {p.open && canLaunch ? (
                        <Button variant="outline" size="sm" disabled={pending} onClick={() => close(p.id)}>
                          {T.close}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                  {p.options.map((o) => {
                    const share = p.totalVotes ? Math.round((o.votes / p.totalVotes) * 100) : 0;
                    return (
                      <div key={o.id} className="flex flex-col gap-1 text-sm">
                        <div className="flex justify-between gap-2">
                          <span>{o.label}</span>
                          <span className="tabular-nums text-muted-foreground">
                            {share}% · {o.votes}
                          </span>
                        </div>
                        <Progress value={share} />
                      </div>
                    );
                  })}
                  <span className="text-xs text-muted-foreground">
                    {fill(T.votes, { count: p.totalVotes })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </FramePanel>
    </Frame>
  );
}
