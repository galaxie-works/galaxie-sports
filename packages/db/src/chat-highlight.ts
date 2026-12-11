/**
 * Destaques do anfitrião na Sala do Jogo (#968, watch party). Quem tem `chat.host` no quadro de cargos conduz a sala:
 * publica destaques (recado curto com o selo de anfitrião e o nome da marca) e lança enquetes. O painel roda fora da
 * API: o destaque publicado ou tirado do ar avisa o canal `chat_room_highlight` no commit, e cada instância da API
 * manda o aviso às conexões da sala dela.
 */
import { and, desc, eq, isNull, sql, type SQL } from 'drizzle-orm';
import type { Database } from './client.js';
import { createAutoPoll, notifyRoomPoll } from './community-polls.js';
import { type ChatGameData, chatRoomHighlight } from './schema/chat.js';

export const CHAT_HIGHLIGHT_CHANNEL = 'chat_room_highlight';

/** Destaques que a sala mostra (o mais novo no topo; os outros, na lista). */
export const ROOM_HIGHLIGHTS_SHOWN = 5;
export const ROOM_HIGHLIGHT_MAX = 280;
export const ROOM_HIGHLIGHT_LABEL_MAX = 40;

type Db = Pick<Database, 'select' | 'insert' | 'update' | 'delete' | 'execute'>;

export interface RoomHighlight {
  id: string;
  body: string;
  hostLabel: string;
  minute: number | null;
  postedBy: string;
  createdAt: Date;
}

/** Destaques no ar da sala, do mais novo ao mais antigo. */
export async function listRoomHighlights(
  db: Db,
  tenantId: string,
  eventId: string,
  limit = ROOM_HIGHLIGHTS_SHOWN,
): Promise<RoomHighlight[]> {
  return db
    .select({
      id: chatRoomHighlight.id,
      body: chatRoomHighlight.body,
      hostLabel: chatRoomHighlight.hostLabel,
      minute: chatRoomHighlight.minute,
      postedBy: chatRoomHighlight.postedBy,
      createdAt: chatRoomHighlight.createdAt,
    })
    .from(chatRoomHighlight)
    .where(
      and(
        eq(chatRoomHighlight.tenantId, tenantId),
        eq(chatRoomHighlight.eventId, eventId),
        isNull(chatRoomHighlight.removedAt),
      ),
    )
    .orderBy(desc(chatRoomHighlight.id))
    .limit(limit);
}

export interface ChatHighlightNotice {
  tenantId: string;
  /** Jogo da sala (a sala do stream é `<tenant>:<jogo>`). */
  fixtureId: string;
  highlightId: string;
  removed: boolean;
}

async function notify(db: Pick<Database, 'execute'>, n: ChatHighlightNotice) {
  await db.execute(sql`select pg_notify(${CHAT_HIGHLIGHT_CHANNEL}, json_build_object(
    't', ${n.tenantId}::text, 'f', ${n.fixtureId}::text, 'h', ${n.highlightId}::text,
    'x', ${n.removed}::boolean)::text)`);
}

/** Publica o destaque e avisa a API (dentro da transação de quem chama, o aviso sai no commit). */
export async function postRoomHighlight(
  db: Db,
  input: {
    tenantId: string;
    eventId: string;
    body: string;
    hostLabel: string;
    minute: number | null;
    by: string;
  },
): Promise<RoomHighlight> {
  const [row] = await db
    .insert(chatRoomHighlight)
    .values({
      tenantId: input.tenantId,
      eventId: input.eventId,
      body: input.body,
      hostLabel: input.hostLabel,
      minute: input.minute,
      postedBy: input.by,
    })
    .returning({
      id: chatRoomHighlight.id,
      body: chatRoomHighlight.body,
      hostLabel: chatRoomHighlight.hostLabel,
      minute: chatRoomHighlight.minute,
      postedBy: chatRoomHighlight.postedBy,
      createdAt: chatRoomHighlight.createdAt,
    });
  await notify(db, {
    tenantId: input.tenantId,
    fixtureId: input.eventId,
    highlightId: row!.id,
    removed: false,
  });
  return row!;
}

/** Tira o destaque do ar e avisa a API; `false` quando ele não existe ou já tinha saído. */
export async function removeRoomHighlight(
  db: Db,
  input: { tenantId: string; eventId: string; highlightId: string; by: string },
): Promise<boolean> {
  const rows = await db
    .update(chatRoomHighlight)
    .set({ removedAt: sql`now()`, removedBy: input.by })
    .where(
      and(
        eq(chatRoomHighlight.tenantId, input.tenantId),
        eq(chatRoomHighlight.eventId, input.eventId),
        eq(chatRoomHighlight.id, input.highlightId),
        isNull(chatRoomHighlight.removedAt),
      ),
    )
    .returning({ id: chatRoomHighlight.id });
  if (!rows.length) return false;
  await notify(db, {
    tenantId: input.tenantId,
    fixtureId: input.eventId,
    highlightId: input.highlightId,
    removed: true,
  });
  return true;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Lê o aviso do canal; `null` para o que não for um aviso válido. */
export function parseChatHighlight(payload: string): ChatHighlightNotice | null {
  let raw: unknown;
  try {
    raw = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const { t, f, h, x } = raw as Record<string, unknown>;
  if (typeof t !== 'string' || !UUID.test(t)) return null;
  if (typeof f !== 'string' || !UUID.test(f)) return null;
  if (typeof h !== 'string' || !UUID.test(h)) return null;
  if (typeof x !== 'boolean') return null;
  return { tenantId: t, fixtureId: f, highlightId: h, removed: x };
}

/** Um destaque pelo id (no ar), para a API montar o aviso que vai ao stream. */
export async function readRoomHighlight(
  db: Db,
  tenantId: string,
  highlightId: string,
): Promise<RoomHighlight | null> {
  const [row] = await db
    .select({
      id: chatRoomHighlight.id,
      body: chatRoomHighlight.body,
      hostLabel: chatRoomHighlight.hostLabel,
      minute: chatRoomHighlight.minute,
      postedBy: chatRoomHighlight.postedBy,
      createdAt: chatRoomHighlight.createdAt,
    })
    .from(chatRoomHighlight)
    .where(
      and(
        eq(chatRoomHighlight.tenantId, tenantId),
        eq(chatRoomHighlight.id, highlightId),
        isNull(chatRoomHighlight.removedAt),
      ),
    );
  return row ?? null;
}

// ---------------------------------------------------------------- Cosmos como anfitriã (#1828)

/** Autor dos destaques da Cosmos. */
export const COSMOS_HOST = 'cosmos';
/** Depois que alguém da equipe age na sala (destaque ou enquete), a Cosmos espera este tempo: o humano manda. */
export const COSMOS_HUMAN_PRIORITY_MS = 10 * 60_000;

/**
 * Os clientes com o `live_chat` (alias `t`): a lista que a API decidiu pelos direitos e pelo estado (#2409) ou, sem
 * ela, a coluna `modules` do tenant. O drizzle expande um array JS em `($1, $2)`, então a lista vira `array[...]`.
 */
const liveChatTenants = (tenantIds: readonly string[] | undefined) =>
  tenantIds
    ? sql`t.id = any(array[${sql.join(
        tenantIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )}]::uuid[])`
    : sql`'live_chat' = any(t.modules)`;

/**
 * `from ... where` das salas do jogo em que a Cosmos é anfitriã agora (alias `t` = cliente): cliente ativo com o
 * `live_chat`, a Cosmos ligada na sala (ou no padrão do cliente, se a sala não diz), o tipo de lance ligado nas salas
 * do cliente e ninguém da equipe agindo na sala (destaque ou enquete) nos últimos 10 min.
 *
 * Quem tem o `live_chat` (#2409): com `tenantIds`, só esses clientes (a API decide pelos direitos do acordo e pelo
 * estado, `FanTenantAccess`: módulo retirado ou trial vencido fica de fora, módulo concedido entra). Sem a lista, vale
 * a coluna `modules` do tenant.
 */
const cosmosHostRooms = (eventId: string, kind: string, tenantIds: readonly string[] | undefined) => sql`
      from api.tenant t
      left join chat.tenant_config tc on tc.tenant_id = t.id
      left join chat.room r on r.tenant_id = t.id and r.event_id = ${eventId}::uuid
     where ${liveChatTenants(tenantIds)}
       and t.state in ('trial', 'active', 'past_due')
       and coalesce(r.cosmos_host, tc.cosmos_host, false)
       and (tc.event_kinds is null or ${kind} = any(tc.event_kinds))
       and not exists (
         select 1 from chat.room_highlight h
          where h.tenant_id = t.id and h.event_id = ${eventId}::uuid and h.posted_by <> ${COSMOS_HOST}
            and h.created_at > now() - make_interval(secs => ${COSMOS_HUMAN_PRIORITY_MS / 1000}))
       and not exists (
         select 1 from community.poll p
          where p.tenant_id = t.id and p.event_id = ${eventId}::uuid and p.scope = 'room'
            and p.created_by not in ('system', ${COSMOS_HOST})
            and p.created_at > now() - make_interval(secs => ${COSMOS_HUMAN_PRIORITY_MS / 1000}))`;

/** O texto do lance nos idiomas do widget; o destaque vai no idioma padrão do cliente. */
export interface CosmosHighlightText {
  'pt-BR': string;
  es: string;
  en: string;
}

/** O texto no idioma padrão do cliente (alias `t` = cliente). */
const cosmosBody = (text: CosmosHighlightText) => {
  const clip = (s: string) => s.slice(0, ROOM_HIGHLIGHT_MAX);
  return sql`case
             when t.default_locale like 'es%' then ${clip(text.es)}
             when t.default_locale like 'en%' then ${clip(text.en)}
             else ${clip(text['pt-BR'])}
           end`;
};

/**
 * Fila por lance (até o fim da transação): publicar, atualizar e tirar do ar o destaque da Cosmos do mesmo lance não
 * se cruzam entre as cópias da API. Sem isso, o gol anulado numa cópia antes de a outra publicar o destaque deixaria
 * o destaque do gol anulado no ar.
 */
const lockCosmosKey = (db: Db, eventId: string, cosmosKey: string) =>
  db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`cosmos:${eventId}:${cosmosKey}`}, 0))`);

const validMinute = (m: number | null) => (m !== null && m >= 0 && m <= 200 ? m : null);

/**
 * Publica o destaque da Cosmos do lance em cada sala do jogo em que ela é anfitriã: cliente ativo com o `live_chat`,
 * a Cosmos ligada na sala (ou no padrão do cliente, se a sala não diz), o tipo de lance ligado nas salas do cliente e
 * ninguém da equipe agindo na sala nos últimos 10 min. Um destaque por lance e sala (`cosmos_key`), mesmo com várias
 * cópias da API ouvindo o mesmo lance. Devolve as salas em que publicou (o aviso ao stream sai no commit).
 */
export async function postCosmosHighlights(
  db: Db,
  input: {
    eventId: string;
    /** Chave da mensagem do jogo (`goal:...`, `status:break:1`...). */
    cosmosKey: string;
    /** Tipo da mensagem do jogo (filtra pelos tipos que o cliente ligou nas salas). */
    kind: string;
    minute: number | null;
    text: CosmosHighlightText;
    /**
     * Refaz minuto e texto a partir do lance como está gravado agora (lido dentro da fila do lance). Sem ele, valem
     * `minute` e `text`. Com várias cópias da API, a correção do placar pode chegar antes de o destaque existir: a
     * regravação não acha nada, e esta cópia publicaria o placar velho para sempre.
     */
    render?: (data: ChatGameData) => { minute: number | null; text: CosmosHighlightText };
    /**
     * Os clientes com o `live_chat` pelos direitos e pelo estado (`FanTenantAccess`, #2409). Lista vazia: nenhum. Sem
     * ela, vale a coluna `modules` do tenant.
     */
    tenantIds?: readonly string[];
  },
): Promise<{ tenantId: string; highlightId: string }[]> {
  if (input.tenantIds && !input.tenantIds.length) return [];
  await lockCosmosKey(db, input.eventId, input.cosmosKey);
  let { minute: rawMinute, text } = input;
  if (input.render) {
    const [gm] = await db.execute<{ data: ChatGameData }>(sql`
      select data from chat.game_message
       where event_id = ${input.eventId}::uuid and source_key = ${input.cosmosKey}`);
    if (gm) {
      if (gm.data?.cancelled === true) return [];
      ({ minute: rawMinute, text } = input.render(gm.data));
    }
  }
  const minute = validMinute(rawMinute);
  const result = await db.execute<{ tenant_id: string; id: string }>(sql`
    insert into chat.room_highlight (tenant_id, event_id, body, host_label, minute, posted_by, cosmos_key)
    select t.id, ${input.eventId}::uuid, ${cosmosBody(text)},
           coalesce(nullif(left(btrim(t.name), ${ROOM_HIGHLIGHT_LABEL_MAX}), ''), 'Host'),
           ${minute}, ${COSMOS_HOST}, ${input.cosmosKey}
      ${cosmosHostRooms(input.eventId, input.kind, input.tenantIds)}
       -- o lance ainda vale agora (a outra cópia pode ter anulado o gol depois desta ler o lance)
       and not exists (
         select 1 from chat.game_message gm
          where gm.event_id = ${input.eventId}::uuid and gm.source_key = ${input.cosmosKey}
            and gm.data->>'cancelled' = 'true')
    on conflict (tenant_id, event_id, cosmos_key) where cosmos_key is not null do nothing
    returning tenant_id, id`);
  const rows = [...result].map((r) => ({ tenantId: r.tenant_id, highlightId: r.id }));
  for (const r of rows)
    await notify(db, {
      tenantId: r.tenantId,
      fixtureId: input.eventId,
      highlightId: r.highlightId,
      removed: false,
    });
  return rows;
}

/**
 * Tira do ar os destaques da Cosmos de um lance que deixou de valer (gol anulado pelo VAR). Só os dela: o destaque
 * da equipe nunca sai sozinho. Rode numa transação (a fila por lance vale até o commit).
 */
export async function removeCosmosHighlights(
  db: Db,
  input: { eventId: string; cosmosKey: string },
): Promise<number> {
  await lockCosmosKey(db, input.eventId, input.cosmosKey);
  const rows = await db
    .update(chatRoomHighlight)
    .set({ removedAt: sql`now()`, removedBy: COSMOS_HOST })
    .where(
      and(
        eq(chatRoomHighlight.eventId, input.eventId),
        eq(chatRoomHighlight.cosmosKey, input.cosmosKey),
        eq(chatRoomHighlight.postedBy, COSMOS_HOST),
        isNull(chatRoomHighlight.removedAt),
        // o lance segue anulado agora: o aviso atrasado do VAR não derruba o gol que já voltou a valer
        sql`exists (select 1 from chat.game_message gm
                     where gm.event_id = ${input.eventId}::uuid and gm.source_key = ${input.cosmosKey}
                       and gm.data->>'cancelled' = 'true')`,
      ),
    )
    .returning({ tenantId: chatRoomHighlight.tenantId, id: chatRoomHighlight.id });
  for (const r of rows)
    await notify(db, { tenantId: r.tenantId, fixtureId: input.eventId, highlightId: r.id, removed: true });
  return rows.length;
}

/** Texto nos idiomas do widget; a enquete vai no idioma padrão do cliente. */
const localized = (locale: string | null, text: CosmosHighlightText): string =>
  locale?.startsWith('es') ? text.es : locale?.startsWith('en') ? text.en : text['pt-BR'];

/** Enquete da Cosmos ainda aberta na sala (no máximo uma por vez). */
const openCosmosPoll = (tenantId: string | SQL, eventId: string) => sql`
  select 1 as one from community.poll p
   where p.tenant_id = ${typeof tenantId === 'string' ? sql`${tenantId}::uuid` : tenantId}
     and p.event_id = ${eventId}::uuid and p.scope = 'room'
     and p.created_by = ${COSMOS_HOST} and p.closed_at is null
     and (p.closes_at is null or p.closes_at > now())`;

/**
 * Lança a enquete da Cosmos do momento do jogo em cada sala em que ela é anfitriã (as mesmas regras do destaque) e
 * com as enquetes automáticas ligadas nas salas do cliente (`auto_polls`). Uma por lance e sala (`auto_kind`), e só
 * uma da Cosmos aberta por sala de cada vez: a próxima espera a anterior fechar. Pergunta e opção extra no idioma
 * padrão do cliente; os times entram pelo nome. Devolve as enquetes criadas (o aviso ao stream sai no commit).
 */
export async function postCosmosPolls(
  db: Database,
  input: {
    eventId: string;
    /** Tipo da mensagem do jogo (filtra pelos tipos que o cliente ligou nas salas). */
    kind: string;
    /** Chave da mensagem do jogo: a enquete só sai se o lance ainda vale (gol não anulado). */
    sourceKey: string;
    autoKind: string;
    question: CosmosHighlightText;
    home: { id: string; name: string };
    away: { id: string; name: string };
    extra: { position: 'middle' | 'last'; label: CosmosHighlightText };
    closesAt: Date;
    /**
     * Os clientes com o `live_chat` pelos direitos e pelo estado (`FanTenantAccess`, #2409). Lista vazia: nenhum. Sem
     * ela, vale a coluna `modules` do tenant.
     */
    tenantIds?: readonly string[];
  },
): Promise<{ tenantId: string; pollId: string }[]> {
  if (input.tenantIds && !input.tenantIds.length) return [];
  const rooms = await db.execute<{ id: string; default_locale: string | null }>(sql`
    select t.id, t.default_locale
      ${cosmosHostRooms(input.eventId, input.kind, input.tenantIds)}
       and tc.auto_polls is distinct from false
       and not exists (${openCosmosPoll(sql`t.id`, input.eventId)})`);
  const out: { tenantId: string; pollId: string }[] = [];
  for (const room of rooms) {
    const team = (t: { id: string; name: string }) => ({
      label: t.name.slice(0, 120),
      personId: null,
      participantId: t.id,
    });
    const extra = {
      label: localized(room.default_locale, input.extra.label),
      personId: null,
      participantId: null,
    };
    const options =
      input.extra.position === 'middle'
        ? [team(input.home), extra, team(input.away)]
        : [team(input.home), team(input.away), extra];
    // fila por sala: dois lances tratados ao mesmo tempo em cópias diferentes da API não abrem duas enquetes dela
    const id = await db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`cosmos-poll:${room.id}:${input.eventId}`}, 0))`,
      );
      const [busy] = await tx.execute<{ one: number }>(sql`${openCosmosPoll(room.id, input.eventId)}`);
      if (busy) return null;
      // fila com o VAR do mesmo lance (closeCosmosPolls): gol anulado antes daqui não ganha enquete
      await lockCosmosKey(tx as unknown as Db, input.eventId, input.sourceKey);
      const [gone] = await tx.execute<{ one: number }>(sql`
        select 1 as one from chat.game_message gm
         where gm.event_id = ${input.eventId}::uuid and gm.source_key = ${input.sourceKey}
           and gm.data->>'cancelled' = 'true'`);
      if (gone) return null;
      return createAutoPoll(tx as unknown as Database, {
        tenantId: room.id,
        scope: 'room',
        communityId: null,
        eventId: input.eventId,
        kind: 'free',
        autoKind: input.autoKind,
        question: localized(room.default_locale, input.question),
        closesAt: input.closesAt,
        createdBy: COSMOS_HOST,
        options,
      });
    });
    if (id) out.push({ tenantId: room.id, pollId: id });
  }
  return out;
}

/**
 * Regrava o destaque da Cosmos de um lance corrigido (o placar do fim acertado pelo provedor, o placar de um gol
 * depois que o anterior foi anulado) e devolve ao ar o do gol anulado que voltou a valer. Só os dela e só o que
 * mudou; o que a equipe tirou do ar fica fora; não cria destaque novo. Rode numa transação.
 */
export async function refreshCosmosHighlights(
  db: Db,
  input: {
    eventId: string;
    cosmosKey: string;
    minute: number | null;
    text: CosmosHighlightText;
    /** Os dados do lance que geraram o texto: só regrava se ainda são os de `chat.game_message` (aviso atrasado não volta atrás). */
    data: unknown;
  },
): Promise<number> {
  await lockCosmosKey(db, input.eventId, input.cosmosKey);
  const body = cosmosBody(input.text);
  const minute = validMinute(input.minute);
  const result = await db.execute<{ tenant_id: string; id: string }>(sql`
    update chat.room_highlight h
       set body = ${body}, minute = ${minute}, removed_at = null, removed_by = null
      from api.tenant t
     where t.id = h.tenant_id
       and h.event_id = ${input.eventId}::uuid and h.cosmos_key = ${input.cosmosKey}
       and h.posted_by = ${COSMOS_HOST}
       -- no ar, ou tirado pela própria Cosmos (gol anulado que voltou); o que a equipe tirou fica fora
       and (h.removed_at is null or h.removed_by = ${COSMOS_HOST})
       and (h.removed_at is not null or h.body is distinct from ${body} or h.minute is distinct from ${minute})
       -- o lance vale agora e é este mesmo (o aviso de uma correção mais velha, atrasado noutra cópia, não volta atrás)
       and exists (
         select 1 from chat.game_message gm
          where gm.event_id = ${input.eventId}::uuid and gm.source_key = ${input.cosmosKey}
            and gm.data is not distinct from ${JSON.stringify(input.data)}::jsonb
            and gm.data->>'cancelled' is distinct from 'true')
    returning h.tenant_id, h.id`);
  const rows = [...result];
  for (const r of rows)
    await notify(db, { tenantId: r.tenant_id, fixtureId: input.eventId, highlightId: r.id, removed: false });
  return rows.length;
}

/**
 * Fecha as enquetes da Cosmos de um lance que deixou de valer (o "próximo gol" de um gol anulado), na mesma fila do
 * lance: a enquete criada antes do VAR fecha aqui; a que viria depois não sai (`postCosmosPolls` relê o lance). Só as
 * dela. Rode numa transação; o aviso ao stream sai no commit.
 */
export async function closeCosmosPolls(
  db: Db,
  input: { eventId: string; sourceKey: string; autoKind: string },
): Promise<number> {
  await lockCosmosKey(db, input.eventId, input.sourceKey);
  const result = await db.execute<{ tenant_id: string; id: string }>(sql`
    update community.poll
       set closed_at = now(), closed_by = ${COSMOS_HOST}
     where event_id = ${input.eventId}::uuid and scope = 'room' and auto_kind = ${input.autoKind}
       and created_by = ${COSMOS_HOST} and closed_at is null
       -- o lance segue anulado agora (o aviso atrasado do VAR não fecha a enquete do gol que voltou)
       and exists (
         select 1 from chat.game_message gm
          where gm.event_id = ${input.eventId}::uuid and gm.source_key = ${input.sourceKey}
            and gm.data->>'cancelled' = 'true')
    returning tenant_id, id`);
  const rows = [...result];
  for (const r of rows) await notifyRoomPoll(db, r.tenant_id, r.id);
  return rows.length;
}

// ---------------------------------------------------------------- resumo da Cosmos anfitriã (#1828 parte 3)

/** Chave do resumo da Cosmos de um momento (intervalo, fim): um por sala, ao lado do destaque com a frase pronta. */
export const cosmosSummaryKey = (sourceKey: string) => `summary:${sourceKey}`;

/** Sala que pode receber o resumo: o cliente e o idioma padrão dele. */
export interface CosmosSummaryRoom {
  tenantId: string;
  locale: string | null;
}

/**
 * Salas do jogo em que a Cosmos é anfitriã agora (as regras do destaque) e que ainda não têm a vez deste momento com
 * estes fatos. É a lista de quem pode pagar uma chamada ao modelo; cada sala ainda toma a vez (`claimCosmosSummary`)
 * antes de chamar.
 */
export async function cosmosSummaryRooms(
  db: Db,
  input: {
    eventId: string;
    kind: string;
    sourceKey: string;
    factsHash: string;
    /**
     * Os clientes com o `live_chat` pelos direitos e pelo estado (`FanTenantAccess`, #2409). Lista vazia: nenhum. Sem
     * ela, vale a coluna `modules` do tenant.
     */
    tenantIds?: readonly string[];
  },
): Promise<CosmosSummaryRoom[]> {
  if (input.tenantIds && !input.tenantIds.length) return [];
  const result = await db.execute<{ tenant_id: string; default_locale: string | null }>(sql`
    select t.id as tenant_id, t.default_locale
      ${cosmosHostRooms(input.eventId, input.kind, input.tenantIds)}
       and not exists (
         select 1 from chat.cosmos_summary s
          where s.tenant_id = t.id and s.event_id = ${input.eventId}::uuid and s.source_key = ${input.sourceKey}
            and s.facts_hash = ${input.factsHash})
       -- o resumo que a equipe tirou do ar não volta: nem chama o modelo (não cobra um resumo que não sai)
       and not exists (
         select 1 from chat.room_highlight h
          where h.tenant_id = t.id and h.event_id = ${input.eventId}::uuid
            and h.cosmos_key = ${cosmosSummaryKey(input.sourceKey)}
            and h.removed_at is not null and h.removed_by <> ${COSMOS_HOST})
     order by t.id`);
  return [...result].map((r) => ({ tenantId: r.tenant_id, locale: r.default_locale }));
}

/**
 * Toma a vez da sala neste momento, com estes fatos, ANTES da chamada ao modelo: duas cópias da API que acham o
 * momento novo ao mesmo tempo não cobram duas vezes. Fatos diferentes (lance corrigido) tomam a vez de novo. true se
 * esta chamada ficou com a vez.
 */
export async function claimCosmosSummary(
  db: Db,
  input: { tenantId: string; eventId: string; sourceKey: string; factsHash: string },
): Promise<boolean> {
  const result = await db.execute(sql`
    insert into chat.cosmos_summary (tenant_id, event_id, source_key, facts_hash)
    values (${input.tenantId}::uuid, ${input.eventId}::uuid, ${input.sourceKey}, ${input.factsHash})
    on conflict (tenant_id, event_id, source_key) do update
       set facts_hash = excluded.facts_hash, claimed_at = now()
     where chat.cosmos_summary.facts_hash <> excluded.facts_hash
    returning 1`);
  return [...result].length > 0;
}

/**
 * A vez da sala ainda é destes fatos? Conferido logo antes de cada chamada ao modelo: com muitas salas na fila, uma
 * correção que chegou no meio já tomou a vez com os fatos novos, e a sala que ainda esperava não paga um resumo velho.
 */
export async function cosmosSummaryClaimed(
  db: Db,
  input: { tenantId: string; eventId: string; sourceKey: string; factsHash: string },
): Promise<boolean> {
  const result = await db.execute(sql`
    select 1 from chat.cosmos_summary
     where tenant_id = ${input.tenantId}::uuid and event_id = ${input.eventId}::uuid
       and source_key = ${input.sourceKey} and facts_hash = ${input.factsHash}`);
  return [...result].length > 0;
}

/** Fila do resumo de um momento (até o fim da transação): tomar a vez, tirar do ar e publicar não se cruzam. */
export const lockCosmosSummary = (db: Db, eventId: string, sourceKey: string) =>
  lockCosmosKey(db, eventId, cosmosSummaryKey(sourceKey));

/** Momentos do jogo que já tiveram resumo (a correção de um lance pode deixá-los velhos). */
export async function cosmosSummaryMoments(db: Db, eventId: string): Promise<string[]> {
  const result = await db.execute<{ source_key: string }>(sql`
    select distinct source_key from chat.cosmos_summary where event_id = ${eventId}::uuid`);
  return [...result].map((r) => r.source_key);
}

/**
 * Tira do ar os resumos deste momento escritos com outros fatos (um lance mudou depois): o resumo novo entra no lugar,
 * e sem saldo a sala fica só com o destaque do lance, nunca com um placar velho. Só os da Cosmos. Rode numa transação.
 */
export async function retireStaleCosmosSummaries(
  db: Db,
  input: { eventId: string; sourceKey: string; factsHash: string },
): Promise<number> {
  const key = cosmosSummaryKey(input.sourceKey);
  await lockCosmosKey(db, input.eventId, key);
  const result = await db.execute<{ tenant_id: string; id: string }>(sql`
    update chat.room_highlight h
       set removed_at = now(), removed_by = ${COSMOS_HOST}
     where h.event_id = ${input.eventId}::uuid and h.cosmos_key = ${key}
       and h.posted_by = ${COSMOS_HOST} and h.removed_at is null
       and not exists (
         select 1 from chat.cosmos_summary s
          where s.tenant_id = h.tenant_id and s.event_id = h.event_id and s.source_key = ${input.sourceKey}
            and s.facts_hash = ${input.factsHash})
    returning h.tenant_id, h.id`);
  const rows = [...result];
  for (const r of rows)
    await notify(db, { tenantId: r.tenant_id, fixtureId: input.eventId, highlightId: r.id, removed: true });
  return rows.length;
}

/**
 * Publica o resumo que a Cosmos escreveu para um cliente (um por momento e sala; o de fatos novos toma o lugar do
 * velho). Confere de novo as regras da sala (a equipe pode ter agido enquanto o modelo escrevia), que o momento ainda
 * está gravado e que a vez ainda é destes fatos (a correção que chegou durante a chamada não deixa sair o resumo
 * velho). O resumo que a equipe tirou do ar não volta. Devolve o id do destaque, ou null se não publicou. Rode numa
 * transação (o aviso ao stream sai no commit).
 */
export async function postCosmosSummary(
  db: Db,
  input: {
    tenantId: string;
    eventId: string;
    kind: string;
    sourceKey: string;
    factsHash: string;
    minute: number | null;
    body: string;
    /**
     * Os clientes com o `live_chat` pelos direitos e pelo estado (`FanTenantAccess`, #2409). Lista vazia: nenhum. Sem
     * ela, vale a coluna `modules` do tenant.
     */
    tenantIds?: readonly string[];
  },
): Promise<string | null> {
  if (input.tenantIds && !input.tenantIds.length) return null;
  const body = input.body.trim().slice(0, ROOM_HIGHLIGHT_MAX);
  if (!body) return null;
  const key = cosmosSummaryKey(input.sourceKey);
  await lockCosmosKey(db, input.eventId, key);
  const minute = validMinute(input.minute);
  const [row] = await db.execute<{ id: string }>(sql`
    insert into chat.room_highlight as h (tenant_id, event_id, body, host_label, minute, posted_by, cosmos_key)
    select t.id, ${input.eventId}::uuid, ${body},
           coalesce(nullif(left(btrim(t.name), ${ROOM_HIGHLIGHT_LABEL_MAX}), ''), 'Host'),
           ${minute}, ${COSMOS_HOST}, ${key}
      ${cosmosHostRooms(input.eventId, input.kind, input.tenantIds)}
       and t.id = ${input.tenantId}::uuid
       and exists (
         select 1 from chat.game_message gm
          where gm.event_id = ${input.eventId}::uuid and gm.source_key = ${input.sourceKey})
       and exists (
         select 1 from chat.cosmos_summary s
          where s.tenant_id = t.id and s.event_id = ${input.eventId}::uuid and s.source_key = ${input.sourceKey}
            and s.facts_hash = ${input.factsHash})
    on conflict (tenant_id, event_id, cosmos_key) where cosmos_key is not null do update
       set body = excluded.body, minute = excluded.minute, removed_at = null, removed_by = null
     where h.posted_by = ${COSMOS_HOST} and (h.removed_at is null or h.removed_by = ${COSMOS_HOST})
    returning id`);
  if (!row) return null;
  await notify(db, {
    tenantId: input.tenantId,
    fixtureId: input.eventId,
    highlightId: row.id,
    removed: false,
  });
  return row.id;
}
