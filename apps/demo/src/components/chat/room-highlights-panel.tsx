'use client';

import { useEffect, useState, useTransition } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/reui/badge';
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  postRoomHighlightAction,
  removeRoomHighlightAction,
  roomHighlightsAction,
  type RoomHighlightView,
} from '@/lib/chat/room-highlights';
import { useFormatters, useI18n } from '@/lib/i18n/client';
import { fill } from '@/lib/i18n/text';

const POLL_MS = 5_000;
const MAX = 280;

/**
 * Destaques do anfitrião no painel da sala (#968): quem conduz a sala publica e tira do ar; quem só modera vê a lista.
 * Para os torcedores, o destaque chega ao vivo pelo stream da sala.
 */
export function RoomHighlightsPanel({
  fixtureId,
  initial,
  canHost,
  timeZone,
}: {
  fixtureId: string;
  initial: RoomHighlightView[];
  canHost: boolean;
  timeZone: string;
}) {
  const { t } = useI18n();
  const T = t.chatPolls.highlights;
  const f = useFormatters(timeZone);
  const [items, setItems] = useState(initial);
  const [body, setBody] = useState('');
  const [pending, start] = useTransition();

  // uma consulta por vez e nada com a aba escondida, como as enquetes
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (!document.hidden) {
        const next = await roomHighlightsAction(fixtureId).catch(() => null);
        if (alive && next) setItems(next);
      }
      if (alive) timer = setTimeout(tick, POLL_MS);
    };
    timer = setTimeout(tick, POLL_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [fixtureId]);

  // falha de rede ou do servidor vira aviso, não a tela de erro
  const act = (fn: () => Promise<{ ok: boolean; error?: string }>, ok: string, after?: () => void) =>
    start(async () => {
      try {
        const r = await fn();
        if (r.ok) {
          toast.success(ok);
          after?.();
        } else toast.error(r.error ?? T.errors.generic);
      } catch {
        toast.error(T.errors.generic);
      }
      const next = await roomHighlightsAction(fixtureId).catch(() => null);
      if (next) setItems(next);
    });

  const text = body.trim();

  return (
    <Frame>
      <FramePanel>
        <FrameHeader>
          <FrameTitle>{T.title}</FrameTitle>
          <FrameDescription>{T.description}</FrameDescription>
        </FrameHeader>
        <div className="flex flex-col gap-6">
          {canHost ? (
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                act(
                  () => postRoomHighlightAction({ fixtureId, body }),
                  T.posted,
                  () => setBody(''),
                );
              }}
            >
              <Label htmlFor={`highlight-${fixtureId}`}>{T.body}</Label>
              <Textarea
                id={`highlight-${fixtureId}`}
                value={body}
                maxLength={MAX}
                rows={2}
                placeholder={T.placeholder}
                onChange={(e) => setBody(e.target.value)}
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs tabular-nums text-muted-foreground">
                  {fill(T.count, { count: body.length })}
                </span>
                <Button type="submit" size="sm" disabled={pending || !text}>
                  {T.post}
                </Button>
              </div>
            </form>
          ) : null}

          {items.length === 0 ? (
            <p className="text-sm text-muted-foreground">{T.empty}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {items.map((h) => (
                <li key={h.id} className="flex flex-col gap-2 rounded-lg border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge variant="primary-light" radius="full">
                        {h.hostLabel}
                      </Badge>
                      <span className="text-xs text-muted-foreground">
                        {h.minute !== null ? `${fill(T.minute, { minute: h.minute })} · ` : ''}
                        {f.time(h.createdAt)}
                      </span>
                    </div>
                    {canHost ? (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={pending}
                        onClick={() =>
                          act(() => removeRoomHighlightAction({ fixtureId, highlightId: h.id }), T.removed)
                        }
                      >
                        {T.remove}
                      </Button>
                    ) : null}
                  </div>
                  <p className="text-sm">{h.body}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </FramePanel>
    </Frame>
  );
}
