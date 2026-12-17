'use client';

import type { ScreenContext } from '@galaxie/widgets';
import { LayoutPanelTop, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { toast } from 'sonner';

import { archiveScreenAction, createScreenAction } from '@/app/[locale]/(app)/client/builder/screens/actions';
import { Badge } from '@/components/reui/badge';
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { NAME_MAX } from '@/lib/builder/config';
import { SCREEN_KINDS } from '@/lib/builder/screens';
import { useFormatters, useI18n } from '@/lib/i18n/client';
import { fill } from '@/lib/i18n/text';

export interface ScreenRow {
  id: string;
  name: string;
  /** Tipo da Screen: de jogo, de campeonato ou de time (#2545). */
  context: ScreenContext;
  updatedAt: string;
  publishedVersion: number | null;
  /** O rascunho mudou depois da última publicação. */
  changed: boolean;
}

function ArchiveScreenButton({ row }: { row: ScreenRow }) {
  const router = useRouter();
  const { t } = useI18n();
  const s = t.screens.list;
  const [pending, startTransition] = useTransition();
  return (
    <AlertDialog>
      <AlertDialogTrigger render={<Button variant="ghost" size="sm" disabled={pending} />}>
        {pending ? <Spinner /> : null}
        {s.archive}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{fill(s.archiveConfirm, { name: row.name })}</AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t.client.builder.cancel}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() =>
              startTransition(async () => {
                const res = await archiveScreenAction(row.id);
                if (!res.ok) return void toast.error(res.error ?? t.screens.errors.generic);
                toast.success(s.archived);
                router.refresh();
              })
            }
          >
            {s.archive}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Screens da marca: criar (nome e vai para o editor), abrir e arquivar. */
export function ScreensPanel({
  screens,
  timeZone,
  locale,
  market,
}: {
  screens: ScreenRow[];
  timeZone: string;
  /** Idioma e mercado com que a Screen nova começa (os padrões da marca). */
  locale: string;
  market: string;
}) {
  const router = useRouter();
  const { t } = useI18n();
  const s = t.screens;
  const f = useFormatters(timeZone);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<ScreenContext>('event');
  // começar de um modelo pronto é o padrão (#2537); "Tela vazia" continua a um clique
  const [start, setStart] = useState<'template' | 'blank'>('template');
  const startItems = (['template', 'blank'] as const).map((v) => ({ value: v, label: s.list.starts[v] }));
  const kindItems = SCREEN_KINDS.map((k) => ({ value: k, label: s.list.kinds[k] }));
  const [pending, startTransition] = useTransition();

  const create = () =>
    startTransition(async () => {
      const res = await createScreenAction({
        name,
        locale,
        market,
        context: kind,
        template: start === 'template',
      });
      if (!res.ok || !res.id) return void toast.error(res.error ?? s.errors.generic);
      router.push(`/client/builder/screens/${res.id}`);
    });

  return (
    <div className="flex flex-col gap-4">
      <Frame>
        <FramePanel className="flex flex-col gap-3">
          <FrameHeader className="p-0">
            <FrameTitle>
              <LayoutPanelTop className="text-muted-foreground size-4" aria-hidden />
              {s.title}
            </FrameTitle>
            <FrameDescription>{s.intro}</FrameDescription>
          </FrameHeader>
          <form
            className="flex flex-col gap-2 sm:flex-row"
            onSubmit={(e) => {
              e.preventDefault();
              create();
            }}
          >
            <Input
              value={name}
              maxLength={NAME_MAX}
              onChange={(e) => setName(e.target.value)}
              placeholder={s.list.namePlaceholder}
              aria-label={s.editor.name}
              className="sm:max-w-sm"
            />
            <Select items={kindItems} value={kind} onValueChange={(v) => setKind(v as ScreenContext)}>
              <SelectTrigger aria-label={s.list.kind} className="sm:w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {kindItems.map((k) => (
                  <SelectItem key={k.value} value={k.value}>
                    {k.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              items={startItems}
              value={start}
              onValueChange={(v) => setStart(v as 'template' | 'blank')}
            >
              <SelectTrigger aria-label={s.list.start} className="sm:w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {startItems.map((k) => (
                  <SelectItem key={k.value} value={k.value}>
                    {k.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button type="submit" disabled={pending || !name.trim()}>
              {pending ? <Spinner /> : <Plus aria-hidden />}
              {s.list.create}
            </Button>
          </form>
        </FramePanel>
      </Frame>

      <Frame>
        <FramePanel className="p-0">
          {screens.length === 0 ? (
            <div className="flex flex-col gap-1 p-6 text-center">
              <p className="text-sm font-medium">{s.list.empty}</p>
              <p className="text-muted-foreground text-sm">{s.list.emptyHint}</p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{s.editor.name}</TableHead>
                  <TableHead>{s.editor.publish.title}</TableHead>
                  <TableHead className="hidden sm:table-cell" />
                  <TableHead className="w-0" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {screens.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-medium">
                      <Link href={`/client/builder/screens/${row.id}`} className="hover:underline">
                        {row.name}
                      </Link>
                      <span className="text-muted-foreground ms-2 text-xs font-normal">
                        {s.list.kinds[row.context]}
                      </span>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1.5">
                        {row.publishedVersion ? (
                          <Badge variant="success-light">
                            {fill(s.list.published, { version: row.publishedVersion })}
                          </Badge>
                        ) : (
                          <Badge variant="secondary">{s.list.draftOnly}</Badge>
                        )}
                        {row.publishedVersion && row.changed ? (
                          <Badge variant="warning-light">{s.list.changed}</Badge>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell className="text-muted-foreground hidden text-xs sm:table-cell">
                      {fill(s.list.updated, { date: f.dateTime(row.updatedAt) })}
                    </TableCell>
                    <TableCell>
                      <ArchiveScreenButton row={row} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </FramePanel>
      </Frame>
    </div>
  );
}
