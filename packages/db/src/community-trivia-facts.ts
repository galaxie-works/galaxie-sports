/**
 * Fatos da Âncora de uma Comunidade para a Cosmos sugerir perguntas de trivia (#956): só dado esportivo da base,
 * igual para todos os clientes, sem nada que os torcedores escreveram. A Cosmos escreve a pergunta só com o que está
 * aqui; a conferência da resposta (na API) recusa a pergunta cuja resposta certa não sai destes fatos.
 *
 * - `participant`: nome, país, fundação, estádio (nome, cidade, capacidade); atleta: nascimento;
 * - `competition`: nome, país, tipo;
 * - `person`: nome, nacionalidade, nascimento;
 * - `sport`: o nome do esporte;
 * - e, em todas, os últimos jogos encerrados da Âncora com o placar (no esporte, os mais importantes das últimas
 *   semanas).
 */
import { sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { anchorEventFilter } from './community-games.js';
import type { CommunityAnchorType } from './schema/community.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Jogos encerrados que vão aos fatos. */
export const TRIVIA_FACT_GAMES = 12;
/** Janela dos jogos do esporte inteiro (milhares): os mais importantes destes dias. */
const SPORT_GAMES_DAYS = 21;
/** Janela dos jogos das outras Âncoras: o último ano. */
const ANCHOR_GAMES_DAYS = 365;

export interface TriviaFactGame {
  /** Dia do jogo (UTC), AAAA-MM-DD. */
  date: string;
  competition?: string;
  home?: string;
  away?: string;
  score?: { home: number; away: number };
  /** Decidido nos pênaltis, com o placar deles. */
  penalties?: { home: number; away: number };
}

export interface TriviaFacts {
  anchor: {
    type: CommunityAnchorType;
    name: string;
    sport?: string;
    country?: string;
    kind?: string;
    founded?: number;
    venue?: { name: string; city?: string; capacity?: number };
    birthDate?: string;
    birthPlace?: string;
    nationality?: string;
    competitionType?: string;
  };
  games: TriviaFactGame[];
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const int = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isInteger(v) ? v : undefined;
const day = (v: unknown): string | undefined => {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : undefined;
};

/** Sem campos vazios: o modelo só vê o que existe. */
type Compact<T> = { [K in keyof T as undefined extends T[K] ? never : K]: T[K] } & {
  [K in keyof T as undefined extends T[K] ? K : never]?: Exclude<T[K], undefined>;
};
function compact<T extends Record<string, unknown>>(o: T): Compact<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null)) as Compact<T>;
}

/** Nome do esporte no idioma pedido (o i18n da base), com o inglês e o slug de reserva. */
function sportName(name: unknown, slug: string, locale: string): string {
  const n = (name ?? {}) as Record<string, string | undefined>;
  return n[locale] ?? n[locale.slice(0, 2)] ?? n['pt-BR'] ?? n.en ?? slug;
}

async function anchorFacts(
  db: Database,
  type: CommunityAnchorType,
  id: string,
  locale: string,
): Promise<TriviaFacts['anchor'] | null> {
  if (type === 'sport') {
    const rows = await db.execute<{ slug: string; name: unknown }>(
      sql`select slug, name from core.sport where slug = ${id} limit 1`,
    );
    const r = rows[0];
    return r ? { type, name: sportName(r.name, r.slug, locale), sport: r.slug } : null;
  }
  if (!UUID.test(id)) return null;
  if (type === 'participant') {
    const rows = await db.execute<{
      name: string;
      sport: string;
      kind: string;
      country_code: string | null;
      founded: number | null;
      birth_date: string | Date | null;
      birth_place: string | null;
      venue_name: string | null;
      venue_city: string | null;
      venue_capacity: number | null;
    }>(sql`
      select p.name, p.sport, p.kind, p.country_code, p.founded, p.birth_date, p.birth_place,
             v.name as venue_name, v.city as venue_city, v.capacity as venue_capacity
        from core.participant p
        left join core.venue v on v.id = p.home_venue_id
       where p.id = ${id}::uuid
       limit 1`);
    const r = rows[0];
    if (!r) return null;
    const venueName = text(r.venue_name);
    return compact({
      type,
      name: r.name,
      sport: r.sport,
      kind: r.kind,
      country: text(r.country_code),
      founded: int(r.founded),
      birthDate: day(r.birth_date),
      birthPlace: text(r.birth_place),
      venue: venueName
        ? compact({ name: venueName, city: text(r.venue_city), capacity: int(r.venue_capacity) })
        : undefined,
    });
  }
  if (type === 'competition') {
    const rows = await db.execute<{ name: string; sport: string; country_code: string | null; type: string }>(
      sql`select name, sport, country_code, type from core.competition where id = ${id}::uuid limit 1`,
    );
    const r = rows[0];
    return r
      ? compact({
          type,
          name: r.name,
          sport: r.sport,
          country: text(r.country_code),
          competitionType: r.type,
        })
      : null;
  }
  const rows = await db.execute<{
    name: string;
    nationality: string | null;
    birth_date: string | Date | null;
    birth_place: string | null;
  }>(sql`select name, nationality, birth_date, birth_place from core.person where id = ${id}::uuid limit 1`);
  const r = rows[0];
  return r
    ? compact({
        type,
        name: r.name,
        nationality: text(r.nationality),
        birthDate: day(r.birth_date),
        birthPlace: text(r.birth_place),
      })
    : null;
}

/** Os fatos da Âncora (null se ela não existe mais na base). */
export async function communityTriviaFacts(
  db: Database,
  input: { anchorType: CommunityAnchorType; anchorId: string; locale: string; now: Date },
): Promise<TriviaFacts | null> {
  const anchor = await anchorFacts(db, input.anchorType, input.anchorId, input.locale);
  if (!anchor) return null;
  const sport = input.anchorType === 'sport';
  const since = new Date(
    input.now.getTime() - (sport ? SPORT_GAMES_DAYS : ANCHOR_GAMES_DAYS) * 86_400_000,
  ).toISOString();
  const rows = await db.execute<{
    starts_at: string | Date;
    competition: string | null;
    score: { home?: unknown; away?: unknown; penalty?: { home?: unknown; away?: unknown } | null } | null;
    home: string | null;
    away: string | null;
  }>(sql`
    select e.starts_at, c.name as competition, e.score,
           (select p.name from core.event_participant ep join core.participant p on p.id = ep.participant_id
             where ep.event_id = e.id and ep.side = 'home' limit 1) as home,
           (select p.name from core.event_participant ep join core.participant p on p.id = ep.participant_id
             where ep.event_id = e.id and ep.side = 'away' limit 1) as away
      from core.event e
      left join core.competition c on c.id = e.competition_id
     where e.status = 'finished'
       and e.starts_at >= ${since}::timestamptz
       and e.starts_at < ${input.now.toISOString()}::timestamptz
       and not e.is_provisional
       and ${anchorEventFilter(input.anchorType, input.anchorId)}
     order by ${sport ? sql`e.importance desc, e.starts_at desc` : sql`e.starts_at desc`}, e.id desc
     limit ${TRIVIA_FACT_GAMES}`);
  const games: TriviaFactGame[] = [];
  for (const r of rows) {
    const date = day(r.starts_at);
    if (!date) continue;
    const h = int(r.score?.home);
    const a = int(r.score?.away);
    const ph = int(r.score?.penalty?.home);
    const pa = int(r.score?.penalty?.away);
    games.push(
      compact({
        date,
        competition: text(r.competition),
        home: text(r.home),
        away: text(r.away),
        score: h !== undefined && a !== undefined ? { home: h, away: a } : undefined,
        penalties: ph !== undefined && pa !== undefined ? { home: ph, away: pa } : undefined,
      }),
    );
  }
  return { anchor, games };
}
