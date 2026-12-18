'use client';

import type { SearchResponse, SearchResult } from '@galaxie/contracts';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronsUpDown, X } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Crest } from '@/components/sport/crest';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Spinner } from '@/components/ui/spinner';
import type { WidgetEntityType } from '@/lib/builder/types';
import { useI18n } from '@/lib/i18n/client';
import { fill } from '@/lib/i18n/text';
import { apiLocale, type Locale } from '@/lib/i18n/config';
import { dateTimeFormat } from '@/lib/i18n/format';

export interface EntityValue {
  type: WidgetEntityType;
  id: string;
  label: string;
  image?: string | null;
}

const MIN_CHARS = 2;

/** Falha da busca com o status HTTP, para a tela dizer que falhou em vez de "nada encontrado". */
class SearchError extends Error {
  constructor(readonly status: number) {
    super(`search ${status}`);
  }
}

/** Dia do jogo no resultado: com "time x time" vêm vários jogos entre os mesmos times (passados e futuros). */
function eventDay(startsAt: string, locale: Locale): string {
  return dateTimeFormat(locale, { day: '2-digit', month: '2-digit', year: 'numeric' }).format(
    new Date(startsAt),
  );
}

/**
 * Escolha da entidade padrão do widget com a mesma busca da paleta (⌘K): `/v1/search` pelo proxy da demo,
 * só nos tipos que o widget aceita.
 */
export function EntityPicker({
  types,
  sport = null,
  value,
  onChange,
}: {
  types: readonly WidgetEntityType[];
  /** Só times, campeonatos e jogos deste esporte (null = todos). */
  sport?: string | null;
  value: EntityValue | null;
  onChange: (next: EntityValue | null) => void;
}) {
  const { locale, t } = useI18n();
  const e = t.client.editor;
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(term.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [term]);

  const search = useQuery({
    queryKey: ['builder-entidade', locale, types.join(','), sport, debounced],
    enabled: debounced.length >= MIN_CHARS,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const qs = new URLSearchParams({
        q: debounced,
        limit: '8',
        types: types.join(','),
        locale: apiLocale(locale),
        ...(sport ? { sport } : {}),
      });
      const res = await fetch(`/api/galaxie/v1/search?${qs}`, { signal });
      if (!res.ok) throw new SearchError(res.status);
      return (await res.json()) as SearchResponse;
    },
  });
  // cobertura de dados da marca (#1763): competição fora dela não aparece (a API recusaria ao publicar)
  const coverage = useQuery({
    queryKey: ['builder-cobertura'],
    enabled: types.includes('competition'),
    staleTime: 60_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const res = await fetch('/api/client/data-coverage', { signal });
      if (!res.ok) return null;
      return ((await res.json()) as { competitions: string[] | null }).competitions;
    },
  });
  const covered = coverage.data ? new Set(coverage.data) : null;
  const results = (search.data?.data ?? []).filter(
    (r): r is SearchResult & { type: WidgetEntityType } =>
      (types as readonly string[]).includes(r.type) &&
      !(r.type === 'competition' && covered && !covered.has(r.id)),
  );

  return (
    <div className="flex items-center gap-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button
              variant="outline"
              role="combobox"
              aria-expanded={open}
              aria-label={e.entitySearch}
              className="min-w-0 flex-1 justify-between gap-2"
            />
          }
        >
          {value ? (
            <span className="flex min-w-0 items-center gap-2">
              <Crest src={value.image ?? null} name={value.label} size="xs" />
              <span className="truncate">{value.label}</span>
              <span className="text-muted-foreground shrink-0 text-xs">
                {t.client.builder.entityTypes[value.type]}
              </span>
            </span>
          ) : (
            <span className="text-muted-foreground">{e.entityPlaceholder}</span>
          )}
          <ChevronsUpDown className="text-muted-foreground ml-auto" aria-hidden />
        </PopoverTrigger>
        <PopoverContent className="w-(--anchor-width) min-w-72 p-0" align="start">
          <Command shouldFilter={false}>
            <CommandInput placeholder={e.entitySearch} value={term} onValueChange={setTerm} />
            <CommandList>
              {search.isFetching ? (
                <div className="flex justify-center p-3">
                  <Spinner />
                </div>
              ) : null}
              <CommandEmpty>
                {debounced.length < MIN_CHARS
                  ? e.entityMin
                  : search.isError
                    ? fill(e.entityError, {
                        status: search.error instanceof SearchError ? search.error.status : '—',
                      })
                    : e.entityEmpty}
                {/* só jogos: o nome de um time não acha jogo fora da janela (#2363) */}
                {debounced.length >= MIN_CHARS &&
                !search.isFetching &&
                !search.isError &&
                types.includes('event') ? (
                  <span className="text-muted-foreground mt-1 block text-xs">{e.entityEventsHint}</span>
                ) : null}
              </CommandEmpty>
              {results.length ? (
                <CommandGroup>
                  {results.map((r) => (
                    <CommandItem
                      key={`${r.type}:${r.id}`}
                      value={`${r.type}:${r.id}`}
                      onSelect={() => {
                        onChange({ type: r.type, id: r.id, label: r.name, image: r.image });
                        setOpen(false);
                      }}
                    >
                      <Crest src={r.image} name={r.name} size="xs" />
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate">{r.name}</span>
                        <span className="text-muted-foreground truncate text-xs">
                          {t.client.builder.entityTypes[r.type]}
                          {r.detail ? ` · ${r.detail}` : ''}
                          {r.event ? ` · ${eventDay(r.event.starts_at, locale)}` : ''}
                        </span>
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              ) : null}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {value ? (
        <Button
          variant="ghost"
          size="icon"
          aria-label={e.entityClear}
          title={e.entityClear}
          onClick={() => onChange(null)}
        >
          <X />
        </Button>
      ) : null}
    </div>
  );
}
