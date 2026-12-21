import Link from 'next/link';
import { Suspense } from 'react';

import { requireAdmin } from '@/lib/auth/admin';
import { countContextReviews } from '@/lib/context-review/server';
import { getT } from '@/lib/i18n/server';
import { cn } from '@/lib/utils';

const TABS = [
  { id: 'catalog', href: '/settings/review' },
  { id: 'contexts', href: '/settings/review/contexts' },
] as const;

/** Quantos textos esperam decisão; chega por streaming e some quando não dá para ler. */
async function Waiting() {
  await requireAdmin();
  const n = await countContextReviews().catch(() => 0);
  if (!n) return null;
  return <span className="bg-warning/15 text-warning rounded-full px-1.5 text-xs tabular-nums">{n}</span>;
}

/** Abas de Ajustes → Revisão: o catálogo e os textos de contexto reprovados (#2641). */
export async function ReviewTabs({ active }: { active: (typeof TABS)[number]['id'] }) {
  const t = await getT();
  return (
    <nav aria-label={t.review.tabs.label} className="flex flex-wrap gap-1 border-b">
      {TABS.map((tab) => (
        <Link
          key={tab.id}
          href={tab.href}
          aria-current={active === tab.id ? 'page' : undefined}
          className={cn(
            'text-muted-foreground hover:text-foreground -mb-px flex items-center gap-1.5 border-b-2 border-transparent px-3 py-2 text-sm font-medium',
            active === tab.id && 'border-primary text-foreground',
          )}
        >
          {t.review.tabs[tab.id]}
          {tab.id === 'contexts' ? (
            <Suspense fallback={null}>
              <Waiting />
            </Suspense>
          ) : null}
        </Link>
      ))}
    </nav>
  );
}
