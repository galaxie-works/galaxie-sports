/**
 * Jogos da Âncora de uma Comunidade (#949): a Comunidade leva às Salas do Jogo das partidas da sua Âncora. A Sala do
 * Jogo não pertence à Comunidade: é uma por partida e por cliente, com as torcidas juntas (#915). Aqui só a leitura
 * dos jogos; a janela da sala (abre e fecha, #959) e o módulo `live_chat` ficam na rota.
 *
 * Por tipo de Âncora:
 * - `competition`: os jogos do campeonato;
 * - `participant`: os jogos do time ou atleta;
 * - `person`: os jogos dos times em que a pessoa está no elenco (atual ou da temporada do jogo);
 * - `sport`: os jogos do esporte, os mais importantes primeiro (são muitos).
 */
import { sql, type SQL } from 'drizzle-orm';
import type { Database } from './client.js';
import type { CommunityAnchorType } from './schema/community.js';

export interface CommunityGameRow {
  id: string;
  sport: string;
  competitionId: string | null;
  competitionName: string | null;
  startsAt: Date;
  endsAtExpected: Date;
  status: string;
  updatedAt: Date;
  score: unknown;
  participants: { id: string; name: string | null; side: string }[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Jogos em andamento ou recém-terminados entram na lista por esta margem antes de agora. */
export const COMMUNITY_GAMES_LOOKBACK_HOURS = 6;
/** Jogo ainda em andamento entra mesmo começado antes da margem, até este teto (fornecedor que esqueceu de encerrar). */
const IN_PLAY_MAX_DAYS = 3;

/**
 * Filtro dos jogos da Âncora sobre `core.event e` (a pessoa: os times do elenco atual ou da temporada do jogo). Âncora
 * com id que não é UUID (fora o esporte) não acha jogo nenhum: quem chama confere antes.
 */
export function anchorEventFilter(anchorType: CommunityAnchorType, anchorId: string): SQL {
  return anchorType === 'sport'
    ? sql`e.sport = ${anchorId}`
    : anchorType === 'competition'
      ? sql`e.competition_id = ${anchorId}::uuid`
      : anchorType === 'participant'
        ? sql`exists (select 1 from core.event_participant ep
                         where ep.event_id = e.id and ep.participant_id = ${anchorId}::uuid)`
        : sql`exists (select 1 from core.event_participant ep
                          join core.roster r on r.participant_id = ep.participant_id
                         where ep.event_id = e.id and r.person_id = ${anchorId}::uuid
                           and r.role in ('player', 'coach')
                           and (r.season_id is null or r.season_id = e.season_id)
                           and (r.valid_from is null or r.valid_from <= (e.starts_at at time zone 'UTC')::date)
                           and (r.valid_to is null or r.valid_to >= (e.starts_at at time zone 'UTC')::date))`;
}

export async function anchorGames(
  db: Database,
  input: {
    anchorType: CommunityAnchorType;
    anchorId: string;
    now: Date;
    /** Até quantos dias à frente. */
    days: number;
    limit: number;
  },
): Promise<CommunityGameRow[]> {
  const { anchorType, anchorId } = input;
  if (anchorType !== 'sport' && !UUID.test(anchorId)) return [];
  const from = new Date(input.now.getTime() - COMMUNITY_GAMES_LOOKBACK_HOURS * 3_600_000).toISOString();
  const to = new Date(input.now.getTime() + input.days * 86_400_000).toISOString();
  const inPlayFrom = new Date(input.now.getTime() - IN_PLAY_MAX_DAYS * 86_400_000).toISOString();
  const anchor = anchorEventFilter(anchorType, anchorId);
  // o esporte inteiro tem milhares de jogos: os mais importantes primeiro; nas outras Âncoras, a ordem do calendário
  const order =
    anchorType === 'sport'
      ? sql`e.importance desc, e.starts_at asc, e.id asc`
      : sql`e.starts_at asc, e.id asc`;
  const rows = await db.execute<{
    id: string;
    sport: string;
    competition_id: string | null;
    competition_name: string | null;
    starts_at: string;
    ends_at_expected: string;
    status: string;
    updated_at: string;
    score: unknown;
    participants: { id: string; name: string | null; side: string }[] | null;
  }>(sql`
    select e.id, e.sport, e.competition_id, c.name as competition_name, e.starts_at, e.ends_at_expected,
           e.status, e.updated_at, e.score,
           (select json_agg(json_build_object('id', p.id, 'name', p.name, 'side', ep.side)
                            order by case ep.side when 'home' then 0 when 'away' then 1 else 2 end,
                                     ep.position nulls last, p.name)
              from core.event_participant ep
              join core.participant p on p.id = ep.participant_id
             where ep.event_id = e.id) as participants
      from core.event e
      left join core.competition c on c.id = e.competition_id
     where e.starts_at < ${to}::timestamptz
       -- recém-começados e recém-terminados pela margem; o jogo ainda em andamento entra mesmo se começou antes
       -- (jogo longo), até o teto de 3 dias
       and (e.starts_at >= ${from}::timestamptz
            or (e.status in ('live', 'break', 'suspended') and e.starts_at >= ${inPlayFrom}::timestamptz))
       and not e.is_provisional
       and ${anchor}
     order by ${order}
     limit ${input.limit}`);
  const games = rows.map((r) => ({
    id: r.id,
    sport: r.sport,
    competitionId: r.competition_id,
    competitionName: r.competition_name,
    startsAt: new Date(r.starts_at),
    endsAtExpected: new Date(r.ends_at_expected),
    status: r.status,
    updatedAt: new Date(r.updated_at),
    score: r.score,
    participants: r.participants ?? [],
  }));
  // a lista sai sempre em ordem de calendário, também a do esporte
  return games.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id));
}

/** Estado gravado das salas do cliente nesses jogos (sem sala ainda, a sala nasceria aberta). */
export async function storedRoomStates(
  db: Database,
  tenantId: string,
  eventIds: readonly string[],
): Promise<Map<string, 'open' | 'frozen' | 'read_only_peak'>> {
  const out = new Map<string, 'open' | 'frozen' | 'read_only_peak'>();
  if (!eventIds.length) return out;
  const rows = await db.execute<{ event_id: string; state: 'open' | 'frozen' | 'read_only_peak' }>(
    sql`select event_id, state from chat.room
         where tenant_id = ${tenantId} and event_id in (${sql.join(
           eventIds.map((id) => sql`${id}::uuid`),
           sql`, `,
         )})`,
  );
  for (const r of rows) out.set(r.event_id, r.state);
  return out;
}
