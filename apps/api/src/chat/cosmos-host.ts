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
 */
import type { ChatGameData, ChatGameKind, Database } from '@galaxie/db';
import {
  closeCosmosPolls,
  event,
  eventParticipant,
  participant,
  postCosmosHighlights,
  postCosmosPolls,
  refreshCosmosHighlights,
  removeCosmosHighlights,
} from '@galaxie/db';
import { cosmosMomentPoll, gameText } from '@galaxie/engage';
import { and, eq, inArray } from 'drizzle-orm';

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
    } = {},
  ) {}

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
      const teams = await this.db
        .select({ id: participant.id, name: participant.name, side: eventParticipant.side })
        .from(eventParticipant)
        .innerJoin(participant, eq(participant.id, eventParticipant.participantId))
        .where(
          and(eq(eventParticipant.eventId, w.eventId), inArray(eventParticipant.side, ['home', 'away'])),
        );
      const home = teams.find((t) => t.side === 'home');
      const away = teams.find((t) => t.side === 'away');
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
