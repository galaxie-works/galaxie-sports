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
 *   só com a frase pronta. Roda fora do reconcile (o modelo demora): o lance a lance não espera.
 */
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
  closeCosmosPolls,
  cosmosSummaryRooms,
  event,
  eventParticipant,
  participant,
  postCosmosHighlights,
  postCosmosPolls,
  postCosmosSummary,
  refreshCosmosHighlights,
  removeCosmosHighlights,
} from '@galaxie/db';
import { cosmosMomentPoll, gameText } from '@galaxie/engage';
import { and, asc, eq, inArray } from 'drizzle-orm';

import {
  COSMOS_SUMMARY_FUNCTION,
  COSMOS_SUMMARY_KINDS,
  COSMOS_SUMMARY_MAX_OUTPUT_TOKENS,
  parseSummaryAnswer,
  summaryFacts,
  summaryLanguage,
  summaryNumbers,
  summaryPrompt,
} from './cosmos-summary.js';

/**
 * Quem pede o resumo na reserva e no extrato (não é uma pessoa): um por jogo, para o limite por minuto das tarefas
 * valer por jogo (dez jogos no intervalo ao mesmo tempo não se barram).
 */
export const cosmosHostUser = (eventId: string) => `cosmos:host:${eventId}`;
/** Resumos escritos ao mesmo tempo (um por cliente): o resto espera na fila deste processo. */
const SUMMARY_CONCURRENCY = 4;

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
    } = {},
  ) {}

  private readonly pending = new Set<Promise<void>>();

  /** Espera os resumos em andamento (testes e desligamento). */
  async drain(): Promise<void> {
    while (this.pending.size) await Promise.allSettled([...this.pending]);
  }

  private track(p: Promise<void>): void {
    this.pending.add(p);
    void p.finally(() => this.pending.delete(p));
  }

  /** Nunca lança: falha vira log (o lance a lance segue sem o destaque). */
  async handle(w: GameMessageWrite): Promise<void> {
    if (!HOST_KINDS.has(w.kind)) return;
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
      await this.db.transaction(async (tx) => {
        await postCosmosHighlights(tx as unknown as Database, {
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
    if (w.created && COSMOS_SUMMARY_KINDS.has(w.kind)) this.track(this.summarize(w));
  }

  /** Os dois times do jogo (casa e fora), quando há. */
  private async teams(eventId: string) {
    const rows = await this.db
      .select({ id: participant.id, name: participant.name, side: eventParticipant.side })
      .from(eventParticipant)
      .innerJoin(participant, eq(participant.id, eventParticipant.participantId))
      .where(and(eq(eventParticipant.eventId, eventId), inArray(eventParticipant.side, ['home', 'away'])));
    return { home: rows.find((t) => t.side === 'home'), away: rows.find((t) => t.side === 'away') };
  }

  /** O resumo do intervalo ou do fim em cada sala em que a Cosmos é anfitriã. Nunca lança. */
  private async summarize(w: GameMessageWrite): Promise<void> {
    try {
      const rooms = await cosmosSummaryRooms(this.db, {
        eventId: w.eventId,
        kind: w.kind,
        sourceKey: w.sourceKey,
      });
      if (!rooms.length) return;
      const [{ home, away }, messages, settings] = await Promise.all([
        this.teams(w.eventId),
        this.db
          .select({ kind: chatGameMessage.kind, data: chatGameMessage.data })
          .from(chatGameMessage)
          .where(eq(chatGameMessage.eventId, w.eventId))
          .orderBy(asc(chatGameMessage.createdAt), asc(chatGameMessage.id)),
        readCosmosSettings(this.db),
      ]);
      const facts = summaryFacts({
        moment: w.kind as 'half_time' | 'full_time',
        home: home?.name ?? null,
        away: away?.name ?? null,
        score: w.data.score,
        messages: messages as { kind: ChatGameKind; data: ChatGameData }[],
      });
      const queue = [...rooms];
      const worker = async () => {
        for (let room = queue.shift(); room; room = queue.shift()) {
          try {
            await this.summarizeFor(w, room, facts, settings);
          } catch (err) {
            this.options.logger?.warn(
              { err, event: w.eventId, tenant: room.tenantId },
              'chat: resumo da Cosmos anfitriã falhou',
            );
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(SUMMARY_CONCURRENCY, rooms.length) }, worker));
    } catch (err) {
      this.options.logger?.warn({ err, event: w.eventId }, 'chat: resumo da Cosmos anfitriã falhou');
    }
  }

  /**
   * Um cliente: o modelo escreve pela carteira dele (sem reserva, nenhuma chamada) e o resumo conferido vira destaque.
   * Se a equipe agiu na sala enquanto o modelo escrevia, o resumo não sai (e o custo da chamada já foi para o extrato).
   */
  private async summarizeFor(
    w: GameMessageWrite,
    room: { tenantId: string; locale: string | null },
    facts: ReturnType<typeof summaryFacts>,
    settings: CosmosSettings,
  ): Promise<void> {
    const stored = await readBrandVoice(this.db, room.tenantId);
    const voice = stored
      ? { tone: stored.tone, avoid: stored.avoid, length: stored.length }
      : DEFAULT_BRAND_VOICE;
    const lang = summaryLanguage(room.locale);
    const allowed = summaryNumbers(facts);
    const prompt = summaryPrompt({ facts, voice, language: lang });
    const r = await runCosmosTask(
      this.db,
      {
        tenantId: room.tenantId,
        userId: cosmosHostUser(w.eventId),
        functionName: COSMOS_SUMMARY_FUNCTION,
        scope: 'chat',
        system: prompt.system,
        message: prompt.message,
        maxOutputTokens: COSMOS_SUMMARY_MAX_OUTPUT_TOKENS,
        metadata: { eventId: w.eventId, moment: w.kind, tone: voice.tone },
        evaluate: async (text) => {
          const parsed = parseSummaryAnswer(parseModelJson(text), allowed, voice.avoid, lang);
          return { usable: parsed.ok, value: parsed.ok ? parsed.text : '' };
        },
      },
      { ...this.options.task, settings },
    );
    if (!r.ok || !r.usable) return;
    await this.db.transaction((tx) =>
      postCosmosSummary(tx as unknown as Database, {
        tenantId: room.tenantId,
        eventId: w.eventId,
        kind: w.kind,
        sourceKey: w.sourceKey,
        minute: w.data.minute,
        body: r.value,
      }),
    );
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
      const { home, away } = await this.teams(w.eventId);
      // sem os dois times não há opções (corrida, luta sem cantos)
      if (!home || !away) return;
      await postCosmosPolls(this.db, {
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
