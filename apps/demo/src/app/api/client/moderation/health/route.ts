/**
 * Saúde da moderação em CSV (#958): o período e o módulo da tela, só do tenant da sessão e só dos lugares que o cargo
 * abre (o moderador de uma sala baixa só a sala dele). Os créditos da Cosmos saem só para quem tem `cosmos.view`.
 */
import { allowed, can, canSomewhere } from '@/lib/client/permissions';
import { readClientContext } from '@/lib/client/session';
import { getDictionary } from '@/lib/i18n/dictionary';
import { getRequestLocale } from '@/lib/i18n/server';
import { loadHealth } from '@/lib/moderation/health-data';
import { healthCsv, healthPlaceOf, pickHealthModule, pickPeriod } from '@/lib/moderation/health-utils';

export async function GET(request: Request) {
  const ctx = await readClientContext();
  const locale = await getRequestLocale();
  const t = getDictionary(locale);
  if (!ctx) return Response.json({ title: t.common.unauthorized }, { status: 401 });
  // o mesmo que a tela exige: entrar na moderação em algum lugar do escopo
  if (!ctx.tenant || !canSomewhere(ctx, 'moderation.queue.view'))
    return Response.json({ title: t.common.forbidden }, { status: 403 });

  const url = new URL(request.url);
  const period = pickPeriod(url.searchParams.get('period'));
  const health = await loadHealth(ctx.tenant.id, {
    period,
    module: pickHealthModule(url.searchParams.get('module')),
    locale,
  });
  const rows = health.rows.filter((r) => allowed(ctx, 'moderation.queue.view', healthPlaceOf(r)).ok);
  const T = t.moderation.health;
  const csv = healthCsv({
    header: T.columns,
    kinds: T.kinds,
    totalLabel: T.total,
    rows: rows.map((r) => ({ ...r, name: r.name ?? T.unnamed[r.kind] })),
    from: new Date(health.from),
    to: new Date(health.to),
    credits: can(ctx, 'cosmos.view'),
  });
  return new Response(csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="moderacao-saude-${period}-${health.to.slice(0, 10)}.csv"`,
      'cache-control': 'no-store',
    },
  });
}
