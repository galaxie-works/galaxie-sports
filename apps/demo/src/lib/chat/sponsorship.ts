/**
 * Patrocínio do Chat ao vivo no painel (#985 parte 2), só no servidor: a lista do cliente, as opções da tela
 * (patrocinadores do cadastro #1021 e competições com jogo por perto) e a gravação. Sempre filtrado pelo tenant da
 * sessão. O formato é de `sponsorship-utils`; a base de regras do texto fixado, da ação.
 */
import { pool } from '@/lib/auth/db';
import type { Locale } from '@/lib/i18n/config';
import { localized } from '@/lib/i18n/text';

import {
  MAX_CHAT_SPONSORSHIPS,
  type ChatSponsorshipInput,
  type ChatSponsorshipScope,
} from './sponsorship-utils';

export interface ChatSponsorshipRow {
  id: string;
  sponsorId: string;
  sponsorName: string;
  /** O patrocinador foi arquivado no cadastro: o patrocínio fica, mas não aparece em sala nenhuma. */
  sponsorArchived: boolean;
  scope: ChatSponsorshipScope;
  eventId: string | null;
  /** "Casa x Fora" do jogo, quando o escopo é a sala. */
  eventHome: string | null;
  eventAway: string | null;
  eventStartsAt: string | null;
  competitionId: string | null;
  competitionName: string | null;
  startsAt: string | null;
  endsAt: string | null;
  pinnedText: string | null;
  brandColor: string | null;
  /**
   * Versão para a gravação concorrente (#1778): a hora da última gravação em microssegundos. Quem grava manda a que
   * leu; se outra pessoa gravou no meio, a gravação é recusada (`stale`) em vez de passar por cima.
   */
  version: string;
}

export interface ChatSponsorOption {
  id: string;
  name: string;
}

export interface ChatCompetitionOption {
  id: string;
  name: string;
}

export class ChatSponsorshipError extends Error {
  constructor(readonly code: 'sponsor' | 'target' | 'limit' | 'notFound' | 'stale') {
    super(code);
    this.name = 'ChatSponsorshipError';
  }
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** Nome da competição no idioma do painel: o rótulo traduzido (`labels`), senão o nome do cadastro. */
const competitionName = (name: string | null, labels: Record<string, string> | null, locale: Locale) =>
  name === null ? null : localized(labels, locale) || name;

/** A versão do patrocínio (#1778): `updated_at` em microssegundos, como texto (passa do inteiro seguro do JS). */
const VERSION = `(extract(epoch from cs.updated_at) * 1000000)::bigint::text`;

const PARTICIPANT = (
  side: 'home' | 'away',
) => `(select coalesce(p.short_name, p.name) from core.event_participant ep
    join core.participant p on p.id = ep.participant_id
   where ep.event_id = e.id and ep.side = '${side}' limit 1)`;

/** Patrocínios do cliente: do mais geral ao mais específico e, no mesmo nível, o mais novo primeiro. */
export async function listChatSponsorships(
  tenantId: string,
  locale: Locale,
  eventId?: string,
): Promise<ChatSponsorshipRow[]> {
  const { rows } = await pool.query<{
    id: string;
    sponsor_id: string;
    sponsor_name: string;
    sponsor_archived: boolean;
    scope: ChatSponsorshipScope;
    event_id: string | null;
    home: string | null;
    away: string | null;
    event_starts_at: Date | null;
    competition_id: string | null;
    competition_name: string | null;
    competition_labels: Record<string, string> | null;
    starts_at: Date | null;
    ends_at: Date | null;
    pinned_text: string | null;
    brand_color: string | null;
    version: string;
  }>(
    `select cs.id, cs.sponsor_id, s.name as sponsor_name, s.archived_at is not null as sponsor_archived, cs.scope,
            cs.event_id, ${PARTICIPANT('home')} as home, ${PARTICIPANT('away')} as away, e.starts_at as event_starts_at,
            cs.competition_id, c.name as competition_name, c.labels as competition_labels, cs.starts_at, cs.ends_at, cs.pinned_text, cs.brand_color,
            ${VERSION} as version
       from chat.sponsorship cs
       join engage.sponsor s on s.tenant_id = cs.tenant_id and s.id = cs.sponsor_id
       left join core.event e on e.id = cs.event_id
       left join core.competition c on c.id = cs.competition_id
      where cs.tenant_id = $1 and ($2::uuid is null or cs.event_id = $2::uuid)
      order by case cs.scope when 'tenant' then 0 when 'competition' then 1 else 2 end, cs.created_at desc
      limit ${MAX_CHAT_SPONSORSHIPS}`,
    [tenantId, eventId ?? null],
  );
  return rows.map((r) => ({
    id: r.id,
    sponsorId: r.sponsor_id,
    sponsorName: r.sponsor_name,
    sponsorArchived: r.sponsor_archived,
    scope: r.scope,
    eventId: r.event_id,
    eventHome: r.home,
    eventAway: r.away,
    eventStartsAt: iso(r.event_starts_at),
    competitionId: r.competition_id,
    competitionName: competitionName(r.competition_name, r.competition_labels, locale),
    startsAt: iso(r.starts_at),
    endsAt: iso(r.ends_at),
    pinnedText: r.pinned_text,
    brandColor: r.brand_color,
    version: r.version,
  }));
}

/** Patrocinadores que podem ir para a sala: os do cadastro do cliente que não foram arquivados. */
export async function chatSponsorOptions(tenantId: string): Promise<ChatSponsorOption[]> {
  const { rows } = await pool.query<ChatSponsorOption>(
    `select id, name from engage.sponsor where tenant_id = $1 and archived_at is null order by name limit 200`,
    [tenantId],
  );
  return rows;
}

/**
 * Competições com jogo nos últimos 7 dias ou nos próximos 60 (onde uma sala pode abrir), mais as que já têm
 * patrocínio, para a lista não perder o que está gravado: estas entram primeiro no corte de 300, depois as de
 * maior cobertura e prestígio. Nome repetido (várias "Primera División") leva o código do país.
 */
export async function chatCompetitionOptions(
  tenantId: string,
  locale: Locale,
): Promise<ChatCompetitionOption[]> {
  const { rows } = await pool.query<{
    id: string;
    name: string;
    labels: Record<string, string> | null;
    country_code: string | null;
  }>(
    `select c.id, c.name, c.labels, c.country_code from core.competition c
      where c.id in (select e.competition_id from core.event e
                      where e.starts_at between now() - interval '7 days' and now() + interval '60 days')
         or c.id in (select competition_id from chat.sponsorship where tenant_id = $1 and competition_id is not null)
      order by (c.id in (select competition_id from chat.sponsorship
                          where tenant_id = $1 and competition_id is not null)) desc,
               c.tier, c.prestige desc, c.name
      limit 300`,
    [tenantId],
  );
  const named = rows.map((r) => ({ ...r, name: competitionName(r.name, r.labels, locale)! }));
  const count = new Map<string, number>();
  for (const r of named) count.set(r.name, (count.get(r.name) ?? 0) + 1);
  return named
    .map((r) => ({
      id: r.id,
      name: (count.get(r.name) ?? 0) > 1 && r.country_code ? `${r.name} (${r.country_code})` : r.name,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, locale));
}

/**
 * Grava (cria com `id` nulo, ou altera) o patrocínio. O patrocinador tem de ser do cliente e não estar arquivado
 * (o cadastro #1021 já recusou casa de aposta); o jogo e a competição têm de existir.
 */
export async function saveChatSponsorship(input: {
  tenantId: string;
  id: string | null;
  /** Na alteração, a versão que a tela leu (`ChatSponsorshipRow.version`). */
  version?: string | null;
  value: ChatSponsorshipInput;
  actor: string;
}): Promise<string> {
  const { tenantId, value: v } = input;
  const client = await pool.connect();
  try {
    await client.query('begin');
    // arquivado só passa quando já é o patrocinador deste patrocínio (mudar as datas ou o texto continua possível)
    const sponsor = await client.query(
      `select 1 from engage.sponsor s
        where s.tenant_id = $1 and s.id = $2
          and (s.archived_at is null
               or exists (select 1 from chat.sponsorship cs
                           where cs.tenant_id = $1 and cs.id = $3::uuid and cs.sponsor_id = s.id))`,
      [tenantId, v.sponsorId, input.id],
    );
    if (!sponsor.rowCount) throw new ChatSponsorshipError('sponsor');
    if (v.scope === 'room') {
      // o espelho pode reorganizar core.event: o jogo que já é deste patrocínio continua valendo para editar
      const ev = await client.query(
        `select 1 where exists (select 1 from core.event where id = $1)
            or exists (select 1 from chat.sponsorship cs
                        where cs.tenant_id = $2 and cs.id = $3::uuid and cs.event_id = $1)`,
        [v.eventId, tenantId, input.id],
      );
      if (!ev.rowCount) throw new ChatSponsorshipError('target');
    }
    if (v.scope === 'competition') {
      const comp = await client.query(`select 1 from core.competition where id = $1`, [v.competitionId]);
      if (!comp.rowCount) throw new ChatSponsorshipError('target');
    }
    const params = [
      tenantId,
      v.sponsorId,
      v.scope,
      v.eventId,
      v.competitionId,
      v.startsAt,
      v.endsAt,
      v.pinnedText,
      v.brandColor,
    ];
    let id: string;
    if (input.id === null) {
      // o limite conta com a trava do cliente: duas gravações juntas não passam dele
      await client.query(`select pg_advisory_xact_lock(hashtext('chat.sponsorship:' || $1))`, [tenantId]);
      const { rows } = await client.query<{ n: number }>(
        `select count(*)::int as n from chat.sponsorship where tenant_id = $1`,
        [tenantId],
      );
      if ((rows[0]?.n ?? 0) >= MAX_CHAT_SPONSORSHIPS) throw new ChatSponsorshipError('limit');
      const ins = await client.query<{ id: string }>(
        `insert into chat.sponsorship (tenant_id, sponsor_id, scope, event_id, competition_id, starts_at, ends_at,
                                       pinned_text, brand_color, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
        [...params, input.actor],
      );
      id = ins.rows[0]!.id;
    } else {
      const upd = await client.query<{ id: string }>(
        `update chat.sponsorship cs
            set sponsor_id = $2, scope = $3, event_id = $4, competition_id = $5, starts_at = $6, ends_at = $7,
                pinned_text = $8, brand_color = $9,
                -- sempre anda (duas gravações no mesmo microssegundo não ficam com a mesma versão)
                updated_at = greatest(clock_timestamp(), cs.updated_at + interval '1 microsecond')
          where cs.tenant_id = $1 and cs.id = $10
            and ($11::text is null or ${VERSION} = $11::text)
          returning cs.id`,
        [...params, input.id, input.version ?? null],
      );
      if (!upd.rowCount) throw await missingOrStale(client, tenantId, input.id);
      id = upd.rows[0]!.id;
    }
    await client.query('commit');
    return id;
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** A gravação não achou a linha: sumiu (apagada) ou outra pessoa gravou no meio. */
async function missingOrStale(
  db: { query(text: string, values: unknown[]): Promise<{ rowCount: number | null }> },
  tenantId: string,
  id: string,
): Promise<ChatSponsorshipError> {
  const { rowCount } = await db.query(`select 1 from chat.sponsorship where tenant_id = $1 and id = $2`, [
    tenantId,
    id,
  ]);
  return new ChatSponsorshipError(rowCount ? 'stale' : 'notFound');
}

/**
 * Apaga o patrocínio (o patrocinador continua no cadastro; as impressões ficam no relatório #1021). Com `version`, só
 * apaga o que a tela leu: alterado por outra pessoa no meio, recusa (`stale`).
 */
export async function deleteChatSponsorship(
  tenantId: string,
  id: string,
  version: string | null = null,
): Promise<void> {
  const res = await pool.query(
    `delete from chat.sponsorship cs
      where cs.tenant_id = $1 and cs.id = $2 and ($3::text is null or ${VERSION} = $3::text)`,
    [tenantId, id, version],
  );
  if (!res.rowCount) throw await missingOrStale(pool, tenantId, id);
}
