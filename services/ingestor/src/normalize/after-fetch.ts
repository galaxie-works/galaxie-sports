/**
 * Gancho `afterFetch` que leva cada resposta buscada pelos jobs direto ao core (issue #14 e #19):
 * o detalhe das partidas (`fixtures?id=`/`ids=` → `event_incident`, escalações, estatísticas e jogadores
 * em `football_fixture.detail`), as agendas (`fixtures?date=`), times, elencos e tabelas. Usa a mesma
 * normalização do `normalize:football` (idempotente), com o instante da coleta original como observação
 * — uma resposta antiga do cache nunca sobrescreve um estado mais novo.
 *
 * Palpites, odds e casas de apostas (`/predictions`, `/odds`, `/odds/bookmakers`, de qualquer esporte) vão para
 * `core.event_prediction` / `core.event_odds` / `core.bookmaker` pelo gravador próprio (`upsertMarkets`).
 *
 * Falha na normalização não derruba o job: o raw já está gravado, a resposta entra em `ops.normalize_failure` (o
 * normalize do esporte a tenta de novo uma vez por dia, mesmo abaixo do cursor ou vinda do cache) e o job sai
 * `partial` com `normalize.errors` nas estatísticas (`afterRun`).
 */
import { and, desc, eq, sql } from 'drizzle-orm';
import { apiResponse, normalizeFailure, type Database } from '@galaxie/db';
import {
  MARKETS_ENDPOINTS,
  normalizeFootballEnvelope,
  normalizeMarketsEnvelope,
  normalizeSportEnvelope,
  type ApiSportsOtherSport,
  type EnvelopeLike,
} from '@galaxie/providers';
import {
  addMarketsStats,
  addStats,
  emptyMarketsStats,
  emptyStats,
  upsertBatch,
  upsertMarkets,
  type MarketsStats,
  type UpsertOptions,
  type UpsertStats,
} from '@galaxie/core-writer';
import type { AfterFetch, FetchedRequest, RunOutcome } from '../jobs/runtime/runner.js';

export interface NormalizeAfterFetchOptions extends UpsertOptions {
  /** Endpoints normalizados (padrão: todos os do futebol que alimentam o core). */
  endpoints?: readonly string[] | undefined;
  onError?: ((err: unknown, endpoint: string, params: Record<string, string>) => void) | undefined;
  /**
   * Também normaliza as respostas dos outros 11 esportes (`normalizeSportEnvelope`), sem esperar o
   * `normalize-sports` de hora em hora. Só a lista do dia (`/games`, `/fights`, `/races`) entra aqui; o resto
   * continua com o job de normalização.
   */
  otherSports?: boolean | undefined;
}

/** Endpoints dos outros esportes normalizados direto no gancho (a lista do dia). */
const OTHER_SPORT_LIST_ENDPOINTS = new Set(['/games', '/fights', '/races']);
const MARKETS = new Set<string>(MARKETS_ENDPOINTS);

export interface NormalizeAfterFetchReport {
  responses: number;
  normalized: number;
  empty: number;
  skipped: number;
  errors: number;
  stats: UpsertStats;
  /** Palpites, odds e casas gravados. */
  markets: MarketsStats;
}

/**
 * Põe a resposta que falhou no gancho em `ops.normalize_failure`, já em poison: o normalize do esporte a tenta de
 * novo uma vez por dia (`NORMALIZE_POISON_RETRY_MS`), mesmo abaixo do cursor ou vinda do cache, e a resolve quando
 * passar. Sem a linha no raw (retenção), não há o que reprocessar.
 */
export async function noteAfterFetchFailure(
  db: Database,
  request: Pick<FetchedRequest, 'sport' | 'endpoint' | 'requestHash'>,
  error: unknown,
  provider = 'api-sports',
): Promise<void> {
  const [row] = await db
    .select({ id: apiResponse.id })
    .from(apiResponse)
    .where(
      and(
        eq(apiResponse.provider, provider),
        eq(apiResponse.sport, request.sport),
        eq(apiResponse.endpoint, request.endpoint),
        eq(apiResponse.requestHash, request.requestHash),
      ),
    )
    .orderBy(desc(apiResponse.fetchedAt))
    .limit(1);
  if (!row) return;
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 2000);
  const nf = normalizeFailure;
  await db
    .insert(normalizeFailure)
    .values({
      provider,
      sport: request.sport,
      rawId: Number(row.id),
      endpoint: request.endpoint,
      error: message,
      poisonedAt: sql`now()`,
    })
    .onConflictDoUpdate({
      target: [nf.provider, nf.sport, nf.rawId],
      set: {
        attempts: sql`case when ${nf.resolvedAt} is not null then 1 else ${nf.attempts} + 1 end`,
        error: sql`excluded.error`,
        lastFailedAt: sql`now()`,
        poisonedAt: sql`coalesce(${nf.poisonedAt}, now())`,
        resolvedAt: sql`null`,
      },
    });
}

/** O que o gancho soma ao `ops.job_run` do job: as contas da normalização e `partial` quando alguma falhou. */
export function normalizeRunOutcome(report: NormalizeAfterFetchReport): RunOutcome {
  return {
    stats: {
      normalize: {
        responses: report.responses,
        normalized: report.normalized,
        empty: report.empty,
        skipped: report.skipped,
        errors: report.errors,
      },
    },
    ...(report.errors > 0
      ? { degraded: `${report.errors} resposta(s) não normalizadas (ops.normalize_failure)` }
      : {}),
  };
}

export function normalizeAfterFetch(
  db: Database,
  options: NormalizeAfterFetchOptions = {},
): {
  afterFetch: AfterFetch;
  report: () => NormalizeAfterFetchReport;
  afterRun: () => RunOutcome;
} {
  const report: NormalizeAfterFetchReport = {
    responses: 0,
    normalized: 0,
    empty: 0,
    skipped: 0,
    errors: 0,
    stats: emptyStats(),
    markets: emptyMarketsStats(),
  };
  const allowed = options.endpoints ? new Set(options.endpoints) : null;
  const fail = async (err: unknown, request: FetchedRequest, record = true) => {
    report.errors += 1;
    options.onError?.(err, request.endpoint, request.params);
    // registrar a falha não pode derrubar o job: o pior caso é o comportamento de antes (só o contador)
    if (record)
      await noteAfterFetchFailure(db, request, err).catch((e: unknown) =>
        options.onError?.(e, request.endpoint, request.params),
      );
  };
  // o afterRun é lido no fim de cada runJob; a mesma instância serve a vários (um por esporte no espelho e no
  // pós-jogo): cada execução recebe só o que mudou desde a leitura anterior
  let seen: NormalizeAfterFetchReport = { ...report, stats: emptyStats(), markets: emptyMarketsStats() };
  const afterRun = (): RunOutcome => {
    const delta: NormalizeAfterFetchReport = {
      ...report,
      responses: report.responses - seen.responses,
      normalized: report.normalized - seen.normalized,
      empty: report.empty - seen.empty,
      skipped: report.skipped - seen.skipped,
      errors: report.errors - seen.errors,
    };
    seen = { ...report };
    return normalizeRunOutcome(delta);
  };
  const afterFetch: AfterFetch = async (envelope, request) => {
    report.responses += 1;
    if (MARKETS.has(request.endpoint) && (!allowed || allowed.has(request.endpoint))) {
      try {
        const normalized = normalizeMarketsEnvelope(
          request.sport,
          request.endpoint,
          envelope as EnvelopeLike,
          request.fetchedAt,
          request.params,
        );
        if (!normalized) report.skipped += 1;
        else if (normalized.items === 0) report.empty += 1;
        else {
          report.markets = addMarketsStats(report.markets, await upsertMarkets(db, normalized.batch));
          report.normalized += 1;
        }
      } catch (err) {
        // mercados não têm normalize que reprocesse a falha (e o normalize do esporte a daria por resolvida sem
        // ler): só conta, e a próxima busca do mercado grava de novo
        await fail(err, request, false);
      }
      return;
    }
    const other =
      request.sport !== 'football' &&
      !!options.otherSports &&
      OTHER_SPORT_LIST_ENDPOINTS.has(request.endpoint);
    if ((request.sport !== 'football' && !other) || (allowed && !allowed.has(request.endpoint))) {
      report.skipped += 1;
      return;
    }
    try {
      const normalized = other
        ? normalizeSportEnvelope(
            request.sport as ApiSportsOtherSport,
            request.endpoint,
            envelope as EnvelopeLike,
            request.fetchedAt,
            request.params,
          )
        : normalizeFootballEnvelope(
            request.endpoint,
            envelope as EnvelopeLike,
            request.fetchedAt,
            request.params,
          );
      if (!normalized) {
        report.skipped += 1;
        return;
      }
      // resposta vazia não é dado novo: mantém o último estado válido
      if (normalized.items === 0) {
        report.empty += 1;
        return;
      }
      report.stats = addStats(report.stats, await upsertBatch(db, normalized.batch, options));
      report.normalized += 1;
    } catch (err) {
      await fail(err, request);
    }
  };
  return { afterFetch, report: () => report, afterRun };
}
