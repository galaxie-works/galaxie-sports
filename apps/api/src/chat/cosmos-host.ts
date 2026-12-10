/**
 * A Cosmos como anfitriã da Sala do Jogo (#1828). Com muitas salas abertas ao mesmo tempo, a equipe do cliente não
 * conduz todas: onde a Cosmos está ligada (na sala ou no padrão do cliente), ela publica o destaque do anfitrião nos
 * lances do jogo (início, gol, vermelho, VAR, intervalo, fim), com o selo de anfitrião e o nome da marca.
 *
 * - **Gatilho:** cada mensagem do jogo que o `ChatGameFeed` grava pela primeira vez. A gravação já é única entre as
 *   cópias da API, e o destaque também (`cosmos_key`, um por lance e sala).
 * - **Texto:** a frase pronta do lance (`gameText`, a mesma do lance a lance), no idioma padrão do cliente. Sem IA.
 * - **O humano manda:** a sala em que alguém da equipe publicou destaque ou lançou enquete nos últimos 10 min fica
 *   com ele; a Cosmos volta depois.
 * - **Gol anulado:** o destaque da Cosmos daquele gol sai do ar. **Lance corrigido** (placar acertado): o destaque
 *   dela é regravado. Publicar, regravar e tirar do ar o mesmo lance fazem fila entre as cópias da API.
 * - **Enquetes nos momentos do jogo:** no início, a cada gol que vale e no intervalo, a Cosmos lança uma enquete curta
 *   com frase pronta e os times do jogo (`cosmosMomentPoll`), onde as enquetes automáticas das salas estão ligadas.
 *   Uma da Cosmos aberta por sala de cada vez.
 * - **Resumo no intervalo e no fim** (decisão do Wagner, 04/12): depois da frase pronta, a Cosmos escreve um resumo
 *   curto do jogo com o modelo (função `chat.host_summary`, paga pela carteira de cada cliente, no tom da marca) e
 *   publica como outro destaque. Sem saldo, com a Cosmos desligada no cliente ou com a resposta recusada, a sala fica
 *   só com a frase pronta. Roda fora do reconcile (o modelo demora): o lance a lance não espera. Cada sala toma a vez
 *   antes da chamada (duas cópias da API não cobram duas vezes), e um lance corrigido depois (placar acertado, gol
 *   anulado) tira do ar o resumo escrito com os fatos velhos e pede outro.
 * - **Quem recebe (#2409):** os clientes com o `live_chat` pelos direitos do acordo e em estado com acesso
 *   (`FanTenantAccess`), não pelas colunas do tenant: módulo retirado ou trial vencido não recebe destaque, enquete
 *   nem resumo; módulo concedido recebe.
 */
import { createHash } from 'node:crypto';
import {
  DEFAULT_BRAND_VOICE,
  parseModelJson,
  readBrandVoice,
  readCosmosSettings,
  runCosmosTask,
  type CosmosSettings,
  type TaskDeps,
} from '@galaxie/cosmos';
import type { ChatGameData, ChatGameKind, Database } from '@galaxie/db';
import {
  chatGameMessage,
  claimCosmosSummary,
  cosmosSummaryClaimed,
  closeCosmosPolls,
  cosmosSummaryMoments,
  cosmosSummaryRooms,
  event,
  eventParticipant,
  participant,
  postCosmosHighlights,
  postCosmosPolls,
  lockCosmosSummary,
  postCosmosSummary,
  refreshCosmosHighlights,
  removeCosmosHighlights,
  retireStaleCosmosSummaries,
} from '@galaxie/db';
import { cosmosMomentPoll, gameText } from '@galaxie/engage';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';

import { fanTenantAccess, type FanTenantAccess } from '../engage/fan-tenant.js';
import {
  COSMOS_SUMMARY_FUNCTION,
  COSMOS_SUMMARY_KINDS,
  COSMOS_SUMMARY_MAX_OUTPUT_TOKENS,
  parseSummaryAnswer,
  summaryFacts,
  summaryLanguage,
  summaryNumbers,
  summaryPrompt,
  type SummaryFacts,
} from './cosmos-summary.js';
import { liveChatTenantIds } from './tenants.js';

/**
 * Quem pede o resumo na reserva e no extrato (não é uma pessoa): um por jogo, para o limite por minuto das tarefas
 * valer por jogo (dez jogos no intervalo ao mesmo tempo não se barram).
 */
export const cosmosHostUser = (eventId: string) => `cosmos:host:${eventId}`;
/** Espera, depois da última gravação do jogo, antes de escrever os resumos (o lote de uma correção acaba antes). */
const SUMMARY_SETTLE_MS = 3_000;
/** Resumos escritos ao mesmo tempo (um por cliente): o resto espera na fila deste processo. */
const SUMMARY_CONCURRENCY = 4;

/**
 * Último minuto do tempo que o intervalo fecha, pelo número do intervalo (`status:break:<n>`): 45 no primeiro, 90 antes
 * da prorrogação, 105 no meio dela. A mensagem do intervalo não guarda minuto, e os lances do resumo (gol, vermelho,
 * VAR) só vêm do futebol. Lance com minuto até este, gravado depois do intervalo, é atraso do tempo que acabou.
 */
const BREAK_END_MINUTES = [45, 90, 105];
export const breakEndMinute = (sourceKey: string): number | null => {
  const n = Number(/^status:break:(\d+)$/.exec(sourceKey)?.[1]);
  return BREAK_END_MINUTES[n - 1] ?? null;
};

/** Mensagem do jogo que acabou de ser gravada. */
export interface GameMessageWrite {
  eventId: string;
  sourceKey: string;
  kind: ChatGameKind;
  data: ChatGameData;
  /** Primeira gravação do lance (não a atualização de um que já existia). */
  created: boolean;
}

/** Situações do jogo em que a Cosmos lança enquete. */
const LIVE_STATUSES = new Set(['live', 'break']);

const HOST_KINDS = new Set<ChatGameKind>(['kickoff', 'goal', 'red_card', 'var', 'half_time', 'full_time']);

export class ChatCosmosHost {
  constructor(
    private readonly db: Database,
    private readonly options: {
      logger?: { warn(obj: object, msg?: string): void };
      now?: () => number;
      /** Cliente do modelo e ambiente das tarefas (testes); o resto vem de Ajustes → Cosmos. */
      task?: Omit<TaskDeps, 'settings'>;
      /** Espera depois da última gravação do jogo antes de escrever os resumos (ms). */
      summarySettleMs?: number;
      /** Resumos escritos ao mesmo tempo (testes). */
      summaryConcurrency?: number;
      /** Direitos e estado dos clientes (testes); padrão, o registro da API (#2409). */
      access?: FanTenantAccess;
    } = {},
  ) {}

  /** Os clientes com o `live_chat` pelos direitos e pelo estado (#2409): só eles recebem a Cosmos anfitriã. */
  private liveChatTenants(): Promise<string[]> {
    return liveChatTenantIds(this.db, this.options.access ?? fanTenantAccess(this.db));
  }

  private readonly pending = new Set<Promise<void>>();

  /** Resumos por jogo esperando o lote de gravações acabar: momentos novos e se confere os já escritos. */
  private readonly queued = new Map<
    string,
    { moments: Set<string>; recheck: boolean; timer: ReturnType<typeof setTimeout> }
  >();

  /** Solta os resumos que esperam o lote e espera os em andamento (testes e desligamento). */
  async drain(): Promise<void> {
    while (this.queued.size || this.pending.size) {
      for (const eventId of [...this.queued.keys()]) this.flush(eventId);
      await Promise.allSettled([...this.pending]);
    }
  }

  private track(p: Promise<void>): void {
    this.pending.add(p);
    void p.finally(() => this.pending.delete(p));
  }

  /** Nunca lança: falha vira log (o lance a lance segue sem o destaque). */
  async handle(w: GameMessageWrite): Promise<void> {
    if (!HOST_KINDS.has(w.kind)) return;
    await this.highlight(w);
    // resumos, fora do reconcile (o modelo demora): o momento novo ganha o dele; qualquer outra gravação confere se os
    // resumos já escritos seguem valendo (placar acertado, gol anulado depois)
    // Uma correção do provedor grava várias mensagens em seguida (o lance e depois o placar do fim): o resumo espera o
    // lote acabar, para não pagar uma chamada por estado intermediário.
    this.schedule(w.eventId, w.created && COSMOS_SUMMARY_KINDS.has(w.kind) ? w.sourceKey : null);
  }

  private schedule(eventId: string, moment: string | null): void {
    const entry = this.queued.get(eventId);
    if (entry) clearTimeout(entry.timer);
    const next = entry ?? { moments: new Set<string>(), recheck: false, timer: undefined as never };
    if (moment) next.moments.add(moment);
    else next.recheck = true;
    next.timer = setTimeout(() => this.flush(eventId), this.options.summarySettleMs ?? SUMMARY_SETTLE_MS);
    next.timer.unref?.();
    this.queued.set(eventId, next);
  }

  private flush(eventId: string): void {
    const entry = this.queued.get(eventId);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.queued.delete(eventId);
    this.track(this.runSummaries(eventId, entry.moments, entry.recheck));
  }

  private async highlight(w: GameMessageWrite): Promise<void> {
    try {
      if (w.kind === 'goal' && w.data.cancelled === true) {
        // o destaque sai do ar e o "próximo gol" daquele gol fecha
        const nextGoal = cosmosMomentPoll({ kind: 'goal', sourceKey: w.sourceKey })!;
        await this.db.transaction(async (tx) => {
          await removeCosmosHighlights(tx as unknown as Database, {
            eventId: w.eventId,
            cosmosKey: w.sourceKey,
          });
          await closeCosmosPolls(tx as unknown as Database, {
            eventId: w.eventId,
            sourceKey: w.sourceKey,
            autoKind: nextGoal.autoKind,
          });
        });
        return;
      }
      if (!w.created) {
        // lance corrigido (placar acertado): o destaque dela acompanha
        await this.db.transaction((tx) =>
          refreshCosmosHighlights(tx as unknown as Database, {
            eventId: w.eventId,
            cosmosKey: w.sourceKey,
            minute: w.data.minute,
            text: gameText({ kind: w.kind, ...w.data }),
            data: w.data,
          }),
        );
        return;
      }
      const text = gameText({ kind: w.kind, ...w.data });
      const tenantIds = await this.liveChatTenants();
      await this.db.transaction(async (tx) => {
        await postCosmosHighlights(tx as unknown as Database, {
          tenantIds,
          eventId: w.eventId,
          cosmosKey: w.sourceKey,
          kind: w.kind,
          minute: w.data.minute,
          text,
          // o lance como está gravado agora: a correção pode ter chegado noutra cópia antes deste destaque
          render: (data) => ({ minute: data.minute, text: gameText({ kind: w.kind, ...data }) }),
        });
        // duas cópias acharam o lance novo e a outra publicou primeiro com o dado dela: esta acerta o destaque (o
        // reconcile seguinte não chama de novo, porque o lance não muda mais)
        await refreshCosmosHighlights(tx as unknown as Database, {
          eventId: w.eventId,
          cosmosKey: w.sourceKey,
          minute: w.data.minute,
          text,
          data: w.data,
        });
      });
    } catch (err) {
      this.options.logger?.warn({ err, event: w.eventId }, 'chat: destaque da Cosmos anfitriã falhou');
    }
    await this.poll(w);
  }

  /** Os dois times do jogo (casa e fora), quando há. */
  private async teams(db: Database, eventId: string) {
    const rows = await db
      .select({ id: participant.id, name: participant.name, side: eventParticipant.side })
      .from(eventParticipant)
      .innerJoin(participant, eq(participant.id, eventParticipant.participantId))
      .where(and(eq(eventParticipant.eventId, eventId), inArray(eventParticipant.side, ['home', 'away'])));
    return { home: rows.find((t) => t.side === 'home'), away: rows.find((t) => t.side === 'away') };
  }

  /** Os momentos novos e os resumos já escritos que um lance corrigido deixou velhos. Nunca lança. */
  private async runSummaries(eventId: string, fresh: Set<string>, recheck: boolean): Promise<void> {
    try {
      const moments = new Set(fresh);
      if (recheck) for (const m of await cosmosSummaryMoments(this.db, eventId)) moments.add(m);
      if (moments.size) await this.summarize(eventId, [...moments]);
    } catch (err) {
      this.options.logger?.warn({ err, event: eventId }, 'chat: resumo da Cosmos anfitriã falhou');
    }
  }

  /**
   * Os fatos do resumo de um momento, como estão gravados agora: os lances gravados até o momento (o resumo do
   * intervalo não muda com o segundo tempo), o placar do momento e os times. null se o momento não tem resumo.
   */
  private async momentFacts(
    db: Database,
    eventId: string,
    sourceKey: string,
  ): Promise<{ kind: ChatGameKind; data: ChatGameData; facts: SummaryFacts; hash: string } | null> {
    const [moment] = await db
      .select({ kind: chatGameMessage.kind, data: chatGameMessage.data })
      .from(chatGameMessage)
      .where(and(eq(chatGameMessage.eventId, eventId), eq(chatGameMessage.sourceKey, sourceKey)));
    if (!moment || !COSMOS_SUMMARY_KINDS.has(moment.kind)) return null;
    const breakEnd = moment.data.minute ?? breakEndMinute(sourceKey);
    const [{ home, away }, messages] = await Promise.all([
      this.teams(db, eventId),
      db
        .select({ kind: chatGameMessage.kind, data: chatGameMessage.data })
        .from(chatGameMessage)
        .where(
          and(
            eq(chatGameMessage.eventId, eventId),
            // o fim leva o jogo todo, mesmo o lance que o provedor entregou depois. O intervalo leva o que foi gravado
            // até ele e o lance atrasado do tempo que acabou (minuto até o fim dele); o tempo seguinte fica fora.
            // Comparado no banco: a data em JS perde os microssegundos e tiraria os lances gravados junto com o momento
            moment.kind === 'full_time'
              ? undefined
              : sql`(${chatGameMessage.createdAt} <= (select m.created_at from chat.game_message m
                      where m.event_id = ${eventId}::uuid and m.source_key = ${sourceKey})
                     or (${breakEnd}::int is not null
                         and (${chatGameMessage.data}->>'minute')::int <= ${breakEnd}::int))`,
          ),
        )
        // na ordem do jogo (o lance atrasado entra no minuto dele)
        .orderBy(
          sql`(${chatGameMessage.data}->>'minute')::int nulls last`,
          sql`(${chatGameMessage.data}->>'extra')::int nulls first`,
          asc(chatGameMessage.createdAt),
          asc(chatGameMessage.id),
        ),
    ]);
    const facts = summaryFacts({
      moment: moment.kind as 'half_time' | 'full_time',
      home: home?.name ?? null,
      away: away?.name ?? null,
      score: moment.data.score,
      messages,
    });
    const hash = createHash('sha256').update(JSON.stringify(facts)).digest('hex');
    return { kind: moment.kind, data: moment.data, facts, hash };
  }

  /**
   * O resumo de cada momento em cada sala em que a Cosmos é anfitriã. Na fila do momento, com os fatos relidos ali
   * dentro: tira do ar o resumo de fatos velhos e toma a vez das salas ANTES de chamar o modelo (duas cópias da API não
   * cobram duas vezes; a cópia que leu os fatos antes de uma correção não toma a vez de ninguém). Nunca lança.
   */
  private async summarize(eventId: string, sourceKeys: readonly string[]): Promise<void> {
    for (const sourceKey of sourceKeys) {
      try {
        const tenantIds = await this.liveChatTenants();
        const claimed = await this.db.transaction(async (raw) => {
          const tx = raw as unknown as Database;
          await lockCosmosSummary(tx, eventId, sourceKey);
          const m = await this.momentFacts(tx, eventId, sourceKey);
          if (!m) return null;
          await retireStaleCosmosSummaries(tx, { eventId, sourceKey, factsHash: m.hash });
          const rooms = await cosmosSummaryRooms(tx, {
            eventId,
            kind: m.kind,
            sourceKey,
            factsHash: m.hash,
            tenantIds,
          });
          const mine = [];
          for (const room of rooms)
            if (
              await claimCosmosSummary(tx, { tenantId: room.tenantId, eventId, sourceKey, factsHash: m.hash })
            )
              mine.push(room);
          return { m, rooms: mine };
        });
        if (!claimed?.rooms.length) continue;
        const settings = await readCosmosSettings(this.db);
        const queue = [...claimed.rooms];
        const worker = async () => {
          for (let room = queue.shift(); room; room = queue.shift()) {
            try {
              await this.summarizeFor(eventId, sourceKey, room, claimed.m, settings);
            } catch (err) {
              this.options.logger?.warn(
                { err, event: eventId, tenant: room.tenantId },
                'chat: resumo da Cosmos anfitriã falhou',
              );
            }
          }
        };
        await Promise.all(
          Array.from(
            { length: Math.min(this.options.summaryConcurrency ?? SUMMARY_CONCURRENCY, queue.length) },
            worker,
          ),
        );
      } catch (err) {
        this.options.logger?.warn({ err, event: eventId }, 'chat: resumo da Cosmos anfitriã falhou');
      }
    }
  }

  /**
   * Um cliente: o modelo escreve pela carteira dele (sem reserva, nenhuma chamada) e o resumo conferido vira destaque.
   * Na publicação, os fatos são relidos na fila do momento: se um lance mudou enquanto o modelo escrevia, o resumo não
   * sai (a releitura daquela correção escreve o novo), e o custo da chamada já foi para o extrato.
   */
  private async summarizeFor(
    eventId: string,
    sourceKey: string,
    room: { tenantId: string; locale: string | null },
    m: { kind: ChatGameKind; data: ChatGameData; facts: SummaryFacts; hash: string },
    settings: CosmosSettings,
  ): Promise<void> {
    // na fila desde a vez: uma correção pode ter tomado a vez com fatos novos (o resumo velho não sairia, e seria cobrado)
    if (
      !(await cosmosSummaryClaimed(this.db, {
        tenantId: room.tenantId,
        eventId,
        sourceKey,
        factsHash: m.hash,
      }))
    )
      return;
    const stored = await readBrandVoice(this.db, room.tenantId);
    const voice = stored
      ? { tone: stored.tone, avoid: stored.avoid, length: stored.length }
      : DEFAULT_BRAND_VOICE;
    const lang = summaryLanguage(room.locale);
    const allowed = summaryNumbers(m.facts);
    const prompt = summaryPrompt({ facts: m.facts, voice, language: lang });
    const r = await runCosmosTask(
      this.db,
      {
        tenantId: room.tenantId,
        userId: cosmosHostUser(eventId),
        functionName: COSMOS_SUMMARY_FUNCTION,
        scope: 'chat',
        system: prompt.system,
        message: prompt.message,
        maxOutputTokens: COSMOS_SUMMARY_MAX_OUTPUT_TOKENS,
        metadata: { eventId, moment: m.kind, tone: voice.tone },
        evaluate: async (text) => {
          const parsed = parseSummaryAnswer(parseModelJson(text), allowed, voice.avoid, lang);
          return { usable: parsed.ok, value: parsed.ok ? parsed.text : '' };
        },
      },
      { ...this.options.task, settings },
    );
    if (!r.ok || !r.usable) return;
    // o cliente pode ter perdido o módulo (ou o trial venceu) enquanto o modelo escrevia
    const tenantIds = await this.liveChatTenants();
    await this.db.transaction(async (raw) => {
      const tx = raw as unknown as Database;
      await lockCosmosSummary(tx, eventId, sourceKey);
      const now = await this.momentFacts(tx, eventId, sourceKey);
      if (now?.hash !== m.hash) return;
      await postCosmosSummary(tx, {
        tenantId: room.tenantId,
        eventId,
        kind: m.kind,
        sourceKey,
        factsHash: m.hash,
        minute: m.data.minute,
        body: r.value,
        tenantIds,
      });
    });
  }

  /** A enquete do momento (início, gol que vale, intervalo). Nunca lança. */
  private async poll(w: GameMessageWrite): Promise<void> {
    const moment = cosmosMomentPoll({ kind: w.kind, sourceKey: w.sourceKey, cancelled: w.data.cancelled });
    if (!moment) return;
    try {
      // só com o jogo rolando ou no intervalo: o gol que o provedor entrega depois do fim fica no lance a lance, sem
      // "próximo gol" com o jogo encerrado
      const [ev] = await this.db.select({ status: event.status }).from(event).where(eq(event.id, w.eventId));
      if (!ev || !LIVE_STATUSES.has(ev.status)) return;
      const { home, away } = await this.teams(this.db, w.eventId);
      // sem os dois times não há opções (corrida, luta sem cantos)
      if (!home || !away) return;
      await postCosmosPolls(this.db, {
        tenantIds: await this.liveChatTenants(),
        eventId: w.eventId,
        kind: w.kind,
        sourceKey: w.sourceKey,
        autoKind: moment.autoKind,
        question: moment.question,
        home,
        away,
        extra: moment.extra,
        closesAt: new Date((this.options.now?.() ?? Date.now()) + moment.openMs),
      });
    } catch (err) {
      this.options.logger?.warn({ err, event: w.eventId }, 'chat: enquete da Cosmos anfitriã falhou');
    }
  }
}
