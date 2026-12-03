/**
 * Enquete ao vivo na Sala do Jogo (#984). A enquete é a do motor único das Comunidades (#947); aqui só o caminho até
 * as telas da sala, sem virar mensagem do chat:
 *
 * - **criada ou fechada** (pela rota do cliente, pelo painel ou pela regra automática): o Postgres avisa no canal
 *   `chat_room_poll` no commit. Toda instância da API ouve o canal e entrega só às conexões dela (`deliverLocal`),
 *   então ninguém recebe o mesmo aviso duas vezes. Ao reconectar no canal, a instância relê as enquetes mexidas nos
 *   últimos minutos (o aviso dado com a conexão caída se perde);
 * - **fechada pelo prazo** (`closes_at`): ninguém avisa. A instância guarda o prazo das enquetes abertas que já
 *   mandou e, passado o prazo, manda de novo (fechada) às conexões dela;
 * - **voto**: a rota do voto marca a enquete. A cada segundo a instância relê as enquetes marcadas e publica o
 *   resultado uma vez para todas as instâncias (`broadcast`). Custo previsível: mil votos num segundo viram um evento
 *   por segundo por tela, como as reações (#967).
 *
 * O stream da sala manda `chat.polls` na abertura (as últimas enquetes da sala, `snapshot: true`) e `chat.poll` a cada
 * mudança, sempre com a enquete inteira. Leituras de instâncias diferentes podem chegar fora de ordem: o stream
 * descarta a mais velha (`isStalePoll`). O voto do torcedor (`my_option_id`) não vai no stream, que é igual para
 * todos: vem na resposta do voto e no `GET /v1/polls/{id}`.
 */
import { listPolls, readPoll, ROOM_POLL_CHANNEL, roomPollsChangedSince, type Database } from '@galaxie/db';
import type { CommunityPoll } from '@galaxie/contracts';
import type { ChatHub } from '../chat/hub.js';
import { pollView } from './community-poll-routes.js';

/** Sala das enquetes no hub: sai por `broadcast` ou `deliverLocal`, sem fila nem histórico. */
export const pollRoomKey = (tenantId: string, fixtureId: string) => `poll:${tenantId}:${fixtureId}`;

/** Enquetes que vão na abertura do stream (as mais novas da sala). */
export const ROOM_POLL_SNAPSHOT = 5;

/** Ao reconectar no canal, relê as enquetes mexidas nesta janela. */
const RESYNC_WINDOW_MS = 10 * 60_000;

export interface RoomPollFeedOptions {
  db: Database;
  hub: ChatHub;
  now?: () => Date;
  /** Relê as enquetes com voto novo a cada `ms`. Padrão 1 s. */
  intervalMs?: number;
  /** Ouve o canal do Postgres. Padrão true. */
  listen?: boolean;
  logger?: { warn(obj: object, msg?: string): void };
}

interface Pending {
  tenantId: string;
  pollId: string;
  /** Só esta instância precisa entregar (o aviso do Postgres chegou a todas, o prazo vale em todas). */
  local: boolean;
}

/** Enquete como vai no stream: igual para todos, sem o voto de ninguém. */
export const streamPoll = (view: CommunityPoll): CommunityPoll => ({ ...view, my_option_id: null });

/**
 * A enquete que chega é mais velha que a já mandada? Fechada não reabre, e aberta não perde voto (voto não troca nem
 * sai; o Perfil excluído que tira voto aparece na próxima abertura). Leituras de instâncias diferentes chegam fora de
 * ordem pelo Valkey.
 */
export function isStalePoll(prev: CommunityPoll | undefined, next: CommunityPoll): boolean {
  if (!prev) return false;
  if (!prev.open && next.open) return true;
  return prev.open === next.open && next.total_votes < prev.total_votes;
}

export class RoomPollFeed {
  private readonly pending = new Map<string, Pending>();
  /** Prazo (`closes_at`) das enquetes abertas que esta instância já mandou. */
  private readonly deadlines = new Map<string, { tenantId: string; pollId: string; at: number }>();
  private timer: NodeJS.Timeout | undefined;
  private unlisten: (() => Promise<void>) | undefined;
  private listening = false;
  private stopped = false;
  private running: Promise<void> | undefined;
  private errorAt = 0;

  constructor(private readonly options: RoomPollFeedOptions) {}

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  /** Marca a enquete para sair no próximo segundo (voto novo). */
  changed(tenantId: string, pollId: string): void {
    this.mark(tenantId, pollId, false);
  }

  private mark(tenantId: string, pollId: string, local: boolean): void {
    const key = `${tenantId}:${pollId}`;
    const before = this.pending.get(key);
    // basta um pedido de todas as instâncias para a enquete ir pelo Valkey
    this.pending.set(key, { tenantId, pollId, local: before ? before.local && local : local });
  }

  private remember(view: CommunityPoll, tenantId: string): void {
    const key = `${tenantId}:${view.id}`;
    if (view.open && view.closes_at) {
      if (this.deadlines.size > 10_000) this.deadlines.clear();
      this.deadlines.set(key, { tenantId, pollId: view.id, at: Date.parse(view.closes_at) });
    } else this.deadlines.delete(key);
  }

  private warn(err: unknown, msg: string): void {
    const at = this.now().getTime();
    if (at - this.errorAt < 60_000) return;
    this.errorAt = at;
    this.options.logger?.warn({ err }, msg);
  }

  private async listen(): Promise<void> {
    if (this.options.listen === false || this.listening || this.stopped) return;
    this.listening = true;
    try {
      const sub = await this.options.db.$client.listen(
        ROOM_POLL_CHANNEL,
        (payload) => {
          const m = /^([0-9a-f-]{36}):([0-9a-f-]{36})$/i.exec(payload);
          if (!m) return;
          this.mark(m[1]!, m[2]!, true);
          // criada ou fechada sai já, sem esperar o relógio
          void this.flush();
        },
        // a cada (re)conexão no canal: o que foi avisado com a conexão caída se perdeu
        () => void this.resync(),
      );
      this.unlisten = () => sub.unlisten();
    } catch (err) {
      // tenta de novo no próximo segundo; até lá, a enquete criada aparece na abertura do stream e no voto
      this.listening = false;
      this.warn(err, 'chat: canal das enquetes indisponível');
    }
  }

  private async resync(): Promise<void> {
    try {
      const since = new Date(this.now().getTime() - RESYNC_WINDOW_MS);
      for (const p of await roomPollsChangedSince(this.options.db, since))
        this.mark(p.tenantId, p.pollId, true);
      void this.flush();
    } catch (err) {
      this.warn(err, 'chat: enquetes da sala não releram na reconexão');
    }
  }

  private tick(): void {
    void this.listen();
    const at = this.now().getTime();
    for (const [key, d] of this.deadlines)
      if (d.at <= at) {
        this.deadlines.delete(key);
        this.mark(d.tenantId, d.pollId, true);
      }
    void this.flush();
  }

  async start(): Promise<void> {
    this.stopped = false;
    await this.listen();
    this.timer = setInterval(() => this.tick(), this.options.intervalMs ?? 1_000);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.unlisten?.().catch(() => {});
    this.unlisten = undefined;
    this.listening = false;
    await this.running;
  }

  /**
   * Manda as enquetes marcadas. Uma rodada por vez; o aviso de criada ou fechada que chega durante a rodada sai logo
   * depois dela, o voto no próximo segundo.
   */
  flush(): Promise<void> {
    if (this.running) return this.running;
    if (!this.pending.size || this.stopped) return Promise.resolve();
    const batch = [...this.pending.values()];
    this.pending.clear();
    this.running = this.send(batch).then((failed) => {
      this.running = undefined;
      const again = [...this.pending.values()].some((p) => p.local);
      // a que falhou volta para o próximo segundo (o último voto não pode sumir da tela), sem rodar de novo já
      for (const p of failed) this.mark(p.tenantId, p.pollId, p.local);
      if (again) void this.flush();
    });
    return this.running;
  }

  private async send(batch: Pending[]): Promise<Pending[]> {
    const now = this.now();
    const failed: Pending[] = [];
    await Promise.all(
      batch.map(async (p) => {
        try {
          const row = await readPoll(this.options.db, p.tenantId, p.pollId, null, now);
          if (!row || row.scope !== 'room' || !row.eventId) return;
          const view = streamPoll(pollView(row));
          this.remember(view, p.tenantId);
          const room = pollRoomKey(p.tenantId, row.eventId);
          if (p.local) this.options.hub.deliverLocal(room, { poll: view });
          else await this.options.hub.broadcast(room, { poll: view });
        } catch (err) {
          failed.push(p);
          this.warn(err, 'chat: enquete da sala não saiu no stream');
        }
      }),
    );
    return failed;
  }

  /** As enquetes mais novas da sala, para quem abre o stream. */
  async snapshot(tenantId: string, fixtureId: string): Promise<CommunityPoll[]> {
    const rows = await listPolls(this.options.db, {
      tenantId,
      where: { roomEventId: fixtureId },
      viewerProfileId: null,
      limit: ROOM_POLL_SNAPSHOT,
      now: this.now(),
    });
    const views = rows.map((r) => streamPoll(pollView(r)));
    for (const v of views) this.remember(v, tenantId);
    return views;
  }
}
