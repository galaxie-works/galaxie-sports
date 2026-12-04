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
 */
import type { ChatGameData, ChatGameKind, Database } from '@galaxie/db';
import { postCosmosHighlights, refreshCosmosHighlights, removeCosmosHighlights } from '@galaxie/db';
import { gameText } from '@galaxie/engage';

/** Mensagem do jogo que acabou de ser gravada. */
export interface GameMessageWrite {
  eventId: string;
  sourceKey: string;
  kind: ChatGameKind;
  data: ChatGameData;
  /** Primeira gravação do lance (não a atualização de um que já existia). */
  created: boolean;
}

const HOST_KINDS = new Set<ChatGameKind>(['kickoff', 'goal', 'red_card', 'var', 'half_time', 'full_time']);

export class ChatCosmosHost {
  constructor(
    private readonly db: Database,
    private readonly options: { logger?: { warn(obj: object, msg?: string): void } } = {},
  ) {}

  /** Nunca lança: falha vira log (o lance a lance segue sem o destaque). */
  async handle(w: GameMessageWrite): Promise<void> {
    if (!HOST_KINDS.has(w.kind)) return;
    try {
      if (w.kind === 'goal' && w.data.cancelled === true) {
        await this.db.transaction((tx) =>
          removeCosmosHighlights(tx as unknown as Database, { eventId: w.eventId, cosmosKey: w.sourceKey }),
        );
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
  }
}
