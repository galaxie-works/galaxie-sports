/**
 * Crédito da conta de IA: a mesma checagem do deploy (infra/vps-telemetry/deploy.sh), feita pelo
 * scheduler dos agentes, que tem a chave. Uma chamada mínima (~20 tokens) ao modelo leve do provedor
 * efetivo, de hora em hora; o resultado vai para ops.runtime_check, aparece no painel de Operação e vira
 * a métrica galaxie_ai_credit_check (alerta AiCreditExhausted). Com a IA desligada (AI_STATUS=off,
 * inclusive pelo painel) não chama o provedor: `warn` com o código `ai_off`.
 *
 * `fail` = a IA está parada até alguém agir: conta sem crédito (402, ou 429/400 com o código ou a mensagem
 * de cota/billing, a mesma regra de services/ai-agents/src/llm/errors.ts) ou chave recusada (401/403).
 * Limite de taxa (429 sem esses sinais), erro do provedor e falha de rede ficam em `warn`.
 *
 * DeepSeek: a API tem o saldo (`GET /user/balance`), então a checagem lê o saldo em vez de gastar uma
 * chamada; `is_available: false` (saldo zerado) vale como o 402 de saldo insuficiente da própria API.
 */

import {
  AI_FUNCTIONS,
  AI_PROVIDER_KEY_ENV,
  aiProvidersInUse,
  defaultModelOf,
  isAiProvider,
} from '@galaxie/runtime-config';

export type CreditStatus = 'pass' | 'warn' | 'fail';

export interface CreditCheckDetail {
  /** ok | no_key | ai_off | http | network */
  code: 'ok' | 'no_key' | 'ai_off' | 'http' | 'network';
  provider: string;
  model: string;
  /** Status HTTP e código de erro do provedor (ex.: 429 insufficient_quota). */
  http?: number;
  error?: string;
  /** Por que a checagem falhou: sem crédito no provedor ou chave recusada. */
  reason?: 'no_credit' | 'auth';
  /** Saldo informado pelo provedor, quando a API tem (DeepSeek), ex.: `USD 12.30`. */
  balance?: string;
  /** Com mais de um provedor em uso (#1439): o resultado de cada um; o detalhe acima é o do pior. */
  providers?: Array<
    Pick<CreditCheckDetail, 'provider' | 'model' | 'code' | 'reason'> & { status: CreditStatus }
  >;
}

export interface CreditCheckResult {
  status: CreditStatus;
  detail: CreditCheckDetail;
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const NO_CREDIT_CODES = ['insufficient_quota', 'credit_balance_exhausted', 'billing_hard_limit_reached'];
const NO_CREDIT_TEXT =
  /no credits remaining|insufficient_quota|insufficient balance|credit balance is too low|exceeded your current quota|prepayment credits are depleted/i;

/** Resposta de erro que deixa a IA parada até alguém recarregar a conta ou trocar a chave. */
function failureReason(http: number, codes: string[], message: string): CreditCheckDetail['reason'] {
  if (http === 401 || http === 403) return 'auth';
  if (http === 402) return 'no_credit';
  if (
    (http === 429 || http === 400) &&
    (codes.some((c) => NO_CREDIT_CODES.includes(c)) || NO_CREDIT_TEXT.test(message))
  )
    return 'no_credit';
  return undefined;
}

export const DEEPSEEK_BALANCE_URL = 'https://api.deepseek.com/user/balance';

interface DeepSeekBalance {
  is_available?: boolean;
  balance_infos?: Array<{ currency?: string; total_balance?: string }>;
}

/** Saldo da DeepSeek: sem saldo (`is_available: false`) é falha, como o 402 da API. */
function deepSeekResult(body: DeepSeekBalance, provider: string, model: string): CreditCheckResult {
  const balance = (body.balance_infos ?? [])
    .filter((b) => b.currency && b.total_balance !== undefined)
    .map((b) => `${b.currency} ${b.total_balance}`)
    .join(', ');
  const extra = balance ? { balance } : {};
  return body.is_available === false
    ? {
        status: 'fail',
        detail: {
          code: 'http',
          provider,
          model,
          http: 402,
          error: 'insufficient_balance',
          reason: 'no_credit',
          ...extra,
        },
      }
    : { status: 'pass', detail: { code: 'ok', provider, model, ...extra } };
}

export async function checkAiCredit(
  env: NodeJS.ProcessEnv,
  fetchImpl: Fetch = fetch,
  timeoutMs = 20_000,
): Promise<CreditCheckResult> {
  const provider = env.AI_PROVIDER?.trim().toLowerCase() || 'openai';
  const model =
    env.AI_MODEL_LIGHT?.trim() || (isAiProvider(provider) ? defaultModelOf(provider, 'light') : '');
  if (env.AI_STATUS?.trim().toLowerCase() === 'off')
    return { status: 'warn', detail: { code: 'ai_off', provider, model } };
  const key =
    env[isAiProvider(provider) ? AI_PROVIDER_KEY_ENV[provider] : AI_PROVIDER_KEY_ENV.openai]?.trim();
  if (!key) return { status: 'warn', detail: { code: 'no_key', provider, model } };

  const request: [string, RequestInit] =
    provider === 'deepseek'
      ? [DEEPSEEK_BALANCE_URL, { method: 'GET', headers: { authorization: `Bearer ${key}` } }]
      : provider === 'gemini'
        ? [
            `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
            {
              method: 'POST',
              headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
              body: JSON.stringify({
                contents: [{ parts: [{ text: 'ok' }] }],
                generationConfig: { maxOutputTokens: 1 },
              }),
            },
          ]
        : provider === 'anthropic'
          ? [
              'https://api.anthropic.com/v1/messages',
              {
                method: 'POST',
                headers: {
                  'x-api-key': key,
                  'anthropic-version': '2023-06-01',
                  'content-type': 'application/json',
                },
                body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: 'user', content: 'ok' }] }),
              },
            ]
          : [
              'https://api.openai.com/v1/responses',
              {
                method: 'POST',
                headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
                body: JSON.stringify({ model, input: 'ok', max_output_tokens: 16 }),
              },
            ];

  try {
    const res = await fetchImpl(request[0], { ...request[1], signal: AbortSignal.timeout(timeoutMs) });
    if (res.ok)
      return provider === 'deepseek'
        ? deepSeekResult((await res.json().catch(() => ({}))) as DeepSeekBalance, provider, model)
        : { status: 'pass', detail: { code: 'ok', provider, model } };
    // Gemini: { error: { code: 429, status: 'RESOURCE_EXHAUSTED' } }; OpenAI/Anthropic: code ou type em texto
    const body = (await res.json().catch(() => ({}))) as {
      error?: { code?: string | number; type?: string; status?: string; message?: string };
    };
    const code = typeof body.error?.code === 'string' ? body.error.code : '';
    const error = code || body.error?.type || body.error?.status || '';
    const reason = failureReason(
      res.status,
      [code, body.error?.type ?? ''].filter(Boolean),
      typeof body.error?.message === 'string' ? body.error.message : '',
    );
    return {
      status: reason ? 'fail' : 'warn',
      detail: {
        code: 'http',
        provider,
        model,
        http: res.status,
        ...(error ? { error } : {}),
        ...(reason ? { reason } : {}),
      },
    };
  } catch (err) {
    return {
      status: 'warn',
      detail: {
        code: 'network',
        provider,
        model,
        error: err instanceof Error ? err.message.slice(0, 200) : String(err),
      },
    };
  }
}

const SEVERITY: Record<CreditStatus, number> = { pass: 0, warn: 1, fail: 2 };

/** Agentes desligados em AI_AGENT_STATUS (`agente=off`): as funções só deles não contam. */
function agentsOff(env: NodeJS.ProcessEnv): Set<string> {
  return new Set(
    (env.AI_AGENT_STATUS ?? '')
      .split(/[\s,]+/)
      .map((p) => p.split('='))
      .filter(([, v]) => v?.trim().toLowerCase() === 'off')
      .map(([k]) => k!.trim()),
  );
}

/**
 * Crédito de cada provedor em uso pelos agentes (#1439): o AI_PROVIDER global e o de cada função ligada (provedor e
 * modelo escolhidos em Ajustes → IA). Uma conta sem saldo num provedor que só uma função usa também acende o alerta.
 * O resultado é o pior; `detail.providers` traz todos quando há mais de um.
 */
export async function checkAiCreditAll(
  env: NodeJS.ProcessEnv,
  fetchImpl: Fetch = fetch,
  timeoutMs = 20_000,
): Promise<CreditCheckResult> {
  const off = agentsOff(env);
  const global = env.AI_PROVIDER?.trim().toLowerCase() || 'openai';
  const live = AI_FUNCTIONS.filter((f) => !f.agents.every((a) => off.has(a)));
  const providers = aiProvidersInUse(
    env,
    live.map((f) => f.id),
  );
  if (!providers.includes(global as never) || providers.length <= 1)
    return checkAiCredit(env, fetchImpl, timeoutMs);
  const results = await Promise.all(
    providers.map((p) =>
      checkAiCredit(
        // outro provedor: o AI_MODEL_LIGHT é do global, então vale o modelo leve padrão do provedor
        p === global ? env : { ...env, AI_PROVIDER: p, AI_MODEL_LIGHT: undefined },
        fetchImpl,
        timeoutMs,
      ),
    ),
  );
  const worst = results.reduce((a, b) => (SEVERITY[b.status] > SEVERITY[a.status] ? b : a));
  return {
    status: worst.status,
    detail: {
      ...worst.detail,
      providers: results.map((r) => ({
        provider: r.detail.provider,
        model: r.detail.model,
        code: r.detail.code,
        status: r.status,
        ...(r.detail.reason ? { reason: r.detail.reason } : {}),
      })),
    },
  };
}

/**
 * Heartbeat da página de status pública (Better Stack, `AI_HEARTBEAT_URL`): `pass` bate o ponto, `fail`
 * avisa a falha na hora (`/fail`). `warn` (limite de taxa, rede, IA desligada, sem chave) não manda nada:
 * um soluço não acende a página, e a IA parada por mais tempo que a tolerância do heartbeat acende sozinha.
 * Falha ao chamar a Better Stack só vai para o log: nunca derruba a checagem.
 */
export async function reportAiHeartbeat(
  url: string | undefined,
  status: CreditStatus,
  fetchImpl: Fetch = fetch,
  timeoutMs = 10_000,
): Promise<'sent' | 'skipped'> {
  const base = url?.trim().replace(/\/+$/, '');
  if (!base || status === 'warn') return 'skipped';
  const res = await fetchImpl(status === 'fail' ? `${base}/fail` : base, {
    method: 'GET',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`heartbeat respondeu ${res.status}`);
  return 'sent';
}
