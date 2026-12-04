/**
 * Mensagem tirada do ar ou devolvida pela equipe no painel (#1705). O painel grava no banco e avisa o canal
 * `chat_message_visibility` do Postgres no commit; toda instância da API ouve:
 *
 * - **tirada do ar**: cada instância entrega `chat.removed` só às conexões dela (`deliverLocal`), como a Cosmos faz
 *   pelo Valkey (#981). Ninguém recebe duas vezes;
 * - **devolvida ao ar**: uma instância só (`claim` no Valkey) relê a mensagem e, se ela voltou a ser pública, a põe na
 *   fila da sala marcada `released`. Sai no próximo lote, para todas as instâncias, e entra até no modo multidão. A que
 *   volta a ser retida (era Silêncio oculto) continua só com o autor e não sai aqui.
 *
 * O aviso dado com a conexão do canal caída se perde: quem está na sala vê a mudança ao reler a sala (GET ou
 * `chat.reset`). Mensagem fora do ar também sai pelo feed (`removed`).
 */
import {
  CHAT_VISIBILITY_CHANNEL,
  parseChatVisibility,
  readPublicBadges,
  type ChatVisibilityNotice,
  type Database,
  type GamePublicBadge,
} from '@galaxie/db';
import { ChatHub, removedRoomKey } from './hub.js';
import { pinnedMessage } from './rooms.js';
import { messageView } from './routes.js';

/** Quanto a chave de "já fiz" fica no Valkey: as instâncias recebem o aviso no mesmo instante. */
const CLAIM_TTL_MS = 60_000;

export interface ChatVisibilityFeedOptions {
  db: Database;
  hub: ChatHub;
  /** Ouve o canal do Postgres. Padrão true. */
  listen?: boolean;
  logger?: { warn(obj: object, msg?: string): void };
}

export class ChatVisibilityFeed {
  private unlisten: (() => Promise<void>) | undefined;
  private timer: NodeJS.Timeout | undefined;
  private listening = false;
  private stopped = false;
  private errorAt = 0;
  private readonly inflight = new Set<Promise<void>>();
  /** O último aviso de cada mensagem em andamento nesta instância. */
  private readonly chain = new Map<string, Promise<void>>();

  constructor(private readonly options: ChatVisibilityFeedOptions) {}

  private warn(err: unknown, msg: string): void {
    const at = Date.now();
    if (at - this.errorAt < 60_000) return;
    this.errorAt = at;
    this.options.logger?.warn({ err }, msg);
  }

  /**
   * Aplica um aviso (o canal chama; os testes também). Os avisos da mesma mensagem rodam em ordem nesta instância: a
   * tirada que chega logo depois da devolvida espera a devolvida terminar de pôr na fila, e então a tira de lá.
   */
  handle(notice: ChatVisibilityNotice): Promise<void> {
    const prev = this.chain.get(notice.messageId) ?? Promise.resolve();
    const p: Promise<void> = prev
      .then(() => this.apply(notice))
      .catch((err: unknown) => this.warn(err, 'chat: mudança da moderação não chegou à sala'))
      .finally(() => {
        this.inflight.delete(p);
        if (this.chain.get(notice.messageId) === p) this.chain.delete(notice.messageId);
      });
    this.chain.set(notice.messageId, p);
    this.inflight.add(p);
    return p;
  }

  private async apply(n: ChatVisibilityNotice): Promise<void> {
    const room = ChatHub.roomKey(n.tenantId, n.fixtureId);
    if (n.hidden) {
      // tirada atrasada nesta instância: já houve devolução mais nova (talvez já entregue pelo Valkey), não tira da tela
      if ((await this.options.hub.lastReleasedAt(n.messageId)) > n.at) return;
      this.options.hub.deliverLocal(removedRoomKey(n.tenantId, n.fixtureId), { id: n.messageId });
      // devolvida e tirada de novo antes do próximo lote: a devolução que ainda está na fila não sai
      await this.options.hub.dropReleased(room, n.messageId, n.at);
      return;
    }
    if (!(await this.options.hub.claim(`released:${n.messageId}:${n.at}`, CLAIM_TTL_MS))) return;
    const row = await pinnedMessage(this.options.db, n.tenantId, n.roomId, n.messageId);
    if (!row) return;
    // moldura e título do autor (#1747), como na mensagem enviada; sem a leitura, a mensagem sai sem eles
    const badge = (
      await readPublicBadges(this.options.db, n.tenantId, [row.profileId]).catch(
        () => new Map<string, GamePublicBadge>(),
      )
    ).get(row.profileId);
    await this.options.hub.enqueueReleased(room, messageView(row, badge), n.at);
  }

  private async listen(): Promise<void> {
    if (this.options.listen === false || this.listening || this.stopped) return;
    this.listening = true;
    try {
      const sub = await this.options.db.$client.listen(CHAT_VISIBILITY_CHANNEL, (payload) => {
        const notice = parseChatVisibility(payload);
        if (notice) void this.handle(notice);
      });
      this.unlisten = () => sub.unlisten();
    } catch (err) {
      // tenta de novo daqui a pouco; até lá, a sala vê a mudança ao reler
      this.listening = false;
      this.warn(err, 'chat: canal da moderação da sala indisponível');
    }
  }

  async start(): Promise<void> {
    this.stopped = false;
    await this.listen();
    this.timer = setInterval(() => void this.listen(), 5_000);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.unlisten?.().catch(() => {});
    this.unlisten = undefined;
    this.listening = false;
    await Promise.all([...this.inflight]);
  }
}
