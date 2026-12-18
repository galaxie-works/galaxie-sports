/**
 * Leitura de um brandbook do começo ao fim (#1004), fora do Next para testar com banco: reserva, chamada ao provedor
 * com o PDF anexado, leitura da resposta e acerto. Regras de cobrança, as mesmas do assistente:
 *
 * - Sem reserva, nenhuma chamada ao provedor.
 * - Provedor falhou: a reserva volta inteira.
 * - Resposta que não vira tema (fora do formato, ou o PDF não era um manual de marca): fecha sem cobrar, mas o custo
 *   real vai para o extrato (o provedor cobrou e o teto do dia conta).
 * - Tema montado: acerta pelo custo real, nunca acima da reserva (o "cerca de N créditos" que o cliente viu).
 */
import { cosmosCall, reservationTtlSeconds } from './policy.js';
import { and, count, eq, gt, gte, sql } from 'drizzle-orm';
import type { Database } from '@galaxie/db/client';
import { ledger, reservation, staffUsage } from '@galaxie/db/schema';
import { estimateCostUsd } from '@galaxie/ai-ledger/pricing';
import { createCompletionClient, type CompletionClient } from '@galaxie/llm';
import {
  BRANDBOOK_FUNCTION,
  BRANDBOOK_PROVIDERS,
  brandbookPrompt,
  brandbookTokens,
  buildBrandbookThemes,
  estimatePdfPages,
  parseBrandbookResult,
  type BrandbookExtract,
  type BrandbookThemes,
} from './brandbook.js';
import { brandSitePrompt, brandSiteTokens } from './brand-site.js';
import { creditsFor } from './credits.js';
import { isCosmosError } from './errors.js';
import { cosmosApiKey, type CosmosProvider } from './models.js';
import { cosmosLimits, type CosmosSettings } from './settings.js';
import {
  activeFunction,
  getWallet,
  release,
  reserve,
  safetyCeilingReached,
  settle,
  utcDayStart,
} from './wallet.js';

/** Prazo da reserva: maior que o tempo máximo da chamada, com folga para o acerto. */
export const BRANDBOOK_RESERVATION_TTL_SECONDS = 300;
/**
 * Tempo máximo da leitura do PDF no provedor. Uma tentativa só (sem repetição automática): repetir reenviaria até
 * ~27 MB e poderia passar do prazo da reserva, com o provedor cobrando cada tentativa.
 */
export const BRANDBOOK_TIMEOUT_MS = 150_000;

/**
 * Limites da leitura de brandbook. Ritmo, leituras sem tema e parte do teto do dia vêm de Ajustes → Cosmos (#1442,
 * `settings.limits`); aqui fica só "uma leitura por vez por pessoa".
 */
export const BRANDBOOK_LIMITS = {
  /** Leituras em andamento por pessoa. */
  userConcurrent: 1,
} as const;

export const providerReadsPdf = (provider: CosmosProvider) =>
  (BRANDBOOK_PROVIDERS as readonly string[]).includes(provider);

export interface BrandbookQuote {
  credits: number;
  pages: number;
  provider: CosmosProvider;
  model: string;
}

export type BrandbookErrorCode =
  | 'unavailable'
  | 'disabled'
  | 'blocked'
  | 'insufficient'
  | 'no_wallet'
  | 'unreadable'
  | 'failed'
  | 'busy'
  | 'rate_limited'
  | 'tenant_limit';

/**
 * Limites de uso antes de reservar; null = pode ler. Contam as reservas (inclusive as que voltaram) e, à parte, as
 * leituras sem tema do dia, que a Galaxie paga: sem isso, PDFs que não são manuais sairiam de graça sem fim e um
 * tenant sozinho podia bater o teto diário da Cosmos de todos.
 */
export async function brandbookLimitError(
  db: Database,
  input: { tenantId: string; userId: string; settings: CosmosSettings },
  now: Date = new Date(),
): Promise<BrandbookErrorCode | null> {
  const hourAgo = new Date(now.getTime() - 3_600_000);
  const dayStart = utcDayStart(now);
  const mine = and(
    eq(reservation.tenantId, input.tenantId),
    eq(reservation.functionName, BRANDBOOK_FUNCTION),
  );
  const usage = and(
    eq(ledger.tenantId, input.tenantId),
    eq(ledger.kind, 'usage'),
    eq(ledger.functionName, BRANDBOOK_FUNCTION),
    gte(ledger.createdAt, dayStart),
  );
  const [[open], [tenantOpen], [userHour], [tenantHour], [today]] = await Promise.all([
    db
      .select({ n: count() })
      .from(reservation)
      .where(
        and(
          mine,
          eq(reservation.userId, input.userId),
          eq(reservation.status, 'open'),
          gt(reservation.expiresAt, now),
        ),
      ),
    db
      .select({ n: count() })
      .from(reservation)
      .where(and(mine, eq(reservation.status, 'open'), gt(reservation.expiresAt, now))),
    db
      .select({ n: count() })
      .from(reservation)
      .where(and(mine, eq(reservation.userId, input.userId), gte(reservation.createdAt, hourAgo))),
    db
      .select({ n: count() })
      .from(reservation)
      .where(and(mine, gte(reservation.createdAt, hourAgo))),
    db
      .select({
        waived: sql<number>`count(*) filter (where ${ledger.credits} = 0)`.mapWith(Number),
        usd: sql<string>`coalesce(sum(${ledger.costUsd}), 0)`,
      })
      .from(ledger)
      .where(usage),
  ]);
  const limits = cosmosLimits(input.settings);
  if ((open?.n ?? 0) >= BRANDBOOK_LIMITS.userConcurrent) return 'busy';
  if ((userHour?.n ?? 0) >= limits.brandbookUserPerHour) return 'rate_limited';
  if ((tenantHour?.n ?? 0) >= limits.brandbookTenantPerHour) return 'rate_limited';
  // leitura em andamento pode terminar sem tema: conta como sem tema até acertar, para leituras ao mesmo tempo não
  // passarem juntas do teto
  if ((today?.waived ?? 0) + (tenantOpen?.n ?? 0) >= limits.brandbookWaivedPerDay) return 'rate_limited';
  const ceiling = input.settings.dailyUsdCeiling;
  if (
    ceiling !== null &&
    ceiling > 0 &&
    Number(today?.usd ?? 0) >= (ceiling * limits.brandbookTenantDailyPercent) / 100
  )
    return 'tenant_limit';
  return null;
}

/**
 * Custo estimado da leitura (mínimo da função, que começa em 60 créditos): páginas do PDF pelo preço do modelo da
 * função. null quando a função está fora do catálogo, desligada, num provedor que não lê PDF ou sem a chave da Cosmos.
 */
export async function quoteBrandbook(
  db: Database,
  input: { tenantId: string; pdf: Uint8Array; settings: CosmosSettings },
  env: Record<string, string | undefined> = process.env,
): Promise<BrandbookQuote | null> {
  const [fn, wallet] = await Promise.all([
    activeFunction(db, BRANDBOOK_FUNCTION, env),
    getWallet(db, input.tenantId),
  ]);
  if (!fn || !providerReadsPdf(fn.provider) || !cosmosApiKey(fn.provider, env)) return null;
  const pages = estimatePdfPages(input.pdf);
  const costUsd = estimateCostUsd(fn.model, brandbookTokens(pages));
  const credits = creditsFor({
    costUsd,
    multiplier: wallet?.multiplier ?? 1,
    creditUsd: input.settings.creditUsd,
    minCredits: fn.minCredits,
  });
  return { credits, pages, provider: fn.provider, model: fn.model };
}

/**
 * Custo estimado da leitura pelo site (#1377): o resumo do site (texto, sem PDF) pelo preço do modelo da função. Vale
 * qualquer provedor com a chave da Cosmos (não precisa ler PDF). `pages` é 1: o site conta como uma leitura.
 */
export async function quoteBrandSite(
  db: Database,
  input: { tenantId: string; digestChars: number; settings: CosmosSettings },
  env: Record<string, string | undefined> = process.env,
): Promise<BrandbookQuote | null> {
  const [fn, wallet] = await Promise.all([
    activeFunction(db, BRANDBOOK_FUNCTION, env),
    getWallet(db, input.tenantId),
  ]);
  if (!fn || !cosmosApiKey(fn.provider, env)) return null;
  const costUsd = estimateCostUsd(fn.model, brandSiteTokens(input.digestChars));
  const credits = creditsFor({
    costUsd,
    multiplier: wallet?.multiplier ?? 1,
    creditUsd: input.settings.creditUsd,
    minCredits: fn.minCredits,
  });
  return { credits, pages: 1, provider: fn.provider, model: fn.model };
}

export type BrandbookRunResult =
  | { ok: true; extract: BrandbookExtract; themes: BrandbookThemes; charged: number }
  | { ok: false; error: BrandbookErrorCode; notes?: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const RESERVE_ERRORS: Record<string, BrandbookErrorCode> = {
  cosmos_disabled: 'disabled',
  wallet_blocked: 'blocked',
  insufficient_credits: 'insufficient',
  no_wallet: 'no_wallet',
};

/**
 * Lê o brandbook e monta os temas. `quote` é a estimativa que o cliente confirmou (a reserva pede esse valor);
 * `client` só nos testes.
 */
export async function runBrandbook(
  db: Database,
  input: {
    tenantId: string;
    userId: string;
    /** O PDF do manual, ou… */
    pdf?: Uint8Array;
    /** …o resumo do site da marca (#1377), montado por `siteDigest` depois da busca com o net-guard. */
    site?: BrandSiteSource;
    fileName?: string;
    locale: string;
    quote: BrandbookQuote;
    settings: CosmosSettings;
    client?: CompletionClient;
    signal?: AbortSignal;
    /** Esperas entre as tentativas do acerto (testes usam valores curtos). */
    settleBackoffMs?: number[];
    /**
     * Equipe Galaxie (#1392): a conta é da Galaxie. Não reserva nem cobra o cliente; o custo real fica em
     * `cosmos.staff_usage` com esta rota, como no assistente.
     */
    staff?: { route: string };
  },
  env: Record<string, string | undefined> = process.env,
): Promise<BrandbookRunResult> {
  const { quote } = input;
  const apiKey = cosmosApiKey(quote.provider, env);
  if (!input.client && !apiKey) return { ok: false, error: 'unavailable' };
  if (!input.pdf === !input.site) return { ok: false, error: 'unavailable' };
  // a equipe não reserva na carteira: o teto de segurança do dia é checado aqui, antes do provedor (#2063)
  if (input.staff && (await safetyCeilingReached(db, new Date(), input.settings)))
    return { ok: false, error: 'unavailable' };
  if (input.staff) return runBrandbookAsStaff(db, { ...input, staff: input.staff }, apiKey);
  let reservation: { id: string; credits: number };
  try {
    // limites e reserva na mesma transação, com trava por tenant: duas leituras ao mesmo tempo não veem as mesmas
    // contagens e passam juntas dos limites
    const reserved = await db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`cosmos.brandbook:${input.tenantId}`}, 0))`,
      );
      const locked = tx as unknown as Database;
      const limited = await brandbookLimitError(locked, input);
      if (limited) return { limited };
      return {
        reservation: await reserve(
          locked,
          {
            tenantId: input.tenantId,
            functionName: BRANDBOOK_FUNCTION,
            estimatedCredits: quote.credits,
            scope: 'builder.theme',
            userId: input.userId,
            ttlSeconds: reservationTtlSeconds(
              BRANDBOOK_RESERVATION_TTL_SECONDS,
              cosmosCall('cosmos.brandbook').timeoutMs,
            ),
          },
          { settings: input.settings },
        ),
      };
    });
    if ('limited' in reserved) return { ok: false, error: reserved.limited! };
    reservation = reserved.reservation;
  } catch (err) {
    if (isCosmosError(err)) return { ok: false, error: RESERVE_ERRORS[err.code] ?? 'unavailable' };
    throw err;
  }

  let result;
  try {
    result = await readSource(input, apiKey);
  } catch (err) {
    // sem a contagem do provedor, a reserva volta inteira; um corte no meio (navegador fechado) pode ter sido cobrado
    // pelo provedor e não aparece no extrato: perda aceita, rara e limitada por uma leitura por vez por pessoa
    await release(db, { tenantId: input.tenantId, reservationId: reservation.id }).catch((e) =>
      console.error('[cosmos] reserva do brandbook não voltou', e),
    );
    console.error('[cosmos] leitura do brandbook falhou', err);
    return { ok: false, error: 'failed' };
  }

  const costUsd = estimateCostUsd(quote.model, {
    inputTokens: result.usage.inputTokens,
    cachedInputTokens: result.usage.cachedInputTokens,
    cacheWriteTokens: result.usage.cacheWriteTokens,
    outputTokens: result.usage.outputTokens,
  });
  const extract = parseBrandbookResult(result.text);
  const usable = extract !== null && extract.colors.length > 0;
  // o provedor já cobrou: o acerto tenta de novo antes de desistir, e o tema montado é entregue mesmo se o acerto
  // falhar de vez (fica no log para conciliação, como no assistente)
  const backoff = input.settleBackoffMs ?? [200, 800];
  let charged = 0;
  for (let attempt = 0; attempt <= backoff.length; attempt++) {
    try {
      const settled = await settle(db, {
        tenantId: input.tenantId,
        reservationId: reservation.id,
        costUsd,
        maxCredits: reservation.credits,
        tokensIn: result.usage.inputTokens,
        tokensCached: result.usage.cachedInputTokens,
        tokensOut: result.usage.outputTokens,
        model: quote.model,
        ...(usable ? {} : { waive: true }),
        metadata: input.site
          ? { kind: 'brandbook', source: 'site', host: new URL(input.site.url).host, usable }
          : { kind: 'brandbook', pages: quote.pages, usable },
      });
      charged = settled.charged;
      break;
    } catch (err) {
      if (isCosmosError(err, 'reservation_closed') || attempt === backoff.length) {
        console.error('[cosmos] acerto do brandbook falhou; fica para conciliação', {
          reservationId: reservation.id,
          tenantId: input.tenantId,
          costUsd,
          err,
        });
        break;
      }
      await sleep(backoff[attempt]!);
    }
  }
  if (!usable) return { ok: false, error: 'unreadable', ...(extract?.notes ? { notes: extract.notes } : {}) };
  return { ok: true, extract, themes: buildBrandbookThemes(extract), charged };
}

export interface BrandSiteSource {
  url: string;
  digest: string;
}

type BrandbookCallInput = {
  tenantId: string;
  pdf?: Uint8Array;
  site?: BrandSiteSource;
  fileName?: string;
  locale: string;
  quote: BrandbookQuote;
  client?: CompletionClient;
  signal?: AbortSignal;
};

/** Uma chamada ao provedor, com o PDF anexado ou o resumo do site; sem repetição automática (ver `BRANDBOOK_TIMEOUT_MS`). */
function readSource(input: BrandbookCallInput, apiKey: string | null) {
  const { quote } = input;
  const client =
    input.client ??
    createCompletionClient(quote.provider, {
      apiKey: apiKey!,
      maxRetries: 0,
      timeoutMs: cosmosCall('cosmos.brandbook').timeoutMs,
    });
  if (input.site) {
    const prompt = brandSitePrompt(input.locale, input.site.digest);
    return client.complete({
      model: quote.model,
      system: prompt.system,
      messages: [{ role: 'user', content: prompt.message }],
      maxOutputTokens: cosmosCall('cosmos.brandbook').maxOutputTokens,
      timeoutMs: cosmosCall('cosmos.brandbook').timeoutMs,
      purpose: `cosmos:brandsite:${input.tenantId}`,
      ...(input.signal ? { signal: input.signal } : {}),
    });
  }
  if (!input.pdf) throw new Error('brandbook sem PDF nem site');
  const prompt = brandbookPrompt(input.locale);
  return client.complete({
    model: quote.model,
    system: prompt.system,
    messages: [{ role: 'user', content: prompt.message }],
    attachments: [
      {
        mediaType: 'application/pdf',
        data: Buffer.from(input.pdf).toString('base64'),
        name: input.fileName ?? 'brandbook.pdf',
      },
    ],
    // sem `temperature`: os modelos atuais da Anthropic e os de raciocínio da OpenAI recusam valor fora do padrão,
    // e a resposta é validada campo a campo de qualquer jeito
    maxOutputTokens: cosmosCall('cosmos.brandbook').maxOutputTokens,
    timeoutMs: cosmosCall('cosmos.brandbook').timeoutMs,
    purpose: `cosmos:brandbook:${input.tenantId}`,
    ...(input.signal ? { signal: input.signal } : {}),
  });
}

/**
 * Leitura feita pela equipe Galaxie (#1392): a conta é da Galaxie. Nada de reserva nem de carteira do cliente; uma
 * linha em `cosmos.staff_usage` nasce antes da chamada (o pedido conta no limite mesmo se cair) e recebe o custo real
 * no fim. Os limites por pessoa valem para a equipe também: uma leitura por vez e `userPerHour` por hora.
 */
async function runBrandbookAsStaff(
  db: Database,
  input: BrandbookCallInput & { userId: string; staff: { route: string }; settings?: CosmosSettings },
  apiKey: string | null,
  now: Date = new Date(),
): Promise<BrandbookRunResult> {
  const route = input.staff.route.slice(0, 200);
  const { quote } = input;
  // contagens e linha nova na mesma transação, com trava por pessoa e rota: dois pedidos ao mesmo tempo não veem as
  // mesmas contagens e passam juntos dos limites (como a reserva do cliente)
  const admitted = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`cosmos.brandbook.staff:${input.userId}:${route}`}, 0))`,
    );
    const mine = and(eq(staffUsage.userId, input.userId), eq(staffUsage.route, route));
    const [[pending], [hour]] = await Promise.all([
      tx
        .select({ n: count() })
        .from(staffUsage)
        .where(
          and(
            mine,
            eq(staffUsage.outcome, 'pending'),
            // linha presa (processo caiu no meio) deixa de travar depois do prazo da leitura
            gte(staffUsage.createdAt, new Date(now.getTime() - BRANDBOOK_RESERVATION_TTL_SECONDS * 1000)),
          ),
        ),
      tx
        .select({ n: count() })
        .from(staffUsage)
        .where(and(mine, gte(staffUsage.createdAt, new Date(now.getTime() - 3_600_000)))),
    ]);
    if ((pending?.n ?? 0) >= BRANDBOOK_LIMITS.userConcurrent) return { limited: 'busy' as const };
    if ((hour?.n ?? 0) >= cosmosLimits(input.settings).brandbookUserPerHour)
      return { limited: 'rate_limited' as const };
    const [inserted] = await tx
      .insert(staffUsage)
      .values({
        tenantId: input.tenantId,
        userId: input.userId,
        route,
        provider: quote.provider,
        model: quote.model,
      })
      .returning({ id: staffUsage.id });
    return { row: inserted };
  });
  if ('limited' in admitted) return { ok: false, error: admitted.limited };
  const row = admitted.row;
  const record = (fields: Partial<typeof staffUsage.$inferInsert>) =>
    row
      ? db
          .update(staffUsage)
          .set(fields)
          .where(eq(staffUsage.id, row.id))
          .catch((err) => console.error('[cosmos] uso do brandbook da equipe não foi registrado', err))
      : Promise.resolve();

  let result;
  try {
    result = await readSource(input, apiKey);
  } catch (err) {
    await record({ outcome: 'error', error: String((err as Error)?.message ?? err).slice(0, 500) });
    console.error('[cosmos] leitura do brandbook da equipe falhou', err);
    return { ok: false, error: 'failed' };
  }
  const costUsd = estimateCostUsd(quote.model, {
    inputTokens: result.usage.inputTokens,
    cachedInputTokens: result.usage.cachedInputTokens,
    cacheWriteTokens: result.usage.cacheWriteTokens,
    outputTokens: result.usage.outputTokens,
  });
  const extract = parseBrandbookResult(result.text);
  const usable = extract !== null && extract.colors.length > 0;
  await record({
    inputTokens: result.usage.inputTokens,
    outputTokens: result.usage.outputTokens,
    costUsd: costUsd.toFixed(6),
    outcome: usable ? 'ok' : 'error',
    error: usable ? null : 'unreadable',
  });
  if (!usable) return { ok: false, error: 'unreadable', ...(extract?.notes ? { notes: extract.notes } : {}) };
  return { ok: true, extract, themes: buildBrandbookThemes(extract), charged: 0 };
}
