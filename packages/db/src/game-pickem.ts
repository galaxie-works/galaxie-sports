/**
 * Pick'em semanal (#972): os jogos de uma liga na semana, as escolhas do torcedor e a tabela da semana. As escolhas são
 * Palpites comuns (vencedor de cada jogo e `total_score` do último jogo, que desempata), gravados pelo PUT do Palpite;
 * aqui só se lê.
 */
import { sql } from 'drizzle-orm';
import type { Database } from './client.js';
import type { GameProgramKey } from './game.js';

export interface PickemGame {
  eventId: string;
  startsAt: Date;
  status: string;
  home: { id: string; name: string; shortName: string | null } | null;
  away: { id: string; name: string; shortName: string | null } | null;
  score: { home: number | null; away: number | null } | null;
}

/** Jogos da liga com início na semana [startsAt, endsAt), em ordem de horário. Cancelados ficam de fora. */
export async function readPickemGames(
  db: Pick<Database, 'execute'>,
  key: { competitionId: string; sports: readonly string[]; startsAt: Date; endsAt: Date },
): Promise<PickemGame[]> {
  const rows = await db.execute<{
    id: string;
    starts_at: Date | string;
    status: string;
    score: { home: number | null; away: number | null } | null;
    home_id: string | null;
    home_name: string | null;
    home_short: string | null;
    away_id: string | null;
    away_name: string | null;
    away_short: string | null;
  }>(sql`
    select e.id, e.starts_at, e.status, e.score,
           h.id as home_id, h.name as home_name, h.short_name as home_short,
           a.id as away_id, a.name as away_name, a.short_name as away_short
      from core.event e
      left join core.event_participant eh on eh.event_id = e.id and eh.side = 'home'
      left join core.participant h on h.id = eh.participant_id
      left join core.event_participant ea on ea.event_id = e.id and ea.side = 'away'
      left join core.participant a on a.id = ea.participant_id
     where e.competition_id = ${key.competitionId}
       and e.sport = any(${`{${key.sports.join(',')}}`}::text[])
       and e.starts_at >= ${key.startsAt.toISOString()}::timestamptz
       and e.starts_at < ${key.endsAt.toISOString()}::timestamptz
       and e.status <> 'cancelled'
     order by e.starts_at, e.id`);
  return rows.map((r) => ({
    eventId: r.id,
    startsAt: new Date(r.starts_at),
    status: r.status,
    home: r.home_id ? { id: r.home_id, name: r.home_name!, shortName: r.home_short } : null,
    away: r.away_id ? { id: r.away_id, name: r.away_name!, shortName: r.away_short } : null,
    score: r.score ? { home: r.score.home ?? null, away: r.score.away ?? null } : null,
  }));
}

export interface PickemPick {
  eventId: string;
  kind: 'winner' | 'quantity';
  value: Record<string, unknown>;
  state: string;
}

/** Escolhas do torcedor nos jogos da semana: vencedor de cada um e o chute do total (`total_score`). */
export async function readPickemPicks(
  db: Pick<Database, 'execute'>,
  key: GameProgramKey & { profileId: string; eventIds: readonly string[]; tiebreakSubject: string },
): Promise<PickemPick[]> {
  if (key.eventIds.length === 0) return [];
  const rows = await db.execute<{
    event_id: string;
    kind: 'winner' | 'quantity';
    value: Record<string, unknown>;
    state: string;
  }>(sql`
    select event_id, kind, value, state from game.prediction
     where tenant_id = ${key.tenantId} and program_country = ${key.programCountry}
       and profile_id = ${key.profileId}
       and event_id = any(${`{${key.eventIds.join(',')}}`}::uuid[])
       and (kind = 'winner' or (kind = 'quantity' and subject = ${key.tiebreakSubject}))`);
  return rows.map((r) => ({ eventId: r.event_id, kind: r.kind, value: r.value, state: r.state }));
}

export interface PickemStandingRow {
  position: number;
  profileId: string;
  nickname: string | null;
  /** Vencedores acertados nos jogos encerrados. */
  correct: number;
  /** Jogos com escolha feita. */
  picks: number;
  /** Chute do total do último jogo (null = sem chute). */
  tiebreakGuess: number | null;
  /** Distância do chute ao total; null enquanto o último jogo não acabou ou sem chute. */
  tiebreakDistance: number | null;
}

/**
 * Tabela da semana: mais vencedores acertados primeiro; o empate fica com quem chutou mais perto do total do último
 * jogo (sem chute vai atrás). Quem segue empatado divide a posição. Perfil congelado pela antifraude ou apagado não
 * entra; o apelido segue a regra do Ranking (menor sem permissão do responsável aparece sem apelido, menos para ele
 * mesmo). Devolve os `limit` primeiros e, se pedido, a linha do próprio torcedor.
 */
export async function readPickemStandings(
  db: Pick<Database, 'execute'>,
  key: GameProgramKey & {
    eventIds: readonly string[];
    tiebreakEventId: string | null;
    tiebreakSubject: string;
    limit: number;
    viewerProfileId?: string;
  },
): Promise<{ rows: PickemStandingRow[]; me: PickemStandingRow | null }> {
  if (key.eventIds.length === 0) return { rows: [], me: null };
  const viewer = key.viewerProfileId ?? null;
  const rows = await db.execute<{
    position: string;
    profile_id: string;
    nickname: string | null;
    correct: string;
    picks: string;
    guess: number | null;
    distance: number | null;
  }>(sql`
    with games as (
      select e.id, e.status,
             case when e.status = 'finished' and (e.score->>'home') is not null and (e.score->>'away') is not null
                  then case when (e.score->>'home')::int > (e.score->>'away')::int then 'home'
                            when (e.score->>'home')::int < (e.score->>'away')::int then 'away'
                            else 'draw' end end as result,
             case when e.status = 'finished' and (e.score->>'home') is not null and (e.score->>'away') is not null
                  then (e.score->>'home')::int + (e.score->>'away')::int end as total
        from core.event e
       where e.id = any(${`{${key.eventIds.join(',')}}`}::uuid[])
    ),
    picks as (
      select p.profile_id,
             count(*) filter (where p.kind = 'winner') as picks,
             count(*) filter (where p.kind = 'winner' and g.result is not null and p.value->>'pick' = g.result)
               as correct,
             max((p.value->>'atLeast')::int) filter (
               where p.kind = 'quantity' and p.subject = ${key.tiebreakSubject}
                 and p.event_id = ${key.tiebreakEventId}::uuid) as guess,
             max(g.total) filter (where g.id = ${key.tiebreakEventId}::uuid) as total
        from game.prediction p
        join games g on g.id = p.event_id
       where p.tenant_id = ${key.tenantId} and p.program_country = ${key.programCountry}
         and p.state <> 'void'
         and (p.kind = 'winner' or (p.kind = 'quantity' and p.subject = ${key.tiebreakSubject}))
         and not exists (
           select 1 from game.profile_freeze fz
            where fz.tenant_id = p.tenant_id and fz.program_country = p.program_country
              and fz.profile_id = p.profile_id)
       group by p.profile_id
      having count(*) filter (where p.kind = 'winner') > 0
    ),
    ranked as (
      select pk.profile_id, pk.picks, pk.correct, pk.guess,
             case when pk.guess is not null and t.total is not null then abs(pk.guess - t.total) end as distance,
             case when f.guardian_features is null or 'ranking' = any(f.guardian_features)
                    or f.id = ${viewer}::uuid
                  then f.nickname end as nickname
        from picks pk
        cross join (select max(total) as total from games where id = ${key.tiebreakEventId}::uuid) t
        join fan.profile f on f.tenant_id = ${key.tenantId} and f.id = pk.profile_id and f.deleted_at is null
    ),
    positioned as (
      select *, rank() over (order by correct desc, distance asc nulls last) as position from ranked
    )
    select position, profile_id, nickname, correct, picks, guess, distance from (
      (select * from positioned order by position, profile_id limit ${key.limit})
      union
      (select * from positioned where profile_id = ${viewer}::uuid)
    ) x
    order by position, profile_id`);
  const out = rows.map((r) => ({
    position: Number(r.position),
    profileId: r.profile_id,
    nickname: r.nickname,
    correct: Number(r.correct),
    picks: Number(r.picks),
    tiebreakGuess: r.guess === null ? null : Number(r.guess),
    tiebreakDistance: r.distance === null ? null : Number(r.distance),
  }));
  const me = viewer ? (out.find((r) => r.profileId === viewer) ?? null) : null;
  // a linha do torcedor fora do top vem por último na consulta e fica só no `me`
  return { rows: out.slice(0, key.limit), me };
}
