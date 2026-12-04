/**
 * Dados do painel do Chat ao vivo do cliente (#973), só no servidor: as salas do tenant, as mensagens de uma sala (as
 * públicas, as retidas e as que a moderação tirou do ar) e o padrão do cliente para as salas. O tenant vem sempre da
 * sessão; do torcedor só o apelido e o id opaco do Perfil (nunca o id do cliente, e-mail ou documento).
 */
import { pool } from '@/lib/auth/db';

import { REPORT_FLAGGED_MAX, type ReportMessage, type RoomReportInput } from './room-report';

export interface ChatRoomRow {
  roomId: string;
  fixtureId: string;
  state: 'open' | 'frozen' | 'read_only_peak';
  slowModeSeconds: number | null;
  strictness: 'standard' | 'strict' | null;
  startsAt: string;
  eventStatus: string;
  home: string | null;
  away: string | null;
  messages24h: number;
  held: number;
}

type RoomDbRow = {
  room_id: string;
  fixture_id: string;
  state: ChatRoomRow['state'];
  slow_mode_seconds: number | null;
  strictness: ChatRoomRow['strictness'];
  starts_at: Date;
  status: string;
  home: string | null;
  away: string | null;
  messages_24h: string;
  held: string;
};

const ROOM_SELECT = `select r.id as room_id, r.event_id as fixture_id, r.state, r.slow_mode_seconds, r.strictness,
        e.starts_at, e.status::text as status,
        (select coalesce(p.short_name, p.name) from core.event_participant ep
           join core.participant p on p.id = ep.participant_id
          where ep.event_id = e.id and ep.side = 'home' limit 1) as home,
        (select coalesce(p.short_name, p.name) from core.event_participant ep
           join core.participant p on p.id = ep.participant_id
          where ep.event_id = e.id and ep.side = 'away' limit 1) as away,
        (select count(*) from chat.message m
          where m.tenant_id = r.tenant_id and m.room_id = r.id
            and m.created_at > now() - interval '24 hours') as messages_24h,
        (select count(*) from chat.message m
          where m.tenant_id = r.tenant_id and m.room_id = r.id and m.visibility = 'shadow') as held
   from chat.room r
   join core.event e on e.id = r.event_id`;

const roomRow = (r: RoomDbRow): ChatRoomRow => ({
  roomId: r.room_id,
  fixtureId: r.fixture_id,
  state: r.state,
  slowModeSeconds: r.slow_mode_seconds,
  strictness: r.strictness,
  startsAt: r.starts_at.toISOString(),
  eventStatus: r.status,
  home: r.home,
  away: r.away,
  messages24h: Number(r.messages_24h),
  held: Number(r.held),
});

/** Salas do tenant com jogo nas últimas 36 h ou nas próximas 24 h, do jogo mais próximo de agora para o mais longe. */
export async function loadChatRooms(tenantId: string): Promise<ChatRoomRow[]> {
  const { rows } = await pool.query<RoomDbRow>(
    `${ROOM_SELECT}
      where r.tenant_id = $1
        and e.starts_at between now() - interval '36 hours' and now() + interval '24 hours'
      order by abs(extract(epoch from (e.starts_at - now()))) asc
      limit 100`,
    [tenantId],
  );
  return rows.map(roomRow);
}

/** A sala de um jogo do tenant (null se ninguém escreveu nem ajustou a sala ainda). Uma sala só, sem a lista. */
export async function loadChatRoom(tenantId: string, fixtureId: string): Promise<ChatRoomRow | null> {
  const { rows } = await pool.query<RoomDbRow>(
    `${ROOM_SELECT} where r.tenant_id = $1 and r.event_id = $2 limit 1`,
    [tenantId, fixtureId],
  );
  return rows[0] ? roomRow(rows[0]) : null;
}

export interface RoomStats {
  peak: number;
  peakAt: string | null;
  overflow: number;
  firstOverflowAt: string | null;
  /** Relatório de fim de jogo (#987 parte 2); null enquanto a sala não fechou. */
  report: RoomReportSnapshot | null;
}

export interface RoomReportSnapshot {
  /**
   * null: o apagamento pelo prazo já podia ter levado mensagens quando o relatório fechou; sem contagem, em vez de
   * um número parcial (vale para `held`, `writers` e os minutos de mais conversa).
   */
  messages: number | null;
  held: number | null;
  writers: number | null;
  /** null: o contador de reações já tinha expirado quando o relatório fechou. */
  reactions: Partial<Record<string, number>> | null;
  moments: {
    at: string;
    messages: number;
    play: { kind: string; minute: number | null; extra: number | null; team: string | null } | null;
  }[];
}

/** Pico da sala e estouro da faixa (#987); null se ninguém abriu a sala ainda. */
export async function loadRoomStats(tenantId: string, fixtureId: string): Promise<RoomStats | null> {
  const { rows } = await pool.query<{
    peak: number;
    peak_at: Date | null;
    overflow: number;
    first_overflow_at: Date | null;
    report_at: Date | null;
    messages: number | null;
    held_messages: number | null;
    writers: number | null;
    reactions: Partial<Record<string, number>> | null;
    moments: RoomReportSnapshot['moments'] | null;
  }>(
    `select peak_connections as peak, peak_at, overflow_connections as overflow, first_overflow_at,
            report_at, messages, held_messages, writers, reactions, moments
       from chat.room_stats where tenant_id = $1 and event_id = $2`,
    [tenantId, fixtureId],
  );
  const r = rows[0];
  if (!r || r.peak <= 0) return null;
  return {
    peak: r.peak,
    peakAt: r.peak_at?.toISOString() ?? null,
    overflow: r.overflow,
    firstOverflowAt: r.first_overflow_at?.toISOString() ?? null,
    report: r.report_at
      ? {
          messages: r.messages,
          held: r.held_messages,
          writers: r.writers,
          reactions: r.reactions,
          moments: r.moments ?? [],
        }
      : null,
  };
}

export interface PanelMessage {
  id: string;
  body: string;
  profileId: string;
  nickname: string | null;
  visibility: 'public' | 'shadow' | 'hidden';
  flags: string[];
  /** Fixada no topo da sala para os torcedores. */
  pinned: boolean;
  createdAt: string;
}

/**
 * Últimas mensagens da sala (todas as visibilidades), da mais antiga para a mais nova, e a fixada mesmo que já tenha
 * saído das últimas (senão não haveria onde desafixar). Perfil excluído não aparece.
 */
export async function loadRoomMessages(
  tenantId: string,
  roomId: string,
  limit = 100,
): Promise<PanelMessage[]> {
  const { rows } = await pool.query<{
    id: string;
    body: string;
    profile_id: string;
    nickname: string | null;
    visibility: PanelMessage['visibility'];
    flags: string[];
    pinned: boolean;
    created_at: Date;
  }>(
    `select m.id, m.body, m.profile_id, p.nickname, m.visibility, m.flags, m.created_at,
            coalesce(r.pinned_message_id = m.id, false) as pinned
       from chat.message m
       join fan.profile p on p.tenant_id = m.tenant_id and p.id = m.profile_id
       join chat.room r on r.tenant_id = m.tenant_id and r.id = m.room_id
      where m.tenant_id = $1 and m.room_id = $2 and p.deleted_at is null
        and (m.id in (select l.id from chat.message l
                       where l.tenant_id = $1 and l.room_id = $2
                       order by l.id desc
                       limit $3)
             or m.id = r.pinned_message_id)
      order by m.id desc`,
    [tenantId, roomId, limit],
  );
  return rows.reverse().map((r) => ({
    id: r.id,
    body: r.body,
    profileId: r.profile_id,
    nickname: r.nickname,
    visibility: r.visibility,
    flags: r.flags,
    pinned: r.pinned,
    createdAt: r.created_at.toISOString(),
  }));
}

export interface ChatTenantSettings {
  openBeforeMinutes: number | null;
  closeAfterMinutes: number | null;
  slowModeSeconds: number | null;
  strictness: 'standard' | 'strict' | null;
  eventKinds: string[] | null;
  floodMaxPerMinute: number | null;
  floodBlockSeconds: number | null;
  /** Enquetes automáticas do jogo nas salas (#947); null = ligadas. */
  autoPolls: boolean | null;
  /** Cosmos como anfitriã das salas (#1828); null = desligada. */
  cosmosHost: boolean | null;
  /** Perfis oficiais liberados no filtro de contato (#1373), sem o `@` (lista `allowed_handles` do cliente). */
  allowedHandles: string[];
}

/** Perfis oficiais liberados pelo cliente (#1373). */
async function loadAllowedHandles(tenantId: string): Promise<string[]> {
  const { rows } = await pool.query<{ terms: string[] }>(
    `select terms from engage.moderation_list where tenant_id = $1 and list = 'allowed_handles' and locale = 'all'`,
    [tenantId],
  );
  return rows[0]?.terms ?? [];
}

export async function loadChatSettings(tenantId: string): Promise<ChatTenantSettings> {
  const { rows } = await pool.query<{
    open_before_minutes: number | null;
    close_after_minutes: number | null;
    slow_mode_seconds: number | null;
    strictness: ChatTenantSettings['strictness'];
    event_kinds: string[] | null;
    flood_max_per_minute: number | null;
    flood_block_seconds: number | null;
    auto_polls: boolean | null;
    cosmos_host: boolean | null;
  }>(
    `select open_before_minutes, close_after_minutes, slow_mode_seconds, strictness, event_kinds,
            flood_max_per_minute, flood_block_seconds, auto_polls, cosmos_host
       from chat.tenant_config where tenant_id = $1`,
    [tenantId],
  );
  const r = rows[0];
  return {
    openBeforeMinutes: r?.open_before_minutes ?? null,
    closeAfterMinutes: r?.close_after_minutes ?? null,
    slowModeSeconds: r?.slow_mode_seconds ?? null,
    strictness: r?.strictness ?? null,
    eventKinds: r?.event_kinds ?? null,
    floodMaxPerMinute: r?.flood_max_per_minute ?? null,
    floodBlockSeconds: r?.flood_block_seconds ?? null,
    autoPolls: r?.auto_polls ?? null,
    cosmosHost: r?.cosmos_host ?? null,
    allowedHandles: await loadAllowedHandles(tenantId),
  };
}

/** O Perfil escreveu na sala do tenant? (o servidor só pune quem está na sala da ação). */
export async function profileInRoom(tenantId: string, roomId: string, profileId: string): Promise<boolean> {
  const { rows } = await pool.query(
    `select 1 from chat.message where tenant_id = $1 and room_id = $2 and profile_id = $3 limit 1`,
    [tenantId, roomId, profileId],
  );
  return rows.length > 0;
}

/**
 * Dados do relatório de fim de jogo da sala (#981, parte 2): contagens por visibilidade, as mensagens retidas ou fora
 * do ar (sem o texto), os motivos dos casos da fila desta sala, os lances do jogo e o gasto da Cosmos na sala (escopo
 * `chat:<sala>` do extrato). O caso guarda a sala pelo id da sala (Cosmos e filtro) ou do jogo (denúncia do widget).
 */
export async function loadRoomReportData(
  tenantId: string,
  roomId: string,
  fixtureId: string,
  /** Só com `cosmos.view`: o extrato é dinheiro do cliente (admin), não da moderação. */
  withSpend: boolean,
): Promise<RoomReportInput> {
  const [counts, flagged, cases, plays, spend] = await Promise.all([
    pool.query<{ visibility: string; n: string }>(
      `select visibility, count(*) as n from chat.message
        where tenant_id = $1 and room_id = $2 group by visibility`,
      [tenantId, roomId],
    ),
    pool.query<{
      visibility: ReportMessage['visibility'];
      flags: string[];
      profile_id: string;
      nickname: string | null;
      created_at: Date;
    }>(
      // as últimas barradas (o fim do jogo é o que mais importa); Perfil excluído não aparece, como no histórico
      `select m.visibility, m.flags, m.profile_id, p.nickname, m.created_at
         from chat.message m
         join fan.profile p on p.tenant_id = m.tenant_id and p.id = m.profile_id
        where m.tenant_id = $1 and m.room_id = $2 and m.visibility <> 'public' and p.deleted_at is null
        order by m.id desc
        limit $3`,
      [tenantId, roomId, REPORT_FLAGGED_MAX],
    ),
    pool.query<{ reason: string; n: string }>(
      `select r.reason, count(*) as n
         from engage.moderation_case c, unnest(c.reasons) as r(reason)
        where c.tenant_id = $1 and c.module = 'chat' and c.room in ($2, $3) and c.source <> 'appeal'
          and c.status <> 'dismissed'
        group by r.reason`,
      [tenantId, roomId, fixtureId],
    ),
    pool.query<{
      kind: string;
      data: { minute?: number | null; extra?: number | null; team?: { name?: string } | null };
      created_at: Date;
    }>(
      // gol anulado pelo VAR fica gravado com data.cancelled: não é lance de pico
      `select kind, data, created_at from chat.game_message
        where event_id = $1 and coalesce((data->>'cancelled')::boolean, false) = false
        order by created_at`,
      [fixtureId],
    ),
    withSpend
      ? pool.query<{ credits: string | null; batches: string }>(
          // lote sem cobrança (crédito 0) não conta
          `select -sum(credits) as credits, count(*) filter (where credits <> 0) as batches from cosmos.ledger
            where tenant_id = $1 and scope = $2 and kind = 'usage'`,
          [tenantId, `chat:${roomId}`],
        )
      : null,
  ]);
  const count = (v: string) => Number(counts.rows.find((r) => r.visibility === v)?.n ?? 0);
  return {
    counts: { public: count('public'), shadow: count('shadow'), hidden: count('hidden') },
    flagged: flagged.rows.map((r) => ({
      visibility: r.visibility,
      flags: r.flags,
      profileId: r.profile_id,
      nickname: r.nickname,
      at: r.created_at,
    })),
    caseReasons: cases.rows.map((r) => ({ reason: r.reason, count: Number(r.n) })),
    plays: plays.rows.map((r) => ({
      kind: r.kind,
      minute: r.data.minute ?? null,
      extra: r.data.extra ?? null,
      team: r.data.team?.name ?? null,
      at: r.created_at,
    })),
    spend: spend
      ? { credits: Number(spend.rows[0]?.credits ?? 0), batches: Number(spend.rows[0]?.batches ?? 0) }
      : null,
    truncated: flagged.rows.length >= REPORT_FLAGGED_MAX,
  };
}
