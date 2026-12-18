/**
 * Live Poller (docs/07 §2.1, issue #55): cada tick faz **uma** chamada `listLive(<ligas na janela>)` com
 * prioridade LIVE (na api-sports: `fixtures?live=<ids>`, que traz placar, minuto, status e eventos de
 * todos os jogos ao vivo dessas ligas), aplica o lote pela normalização (máquina de estados,
 * *last-known-good*), calcula o diff contra o core e publica os sinais no change feed.
 *
 * Jogos que somem do `live` normalmente acabaram: o poller confirma o resultado com o detalhe
 * (`fixtures?id=`, reservado no orçamento pelo scheduler), que também grava escalações e estatísticas.
 */
import {
  isInPlay,
  isPreMatch,
  type NormalizedBatch,
  type ProviderResult,
  type SportsDataProvider,
} from '@galaxie/providers';
import { diffSnapshot, isSignificant, type EventSnapshot, type LiveChange } from './diff.js';
import { TickFencedError } from './leader-epoch.js';
import type { LiveStore } from './store.js';
import type { LiveCandidate } from './types.js';

export interface TickInput {
  now: Date;
  /** IDs (do provedor) das competições com jogo em janela ativa. */
  leagues: string[];
  /** Jogos em janela ativa, em ordem de prioridade. */
  tracked: readonly LiveCandidate[];
  /** Jogo em destaque para o detalhe ao vivo (escalações/estatísticas), quando o orçamento permite. */
  featured?: LiveCandidate | null | undefined;
  /** Máximo de chamadas de confirmação do resultado final neste tick. */
  finalizeBudget: number;
  /** Abortado quando esta cópia perde a liderança: nenhuma chamada nova ao fornecedor (líder e reserva). */
  fence?: AbortSignal | undefined;
  /**
   * Abortado no encerramento (SIGTERM): o tick termina com o que o `listLive` trouxe e não abre as chamadas de detalhe
   * (confirmação do final e destaque), que a próxima líder faz. Assim o tick mais longo no encerramento é uma chamada
   * (`APISPORTS_LIVE_TIMEOUT_MS`, 30 s) mais a gravação (30 s de consulta no perfil `live`), e cabe na espera do
   * scheduler (`SCHEDULER_STOP_WAIT_SECONDS` 70) e no `stop_grace_period` (75 s) do serviço `live`.
   */
  stop?: AbortSignal | undefined;
}

export interface TickReport {
  at: Date;
  leagues: string[];
  outcome: 'ok' | 'empty' | 'error';
  error?: { kind: string; message: string; retryable: boolean } | undefined;
  /** Chamadas que (provavelmente) gastaram cota: rede e erros do fornecedor; cache e bloqueios não. */
  calls: number;
  /** Eventos no lote do live. */
  events: number;
  changes: LiveChange[];
  published: number;
  /** Eventos marcados como stale (last-known-good) por falha da fonte. */
  staleMarked: number;
  /** Saíram do live nesta chamada (provavelmente encerrados). */
  vanished: string[];
  /** Confirmados pelo detalhe. */
  finalized: string[];
  featured?: string | undefined;
}

export interface LivePollerOptions {
  sport: string;
  jobId?: string | undefined;
  /** Publica também mudanças só de relógio (padrão: false — o minuto muda a cada tick). */
  publishClock?: boolean | undefined;
  /** Tentativas de confirmar o resultado de um jogo que saiu do live (espaçadas por `FINALIZE_BACKOFF_MS`). */
  maxFinalizeAttempts?: number | undefined;
  /** O detalhe confirmou um jogo encerrado (ex.: marcar o cursor do detalhe para o sync diário não repetir). */
  onDetailFetched?: ((providerEventId: string, at: Date) => void | Promise<void>) | undefined;
}

export function spent(result: ProviderResult): number {
  if (result.calls !== undefined) return result.calls;
  if (result.status !== 'error') return result.source === 'network' ? 1 : 0;
  // bloqueios locais (cota do Governor, plano) não saem para a rede
  return result.error.kind === 'quota' || result.error.kind === 'plan' ? 0 : 1;
}

/**
 * Espera antes de cada nova tentativa de confirmar o resultado. O jogo sai do `live` antes de o detalhe
 * virar FT/AET/PEN (na disputa de pênaltis, minutos antes): três tentativas seguidas no mesmo minuto
 * desistiam cedo demais e o jogo ficava "ao vivo" para sempre.
 */
export const FINALIZE_BACKOFF_MS = [0, 60_000, 2 * 60_000, 5 * 60_000, 10 * 60_000, 20 * 60_000, 30 * 60_000];

/**
 * Jogo que o relógio pôs em andamento e a fonte ainda dá como não iniciado (`NS` no detalhe, fora do `live`): não
 * acabou, então não entra no backoff da confirmação, que chega a 20 e 30 min entre buscas e deixava o placar parado
 * (docs/postmortems/2026-10-31-ao-vivo-parado.md). Volta a ser conferido neste ritmo, sem gastar tentativa, até entrar
 * no `live`, ser adiado ou sair do plano. Abaixo dos 10 min do `LiveEventStale`.
 */
export const NOT_STARTED_RECHECK_MS = 5 * 60_000;

/** Tentativas de confirmar o resultado de um jogo (entram no bastão entre líder e reserva). */
export interface FinalizeAttempt {
  attempts: number;
  nextAt: number;
  /** O último detalhe dizia que o jogo não começou: conferido em `NOT_STARTED_RECHECK_MS`, depois dos que acabaram. */
  notStarted?: boolean;
}

/** Depois disto a tentativa já não decide nada: o backoff inteiro cabe com folga e o jogo saiu do plano. */
const FINALIZE_MEMORY_MS = 24 * 3_600_000;

/** Os jogos acompanhados e os dias (UTC) em que começaram: o que atravessa a meia-noite segue na lista da véspera. */
function trackedQuery(tracked: readonly LiveCandidate[]): { dates: string[]; eventIds: string[] } {
  const known = tracked.filter((c) => c.providerEventId);
  return {
    dates: [...new Set(known.map((c) => c.startsAt.toISOString().slice(0, 10)))].sort(),
    eventIds: known.map((c) => c.providerEventId!),
  };
}

export class LivePoller {
  private readonly finalizeAttempts = new Map<string, FinalizeAttempt>();

  constructor(
    private readonly provider: SportsDataProvider,
    private readonly store: LiveStore,
    private readonly options: LivePollerOptions,
  ) {}

  /** Tentativas ainda úteis, para a próxima líder não repetir a confirmação que esta já fez. */
  exportFinalizeAttempts(now: Date): Record<string, FinalizeAttempt> {
    const out: Record<string, FinalizeAttempt> = {};
    for (const [id, state] of this.finalizeAttempts)
      if (state.nextAt > now.getTime() - FINALIZE_MEMORY_MS) out[id] = state;
    return out;
  }

  restoreFinalizeAttempts(saved: Record<string, FinalizeAttempt>): void {
    for (const [id, state] of Object.entries(saved)) this.finalizeAttempts.set(id, state);
  }

  private callOptions() {
    return { priority: 'LIVE' as const, ...(this.options.jobId ? { jobId: this.options.jobId } : {}) };
  }

  /**
   * Esquece as tentativas que já não decidem nada (#2052): jogo abandonado depois do teto de tentativas nunca sai pelo
   * caminho normal e ficaria no mapa enquanto o `live-run` estivesse no ar.
   */
  private pruneFinalizeAttempts(now: Date): void {
    const cutoff = now.getTime() - FINALIZE_MEMORY_MS;
    for (const [id, state] of this.finalizeAttempts)
      if (state.nextAt <= cutoff) this.finalizeAttempts.delete(id);
  }

  /** Quantas tentativas o poller guarda (testes). */
  finalizeAttemptsSize(): number {
    return this.finalizeAttempts.size;
  }

  async tick(input: TickInput): Promise<TickReport> {
    this.pruneFinalizeAttempts(input.now);
    const { sport } = this.options;
    const providerId = this.provider.id;
    const leagues = new Set(input.leagues);
    const inPlay = input.tracked.filter((c) => c.providerEventId && isInPlay(c.status));
    const { fence } = input;

    if (fence?.aborted) throw new TickFencedError();
    const result = await this.provider.listLive(sport, input.leagues, {
      ...this.callOptions(),
      // fora do futebol a fonte devolve o dia inteiro de todas as ligas: só os acompanhados entram no lote
      ...(sport === 'football' ? {} : trackedQuery(input.tracked)),
    });
    let calls = spent(result);
    // resposta de quem já não é líder: a outra cópia pode estar gravando o mesmo jogo
    if (fence?.aborted) throw new TickFencedError();

    // Primeiro tudo o que vai ao fornecedor; depois a escrita, numa transação só (`atomic`): sem rede com a
    // transação aberta e sem meio-termo na troca de líder, em que o core muda e o gol não é publicado.

    if (result.status === 'error' && result.error.kind === 'parse_error') {
      // a fonte respondeu e a normalização falhou (#2027): é bug nosso, o placar não fica stale por isso
      return {
        at: input.now,
        leagues: input.leagues,
        outcome: 'error',
        error: result.error,
        calls,
        events: 0,
        changes: [],
        published: 0,
        staleMarked: 0,
        vanished: [],
        finalized: [],
      };
    }

    if (result.status === 'error') {
      // a fonte falhou: last-known-good (mantém o placar, marca stale) para o que estava em andamento
      const ids = inPlay.map((c) => c.providerEventId!);
      const { staleMarked, changes, published } = await this.store.atomic(async (store) => {
        const before = await store.snapshots(providerId, sport, ids);
        const staleMarked = await store.applyFailure({
          provider: providerId,
          sport,
          providerEventIds: ids,
          at: result.fetchedAt,
          reason: result.error.kind,
        });
        const after = await store.snapshots(providerId, sport, ids);
        const changes = this.diff(before, after);
        const published = await store.publish(changes.filter((c) => isSignificant(c)));
        return { staleMarked, changes, published };
      });
      return {
        at: input.now,
        leagues: input.leagues,
        outcome: 'error',
        error: result.error,
        calls,
        events: 0,
        changes,
        published,
        staleMarked,
        vanished: [],
        finalized: [],
      };
    }

    const batchIds = result.batch.events.map((e) => e.id);
    const returned = new Set(batchIds);
    // começou de fato: quando sair do live, a confirmação do resultado começa do zero
    for (const id of batchIds)
      if (this.finalizeAttempts.get(id)?.notStarted) this.finalizeAttempts.delete(id);
    const marked = (id: string) => this.finalizeAttempts.get(id)?.notStarted === true;
    // Em andamento só pelo relógio (a fonte nunca confirmou), ou já marcado como não iniciado: a resposta NS isenta a
    // tentativa. Jogo que a fonte já deu como em campo e "volta" a NS segue o backoff normal (a máquina de estados
    // recusa essa volta sem mudança de horário, e a isenção o conferiria a cada 5 min até sair do plano).
    const clockStarted = new Set(
      inPlay.filter((c) => c.statusSource === 'temporal').map((c) => c.providerEventId!),
    );
    // A resposta NS devolve o jogo a `starting` (fora de `inPlay`): marcado, ele continua conferido em
    // `NOT_STARTED_RECHECK_MS`, senão só voltaria quando o relógio o pusesse em andamento de novo, depois do limite do
    // `LiveEventStale`, e o status ficaria oscilando entre `live` e `starting` no change feed.
    const waiting = input.tracked.filter(
      (c) => c.providerEventId && isPreMatch(c.status) && marked(c.providerEventId),
    );
    // os que acabaram primeiro: o orçamento de confirmação não fica com quem a fonte ainda nem começou
    const vanished = [...inPlay, ...waiting]
      .filter((c) => c.providerCompetitionId && leagues.has(c.providerCompetitionId))
      .map((c) => c.providerEventId!)
      .filter((id) => !returned.has(id))
      .sort((a, b) => Number(marked(a)) - Number(marked(b)));
    const featuredId =
      input.featured?.providerEventId && !vanished.includes(input.featured.providerEventId)
        ? input.featured.providerEventId
        : undefined;
    const ids = [...new Set([...batchIds, ...vanished, ...(featuredId ? [featuredId] : [])])];

    // confirmação do resultado de quem saiu do live (1 chamada por jogo, reservada no orçamento)
    const details: NormalizedBatch[] = [];
    const confirmed: { id: string; at: Date }[] = [];
    let budget = input.finalizeBudget;
    const maxAttempts = this.options.maxFinalizeAttempts ?? FINALIZE_BACKOFF_MS.length;
    for (const id of vanished) {
      if (budget <= 0 || input.stop?.aborted) break;
      const state = this.finalizeAttempts.get(id) ?? { attempts: 0, nextAt: 0 };
      if (state.attempts >= maxAttempts || input.now.getTime() < state.nextAt) continue;
      const attempts = state.attempts + 1;
      const wait = FINALIZE_BACKOFF_MS[Math.min(attempts, FINALIZE_BACKOFF_MS.length - 1)]!;
      const backoff = { attempts, nextAt: input.now.getTime() + wait };
      // o marcado conserva a marca até o detalhe dizer outra coisa: um erro ou uma resposta vazia não o tiram da
      // conferência de 5 em 5 min (fora de `inPlay`, ele só volta por `waiting`)
      this.finalizeAttempts.set(
        id,
        state.notStarted
          ? {
              attempts: state.attempts,
              nextAt: input.now.getTime() + NOT_STARTED_RECHECK_MS,
              notStarted: true,
            }
          : backoff,
      );
      budget -= 1;
      if (fence?.aborted) throw new TickFencedError();
      const detail = await this.provider.getEventDetail(sport, id, this.callOptions());
      calls += spent(detail);
      if (detail.status !== 'ok') continue;
      details.push(detail.batch);
      const ev = detail.batch.events.find((e) => e.id === id);
      const status = ev?.observation.status;
      if (status === 'finished') confirmed.push({ id, at: detail.fetchedAt });
      else if (status && isPreMatch(status) && (clockStarted.has(id) || state.notStarted))
        // a tentativa não conta: o backoff é para o jogo que acabou e demora a virar FT
        this.finalizeAttempts.set(id, {
          attempts: state.attempts,
          nextAt: input.now.getTime() + NOT_STARTED_RECHECK_MS,
          notStarted: true,
        });
      // a fonte começou o jogo marcado (ou deu outro desfecho): daqui em diante, a confirmação normal
      else if (status && state.notStarted) this.finalizeAttempts.set(id, backoff);
    }

    // detalhe ao vivo do jogo em destaque (escalações, estatísticas) — só quando o plano permite
    let featured: string | undefined;
    if (featuredId && !input.stop?.aborted) {
      if (fence?.aborted) throw new TickFencedError();
      const detail = await this.provider.getEventDetail(sport, featuredId, this.callOptions());
      calls += spent(detail);
      if (detail.status === 'ok') {
        details.push(detail.batch);
        featured = featuredId;
      }
    }

    if (fence?.aborted) throw new TickFencedError();
    const { changes, published } = await this.store.atomic(async (store) => {
      const before = await store.snapshots(providerId, sport, ids);
      if (result.status === 'ok') await store.applyBatch(result.batch);
      for (const batch of details) await store.applyBatch(batch);
      const after = await store.snapshots(providerId, sport, ids);
      const changes = this.diff(before, after);
      const published = await store.publish(
        changes.filter((c) => this.options.publishClock || isSignificant(c)),
      );
      return { changes, published };
    });

    // gravado: o que vem agora acompanha o que entrou no core, mesmo se a trava tiver caído nesse meio-tempo
    const finalized: string[] = [];
    for (const { id, at } of confirmed) {
      finalized.push(id);
      await this.options.onDetailFetched?.(id, at);
    }
    const done = changes.filter((c) => c.finished);
    if (done.length) await this.store.onFinished?.(done);
    for (const c of done) this.finalizeAttempts.delete(c.providerEventId);

    return {
      at: input.now,
      leagues: input.leagues,
      outcome: result.status,
      calls,
      events: batchIds.length,
      changes,
      published,
      staleMarked: 0,
      vanished,
      finalized,
      featured,
    };
  }

  private diff(before: Map<string, EventSnapshot>, after: Map<string, EventSnapshot>): LiveChange[] {
    const out: LiveChange[] = [];
    for (const [id, snap] of after) {
      const change = diffSnapshot(before.get(id), snap, { goals: this.options.sport === 'football' });
      if (change) out.push(change);
    }
    return out;
  }
}
