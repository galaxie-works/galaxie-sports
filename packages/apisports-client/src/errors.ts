import type { Outcome, Priority } from './types.js';

/** A chamada chegou ao fornecedor e voltou com erro (já registrada no ledger e no raw). */
export class ApiSportsError extends Error {
  constructor(
    readonly outcome: Outcome,
    readonly details: unknown,
    readonly requestHash: string,
    /** Status HTTP da resposta; sem ele, a chamada nem teve resposta (rede caiu, timeout). */
    readonly statusCode?: number,
  ) {
    super(`api-sports respondeu ${outcome}: ${JSON.stringify(details)}`);
    this.name = 'ApiSportsError';
  }
}

/** Bloqueada antes de sair: violaria uma restrição conhecida do plano (não gasta cota). */
export class PlanViolationError extends Error {
  constructor(
    readonly rule: string,
    message: string,
  ) {
    super(message);
    this.name = 'PlanViolationError';
  }
}

/** Outra chamada idêntica (mesmo request hash) já está em andamento — aguarde o resultado dela no raw. */
export class RequestInFlightError extends Error {
  constructor(readonly requestHash: string) {
    super(`Requisição ${requestHash.slice(0, 12)}… já em andamento`);
    this.name = 'RequestInFlightError';
  }
}

/** Negada pelo Quota Governor: o orçamento da prioridade (e o que ela pode emprestar) acabou. */
export class QuotaExceededError extends Error {
  constructor(
    readonly api: string,
    readonly priority: Priority,
    readonly reason: string,
  ) {
    super(`Cota negada para ${api}/${priority}: ${reason}`);
    this.name = 'QuotaExceededError';
  }
}

/** Modo offline (sem chave): a resposta não está no raw e o cliente não pode chamar o fornecedor. */
export class OfflineMissError extends Error {
  constructor(
    readonly endpoint: string,
    readonly params: Record<string, string>,
  ) {
    super(`Modo offline: ${endpoint}?${new URLSearchParams(params).toString()} não está no raw`);
    this.name = 'OfflineMissError';
  }
}
