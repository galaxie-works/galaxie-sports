/**
 * Destaques do anfitrião na Sala do Jogo (#968). O painel do cliente publica ou tira do ar e o Postgres avisa no canal
 * `chat_room_highlight` no commit. Toda instância da API ouve o canal, relê a lista da sala (os 5 mais novos no ar) e
 * entrega só às conexões dela (`deliverLocal`), então ninguém recebe o mesmo aviso duas vezes. A lista inteira vai a
 * cada mudança (`chat.highlights`): publicar e tirar do ar chegam na mesma forma e a ordem dos avisos não importa,
 * porque cada leitura é a lista do banco naquela hora. Avisos da mesma sala em sequência entram numa fila por sala.
 */
import {
  CHAT_HIGHLIGHT_CHANNEL,
  listRoomHighlights,
  parseChatHighlight,
  type ChatHighlightNotice,
  type Database,
  type RoomHighlight,
} from '@galaxie/db';
import type { ChatHighlight } from '@galaxie/contracts';
import type { ChatHub } from './hub.js';

/** Sala dos destaques no hub: sai por `deliverLocal`, sem fila nem histórico. */
export const highlightRoomKey = (tenantId: string, fixtureId: string) => `highlight:${tenantId}:${fixtureId}`;

export const highlightView = (h: RoomHighlight): ChatHighlight => ({
  id: h.id,
  body: h.body,
  host_label: h.hostLabel,
  minute: h.minute,
  created_at: h.createdAt.toISOString(),
});

/** Os destaques no ar da sala, do mais novo ao mais antigo, como vão ao torcedor. */
export async function roomHighlights(
  db: Database,
  tenantId: string,
  fixtureId: string,
): Promise<ChatHighlight[]> {
  return (await listRoomHighlights(db, tenantId, fixtureId)).map(highlightView);
}

const SNAPSHOT_MS = 1_000;

export interface ChatHighlightFeedOptions {
  db: Database;
  hub: ChatHub;
  /** Ouve o canal do Postgres. Padrão true. */
  listen?: boolean;
  logger?: { warn(obj: object, msg?: string): void };
  /** Leitura da lista da sala (padrão: o banco); os testes trocam. */
  read?: (tenantId: string, fixtureId: string) => Promise<ChatHighlight[]>;
  /** Espera antes de tentar de novo a leitura que falhou (cresce a cada tentativa). Padrão 2 s. */
  retryMs?: number;
}

/** Tentativas da releitura que falhou antes de desistir (a próxima mudança ou reconexão acerta a sala). */
const RETRIES = 5;

export class ChatHighlightFeed {
  private unlisten: (() => Promise<void>) | undefined;
  private timer: NodeJS.Timeout | undefined;
  private listening = false;
  private stopped = false;
  private errorAt = 0;
  /** Uma leitura por sala por vez: a seguinte espera a anterior (a mais nova sai por último). */
  private readonly chains = new Map<string, Promise<void>>();
  /**
   * Retrato curto (1 s) para a abertura em massa do stream. Cada aviso troca o retrato pela lista relida, então quem
   * conecta logo depois de uma mudança não recebe a lista de antes dela.
   */
  private readonly snapshots = new Map<string, { at: number; value: Promise<ChatHighlight[]> }>();
  private readonly retries = new Set<NodeJS.Timeout>();

  constructor(private readonly options: ChatHighlightFeedOptions) {}

  private warn(err: unknown, msg: string): void {
    const at = Date.now();
    if (at - this.errorAt < 60_000) return;
    this.errorAt = at;
    this.options.logger?.warn({ err }, msg);
  }

  /** Destaques no ar da sala para a abertura do stream e o GET, com o retrato curto. */
  snapshot(tenantId: string, fixtureId: string): Promise<ChatHighlight[]> {
    const key = highlightRoomKey(tenantId, fixtureId);
    const hit = this.snapshots.get(key);
    if (hit && Date.now() - hit.at < SNAPSHOT_MS) return hit.value;
    const value = this.read(tenantId, fixtureId);
    this.remember(key, value);
    return value;
  }

  private remember(key: string, value: Promise<ChatHighlight[]>): void {
    if (this.snapshots.size > 10_000) this.snapshots.clear();
    const entry = { at: Date.now(), value };
    this.snapshots.set(key, entry);
    value.catch(() => {
      if (this.snapshots.get(key) === entry) this.snapshots.delete(key);
    });
  }

  private read(tenantId: string, fixtureId: string): Promise<ChatHighlight[]> {
    return this.options.read
      ? this.options.read(tenantId, fixtureId)
      : roomHighlights(this.options.db, tenantId, fixtureId);
  }

  /** Relê a lista da sala e entrega às conexões desta instância. */
  handle(n: ChatHighlightNotice, attempt = 0): Promise<void> {
    const key = highlightRoomKey(n.tenantId, n.fixtureId);
    // o retrato de antes da mudança sai já: quem abre a sala agora relê o banco
    this.snapshots.delete(key);
    const run = (this.chains.get(key) ?? Promise.resolve()).then(async () => {
      try {
        const highlights = await this.read(n.tenantId, n.fixtureId);
        this.remember(key, Promise.resolve(highlights));
        this.options.hub.deliverLocal(key, { highlights });
      } catch (err) {
        // o stream conectado não relê a sala: tenta de novo, com espera crescente, até o banco voltar
        this.warn(err, 'chat: destaque do anfitrião não saiu no stream');
        if (this.stopped || attempt + 1 >= RETRIES) return;
        const timer = setTimeout(
          () => {
            this.retries.delete(timer);
            if (!this.stopped) void this.handle(n, attempt + 1);
          },
          (this.options.retryMs ?? 2_000) * (attempt + 1),
        );
        timer.unref();
        this.retries.add(timer);
      }
    });
    this.chains.set(key, run);
    void run.finally(() => {
      if (this.chains.get(key) === run) this.chains.delete(key);
    });
    return run;
  }

  /**
   * Relê e entrega de novo a lista de cada sala com torcedor conectado nesta instância. Roda a cada (re)conexão no
   * canal, porque o stream conectado não relê a sala sozinho. Mandar a mesma lista de novo não muda a tela.
   */
  resync(): Promise<void> {
    const runs: Promise<void>[] = [];
    for (const room of this.options.hub.localRooms('highlight:')) {
      const [, tenantId, fixtureId] = room.split(':');
      if (tenantId && fixtureId)
        runs.push(this.handle({ tenantId, fixtureId, highlightId: '', removed: false }));
    }
    return Promise.all(runs).then(() => undefined);
  }

  private async listen(): Promise<void> {
    if (this.options.listen === false || this.listening || this.stopped) return;
    this.listening = true;
    try {
      const sub = await this.options.db.$client.listen(
        CHAT_HIGHLIGHT_CHANNEL,
        (payload) => {
          const notice = parseChatHighlight(payload);
          if (notice) void this.handle(notice);
        },
        // a cada (re)conexão no canal: o aviso que chegou com a conexão caída se perdeu
        () => void this.resync(),
      );
      this.unlisten = () => sub.unlisten();
    } catch (err) {
      // tenta de novo daqui a pouco; até lá, a sala vê o destaque ao reler
      this.listening = false;
      this.warn(err, 'chat: canal dos destaques indisponível');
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
    for (const t of this.retries) clearTimeout(t);
    this.retries.clear();
    this.timer = undefined;
    await this.unlisten?.().catch(() => {});
    this.unlisten = undefined;
    this.listening = false;
    await Promise.all([...this.chains.values()]);
  }
}
