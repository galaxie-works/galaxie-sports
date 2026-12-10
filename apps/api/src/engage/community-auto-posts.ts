/**
 * Posts automáticos do jogo no Feed das Comunidades (#1367): próximo jogo, começou, gols e fim, nas Comunidades das
 * Âncoras do jogo (campeonato, times e atletas, e as pessoas do elenco). O que cada jogo pede vem de
 * `desiredAutoPosts` (`@galaxie/engage`); aqui a leitura do jogo e a gravação.
 *
 * - **Tempo real:** ouve `event.status_changed`, `event.score_changed` e `event.incident_added` (o mesmo
 *   `ChangeStream` do chat) e reconcilia o jogo, um de cada vez por jogo.
 * - **Varredura:** a cada 10 min, os jogos que começam nas próximas 24 h ganham o "próximo jogo", e os ao vivo são
 *   reconciliados de novo (cobre o tempo real desligado).
 * - **Sem duplicata:** um post por tipo, jogo e Comunidade (`post_auto_uq`). Reprocessar só regrava o que mudou
 *   (`data is distinct from`); gol anulado atualiza o post, sem apagar.
 * - A Âncora "esporte" fica de fora (seriam todos os jogos do esporte). Sem IA e sem créditos.
 * - **Enquetes automáticas (#947):** "quem marca primeiro?" nas 24 h antes (fecha no início) e o craque do jogo no fim
 *   (aberto 12 h, com a escalação), nas Comunidades e nas Salas do Jogo. O cliente desliga por Comunidade
 *   (`auto_polls`) e nas salas (`chat.tenant_config.auto_polls`).
 * - **Módulos (#2348):** quem recebe é decidido pelos direitos do acordo e pelo estado do cliente (`FanTenantAccess`,
 *   o mesmo das rotas do torcedor), não pelas colunas do tenant: módulo retirado ou trial vencido não recebe, módulo
 *   concedido recebe.
 */
import type { RealtimeChange } from '@galaxie/contracts';
import {
  createAutoPoll,
  event,
  eventIncident,
  eventParticipant,
  participant,
  person,
  type Database,
} from '@galaxie/db';
import {
  AUTO_MOM_OPEN_MS,
  AUTO_POLL_QUESTIONS,
  desiredAutoPolls,
  desiredAutoPosts,
  desiredGameMessages,
  UPCOMING_WINDOW_MS,
} from '@galaxie/engage';
import { buildLineups } from '../events/detail.js';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { fanTenantAccess, type FanTenantAccess } from './fan-tenant.js';

const TOPICS = new Set(['event.incident_added', 'event.score_changed', 'event.status_changed']);
/** Post automático segue a guarda de 2 anos do que sai no Feed. */
const AUTO_RETENTION_DAYS = 730;

interface Logger {
  warn(obj: object, msg?: string): void;
  info?(obj: object, msg?: string): void;
}

/**
 * Comunidades ativas cuja Âncora está no jogo, em cliente que não está cancelado nem suspenso. O módulo e o trial
 * vencido são conferidos depois, pelos direitos (`allowedCommunities`).
 */
const matchedCommunities = (eventId: string) => sql`
  with ev as (select id, competition_id, season_id, starts_at from core.event where id = ${eventId}::uuid),
  parts as (select participant_id from core.event_participant where event_id = ${eventId}::uuid),
  anchors as (
    select 'competition'::text as t, ev.competition_id::text as id from ev where ev.competition_id is not null
    union
    select 'participant', parts.participant_id::text from parts
    union
    select 'person', r.person_id::text
      from core.roster r, ev
     where r.participant_id in (select participant_id from parts)
       and r.role in ('player', 'coach')
       and (r.season_id is null or r.season_id = ev.season_id)
       and (r.valid_from is null or r.valid_from <= (ev.starts_at at time zone 'UTC')::date)
       and (r.valid_to is null or r.valid_to >= (ev.starts_at at time zone 'UTC')::date)
  )
  select c.tenant_id, c.id
    from community.community c
    join anchors a on a.t = c.anchor_type and a.id = c.anchor_id
    join api.tenant t on t.id = c.tenant_id
   where c.state = 'active'
     and t.state in ('trial', 'active', 'past_due')`;

const uuids = (ids: readonly string[]) =>
  sql`array[${sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )}]::uuid[]`;

/** As Comunidades da lista (nunca vazia), como linhas `(tenant_id, id)` para o SQL. */
const communityRows = (list: readonly Matched[]) => sql`
  select * from unnest(${uuids(list.map((m) => m.tenant_id))}, ${uuids(list.map((m) => m.id))}) as m(tenant_id, id)`;

type Matched = {
  tenant_id: string;
  id: string;
};

export class CommunityAutoPosts {
  private readonly running = new Map<string, { pending: boolean }>();

  constructor(
    private readonly db: Database,
    private readonly options: { logger?: Logger; now?: () => number; access?: FanTenantAccess } = {},
  ) {}

  private get access(): FanTenantAccess {
    return this.options.access ?? fanTenantAccess(this.db);
  }

  /** Só os clientes que têm o módulo pelos direitos e estão em estado com acesso. */
  private async withModule<T extends { tenant_id: string }>(
    rows: readonly T[],
    module: 'communities' | 'live_chat',
  ): Promise<T[]> {
    const ok = new Map<string, boolean>();
    for (const tenantId of new Set(rows.map((r) => r.tenant_id)))
      ok.set(tenantId, await this.access.hasModule(tenantId, module));
    return rows.filter((r) => ok.get(r.tenant_id));
  }

  /** As Comunidades do jogo cujo cliente tem o módulo `communities`. */
  private async allowedCommunities(eventId: string): Promise<Matched[]> {
    const rows = await this.db.execute<Matched>(matchedCommunities(eventId));
    return this.withModule([...rows], 'communities');
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  /** Ouvinte do `ChangeStream`: nunca lança (falha vira log). */
  handle = (change: RealtimeChange): void => {
    if (!TOPICS.has(change.topic)) return;
    void this.schedule(change.event_id).catch((err: unknown) =>
      this.options.logger?.warn({ err, event: change.event_id }, 'comunidades: posts do jogo falharam'),
    );
  };

  private async schedule(eventId: string): Promise<void> {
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
        await this.reconcile(eventId);
      }
    } finally {
      this.running.delete(eventId);
    }
  }

  /**
   * Grava os posts e as enquetes automáticas que o jogo pede, em todas as Comunidades das Âncoras dele (e, nas
   * enquetes, nas Salas do Jogo). Devolve quantas linhas mudaram.
   */
  async reconcile(eventId: string): Promise<number> {
    const [ev] = await this.db
      .select({
        sport: event.sport,
        status: event.status,
        score: event.score,
        startsAt: event.startsAt,
        updatedAt: event.updatedAt,
        provisional: event.isProvisional,
      })
      .from(event)
      .where(eq(event.id, eventId))
      .limit(1);
    if (!ev || ev.provisional) return 0;
    const teams = await this.db
      .select({ id: participant.id, name: participant.name, side: eventParticipant.side })
      .from(eventParticipant)
      .innerJoin(participant, eq(participant.id, eventParticipant.participantId))
      .where(and(eq(eventParticipant.eventId, eventId), inArray(eventParticipant.side, ['home', 'away'])));
    const matched = await this.allowedCommunities(eventId);
    // nenhuma Comunidade no jogo: nem lê a linha do tempo
    const posts = matched.length ? await this.reconcilePosts(eventId, ev, teams, matched) : 0;
    return posts + (await this.reconcilePolls(eventId, ev, teams, matched));
  }

  private async reconcilePosts(
    eventId: string,
    ev: { status: string; score: { home?: number | null; away?: number | null } | null; startsAt: Date },
    teams: { id: string; name: string; side: string }[],
    matched: readonly Matched[],
  ): Promise<number> {
    const home = teams.find((t) => t.side === 'home');
    const away = teams.find((t) => t.side === 'away');
    const sides = new Map(teams.map((t) => [t.id, t.side as 'home' | 'away']));

    // jogo acompanhado: já tem post de começo ou de gol em alguma Comunidade
    const [followed] = await this.db.execute<{ ok: boolean }>(sql`
      select exists (select 1 from community.post
                      where attachment_type = 'event' and attachment_id = ${eventId}::uuid
                        and auto_kind is not null and auto_kind <> 'upcoming') as ok`);
    const stored = await this.db.execute<{ auto_kind: string; data: Record<string, unknown> }>(sql`
      select distinct on (auto_kind) auto_kind, data from community.post
       where attachment_type = 'event' and attachment_id = ${eventId}::uuid and auto_kind like 'goal:%'
       order by auto_kind, created_at`);

    const incidents = await this.db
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
      .orderBy(asc(eventIncident.sequence));
    const goals = desiredGameMessages(
      incidents.map((i) => ({
        ...i,
        shootout: (i.comments ?? '').trim().toLowerCase() === 'penalty shootout',
      })),
      sides,
      stored.map((s) => {
        const team = s.data.team as { id?: string } | null | undefined;
        return {
          key: s.auto_kind,
          participantId: team?.id ?? null,
          minute: (s.data.minute as number | null | undefined) ?? null,
          extra: (s.data.extra as number | null | undefined) ?? null,
          cancelled: s.data.cancelled === true,
        };
      }),
    ).filter((m) => m.kind === 'goal');
    const people = goals.map((g) => g.personId).filter((id): id is string => !!id);
    const names = new Map(
      people.length
        ? (
            await this.db
              .select({ id: person.id, name: person.name })
              .from(person)
              .where(inArray(person.id, [...new Set(people)]))
          ).map((p) => [p.id, p.name])
        : [],
    );
    const prevPlayer = new Map(stored.map((s) => [s.auto_kind, (s.data.player as string | null) ?? null]));
    const teamOf = (id: string | null) => {
      const t = teams.find((x) => x.id === id);
      return t ? { id: t.id, name: t.name } : null;
    };

    const desired = desiredAutoPosts({
      status: ev.status,
      startsAt: ev.startsAt.getTime(),
      now: this.now(),
      home: home ? { id: home.id, name: home.name } : null,
      away: away ? { id: away.id, name: away.name } : null,
      score:
        ev.score && typeof ev.score.home === 'number'
          ? { home: ev.score.home, away: ev.score.away ?? 0 }
          : null,
      goals: goals.map((g) => ({
        key: g.key,
        minute: g.minute,
        extra: g.extra,
        detail: g.detail,
        score: g.score,
        cancelled: g.cancelled,
        team: teamOf(g.participantId),
        player: g.personId ? (names.get(g.personId) ?? null) : (prevPlayer.get(g.key) ?? null),
      })),
      followed: followed?.ok === true,
    });

    let changed = 0;
    for (const p of desired) {
      const data = JSON.stringify({ kind: p.kind, ...p.data });
      const rows = await this.db.execute<{ id: string }>(sql`
        insert into community.post
          (tenant_id, community_id, author, auto_kind, data, attachment_type, attachment_id, purge_at)
        select m.tenant_id, m.id, 'system', ${p.key}, ${data}::jsonb, 'event', ${eventId}::uuid,
               now() + make_interval(days => ${AUTO_RETENTION_DAYS})
          from (${communityRows(matched)}) m
        on conflict (tenant_id, community_id, auto_kind, attachment_id) where auto_kind is not null
        do update set data = excluded.data, updated_at = now()
           where community.post.data is distinct from excluded.data
        returning id`);
      changed += rows.length;
    }
    return changed;
  }

  /**
   * Enquetes automáticas do jogo (#947): "quem marca primeiro?" antes e o craque no fim, nas Comunidades das Âncoras
   * (com a opção ligada) e nas Salas do Jogo dos clientes com o Chat ao vivo (com a opção ligada) que já têm a sala
   * ou uma Comunidade no jogo. Uma por tipo, jogo e lugar: repetir não cria outra.
   */
  private async reconcilePolls(
    eventId: string,
    ev: { sport: string; status: string; startsAt: Date; updatedAt: Date },
    teams: { id: string; name: string; side: string }[],
    matched: readonly Matched[],
  ): Promise<number> {
    const home = teams.find((t) => t.side === 'home');
    const away = teams.find((t) => t.side === 'away');
    const wanted = desiredAutoPolls({
      status: ev.status,
      startsAt: ev.startsAt.getTime(),
      endedAt: ev.status === 'finished' ? ev.updatedAt.getTime() : null,
      now: this.now(),
      hasTeams: !!home && !!away,
    });
    if (!wanted.length) return 0;
    const communities = matched.length
      ? await this.db.execute<Matched>(sql`
      select m.tenant_id, m.id from (${communityRows(matched)}) m
        join community.community c on c.tenant_id = m.tenant_id and c.id = m.id
       where c.auto_polls`)
      : [];
    const communityTenants = [...new Set(matched.map((m) => m.tenant_id))];
    const rooms = await this.withModule(
      await this.db.execute<{ tenant_id: string }>(sql`
      select t.id as tenant_id
        from api.tenant t
        left join chat.tenant_config tc on tc.tenant_id = t.id
       where t.state in ('trial', 'active', 'past_due')
         and tc.auto_polls is distinct from false
         and (exists (select 1 from chat.room r where r.tenant_id = t.id and r.event_id = ${eventId}::uuid)
              ${communityTenants.length ? sql`or t.id = any(${uuids(communityTenants)})` : sql``})`),
      'live_chat',
    );
    const targets = [
      ...communities.map((c) => ({ tenantId: c.tenant_id, scope: 'community' as const, communityId: c.id })),
      ...rooms.map((r) => ({ tenantId: r.tenant_id, scope: 'room' as const, communityId: null })),
    ];
    if (!targets.length) return 0;
    let created = 0;
    for (const w of wanted) {
      let options: { label: string | null; personId: string | null; participantId: string | null }[];
      if (w.kind === 'first_scorer')
        options = [home!, away!].map((t) => ({
          label: t.name.slice(0, 120),
          personId: null,
          participantId: t.id,
        }));
      else {
        const lineups = await buildLineups(this.db, { id: eventId, sport: ev.sport }, undefined);
        options = lineups.lineups.flatMap((l) =>
          [...l.start_xi, ...l.substitutes]
            .filter((p) => p.person.id)
            .map((p) => ({ label: null, personId: p.person.id!, participantId: l.team.id ?? null })),
        );
        // sem escalação, sem craque (a equipe pode criar depois, quando sair)
        if (options.length < 2) continue;
      }
      for (const t of targets) {
        const id = await createAutoPoll(this.db, {
          tenantId: t.tenantId,
          scope: t.scope,
          communityId: t.communityId,
          eventId,
          kind: w.kind === 'man_of_match' ? 'man_of_match' : 'free',
          autoKind: w.kind,
          question: AUTO_POLL_QUESTIONS[w.kind]['pt-BR'],
          closesAt: new Date(w.closesAt),
          options,
        });
        if (id) created += 1;
      }
    }
    return created;
  }

  /** Jogos das próximas 24 h, ao vivo e recém-terminados: "próximo jogo", enquetes e a rede de segurança do tempo real. */
  async sweep(): Promise<{ events: number; changed: number }> {
    const now = this.now();
    const rows = await this.db
      .select({ id: event.id })
      .from(event)
      .where(
        and(
          // os agendados das próximas 24 h, os ainda em andamento (mesmo longos, teto de 3 dias) e os que
          // terminaram há pouco (o craque do jogo, se o tempo real perdeu o apito)
          sql`(${event.status} in ('scheduled', 'live', 'break', 'suspended')
               or (${event.status} = 'finished'
                   and ${event.updatedAt} > ${new Date(now - AUTO_MOM_OPEN_MS).toISOString()}::timestamptz))`,
          sql`${event.startsAt} > ${new Date(now - 3 * 86_400_000).toISOString()}::timestamptz`,
          sql`${event.startsAt} <= ${new Date(now + UPCOMING_WINDOW_MS).toISOString()}::timestamptz`,
          sql`not ${event.isProvisional}`,
          // só jogos com sala aberta ou alguma Âncora de Comunidade ativa (a maioria dos jogos não tem)
          sql`(exists (select 1 from chat.room r where r.event_id = ${event.id}) or exists (
            select 1 from community.community c
             where c.state = 'active'
               and ((c.anchor_type = 'competition' and c.anchor_id = ${event.competitionId}::text)
                 or (c.anchor_type = 'participant' and c.anchor_id in (
                       select ep.participant_id::text from core.event_participant ep where ep.event_id = ${event.id}))
                 or (c.anchor_type = 'person' and c.anchor_id in (
                       select r.person_id::text from core.roster r
                         join core.event_participant ep on ep.participant_id = r.participant_id
                        where ep.event_id = ${event.id})))))`,
        ),
      )
      .limit(2_000);
    let changed = 0;
    for (const r of rows) changed += await this.reconcile(r.id);
    return { events: rows.length, changed };
  }
}

export function startCommunityAutoPosts(
  feed: CommunityAutoPosts,
  log: Logger,
  everyMs = 10 * 60_000,
): () => void {
  let busy = false;
  const run = () => {
    if (busy) return;
    busy = true;
    feed
      .sweep()
      .then((r) => {
        if (r.changed) log.info?.(r, 'comunidades: posts automáticos do jogo');
      })
      .catch((err: unknown) => log.warn({ err }, 'comunidades: varredura dos posts do jogo falhou'))
      .finally(() => {
        busy = false;
      });
  };
  const first = setTimeout(run, Math.floor(20_000 + Math.random() * 30_000));
  first.unref();
  const timer = setInterval(run, everyMs);
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
