/**
 * Tema do Builder a partir do brandbook (#1004). Duas etapas com o mesmo arquivo (o PDF não fica guardado entre
 * elas): `etapa=estimar` devolve o custo estimado; `etapa=criar`, depois que o cliente confirma, reserva, lê o PDF e
 * devolve as versões clara e escura do tema. Nada é salvo: o editor abre preenchido e quem salva é o cliente.
 *
 * Rota (e não ação do servidor) porque o PDF vai até 20 MB, acima do teto das ações.
 *
 * Pelo site (#1377): no lugar do arquivo vem `endereco`. A página e as folhas de estilo são buscadas pelo `net-guard`
 * (endereço interno ou privado recusado) nas duas etapas, e só o resumo de cores e fontes vai ao modelo.
 */
import {
  BRANDBOOK_MAX_BYTES,
  BRANDBOOK_MAX_PAGES,
  countedPdfPages,
  isEncryptedPdf,
  isPdf,
  quoteBrandbook,
  quoteBrandSite,
  readCosmosSettings,
  siteUrl,
  runBrandbook,
  type BrandbookErrorCode,
} from '@galaxie/cosmos';

import { builderDb } from '@/lib/builder/store';
import { can } from '@/lib/client/permissions';
import { isSameOrigin } from '@/lib/security/same-origin';
import { readClientContext } from '@/lib/client/session';
import { stateBlocksWrite } from '@/lib/client/staff';
import { getRequestLocale } from '@/lib/i18n/server';
import { isStaffRole } from '@/lib/auth/roles';
import { fetchBrandSite, type BrandSiteError } from '@/lib/cosmos/brand-site-fetch';

/** Maior que o tempo máximo da leitura no provedor (150 s, uma tentativa só) e menor que o prazo da reserva (300 s). */
export const maxDuration = 200;

/**
 * Leituras ao mesmo tempo neste processo: cada uma segura o PDF na memória umas três vezes (arquivo, base64 e corpo
 * do pedido ao provedor, ~70 MB no pior caso). Os limites por pessoa e por tenant ficam no banco (`runBrandbook`).
 */
const MAX_PROCESS_READINGS = 4;
let readings = 0;

/** Estimativas por pessoa por minuto (a estimativa não chama provedor, mas lê o PDF inteiro). */
const QUOTES_PER_MINUTE = 10;
const quotes = new Map<string, number[]>();
function quoteAllowed(userId: string, now = Date.now()): boolean {
  const recent = (quotes.get(userId) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= QUOTES_PER_MINUTE) return false;
  recent.push(now);
  quotes.set(userId, recent);
  if (quotes.size > 10_000) quotes.clear();
  return true;
}

type ErrorCode =
  | BrandbookErrorCode
  | 'unauthorized'
  | 'staff'
  | 'module'
  | 'role'
  | 'bad_request'
  | 'too_large'
  | 'not_pdf'
  | 'encrypted'
  | 'too_many_pages'
  | 'quote_changed'
  | 'bad_url'
  | 'account_state'
  | BrandSiteError;

const STATUS: Partial<Record<ErrorCode, number>> = {
  unauthorized: 401,
  account_state: 403,
  staff: 403,
  module: 403,
  role: 403,
  bad_request: 400,
  not_pdf: 415,
  encrypted: 422,
  too_many_pages: 413,
  too_large: 413,
  busy: 429,
  rate_limited: 429,
  tenant_limit: 429,
  quote_changed: 409,
  bad_url: 400,
  site_blocked: 422,
  site_unreachable: 422,
  site_not_html: 422,
  unavailable: 503,
  failed: 502,
  unreadable: 422,
};

const fail = (code: ErrorCode, extra: object = {}) =>
  Response.json({ ok: false, error: code, ...extra }, { status: STATUS[code] ?? 402 });

export async function POST(request: Request) {
  // CSRF: a leitura gasta créditos e o corpo é multipart (requisição simples), então só a própria demo (#2113)
  if (!isSameOrigin(request))
    return Response.json(
      { ok: false, error: 'cross_site_request' },
      { status: 403, headers: { 'cache-control': 'no-store' } },
    );
  const ctx = await readClientContext();
  if (!ctx?.tenant) return fail('unauthorized');
  // o estado da conta fecha a Cosmos antes de qualquer leitura paga, como nas ações do painel (#1835)
  if (stateBlocksWrite(ctx, 'builder.theme.cosmos')) return fail('account_state');
  // a equipe Galaxie lê em qualquer tenant, com ou sem o módulo, e a conta é da Galaxie (#1392): nada sai da
  // carteira do cliente, o custo fica em `cosmos.staff_usage`
  const staff = isStaffRole(ctx.role);
  if (!staff && !ctx.tenant.modules.includes('cosmos_ai')) return fail('module');
  // gasta créditos (Cosmos) e o resultado só serve para quem pode salvar temas (Ajustes)
  if (!can(ctx, 'cosmos.assistant.ask') || !can(ctx, 'builder.manage')) return fail('role');

  const step = new URL(request.url).searchParams.get('step');
  if (step !== 'estimar' && step !== 'criar') return fail('bad_request');
  // sem content-length (envio em partes), o teto do proxy (`proxyClientMaxBodySize`) e o tamanho do arquivo valem
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > BRANDBOOK_MAX_BYTES + 64 * 1024) return fail('too_large');
  if (step === 'estimar' && !quoteAllowed(ctx.userId)) return fail('rate_limited');
  const who = { tenantId: ctx.tenant.id, userId: ctx.userId, staff };
  if (step === 'estimar') return handle(request, who, step);
  // vaga do processo tomada antes de qualquer espera (leitura do corpo, banco): pedidos ao mesmo tempo não passam
  // juntos da conferência
  if (readings >= MAX_PROCESS_READINGS) return fail('busy');
  readings += 1;
  try {
    return await handle(request, who, step);
  } finally {
    readings -= 1;
  }
}

async function handle(
  request: Request,
  who: { tenantId: string; userId: string; staff: boolean },
  step: 'estimar' | 'criar',
) {
  const form = await request.formData().catch(() => null);
  const address = form?.get('endereco');
  if (typeof address === 'string' && address.trim()) return handleSite(request, form!, address, who, step);
  const file = form?.get('arquivo');
  if (!(file instanceof File)) return fail('bad_request');
  if (file.size > BRANDBOOK_MAX_BYTES) return fail('too_large');
  const pdf = new Uint8Array(await file.arrayBuffer());
  if (!isPdf(pdf)) return fail('not_pdf');
  if (isEncryptedPdf(pdf)) return fail('encrypted');
  // mais páginas do que o modelo lê: recusa antes de cotar (a Anthropic recusa, os outros cobrariam tudo)
  if ((countedPdfPages(pdf) ?? 0) > BRANDBOOK_MAX_PAGES) return fail('too_many_pages');

  const db = builderDb();
  const settings = await readCosmosSettings(db);
  const quote = await quoteBrandbook(db, { tenantId: who.tenantId, pdf, settings });
  if (!quote) return fail('unavailable');
  if (step === 'estimar') return Response.json({ ok: true, credits: quote.credits, pages: quote.pages });

  // o cliente confirmou um valor; se o preço mudou no meio (outro arquivo, outro modelo), pede de novo
  if (Number(form!.get('creditos')) !== quote.credits) return fail('quote_changed');
  const result = await runBrandbook(db, {
    tenantId: who.tenantId,
    userId: who.userId,
    ...(who.staff ? { staff: { route: '/api/client/cosmos/theme' } } : {}),
    pdf,
    fileName: file.name.slice(0, 120) || 'brandbook.pdf',
    locale: await getRequestLocale(),
    quote,
    settings,
    signal: request.signal,
  });
  if (!result.ok) return fail(result.error, result.notes ? { notes: result.notes } : {});
  return Response.json({
    ok: true,
    light: result.themes.light,
    dark: result.themes.dark,
    adjusted: result.themes.adjusted,
    notes: result.extract.notes,
    fonts: [result.extract.headingFont, result.extract.bodyFont].filter(Boolean),
    charged: result.charged,
  });
}

/** Tema pelo site da marca (#1377): mesma estimativa, reserva, limites e resposta do PDF. */
async function handleSite(
  request: Request,
  form: FormData,
  address: string,
  who: { tenantId: string; userId: string; staff: boolean },
  step: 'estimar' | 'criar',
) {
  const url = siteUrl(address);
  if (!url) return fail('bad_url');
  // a busca do site custa rede e CPU mesmo antes da conferência do preço: o `criar` também conta no limite
  if (step === 'criar' && !quoteAllowed(who.userId)) return fail('rate_limited');
  const site = await fetchBrandSite(url, { signal: request.signal });
  if (!site.ok) return fail(site.error);
  // sem nenhuma cor no HTML nem no CSS (site só em JavaScript): recusa antes de cobrar
  if (site.digest.colors === 0) return fail('unreadable');

  const db = builderDb();
  const settings = await readCosmosSettings(db);
  const quote = await quoteBrandSite(db, {
    tenantId: who.tenantId,
    digestChars: site.digest.text.length,
    settings,
  });
  if (!quote) return fail('unavailable');
  const host = new URL(site.url).host;
  if (step === 'estimar') return Response.json({ ok: true, credits: quote.credits, pages: 1, host });

  if (Number(form.get('creditos')) !== quote.credits) return fail('quote_changed');
  const result = await runBrandbook(db, {
    tenantId: who.tenantId,
    userId: who.userId,
    ...(who.staff ? { staff: { route: '/api/client/cosmos/theme' } } : {}),
    site: { url: site.url, digest: site.digest.text },
    locale: await getRequestLocale(),
    quote,
    settings,
    signal: request.signal,
  });
  if (!result.ok) return fail(result.error, result.notes ? { notes: result.notes } : {});
  return Response.json({
    ok: true,
    light: result.themes.light,
    dark: result.themes.dark,
    adjusted: result.themes.adjusted,
    notes: result.extract.notes,
    fonts: [result.extract.headingFont, result.extract.bodyFont].filter(Boolean),
    charged: result.charged,
  });
}
