import type { ExploreCountry } from '@galaxie/contracts';
import Link from 'next/link';

import { AnimatedSportIcon } from '@/components/sport/animated-sport-icon';
import type { FamilyStats } from '@/lib/explore-index';
import type { Locale } from '@/lib/i18n/config';
import type { Dictionary } from '@/lib/i18n/dictionary';
import { plural } from '@/lib/i18n/text';
import { SPORTS, type CountryNav } from '@/lib/navigation';
import { cn } from '@/lib/utils';

import { LeagueLogo, LivePill, Stat, TILE, TILE_ICON } from './sport-card';
import { SportTexture, TEXTURE_TONE } from './sport-texture';

const CARD = cn(TILE, 'w-full p-4');

/**
 * Família de esporte no índice (`/sports`): o card inteiro leva à página da família. Os números são a soma
 * dos esportes dela no resumo; família com mais de um esporte (Basquete com a NBA) lista cada um.
 */
export function FamilyCard({ stats, t, locale }: { stats: FamilyStats; t: Dictionary; locale: Locale }) {
  const te = t.nav.explore;
  const slug = stats.family.sports[0];
  const Icon = SPORTS.find((s) => s.slug === slug)!.icon;
  return (
    <Link href={stats.href} className={cn(CARD, 'min-h-44 gap-4')}>
      <SportTexture sport={slug} className={cn(TEXTURE_TONE, 'w-[80%]')} />
      <div className="flex items-start justify-between gap-2">
        <AnimatedSportIcon slug={slug} className={cn(TILE_ICON, 'size-8')}>
          <Icon />
        </AnimatedSportIcon>
        <LivePill count={stats.live} t={te} />
      </div>
      <div className="mt-auto flex flex-col gap-3">
        <h2 className="text-base font-semibold tracking-tight">{t.nav.families[stats.family.id]}</h2>
        <div className="grid grid-cols-2 gap-2">
          <Stat
            value={stats.competitions}
            label={plural(locale, stats.competitions, te.units.competitions)}
            locale={locale}
          />
          <Stat
            value={stats.upcoming}
            label={plural(locale, stats.upcoming, te.units.games)}
            locale={locale}
          />
        </div>
        {stats.sports.length > 1 ? (
          <ul className="text-muted-foreground flex flex-col gap-0.5 border-t pt-2 text-xs">
            {stats.sports.map((s) => (
              <li key={s.slug} className="flex items-center justify-between gap-2">
                <span className="text-foreground/90 truncate">{t.nav.sports[s.slug]}</span>
                {/* sem os números do esporte, um traço em vez de "0 competições" (#2163) */}
                <span className="shrink-0 tabular-nums">
                  {s.data ? (
                    <>
                      {s.data.competitions} {plural(locale, s.data.competitions, te.units.competitions)} ·{' '}
                      {s.data.upcoming} {plural(locale, s.data.upcoming, te.units.games)}
                    </>
                  ) : (
                    '–'
                  )}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </Link>
  );
}

/** País no índice (`/countries`): bandeira, liga principal, competições e jogos da semana; o card leva ao país. */
export function CountryIndexCard({
  country,
  name,
  data,
  t,
  locale,
}: {
  country: CountryNav;
  name: string;
  data: ExploreCountry | undefined;
  t: Dictionary;
  locale: Locale;
}) {
  const te = t.nav.explore;
  const main = data?.main_competition ?? null;
  return (
    <Link href={country.href} className={cn(CARD, 'gap-3')}>
      <div className="flex items-center gap-3">
        {data?.flag ? (
          <img
            src={data.flag}
            alt=""
            draggable={false}
            className="h-7 w-10 shrink-0 rounded-[3px] object-cover shadow-sm ring-1 ring-border"
          />
        ) : (
          <span className="bg-muted h-7 w-10 shrink-0 rounded-[3px]" aria-hidden />
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <h3 className="truncate font-semibold">{name}</h3>
          {main ? (
            <span className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs">
              <LeagueLogo competition={main} size="xs" />
              <span className="truncate">{main.name}</span>
            </span>
          ) : null}
        </div>
        <LivePill count={data?.live ?? 0} t={te} />
      </div>
      {data ? (
        <div className="grid grid-cols-2 gap-2">
          <Stat
            value={data.competitions}
            label={plural(locale, data.competitions, te.units.competitions)}
            locale={locale}
          />
          <Stat value={data.upcoming} label={plural(locale, data.upcoming, te.units.games)} locale={locale} />
        </div>
      ) : null}
    </Link>
  );
}
