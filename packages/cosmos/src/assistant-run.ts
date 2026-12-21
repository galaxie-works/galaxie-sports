/**
 * Uma pergunta ao assistente da Cosmos do começo ao fim (#1003), fora do Next para testar com banco: limites de uso,
 * reserva, resposta em fluxo e acerto. Regras de cobrança:
 *
 * - Sem reserva, nenhuma chamada ao provedor.
 * - Nada entregue (falha ou desistência antes do primeiro pedaço): a reserva volta inteira.
 * - Algo entregue (fim normal, falha no meio, "Parar" ou o navegador fechou): acerta pelo que foi usado, com os
 *   tokens do provedor ou, sem eles, estimados pelo texto já mandado. Nunca devolve a reserva depois de entregar.
 * - O acerto nunca passa da reserva: o cliente nunca paga mais que o "cerca de N créditos" que viu.
 * - Acerto que falha é repetido; se ainda falhar, vai para o log de erro para conciliação (a reserva vence no prazo
 *   dela, que é maior que a duração máxima da rota).
 */
import { createHash, createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import { and, count, eq, gt, gte, sql } from 'drizzle-orm';
import type { Database } from '@galaxie/db/client';
import { ledger, reservation, staffUsage } from '@galaxie/db/schema';
import { attachmentMetaError, type AttachmentMeta } from './assistant-attachments.js';
import {
  approxTokens,
  ASSISTANT_FUNCTION,
  ASSISTANT_MODEL,
  assistantCostUsd,
  type AssistantPrompt,
  type ChatTurn,
  type StreamUsage,
} from './assistant.js';
import { isCosmosError } from './errors.js';
import { cosmosLimits, type CosmosSettings } from './settings.js';
import { getWallet, release, reserve, safetyCeilingReached, settle, utcDayStart } from './wallet.js';

/**
 * Limites do assistente. Ritmo e parte do teto do dia vêm de Ajustes → Cosmos (#1442, `settings.limits`); aqui fica só
 * "uma pergunta por vez por pessoa", a trava contra o pedido duplicado.
 */
export const ASSISTANT_LIMITS = {
  /** Perguntas em andamento por pessoa. */
  userConcurrent: 1,
} as const;

/** Prazo da reserva: maior que a duração máxima da rota, para o job de limpeza nunca devolver uma pergunta viva. */
export const ASSISTANT_RESERVATION_TTL_SECONDS = 300;

export type AssistantErrorCode =
  | 'unauthorized'
  | 'bad_request'
  | 'unavailable'
  | 'module'
  | 'staff'
  | 'role'
  | 'disabled'
  | 'blocked'
  | 'insufficient'
  | 'no_wallet'
  | 'busy'
  | 'rate_limited'
  | 'tenant_limit'
  /** Anexo fora dos limites (tipo, tamanho, páginas, quantidade), recusado antes de reservar. */
  | 'attachment'
  /** O provedor da função não lê imagem nem PDF (#1065). */
  | 'attachment_unsupported'
  /** O estado da conta (suspensa, cancelada, em revisão…) fecha a área da Cosmos (#1835). */
  | 'account_state'
  | 'failed';

export type AssistantEvent =
  | { type: 'start'; reserved: number }
  | { type: 'delta'; text: string }
  | { type: 'done'; charged: number; available: number; sig?: string; staff?: true }
  | { type: 'error'; code: AssistantErrorCode };

const RESERVE_ERRORS: Record<string, AssistantErrorCode> = {
  insufficient_credits: 'insufficient',
  quota_exceeded: 'insufficient',
  wallet_blocked: 'blocked',
  cosmos_disabled: 'disabled',
  no_wallet: 'no_wallet',
  unknown_function: 'unavailable',
  safety_ceiling: 'unavailable',
};

/** Limites de uso antes de reservar; null = pode perguntar. */
export async function assistantLimitError(
  db: Database,
  input: { tenantId: string; userId: string; settings: CosmosSettings },
  now: Date = new Date(),
): Promise<AssistantErrorCode | null> {
  const minuteAgo = new Date(now.getTime() - 60_000);
  const mine = and(
    eq(reservation.tenantId, input.tenantId),
    eq(reservation.functionName, ASSISTANT_FUNCTION),
  );
  const [[open], [userMinute], [tenantMinute]] = await Promise.all([
    db
      .select({ n: count() })
      .from(reservation)
      // reserva vencida (processo que caiu no meio) não prende a pessoa até a limpeza rodar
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
      .where(and(mine, eq(reservation.userId, input.userId), gte(reservation.createdAt, minuteAgo))),
    db
      .select({ n: count() })
      .from(reservation)
      .where(and(mine, gte(reservation.createdAt, minuteAgo))),
  ]);
  const limits = cosmosLimits(input.settings);
  if ((open?.n ?? 0) >= ASSISTANT_LIMITS.userConcurrent) return 'busy';
  if ((userMinute?.n ?? 0) >= limits.askUserPerMinute) return 'rate_limited';
  if ((tenantMinute?.n ?? 0) >= limits.askTenantPerMinute) return 'rate_limited';
  const ceiling = input.settings.dailyUsdCeiling;
  if (ceiling !== null && ceiling > 0) {
    const [row] = await db
      .select({ usd: sql<string>`coalesce(sum(${ledger.costUsd}), 0)` })
      .from(ledger)
      .where(
        and(
          eq(ledger.tenantId, input.tenantId),
          eq(ledger.kind, 'usage'),
          eq(ledger.functionName, ASSISTANT_FUNCTION),
          gte(ledger.createdAt, utcDayStart(now)),
        ),
      );
    if (Number(row?.usd ?? 0) >= (ceiling * limits.askTenantDailyPercent) / 100) return 'tenant_limit';
  }
  return null;
}

// ── histórico assinado: o navegador só devolve como "resposta da Cosmos" o que o servidor mandou ──

/** Validade de uma resposta assinada no histórico (#2074): passou disso, sai do prompt. */
export const ASSISTANT_HISTORY_MAX_AGE_MS = 24 * 3_600_000;
const SIG_VERSION = 'v2';

/** Subchave só do histórico (#2074): a chave da sessão de login nunca assina outra coisa diretamente. */
const historyKeys = new Map<string, Buffer>();
function historyKey(secret: string): Buffer {
  let k = historyKeys.get(secret);
  if (!k) {
    k = Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), 'cosmos-history', 32));
    historyKeys.set(secret, k);
  }
  return k;
}

/**
 * Resumo da pergunta que gerou a resposta (a última pergunta da pessoa antes dela): a assinatura fica presa à
 * pergunta, e não à conversa inteira, porque o servidor só lê as últimas mensagens e a janela anda.
 */
const questionDigest = (prior: readonly ChatTurn[]) =>
  createHash('sha256')
    .update(prior.findLast((t) => t.role === 'user')?.text ?? '')
    .digest('base64url');

const turnMac = (
  secret: string,
  scope: { tenantId: string; userId: string },
  prior: readonly ChatTurn[],
  text: string,
  issuedAt: number,
) =>
  createHmac('sha256', historyKey(secret))
    .update(`${scope.tenantId}\n${scope.userId}\n${issuedAt}\n${questionDigest(prior)}\n${text}`)
    .digest('base64url');

/**
 * Assinatura de uma resposta, mandada no evento `done`: `v2.<emitida em, s>.<mac>`. O mac cobre tenant, pessoa,
 * horário, a pergunta que a gerou (a última de `prior`) e o texto (#2074). Uma resposta assinada não serve depois de
 * outra pergunta, e vence em `ASSISTANT_HISTORY_MAX_AGE_MS`.
 */
export function signAssistantTurn(
  secret: string,
  scope: { tenantId: string; userId: string },
  prior: readonly ChatTurn[],
  text: string,
  now: Date = new Date(),
): string {
  const issuedAt = Math.floor(now.getTime() / 1000);
  return `${SIG_VERSION}.${issuedAt}.${turnMac(secret, scope, prior, text, issuedAt)}`;
}

/**
 * Histórico que vai para o prompt: as perguntas da pessoa e só as respostas com assinatura válida (uma resposta
 * inventada no navegador viraria instrução da "Cosmos"). Sem chave, nenhuma resposta entra. Cada resposta é conferida
 * contra a pergunta que veio logo antes dela; a recusa de uma não derruba as outras.
 */
export function verifiedHistory(
  history: readonly (ChatTurn & { sig?: string })[],
  secret: string | null,
  scope: { tenantId: string; userId: string },
  now: Date = new Date(),
): ChatTurn[] {
  const out: ChatTurn[] = [];
  for (const t of history) {
    if (t.role === 'user') {
      out.push({ role: t.role, text: t.text });
      continue;
    }
    if (!secret || !t.sig) continue;
    const [version, at, mac] = t.sig.split('.');
    const issuedAt = Number(at);
    if (version !== SIG_VERSION || !mac || !Number.isInteger(issuedAt)) continue;
    const age = now.getTime() - issuedAt * 1000;
    if (age > ASSISTANT_HISTORY_MAX_AGE_MS || age < -5 * 60_000) continue;
    const want = Buffer.from(turnMac(secret, scope, out, t.text, issuedAt));
    const got = Buffer.from(mac);
    if (want.length === got.length && timingSafeEqual(want, got)) out.push({ role: t.role, text: t.text });
  }
  return out;
}

export interface AskInput {
  tenantId: string;
  userId: string;
  route: string;
  prompt: AssistantPrompt;
  credits: number;
  settings: CosmosSettings;
  /** Modelo que respondeu (o da função no catálogo): vai para o extrato e define o preço do acerto. */
  model?: string;
  /** Chave para assinar a resposta (histórico); sem chave, a resposta sai sem assinatura. */
  signingKey?: string | null;
  /** A conversa até a resposta (histórico verificado + a pergunta): a última pergunta entra na assinatura (#2074). Sem ela, a resposta sai sem assinatura que confira. */
  conversation?: readonly ChatTurn[];
  /** Tipo e tamanho dos anexos (#1065): conferidos antes de reservar e levados ao extrato, sem o conteúdo. */
  attachments?: readonly AttachmentMeta[];
}

export interface AskDeps {
  /** Chamada ao provedor em fluxo; preenche `usage` com os tokens reais. */
  stream: (signal: AbortSignal, usage: StreamUsage) => AsyncIterable<string>;
  /** Desistência: o navegador fechou ou a pessoa clicou em "Parar". */
  signal?: AbortSignal;
  now?: () => Date;
  /** Esperas entre as tentativas do acerto (ms). */
  settleBackoffMs?: readonly number[];
}

/** Anexos no extrato: só o tipo, o tamanho e as páginas (o conteúdo nunca é guardado). */
const attachmentsMeta = (files: readonly AttachmentMeta[] | undefined) =>
  files?.length
    ? {
        attachments: files.map((f) => ({
          kind: f.kind,
          bytes: f.bytes,
          ...(f.pages ? { pages: f.pages } : {}),
        })),
      }
    : {};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Perguntas da pessoa no assistente abertas antes desta (ids uuid v7 crescem com o tempo). Com várias passando juntas
 * pela conferência, cada uma só desiste se houver uma mais antiga aberta: fica sempre a primeira, nunca as duas
 * desistem nem as duas passam.
 */
async function earlierOpenAsks(db: Database, tenantId: string, userId: string, reservationId: string) {
  const [row] = await db
    .select({ n: count() })
    .from(reservation)
    .where(
      and(
        eq(reservation.tenantId, tenantId),
        eq(reservation.functionName, ASSISTANT_FUNCTION),
        eq(reservation.userId, userId),
        eq(reservation.status, 'open'),
        // vencida (processo caiu no meio) não prende: a limpeza fecha depois
        gt(reservation.expiresAt, new Date()),
        sql`${reservation.id} < ${reservationId}::uuid`,
      ),
    );
  return row?.n ?? 0;
}

/**
 * A pergunta passaria da admissão agora? Os limites de uso e a carteira (ligada, sem bloqueio, saldo para a
 * estimativa), lidos sem reservar. A rota roda isto antes de qualquer chamada paga que venha antes da reserva (o vetor
 * da pergunta na busca por significado): quem já seria recusado não gasta provedor. A reserva continua decidindo de
 * verdade (duas perguntas ao mesmo tempo podem passar daqui juntas).
 */
export async function assistantAdmissionError(
  db: Database,
  input: { tenantId: string; userId: string; settings: CosmosSettings; credits: number },
  now: Date = new Date(),
): Promise<AssistantErrorCode | null> {
  const limited = await assistantLimitError(db, input, now);
  if (limited) return limited;
  const w = await getWallet(db, input.tenantId);
  if (!w) return 'no_wallet';
  if (!w.enabled) return 'disabled';
  if (w.status === 'blocked') return 'blocked';
  if (w.available < input.credits) return 'insufficient';
  return null;
}

export async function* askAssistant(
  db: Database,
  input: AskInput,
  deps: AskDeps,
): AsyncGenerator<AssistantEvent> {
  const now = deps.now ?? (() => new Date());
  // anexo fora dos limites nunca chega a reservar
  if (input.attachments?.length && attachmentMetaError(input.attachments)) {
    yield { type: 'error', code: 'attachment' };
    return;
  }
  const limited = await assistantLimitError(db, input, now());
  if (limited) {
    yield { type: 'error', code: limited };
    return;
  }

  let reservationId: string;
  let reserved: number;
  try {
    const r = await reserve(
      db,
      {
        tenantId: input.tenantId,
        functionName: ASSISTANT_FUNCTION,
        estimatedCredits: input.credits,
        scope: 'assistant',
        userId: input.userId,
        ttlSeconds: ASSISTANT_RESERVATION_TTL_SECONDS,
      },
      { settings: input.settings, now: now() },
    );
    reservationId = r.id;
    reserved = r.credits;
  } catch (err) {
    if (isCosmosError(err)) {
      yield { type: 'error', code: RESERVE_ERRORS[err.code] ?? 'failed' };
      return;
    }
    throw err;
  }

  // duas perguntas da mesma pessoa passaram juntas pela conferência: fica a mais antiga
  if (
    (await earlierOpenAsks(db, input.tenantId, input.userId, reservationId)) >=
    ASSISTANT_LIMITS.userConcurrent
  ) {
    await release(db, { tenantId: input.tenantId, reservationId }).catch(() => {});
    yield { type: 'error', code: 'busy' };
    return;
  }

  yield { type: 'start', reserved };

  const usage: StreamUsage = { inputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0 };
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  deps.signal?.addEventListener('abort', onAbort, { once: true });
  if (deps.signal?.aborted) controller.abort();
  let text = '';
  let failed = false;
  try {
    for await (const piece of deps.stream(controller.signal, usage)) {
      text += piece;
      yield { type: 'delta', text: piece };
    }
  } catch (err) {
    failed = true;
    if (!controller.signal.aborted) console.error('[cosmos] assistente falhou no provedor', err);
  } finally {
    deps.signal?.removeEventListener('abort', onAbort);
  }

  // nada entregue: o cliente não paga nada. Se o provedor já contou tokens (a resposta começou e foi cortada antes do
  // primeiro trecho), o custo real fica no extrato com 0 crédito, para o teto do dia e a conciliação.
  if (!text) {
    const spent = usage.inputTokens > 0 || usage.outputTokens > 0;
    await (
      spent
        ? settle(
            db,
            {
              tenantId: input.tenantId,
              reservationId,
              waive: true,
              costUsd: assistantCostUsd(usage, input.model ?? ASSISTANT_MODEL),
              tokensIn: usage.inputTokens,
              tokensCached: usage.cachedInputTokens,
              tokensOut: usage.outputTokens,
              model: input.model ?? ASSISTANT_MODEL,
              metadata: {
                route: input.route,
                partial: true,
                undelivered: true,
                ...attachmentsMeta(input.attachments),
              },
            },
            { now: now() },
          )
        : release(db, { tenantId: input.tenantId, reservationId })
    ).catch((err) => console.error('[cosmos] reserva do assistente não voltou', { reservationId, err }));
    yield { type: 'error', code: 'failed' };
    return;
  }

  // entregue (inteiro ou em parte): acerta pelo usado, sem passar da reserva
  // sem a contagem final do provedor (corte, falha no meio): estima a saída pelo texto já mandado
  if (!usage.outputFinal && usage.outputTokens < approxTokens(text)) usage.outputTokens = approxTokens(text);
  // entrada sem contagem (corte antes do uso final, ou uso final zerado): estima pelo prompt
  if (usage.inputTokens === 0) {
    usage.inputTokens =
      approxTokens(input.prompt.system) +
      input.prompt.messages.reduce((sum, m) => sum + approxTokens(m.content), 0) +
      (input.prompt.fileTokens ?? 0);
    usage.cachedInputTokens = 0;
  }
  const backoff = deps.settleBackoffMs ?? [200, 800];
  let settled: { charged: number; available: number } | null = null;
  for (let attempt = 0; attempt <= backoff.length && !settled; attempt++) {
    try {
      const r = await settle(
        db,
        {
          tenantId: input.tenantId,
          reservationId,
          costUsd: assistantCostUsd(usage, input.model ?? ASSISTANT_MODEL),
          maxCredits: reserved,
          tokensIn: usage.inputTokens,
          tokensCached: usage.cachedInputTokens,
          tokensOut: usage.outputTokens,
          model: input.model ?? ASSISTANT_MODEL,
          metadata: {
            route: input.route,
            ...(failed ? { partial: true } : {}),
            ...attachmentsMeta(input.attachments),
            ...(usage.cacheWriteTokens ? { cache_write_tokens: usage.cacheWriteTokens } : {}),
          },
        },
        { now: now() },
      );
      settled = { charged: r.charged, available: r.available };
    } catch (err) {
      // reserva já fechada (vencida ou devolvida) não volta a abrir: repetir não adianta
      if (isCosmosError(err, 'reservation_closed') || attempt === backoff.length) {
        console.error('[cosmos] acerto do assistente falhou; fica para conciliação', {
          reservationId,
          tenantId: input.tenantId,
          err,
        });
        break;
      }
      await sleep(backoff[attempt]!);
    }
  }
  const available = settled?.available ?? (await getWallet(db, input.tenantId))?.available ?? 0;
  yield {
    type: 'done',
    charged: settled?.charged ?? 0,
    available,
    ...(input.signingKey && !failed
      ? {
          sig: signAssistantTurn(
            input.signingKey,
            { tenantId: input.tenantId, userId: input.userId },
            input.conversation ?? [],
            text,
          ),
        }
      : {}),
  };
}

export interface StaffAskInput {
  /** Tenant em foco (a tela e o histórico assinado são dele); nada sai da carteira dele. */
  tenantId: string;
  userId: string;
  route: string;
  prompt: AssistantPrompt;
  provider: string;
  model: string;
  signingKey?: string | null;
  /** A conversa até a resposta (histórico verificado + a pergunta): a última pergunta entra na assinatura (#2074). Sem ela, a resposta sai sem assinatura que confira. */
  conversation?: readonly ChatTurn[];
  attachments?: readonly AttachmentMeta[];
  /** Flags da Cosmos (o ritmo por pessoa vem delas); sem elas, os padrões. */
  settings?: Pick<CosmosSettings, 'limits' | 'dailyUsdCeiling'>;
}

/**
 * Assistente para a equipe Galaxie acompanhando um tenant: a mesma resposta, sem tocar na carteira do cliente. O custo
 * real fica em `cosmos.staff_usage` (fora do extrato do cliente e do `TokenBudget` dos agentes internos). A linha nasce
 * `pending` antes da chamada, então o limite por minuto conta também as perguntas em andamento, entre processos.
 */
export async function* askAssistantAsStaff(
  db: Pick<Database, 'insert' | 'select' | 'update' | 'transaction'>,
  input: StaffAskInput,
  deps: Pick<AskDeps, 'stream' | 'signal' | 'now'>,
): AsyncGenerator<AssistantEvent> {
  const now = deps.now ?? (() => new Date());
  if (input.attachments?.length && attachmentMetaError(input.attachments)) {
    yield { type: 'error', code: 'attachment' };
    return;
  }
  const at = now();
  // a equipe não reserva na carteira: o teto de segurança do dia é checado aqui, antes do provedor (#2063)
  if (await safetyCeilingReached(db, at, input.settings)) {
    yield { type: 'error', code: 'unavailable' };
    return;
  }
  const limit = cosmosLimits(input.settings).askUserPerMinute;
  // contar e inserir sob a trava da pessoa (#2077): pedidos em paralelo esperam um ao outro e o segundo já conta a
  // linha do primeiro; sem a trava, todos contavam antes de qualquer um inserir e furavam o limite
  const row = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext('cosmos.staff_usage'), hashtext(${input.userId}))`,
    );
    const [recent] = await tx
      .select({ n: count() })
      .from(staffUsage)
      .where(
        and(eq(staffUsage.userId, input.userId), gte(staffUsage.createdAt, new Date(at.getTime() - 60_000))),
      );
    if ((recent?.n ?? 0) >= limit) return null;
    const [inserted] = await tx
      .insert(staffUsage)
      .values({
        tenantId: input.tenantId,
        userId: input.userId,
        route: input.route.slice(0, 200),
        provider: input.provider,
        model: input.model,
        createdAt: at,
      })
      .returning({ id: staffUsage.id });
    return inserted ?? null;
  });
  if (!row) {
    yield { type: 'error', code: 'rate_limited' };
    return;
  }

  const usage: StreamUsage = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 };
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  deps.signal?.addEventListener('abort', onAbort, { once: true });
  if (deps.signal?.aborted) controller.abort();
  yield { type: 'start', reserved: 0 };
  let text = '';
  let error: string | null = null;
  try {
    for await (const piece of deps.stream(controller.signal, usage)) {
      text += piece;
      yield { type: 'delta', text: piece };
    }
  } catch (err) {
    error = controller.signal.aborted ? 'aborted' : String((err as Error)?.message ?? err).slice(0, 500);
    if (!controller.signal.aborted) console.error('[cosmos] assistente da equipe falhou no provedor', err);
  } finally {
    deps.signal?.removeEventListener('abort', onAbort);
  }
  // como no caminho do cliente: sem a contagem final, estima a saída pelo texto e a entrada pelo prompt
  if (!usage.outputFinal && usage.outputTokens < approxTokens(text)) usage.outputTokens = approxTokens(text);
  if (usage.inputTokens === 0) {
    usage.inputTokens =
      approxTokens(input.prompt.system) +
      input.prompt.messages.reduce((sum, m) => sum + approxTokens(m.content), 0) +
      (input.prompt.fileTokens ?? 0);
    usage.cachedInputTokens = 0;
  }
  await db
    .update(staffUsage)
    .set({
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      costUsd: assistantCostUsd(usage, input.model).toFixed(6),
      outcome: error || !text ? 'error' : 'ok',
      error: error ?? (text ? null : 'empty'),
    })
    .where(eq(staffUsage.id, row.id))
    .catch((err) => console.error('[cosmos] uso do assistente da equipe não foi registrado', err));
  const failed = error !== null;
  if (!text) {
    yield { type: 'error', code: 'failed' };
    return;
  }
  yield {
    type: 'done',
    charged: 0,
    available: 0,
    staff: true,
    ...(input.signingKey && !failed
      ? {
          sig: signAssistantTurn(
            input.signingKey,
            { tenantId: input.tenantId, userId: input.userId },
            input.conversation ?? [],
            text,
          ),
        }
      : {}),
  };
}
