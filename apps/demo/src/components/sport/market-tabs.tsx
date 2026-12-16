'use client';

import Link from 'next/link';

import { CountryFlag } from '@/components/sport/country-flag';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

export interface MarketTab {
  /** Código do `?country=` (GB para a Inglaterra). */
  code: string;
  /** Código da navegação, que tem a bandeira (GB-ENG). */
  flag: string;
  name: string;
}

/** Link de um mercado: troca só o `?country=` e mantém os outros parâmetros da página (#2158). */
export function marketHref(eventId: string, code: string, query: Record<string, string> = {}): string {
  const qs = new URLSearchParams({ ...query, country: code });
  return `/events/${eventId}?${qs.toString()}`;
}

/** Países do Onde assistir: bandeira com o nome no tooltip; o país aberto fica destacado. */
export function MarketTabs({
  eventId,
  markets,
  active,
  query,
}: {
  eventId: string;
  markets: MarketTab[];
  active: string;
  /** Parâmetros atuais da página (texto), preservados na troca de mercado. */
  query?: Record<string, string>;
}) {
  return (
    <div className="flex flex-wrap gap-1">
      {markets.map((m) => {
        const selected = m.code === active;
        return (
          <Tooltip key={m.code}>
            <TooltipTrigger
              render={
                <Link
                  href={marketHref(eventId, m.code, query)}
                  scroll={false}
                  aria-label={m.name}
                  aria-current={selected ? 'page' : undefined}
                  className={cn(
                    'flex items-center justify-center rounded-md border p-1 transition-colors',
                    selected
                      ? 'border-primary bg-primary/10 ring-primary/40 ring-1'
                      : 'hover:bg-accent opacity-70 hover:opacity-100',
                  )}
                />
              }
            >
              <CountryFlag code={m.flag} size="md" />
            </TooltipTrigger>
            <TooltipContent side="top">{m.name}</TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}
