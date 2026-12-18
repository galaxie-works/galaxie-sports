import { cn } from '@/lib/utils';

export interface DerbyBar {
  label: string;
  parts: { name: string; value: number; tone: 'home' | 'neutral' | 'away' }[];
}

const TONE = { home: 'bg-primary', neutral: 'bg-muted-foreground/40', away: 'bg-warning' } as const;

/** Barras do retrospecto (#69): cada lado na proporção do total, com o número escrito ao lado do nome. */
export function DerbyChart({ bars }: { bars: DerbyBar[] }) {
  return (
    <div className="flex flex-col gap-4">
      {bars.map((bar) => {
        const total = bar.parts.reduce((sum, p) => sum + p.value, 0);
        if (!total) return null;
        return (
          <div key={bar.label} className="flex flex-col gap-1.5 text-sm">
            <span className="text-muted-foreground text-xs">{bar.label}</span>
            <div className="flex h-3 gap-0.5 overflow-hidden rounded-full" aria-hidden>
              {bar.parts.map((p) =>
                p.value ? (
                  <div
                    key={p.name}
                    className={TONE[p.tone]}
                    style={{ width: `${(p.value / total) * 100}%` }}
                  />
                ) : null,
              )}
            </div>
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {bar.parts.map((p) => (
                <li key={p.name} className="flex items-center gap-1.5">
                  <span className={cn('size-2 rounded-full', TONE[p.tone])} aria-hidden />
                  {p.name} <span className="font-semibold tabular-nums">{p.value}</span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
