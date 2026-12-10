/**
 * O jogo dentro do chat (#965): ouve o tempo real (`ChangeStream`) e mantém as mensagens de sistema do jogo (gol,
 * cartão vermelho, VAR, início, intervalo, fim) em dia com a linha do tempo.
 *
 * - **Reconciliação, não reação ao lance:** a cada mudança do jogo (lance novo, placar, estado), relê a linha do
 *   tempo inteira e calcula as mensagens que ela pede (`desiredGameMessages`, chave semântica: time, jogador,
 *   minuto). Grava só o que mudou: `INSERT ... ON CONFLICT DO UPDATE ... WHERE data IS DISTINCT FROM` com `RETURNING`,
 *   então entre várias instâncias só quem efetivamente mudou a linha publica no lote do jogo (`game:<jogo>`). Gol
 *   que entrou por UPDATE no fornecedor (sem lance novo) aparece na mudança de placar seguinte.
 * - **Fila por jogo:** mudanças do mesmo jogo são processadas uma de cada vez (a que chega durante uma rodada só pede
 *   outra rodada).
 * - **Portão:** só cria mensagem com o jogo ao vivo (ou no intervalo) e quando algum cliente tem o `live_chat` pelos
 *   direitos do acordo e em estado com acesso (`FanTenantAccess`, #2409); jogo encerrado só atualiza o que já existe
 *   (e ganha o "fim de jogo" se foi acompanhado ao vivo). Detalhe que chega horas depois do fim não despeja gols
 *   antigos no chat.
 * - **VAR:** gol anulado continua, marcado como anulado; o gol que volta (o VAR inferido some) deixa de estar anulado.
 *
 * As mensagens do jogo são iguais para todos os clientes e não têm dado de torcedor; cada stream filtra pelos tipos
 * que o cliente ligou.
 */
import type { RealtimeChange } from '@galaxie/contracts';
import {
  chatGameMessage,
  event,
  eventIncident,
  eventParticipant,
  person,
  type ChatGameData,
  type ChatGameKind,
  type Database,
} from '@galaxie/db';
import { desiredGameMessages, gameText, statusSignal, type GameText } from '@galaxie/engage';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { fanTenantAccess, type FanTenantAccess } from '../engage/fan-tenant.js';
import { assetUrl } from '../util.js';
import type { GameMessageWrite } from './cosmos-host.js';
import type { ChatHub } from './hub.js';
import { liveChatTenantIds } from './tenants.js';

/** Mensagem do jogo como sai para o widget. */
export interface GameMessageView {
  id: string;
  kind: ChatGameKind;
  minute: number | null;
  extra: number | null;
  team: ChatGameData['team'];
  player: string | null;
  score: ChatGameData['score'];
  cancelled: boolean;
  text: GameText;
  created_at: string;
  updated_at: string;
}

export const gameRoomKey = (fixtureId: string) => `game:${fixtureId}`;

interface Row {
  id: string;
  kind: ChatGameKind;
  sourceKey: string;
  data: ChatGameData;
  createdAt: Date;
  updatedAt: Date;
}

export function gameView(row: Omit<Row, 'sourceKey'>): GameMessageView {
  const d = row.data;
  return {
    id: row.id,
    kind: row.kind,
    minute: d.minute,
    extra: d.extra,
    team: d.team,
    player: d.player,
    score: d.score,
    cancelled: d.cancelled === true,
    text: gameText({ kind: row.kind, ...d }),
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

const cols = {
  id: chatGameMessage.id,
  kind: chatGameMessage.kind,
  sourceKey: chatGameMessage.sourceKey,
  data: chatGameMessage.data,
  createdAt: chatGameMessage.createdAt,
  updatedAt: chatGameMessage.updatedAt,
};

/** Mensagens do jogo, da mais antiga para a mais nova (as `limit` mais recentes). */
export async function gameMessages(db: Database, eventId: string, limit = 100): Promise<GameMessageView[]> {
  const rows = await db
    .select(cols)
    .from(chatGameMessage)
    .where(eq(chatGameMessage.eventId, eventId))
    // created_at primeiro: as linhas de um mesmo lote têm o mesmo milissegundo, e o v7 é aleatório dentro dele (#2018)
    .orderBy(desc(chatGameMessage.createdAt), desc(chatGameMessage.id))
    .limit(limit);
  return rows.reverse().map(gameView);
}

const TOPICS = new Set(['event.incident_added', 'event.score_changed', 'event.status_changed']);
const LIVE = new Set(['live', 'break']);
const NAME_TTL_MS = 10 * 60_000;

export class ChatGameFeed {
  private readonly running = new Map<string, { pending: boolean }>();
  private enabledAt = 0;
  private enabled = false;
  private readonly names = new Map<string, { at: number; value: unknown }>();

  constructor(
    private readonly db: Database,
    private readonly hub: ChatHub,
    private readonly options: {
      assetsBaseUrl?: string | undefined;
      logger?: { warn(obj: object, msg?: string): void };
      now?: () => number;
      /** Cada mensagem do jogo gravada ou mudada por esta cópia (a Cosmos anfitriã, #1828). Não deve lançar. */
      onWrite?: (w: GameMessageWrite) => Promise<void>;
      /** Direitos e estado dos clientes (testes); padrão, o registro da API (#2409). */
      access?: FanTenantAccess;
    } = {},
  ) {}

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  /** Ouvinte do `ChangeStream`: nunca lança (falha vira log). */
  handle = (change: RealtimeChange): void => {
    if (!TOPICS.has(change.topic)) return;
    const previousStatus =
      change.topic === 'event.status_changed' && typeof change.previous?.status === 'string'
        ? change.previous.status
        : null;
    const status =
      change.topic === 'event.status_changed' ? (change.data.status as string | undefined) : undefined;
    const signal = status ? statusSignal(status, previousStatus) : null;
    void this.schedule(change.event_id, signal).catch((err: unknown) =>
      this.options.logger?.warn({ err, event: change.event_id }, 'chat: mensagens do jogo falharam'),
    );
  };

  /** Uma rodada por jogo de cada vez; mudança que chega durante a rodada pede outra (o sinal de estado não se perde). */
  private readonly signals = new Map<string, ReturnType<typeof statusSignal>[]>();
  private async schedule(eventId: string, signal: ReturnType<typeof statusSignal>): Promise<void> {
    if (signal) this.signals.set(eventId, [...(this.signals.get(eventId) ?? []), signal]);
    const run = this.running.get(eventId);
    if (run) {
      run.pending = true;
      return;
    }
    const state = { pending: true };
    this.running.set(eventId, state);
    try {
      while (state.pending) {
        state.pending = false;
        const pending = this.signals.get(eventId) ?? [];
        this.signals.delete(eventId);
        await this.reconcile(eventId, pending);
      }
    } finally {
      this.running.delete(eventId);
    }
  }

  /**
   * Algum cliente tem o `live_chat` pelos direitos do acordo e em estado com acesso? (`FanTenantAccess`, #2409;
   * relido a cada minuto).
   */
  private async anyLiveChat(): Promise<boolean> {
    if (this.now() - this.enabledAt < 60_000) return this.enabled;
    const ids = await liveChatTenantIds(this.db, this.options.access ?? fanTenantAccess(this.db));
    this.enabled = ids.length > 0;
    this.enabledAt = this.now();
    return this.enabled;
  }

  async reconcile(eventId: string, signals: ReturnType<typeof statusSignal>[] = []): Promise<void> {
    if (!(await this.anyLiveChat())) return;
    const [ev] = await this.db
      .select({ status: event.status, score: event.score, startsAt: event.startsAt })
      .from(event)
      .where(eq(event.id, eventId))
      .limit(1);
    if (!ev) return;
    const existing = await this.db
      .select(cols)
      .from(chatGameMessage)
      .where(eq(chatGameMessage.eventId, eventId));
    const live = LIVE.has(ev.status);
    // encerrado e nunca acompanhado ao vivo (detalhe que chegou depois): nada de despejar o jogo inteiro no chat
    if (!live && !existing.length) return;
    const create = live || existing.length > 0;
    const eventScore =
      ev.score && typeof ev.score.home === 'number'
        ? { home: ev.score.home, away: ev.score.away ?? 0 }
        : null;

    const [incidents, participants] = await Promise.all([
      this.db
        .select({
          sequence: eventIncident.sequence,
          minute: eventIncident.minute,
          extra: eventIncident.extra,
          type: eventIncident.type,
          detail: eventIncident.detail,
          participantId: eventIncident.participantId,
          personId: eventIncident.personId,
          comments: sql<string | null>`${eventIncident.data}->>'comments'`,
        })
        .from(eventIncident)
        .where(eq(eventIncident.eventId, eventId))
        .orderBy(asc(eventIncident.sequence)),
      this.db
        .select({ participantId: eventParticipant.participantId, side: eventParticipant.side })
        .from(eventParticipant)
        .where(and(eq(eventParticipant.eventId, eventId), inArray(eventParticipant.side, ['home', 'away']))),
    ]);
    const sides = new Map(participants.map((p) => [p.participantId, p.side as 'home' | 'away']));
    const storedGoals = existing
      .filter((r) => r.kind === 'goal')
      .map((r) => ({
        key: r.sourceKey,
        participantId: r.data.team?.id ?? null,
        minute: r.data.minute,
        extra: r.data.extra,
        cancelled: r.data.cancelled === true,
      }));
    const desired = desiredGameMessages(
      incidents.map((i) => ({
        ...i,
        shootout: (i.comments ?? '').trim().toLowerCase() === 'penalty shootout',
      })),
      sides,
      storedGoals,
    );

    // nomes de times e jogadores numa ida só, antes do laço (#2018)
    const [teams, players] = await Promise.all([
      this.teams(desired.map((d) => d.participantId)),
      this.players(desired.flatMap((d) => (d.personId ? [d.personId] : []))),
    ]);
    const writes: { key: string; kind: ChatGameKind; data: ChatGameData }[] = [];
    for (const d of desired) {
      const prev = existing.find((r) => r.sourceKey === d.key);
      writes.push({
        key: d.key,
        kind: d.kind,
        data: {
          minute: d.minute,
          extra: d.extra,
          detail: d.detail ?? prev?.data.detail ?? null,
          team: d.participantId ? (teams.get(d.participantId) ?? null) : null,
          player: d.personId ? (players.get(d.personId) ?? null) : (prev?.data.player ?? null),
          score: d.score,
          ...(d.cancelled ? { cancelled: true } : {}),
          ...(d.secondYellow ? { secondYellow: true } : {}),
        },
      });
    }
    const base: ChatGameData = {
      minute: null,
      extra: null,
      detail: null,
      team: null,
      player: null,
      score: null,
    };
    let breaks = existing.filter((r) => r.kind === 'half_time').length;
    for (const s of signals) {
      if (!s) continue;
      if (s.kind === 'half_time') {
        const n = ++breaks;
        writes.push({ key: `status:break:${n}`, kind: 'half_time', data: { ...base, score: eventScore } });
      } else
        writes.push({
          key: s.key,
          kind: s.kind,
          data: { ...base, score: s.kind === 'full_time' ? eventScore : null },
        });
    }
    // fim de jogo acompanha correções do placar depois do apito
    const ft = existing.find((r) => r.kind === 'full_time');
    if (ft && !writes.some((w) => w.key === ft.sourceKey))
      writes.push({ key: ft.sourceKey, kind: 'full_time', data: { ...ft.data, score: eventScore } });

    const stored = new Set(existing.map((r) => r.sourceKey));
    // a mesma chave duas vezes (VAR em dobro, sinal de estado repetido) derrubaria o insert de várias linhas: vale a última, como no upsert por linha
    const last = new Map(writes.map((w, i) => [w.key, i]));
    const pending = writes.filter((w, i) => last.get(w.key) === i && (create || stored.has(w.key)));
    if (!pending.length) return;
    // um insert com todas as linhas (#2018); volta só o que mudou (ou outra instância já gravou igual)
    const rows = await this.db
      .insert(chatGameMessage)
      // um microssegundo por linha na ordem das mensagens: o histórico e o widget ordenam por created_at
      .values(
        pending.map((w, i) => ({
          eventId,
          sourceKey: w.key,
          kind: w.kind,
          data: w.data,
          createdAt: sql`now() + make_interval(secs => ${i} / 1000000.0)` as never,
        })),
      )
      .onConflictDoUpdate({
        target: [chatGameMessage.eventId, chatGameMessage.sourceKey],
        set: { data: sql`excluded.data`, updatedAt: sql`now()` },
        setWhere: sql`${chatGameMessage.data} is distinct from excluded.data`,
      })
      .returning(cols);
    const changed = new Map(rows.map((r) => [r.sourceKey, r]));
    // publica na ordem das mensagens, só o que mudou
    for (const w of pending) {
      const row = changed.get(w.key);
      if (!row) continue;
      await this.hub.enqueue(gameRoomKey(eventId), gameView(row)).catch((err: unknown) => {
        this.options.logger?.warn({ err, event: eventId }, 'chat: lote do jogo indisponível');
      });
      await this.options.onWrite?.({
        eventId,
        sourceKey: w.key,
        kind: row.kind,
        data: row.data,
        created: !stored.has(w.key),
      });
    }
  }

  /** Valor do cache de nomes ainda no prazo; `undefined` quando falta ou venceu (null é um valor: "não existe"). */
  private fresh<T>(key: string): T | undefined {
    const hit = this.names.get(key);
    return hit && this.now() - hit.at < NAME_TTL_MS ? (hit.value as T) : undefined;
  }

  private remember(key: string, value: unknown): void {
    if (this.names.size > 5_000) this.names.clear();
    this.names.set(key, { at: this.now(), value });
  }

  /** Times pelo id, com o cache de nomes; os que faltam vêm numa consulta só (#2018). */
  private async teams(ids: (string | null)[]): Promise<Map<string, ChatGameData['team']>> {
    const out = new Map<string, ChatGameData['team']>();
    const missing: string[] = [];
    for (const id of new Set(ids.filter((i): i is string => i !== null))) {
      const hit = this.fresh<ChatGameData['team']>(`t:${id}`);
      if (hit === undefined) missing.push(id);
      else out.set(id, hit);
    }
    if (missing.length) {
      const rows = await this.db.execute<{
        id: string;
        name: string;
        key: string | null;
        url: string | null;
      }>(sql`
        select p.id, coalesce(p.short_name, p.name) as name, a.storage_key as key, a.source_url as url
          from core.participant p
          left join core.asset a on a.id = coalesce(p.custom_logo_asset_id, p.logo_asset_id)
         where p.id in (${sql.join(
           missing.map((id) => sql`${id}`),
           sql`, `,
         )})`);
      const found = new Map(rows.map((r) => [r.id, r]));
      for (const id of missing) {
        const r = found.get(id);
        const team = r
          ? { id: r.id, name: r.name, crest_url: assetUrl(this.options.assetsBaseUrl, r.key, r.url) }
          : null;
        this.remember(`t:${id}`, team);
        out.set(id, team);
      }
    }
    return out;
  }

  /** Nomes de jogadores pelo id, com o cache; os que faltam vêm numa consulta só (#2018). */
  private async players(ids: string[]): Promise<Map<string, string | null>> {
    const out = new Map<string, string | null>();
    const missing: string[] = [];
    for (const id of new Set(ids)) {
      const hit = this.fresh<string | null>(`p:${id}`);
      if (hit === undefined) missing.push(id);
      else out.set(id, hit);
    }
    if (missing.length) {
      const rows = await this.db
        .select({ id: person.id, name: person.name })
        .from(person)
        .where(inArray(person.id, missing));
      const found = new Map(rows.map((r) => [r.id, r.name]));
      for (const id of missing) {
        const name = found.get(id) ?? null;
        this.remember(`p:${id}`, name);
        out.set(id, name);
      }
    }
    return out;
  }
}
