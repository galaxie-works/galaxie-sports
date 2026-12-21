/**
 * Uma tarefa da Cosmos de uma chamada só (#1005: widget por frase, código de instalação): pede ao modelo uma resposta
 * inteira, deixa quem chamou conferir o resultado e acerta a carteira. Regras de cobrança, as mesmas da moderação:
 *
 * - Sem reserva, nenhuma chamada ao provedor. O mínimo de cada função vem do catálogo (`cosmos.function_def`).
 * - Falha no provedor: a reserva volta inteira.
 * - Resposta que não serve (fora do formato ou sem nada válido depois da conferência): o custo vai para o extrato, sem
 *   débito (`waive`).
 * - O acerto nunca passa da reserva, e é repetido se falhar; se ainda falhar, vai para o log para conciliação.
 *
 * A equipe Galaxie acompanhando um tenant não gasta créditos dele: o custo real fica em `cosmos.staff_usage`.
 */
import { cosmosCall } from './policy.js';
import { estimateCostUsd } from '@galaxie/ai-ledger/pricing';
import type { Database } from '@galaxie/db/client';
import { reservation, staffUsage } from '@galaxie/db/schema';
import {
  createCompletionClient,
  type CompletionAttachment,
  type CompletionClient,
  type CompletionResult,
} from '@galaxie/llm';
import { and, count, eq, gte, sql } from 'drizzle-orm';

import { creditsFor } from './credits.js';
import { estimatedFailedUsage, mayHaveBeenBilled } from './failed-call.js';
import { isCosmosError } from './errors.js';
import { cosmosApiKey } from './models.js';
import { cosmosLimits, type CosmosSettings } from './settings.js';
import { BRANDBOOK_PROVIDERS } from './brandbook.js';
import { activeFunction, getWallet, release, reserve, safetyCeilingReached, settle } from './wallet.js';

/**
 * Limites das tarefas de uma chamada. Os pedidos por pessoa por minuto, em cada função, vêm de Ajustes → Cosmos
 * (#1442, `settings.limits.taskUserPerMinute`). No caminho do cliente a contagem vem antes da reserva, então pedidos
 * simultâneos podem passar juntos: o saldo segue protegido pela reserva, só o ritmo vaza (aceito). O da equipe, sem
 * reserva, conta e grava sob trava (`admitStaff`, #2620).
 */
export const TASK_LIMITS = {
  /** Tempo máximo da chamada ao provedor (ms): fica no código, coerente com o prazo da reserva. */
  timeoutMs: 45_000,
} as const;

/** Prazo da reserva: maior que o tempo máximo da chamada, para a limpeza nunca devolver uma tarefa viva. */
export const TASK_RESERVATION_TTL_SECONDS = 180;

/**
 * Prazo da reserva de uma tarefa de várias rodadas (#2083): cada rodada pode levar o tempo máximo da chamada, mais
 * uma margem para a API e o acerto. Nunca menos que o prazo padrão.
 */
export function taskReservationTtlSeconds(rounds: number, timeoutMs: number = TASK_LIMITS.timeoutMs): number {
  return Math.max(TASK_RESERVATION_TTL_SECONDS, Math.ceil((Math.max(1, rounds) * timeoutMs) / 1000) + 60);
}

/** A tarefa pediu mais chamadas do que a reserva cobre. */
export class TaskRoundsExceededError extends Error {
  constructor(readonly rounds: number) {
    super(`a tarefa passou das ${rounds} chamadas que a reserva cobre`);
    this.name = 'TaskRoundsExceededError';
  }
}

export type TaskErrorCode =
  | 'unavailable'
  | 'insufficient'
  | 'blocked'
  | 'disabled'
  | 'no_wallet'
  | 'rate_limited'
  | 'failed'
  | 'unreadable';

const RESERVE_ERRORS: Record<string, TaskErrorCode> = {
  insufficient_credits: 'insufficient',
  // a cota do produto (Comunidade, sala) não cobre o pedido: para quem pediu, é saldo que falta
  quota_exceeded: 'insufficient',
  wallet_blocked: 'blocked',
  cosmos_disabled: 'disabled',
  no_wallet: 'no_wallet',
  unknown_function: 'unavailable',
  safety_ceiling: 'unavailable',
};

export interface TaskInput<T> {
  tenantId: string;
  userId: string;
  /** Nome da função no catálogo (o mínimo em créditos, o provedor e o modelo vêm de lá). */
  functionName: string;
  /** Tela ou produto, para o extrato. */
  scope: string;
  system: string;
  message: string;
  maxOutputTokens: number;
  /** Arquivos (PDF ou imagem) que o modelo lê junto da mensagem; a reserva conta os tokens deles. */
  attachments?: CompletionAttachment[];
  /** Vai para o extrato junto do acerto (nunca o texto do cliente). */
  metadata?: Record<string, unknown>;
  /**
   * Confere a resposta do modelo. `usable: false` = nada aproveitável (não cobra). Roda antes do acerto, então pode
   * consultar a API (busca de entidades) e validar com as regras do servidor.
   */
  evaluate?: (text: string) => Promise<{ usable: boolean; value: T }>;
  /**
   * Tarefa de mais de uma chamada (planejar, consultar a API, responder): recebe `ask`, que chama o modelo e soma o uso
   * de todas as chamadas no mesmo acerto. Sem ela, uma chamada com `system`/`message` e o `evaluate`.
   */
  execute?: (ask: TaskAsk) => Promise<{ usable: boolean; value: T }>;
  /** Chamadas que a reserva cobre (a estimativa multiplica o tamanho de `system`/`message`); padrão 1. */
  rounds?: number;
  /** Texto que as rodadas acrescentam ao prompt (resultados da API), em caracteres, para a reserva cobrir. */
  extraInputChars?: number;
  /**
   * Devolve também a resposta que não serve (sem cobrar), com `usable: false`: a tela mostra o "não tenho esse dado"
   * em vez de um erro. Sem ela, resposta que não serve vira `unreadable`.
   */
  keepUnusable?: boolean;
  /** Equipe Galaxie: não reserva nem cobra; o custo vai para `cosmos.staff_usage` com esta rota. */
  staff?: { route: string };
}

/** Uma chamada ao modelo dentro da tarefa; devolve o texto da resposta. */
export type TaskAsk = (req: { system: string; message: string; maxOutputTokens: number }) => Promise<string>;

/** Uso somado das chamadas de uma tarefa. */
interface TaskUsage {
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  /** Alguma chamada esgotou o tempo e entrou pela estimativa (#2066). */
  estimated?: boolean;
  /** Chamadas que responderam de fato. */
  answered?: number;
}

export interface TaskDeps {
  /** Cliente do modelo (testes); sem ele, o do provedor da função. */
  client?: CompletionClient;
  env?: Record<string, string | undefined>;
  settings: CosmosSettings;
  now?: () => Date;
  /** Esperas entre as tentativas do acerto (ms). */
  settleBackoffMs?: readonly number[];
  timeoutMs?: number;
}

export type TaskResult<T> =
  | { ok: true; value: T; usable: boolean; charged: number; staff?: true }
  | { ok: false; error: TaskErrorCode };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Caracteres por token na estimativa da reserva (para mais: a reserva cobre a chamada). */
const CHARS_PER_TOKEN = 3;

/** Reservas da pessoa nesta função no último minuto (cliente; o da equipe conta em `admitStaff`, sob trava). */
async function overLimit(
  db: Database,
  input: { tenantId: string; userId: string; functionName: string },
  at: Date,
  perMinute: number,
): Promise<boolean> {
  const since = new Date(at.getTime() - 60_000);
  const [row] = await db
    .select({ n: count() })
    .from(reservation)
    .where(
      and(
        eq(reservation.tenantId, input.tenantId),
        eq(reservation.functionName, input.functionName),
        eq(reservation.userId, input.userId),
        gte(reservation.createdAt, since),
      ),
    );
  return (row?.n ?? 0) >= perMinute;
}

/** Tokens de entrada por imagem na reserva (para mais: uma imagem grande custa perto de 1,6 mil nos provedores). */
export const IMAGE_TOKENS = 1_800;
/** Tokens de entrada por página de PDF na reserva (o texto e a imagem da página). */
export const PDF_PAGE_TOKENS = 3_000;

/** Bytes por página no piso da contagem: PDF compactado esconde as páginas, o tamanho não. */
const PDF_BYTES_PER_PAGE = 100 * 1024;

/**
 * Páginas de um PDF em base64, para a reserva: o maior entre os objetos `/Type /Page` visíveis, o maior `/Count` da
 * árvore de páginas e um piso pelo tamanho do arquivo. Em PDF com object streams (1.5+), as páginas ficam
 * compactadas e a contagem direta dá 0; o piso pelo tamanho segura a reserva. Pelo menos 1.
 */
export function pdfPages(base64: string): number {
  const bytes = Buffer.from(base64, 'base64');
  const text = bytes.toString('latin1');
  const objects = (text.match(/\/Type\s*\/Page(?![a-z])/g) ?? []).length;
  let tree = 0;
  for (const m of text.matchAll(/\/Count\s+(\d{1,6})\b/g)) tree = Math.max(tree, Number(m[1]));
  return Math.max(1, objects, tree, Math.ceil(bytes.length / PDF_BYTES_PER_PAGE));
}

/** Tokens de entrada estimados dos anexos, para a reserva cobrir a chamada. */
export function attachmentTokens(files: readonly CompletionAttachment[] = []): number {
  return files.reduce(
    (n, f) => n + (f.mediaType === 'application/pdf' ? pdfPages(f.data) * PDF_PAGE_TOKENS : IMAGE_TOKENS),
    0,
  );
}

/** Custo real da resposta pelo uso do provedor. */
const costOf = (model: string, { estimated: _estimated, answered: _answered, ...usage }: TaskUsage) =>
  estimateCostUsd(model, { ...usage });

/** Roda a tarefa somando o uso de cada chamada (mesmo se uma chamada do meio falhar). */
async function runTask<T>(
  input: TaskInput<T>,
  call: (req: { system: string; message: string; maxOutputTokens: number }) => Promise<CompletionResult>,
  usage: TaskUsage,
): Promise<{ usable: boolean; value: T }> {
  // a reserva cobre `rounds` chamadas: a seguinte não sai (#2083)
  const rounds = Math.max(1, input.rounds ?? 1);
  let calls = 0;
  const ask: TaskAsk = async (req) => {
    if (calls >= rounds) throw new TaskRoundsExceededError(rounds);
    calls += 1;
    let r: CompletionResult;
    try {
      r = await call(req);
    } catch (err) {
      // tempo esgotado pode ter sido cobrado: entra pela estimativa, para o extrato e o teto do dia (#2066)
      if (mayHaveBeenBilled(err)) {
        const e = estimatedFailedUsage(req, attachmentTokens(input.attachments));
        usage.inputTokens += e.inputTokens;
        usage.outputTokens += e.outputTokens;
        usage.estimated = true;
      }
      throw err;
    }
    usage.answered = (usage.answered ?? 0) + 1;
    usage.inputTokens += r.usage.inputTokens;
    usage.cachedInputTokens += r.usage.cachedInputTokens;
    usage.cacheWriteTokens += r.usage.cacheWriteTokens;
    usage.outputTokens += r.usage.outputTokens;
    return r.text;
  };
  if (input.execute) return input.execute(ask);
  if (!input.evaluate) throw new Error('tarefa sem evaluate nem execute');
  const text = await ask({
    system: input.system,
    message: input.message,
    maxOutputTokens: input.maxOutputTokens,
  });
  return input.evaluate(text);
}

/** Alguma chamada da tarefa respondeu (houve gasto no provedor). */
const spent = (u: TaskUsage) => u.inputTokens + u.outputTokens > 0;

const emptyUsage = (): TaskUsage => ({
  inputTokens: 0,
  cachedInputTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 0,
});

/** Créditos que a reserva pede: a chamada estimada pelo tamanho do prompt e pela saída máxima, nunca abaixo do mínimo. */
export function estimateTaskCredits(input: {
  model: string;
  system: string;
  message: string;
  maxOutputTokens: number;
  minCredits: number;
  multiplier: number;
  settings: CosmosSettings;
  attachments?: readonly CompletionAttachment[] | undefined;
  /** Caracteres a mais no prompt (resultados que as rodadas acrescentam). */
  extraChars?: number;
}): number {
  return creditsFor({
    costUsd: estimateCostUsd(input.model, {
      inputTokens:
        Math.ceil((input.system.length + input.message.length + (input.extraChars ?? 0)) / CHARS_PER_TOKEN) +
        attachmentTokens(input.attachments),
      outputTokens: input.maxOutputTokens,
    }),
    multiplier: input.multiplier,
    creditUsd: input.settings.creditUsd,
    minCredits: input.minCredits,
  });
}

export async function runCosmosTask<T>(
  db: Database,
  taskInput: TaskInput<T>,
  deps: TaskDeps,
): Promise<TaskResult<T>> {
  const now = deps.now ?? (() => new Date());
  const env = deps.env ?? process.env;
  const limits = cosmosCall('cosmos.task');
  const timeoutMs = deps.timeoutMs ?? limits.timeoutMs;
  // teto da resposta da política acima do da função (#2071): só corta o que passar dele
  const input = {
    ...taskInput,
    maxOutputTokens: Math.min(taskInput.maxOutputTokens, limits.maxOutputTokens),
  };

  const fn = await activeFunction(db, input.functionName, env);
  const apiKey = fn ? cosmosApiKey(fn.provider, env) : null;
  if (!fn || (!deps.client && !apiKey)) return { ok: false, error: 'unavailable' };
  // arquivo para um provedor que não lê arquivo (DeepSeek) falharia no envio: recusa antes de reservar
  if (input.attachments?.length && !(BRANDBOOK_PROVIDERS as readonly string[]).includes(fn.provider))
    return { ok: false, error: 'unavailable' };
  const perMinute = cosmosLimits(deps.settings).taskUserPerMinute;
  if (!input.staff && (await overLimit(db, input, now(), perMinute)))
    return { ok: false, error: 'rate_limited' };

  const call = (req: { system: string; message: string; maxOutputTokens: number }) => {
    const client =
      deps.client ?? createCompletionClient(fn.provider, { apiKey: apiKey!, maxRetries: 0, timeoutMs });
    return client.complete({
      model: fn.model,
      system: req.system,
      messages: [{ role: 'user', content: req.message }],
      // o pedido de cada rodada (tarefas com `execute`) também fica no teto da política
      maxOutputTokens: Math.min(req.maxOutputTokens, limits.maxOutputTokens),
      ...(input.attachments?.length ? { attachments: input.attachments } : {}),
      json: true,
      timeoutMs,
      signal: AbortSignal.timeout(timeoutMs),
      purpose: `cosmos:${input.functionName}:${input.tenantId}`,
    });
  };

  // a equipe não reserva na carteira: o teto de segurança do dia é checado aqui, antes do provedor (#2063)
  if (input.staff && (await safetyCeilingReached(db, now(), deps.settings)))
    return { ok: false, error: 'unavailable' };
  if (input.staff) {
    const usageId = await admitStaff(db, { ...input, staff: input.staff }, fn, now(), perMinute);
    if (!usageId) return { ok: false, error: 'rate_limited' };
    return runAsStaff(db, input, fn, call, usageId);
  }

  const wallet = await getWallet(db, input.tenantId);
  const rounds = Math.max(1, input.rounds ?? 1);
  const estimate = estimateTaskCredits({
    model: fn.model,
    system: input.system.repeat(rounds),
    message: input.message.repeat(rounds),
    maxOutputTokens: input.maxOutputTokens * rounds,
    extraChars: input.extraInputChars ?? 0,
    // o arquivo vai em cada rodada
    attachments: input.attachments?.length
      ? Array.from({ length: rounds }, () => input.attachments ?? []).flat()
      : undefined,
    minCredits: fn.minCredits,
    multiplier: wallet?.multiplier ?? 1,
    settings: deps.settings,
  });

  let held: { id: string; credits: number };
  try {
    held = await reserve(
      db,
      {
        tenantId: input.tenantId,
        functionName: input.functionName,
        estimatedCredits: estimate,
        scope: input.scope,
        userId: input.userId,
        ttlSeconds: taskReservationTtlSeconds(rounds, timeoutMs),
      },
      { settings: deps.settings, now: now() },
    );
  } catch (err) {
    if (isCosmosError(err)) return { ok: false, error: RESERVE_ERRORS[err.code] ?? 'unavailable' };
    throw err;
  }

  const usage = emptyUsage();
  let evaluated: { usable: boolean; value: T | null };
  try {
    evaluated = await runTask(input, call, usage);
  } catch (err) {
    // nenhuma chamada respondeu: a reserva volta inteira, ou, se o tempo esgotou (pode ter sido cobrado), fecha sem
    // débito com o custo estimado no extrato, para o teto do dia contar (#2066)
    if (!usage.answered) {
      await (
        spent(usage)
          ? settle(db, {
              tenantId: input.tenantId,
              reservationId: held.id,
              costUsd: costOf(fn.model, usage),
              model: fn.model,
              waive: true,
              metadata: { kind: input.functionName, usable: false, failed: 'timeout', estimatedCost: true },
            })
          : release(db, { tenantId: input.tenantId, reservationId: held.id })
      ).catch((e) => console.error('[cosmos] reserva da tarefa não voltou', { fn: input.functionName, e }));
      console.error('[cosmos] tarefa falhou no provedor', { fn: input.functionName, err });
      return { ok: false, error: 'failed' };
    }
    // o provedor já respondeu (e cobrou): a falha depois vira resposta que não serve, com o custo no extrato
    console.error('[cosmos] tarefa falhou depois da resposta do provedor', { fn: input.functionName, err });
    evaluated = { usable: false, value: null };
  }

  const costUsd = costOf(fn.model, usage);
  const backoff = deps.settleBackoffMs ?? [200, 800];
  let charged = 0;
  for (let attempt = 0; attempt <= backoff.length; attempt++) {
    try {
      const s = await settle(db, {
        tenantId: input.tenantId,
        reservationId: held.id,
        costUsd,
        maxCredits: held.credits,
        tokensIn: usage.inputTokens,
        tokensCached: usage.cachedInputTokens,
        tokensOut: usage.outputTokens,
        model: fn.model,
        // resposta que não serve não vira cobrança: o custo vai para o extrato, sem débito
        ...(evaluated.usable ? {} : { waive: true }),
        metadata: {
          kind: input.functionName,
          usable: evaluated.usable,
          ...(usage.estimated ? { estimatedCost: true } : {}),
          ...input.metadata,
        },
      });
      charged = s.charged;
      break;
    } catch (err) {
      if (isCosmosError(err, 'reservation_closed') || attempt === backoff.length) {
        console.error('[cosmos] acerto da tarefa falhou; fica para conciliação', {
          fn: input.functionName,
          tenantId: input.tenantId,
          reservationId: held.id,
          costUsd,
          err,
        });
        break;
      }
      await sleep(backoff[attempt]!);
    }
  }
  if (!evaluated.usable)
    return input.keepUnusable
      ? { ok: true, value: evaluated.value as T, usable: false, charged: 0 }
      : { ok: false, error: 'unreadable' };
  return { ok: true, value: evaluated.value as T, usable: true, charged };
}

/**
 * Conta os pedidos da pessoa nesta rota no último minuto e grava a linha do novo na mesma transação, sob a trava da
 * pessoa (#2620, como no assistente, #2077): em paralelo, o segundo já conta a linha do primeiro. null = no limite.
 */
async function admitStaff(
  db: Database,
  input: { tenantId: string; userId: string; staff: { route: string } },
  fn: { provider: string; model: string },
  at: Date,
  perMinute: number,
): Promise<string | null> {
  const route = input.staff.route.slice(0, 200);
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext('cosmos.staff_usage'), hashtext(${input.userId}))`,
    );
    const [recent] = await tx
      .select({ n: count() })
      .from(staffUsage)
      .where(
        and(
          eq(staffUsage.userId, input.userId),
          eq(staffUsage.route, route),
          gte(staffUsage.createdAt, new Date(at.getTime() - 60_000)),
        ),
      );
    if ((recent?.n ?? 0) >= perMinute) return null;
    const [inserted] = await tx
      .insert(staffUsage)
      .values({
        tenantId: input.tenantId,
        userId: input.userId,
        route,
        provider: fn.provider,
        model: fn.model,
        createdAt: at,
      })
      .returning({ id: staffUsage.id });
    return inserted!.id;
  });
}

async function runAsStaff<T>(
  db: Database,
  input: TaskInput<T>,
  fn: { provider: string; model: string },
  call: (req: { system: string; message: string; maxOutputTokens: number }) => Promise<CompletionResult>,
  usageId: string,
): Promise<TaskResult<T>> {
  const usage = emptyUsage();
  let evaluated: { usable: boolean; value: T } | null = null;
  let error: string | null = null;
  try {
    evaluated = await runTask(input, call, usage);
  } catch (err) {
    error = String((err as Error)?.message ?? err).slice(0, 500);
    console.error('[cosmos] tarefa da equipe falhou', { fn: input.functionName, err });
  }
  await db
    .update(staffUsage)
    .set({
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      costUsd: costOf(fn.model, usage).toFixed(6),
      // com keepUnusable, "não serve" é resultado (sem dado, número não conferido), não erro: fica 'ok' com a nota
      outcome: error || (!evaluated?.usable && !input.keepUnusable) ? 'error' : 'ok',
      error: error ?? (evaluated?.usable ? null : input.keepUnusable ? 'unusable' : 'unreadable'),
    })
    .where(eq(staffUsage.id, usageId))
    .catch((err) => console.error('[cosmos] uso da tarefa da equipe não foi registrado', err));
  if (error || !evaluated) return { ok: false, error: 'failed' };
  if (!evaluated.usable)
    return input.keepUnusable
      ? { ok: true, value: evaluated.value, usable: false, charged: 0, staff: true }
      : { ok: false, error: 'unreadable' };
  return { ok: true, value: evaluated.value, usable: true, charged: 0, staff: true };
}

/**
 * JSON da resposta do modelo: o objeto inteiro, ou o primeiro `{…}` do texto (modelo que embrulha em cerca de código
 * ou comenta antes). null se não houver objeto legível.
 */
export function parseModelJson(text: string): Record<string, unknown> | null {
  const tryParse = (s: string) => {
    try {
      const v: unknown = JSON.parse(s);
      return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };
  const direct = tryParse(text.trim());
  if (direct) return direct;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  return start >= 0 && end > start ? tryParse(text.slice(start, end + 1)) : null;
}
