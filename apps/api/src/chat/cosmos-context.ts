/**
 * Contexto da sala para a Cosmos (#981, parte 2): o jogo, os apelidos e mascotes dos times, o clássico, o placar e
 * as gírias de torcida do idioma. Vai nas instruções do lote (`moderationPrompt`), montado só com dados da base, nunca
 * com texto do torcedor, para o modelo não confundir "porco" (mascote do time) com ofensa e reconhecer a provocação
 * de torcida. Não libera ódio: o motor diz isso nas instruções.
 */
import type { Database } from '@galaxie/db';
import { sql } from 'drizzle-orm';

export interface RoomTeam {
  side: string;
  name: string;
  nicknames: string[];
  mascot: string | null;
  demonym: string | null;
  fanNicknames: string[];
}

export interface RoomFacts {
  competition: string | null;
  derby: string | null;
  status: string | null;
  minute: number | null;
  extra: number | null;
  score: { home: number | null; away: number | null } | null;
  teams: RoomTeam[];
}

/** Quantos apelidos e gírias entram: o contexto tem teto no motor e é ajuda, não catálogo. */
const NICKNAMES_PER_TEAM = 6;
const SLANG_MAX = 20;

/** Um campo da base no contexto: uma linha só, curto (nome de fornecedor ou curadoria não vira instrução nova). */
const FIELD_MAX = 60;
const one = (v: string | null | undefined): string =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, FIELD_MAX) : '';

const list = (values: readonly (string | null | undefined)[], max: number) =>
  [
    ...new Set(
      values
        .map((v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : ''))
        .filter((v) => v.length > 0),
    ),
  ].slice(0, max);

function teamLine(t: RoomTeam): string {
  const parts: string[] = [];
  const nick = list(t.nicknames, NICKNAMES_PER_TEAM);
  if (nick.length) parts.push(`apelidos: ${nick.join(', ')}`);
  if (one(t.mascot)) parts.push(`mascote: ${one(t.mascot)}`);
  const fans = list([t.demonym, ...t.fanNicknames], NICKNAMES_PER_TEAM);
  if (fans.length) parts.push(`torcida: ${fans.join(', ')}`);
  return parts.length ? `${one(t.name)} (${parts.join('; ')})` : one(t.name);
}

const SIDE_ORDER: Record<string, number> = { home: 0, corner_red: 0, away: 1, corner_blue: 1 };

/** Texto do contexto (sem marcas: o motor põe as dele e desarma `<` e `>`). Vazio quando não há o que dizer. */
export function formatRoomContext(facts: RoomFacts | null, slang: readonly string[] = []): string {
  const lines: string[] = [];
  if (facts) {
    const teams = [...facts.teams].sort((a, b) => (SIDE_ORDER[a.side] ?? 2) - (SIDE_ORDER[b.side] ?? 2));
    if (teams.length) lines.push(`Partida: ${teams.map(teamLine).join(' × ')}.`);
    if (one(facts.competition)) lines.push(`Competição: ${one(facts.competition)}.`);
    if (one(facts.derby))
      lines.push(`Clássico: ${one(facts.derby)} (rivalidade forte; provocação entre as torcidas é comum).`);
    const s = facts.score;
    if (s && s.home !== null && s.away !== null) {
      const minute =
        facts.minute !== null ? `, ${facts.minute}${facts.extra ? `+${facts.extra}` : ''} min` : '';
      lines.push(
        `Placar: ${s.home} × ${s.away}${minute}${one(facts.status) ? ` (${one(facts.status)})` : ''}.`,
      );
    }
  }
  const words = list(slang, SLANG_MAX);
  if (words.length)
    lines.push(`Gírias de torcida deste idioma (não são ofensa por si): ${words.join(', ')}.`);
  return lines.join('\n');
}

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

/** Fatos da sala na base: jogo, competição, clássico, placar e o perfil semântico de cada lado. */
export async function loadRoomFacts(
  db: Database,
  tenantId: string,
  roomId: string,
): Promise<RoomFacts | null> {
  const rows = await db.execute<{
    competition: string | null;
    derby: string | null;
    status: string | null;
    clock: { minute?: number | null; extra?: number | null } | null;
    score: { home?: number | null; away?: number | null } | null;
    side: string | null;
    name: string | null;
    nicknames: unknown;
    mascot: string | null;
    fans: { demonym?: unknown; group_nicknames?: unknown } | null;
  }>(sql`
    select c.name as competition, d.name as derby, e.status::text as status, e.clock, e.score,
           ep.side, p.name, tp.nicknames, tp.mascot, tp.fans
      from chat.room r
      join core.event e on e.id = r.event_id
      left join core.competition c on c.id = e.competition_id
      left join semantic.derby d on d.id = e.derby_id
      left join core.event_participant ep on ep.event_id = e.id
      left join core.participant p on p.id = ep.participant_id
      left join lateral (
             select t.nicknames, t.mascot, t.fans from semantic.team_profile t
              where t.participant_id = p.id
              order by t.updated_at desc, t.slug
              limit 1
           ) tp on true
     where r.tenant_id = ${tenantId} and r.id = ${roomId}`);
  const first = rows[0];
  if (!first) return null;
  const teams: RoomTeam[] = [];
  for (const r of rows) {
    if (!r.side || !r.name || teams.some((t) => t.side === r.side && t.name === r.name)) continue;
    teams.push({
      side: r.side,
      name: r.name,
      nicknames: strings(r.nicknames),
      mascot: r.mascot,
      demonym: typeof r.fans?.demonym === 'string' ? r.fans.demonym : null,
      fanNicknames: strings(r.fans?.group_nicknames),
    });
  }
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    competition: first.competition,
    derby: first.derby,
    status: first.status,
    minute: num(first.clock?.minute),
    extra: num(first.clock?.extra),
    score: first.score ? { home: num(first.score.home), away: num(first.score.away) } : null,
    teams,
  };
}

/** Termo do glossário da base semântica (data/knowledge/glossary/<locale>.yaml). */
export interface SlangTerm {
  term: string;
  locale: string;
  /** Categoria do glossário; sem ela, entra. Só as de torcida e jogo (`SLANG_CATEGORIES`) viram gíria no contexto. */
  category?: string;
}

/** Categorias do glossário que ajudam a moderar (provocação, torcida, jogo); `support` é genérico demais. */
export const SLANG_CATEGORIES = new Set(['rivalry', 'fans', 'match']);

/**
 * Gírias do idioma do torcedor a partir do glossário: as do locale exato (es-AR) e, se não houver, as da mesma
 * língua (es-*), sem a lista toda das outras. O glossário é lido uma vez (erro: tenta de novo na próxima).
 */
export function glossarySlang(
  load: () => Promise<readonly SlangTerm[]>,
): (locale: string) => Promise<string[]> {
  let cache: Promise<readonly SlangTerm[]> | undefined;
  return async (locale) => {
    cache ??= load().catch((err: unknown) => {
      cache = undefined;
      throw err;
    });
    const terms = (await cache).filter((t) => !t.category || SLANG_CATEGORIES.has(t.category));
    const exact = terms.filter((t) => t.locale === locale);
    const lang = locale.slice(0, 2);
    const pick = exact.length ? exact : terms.filter((t) => t.locale.slice(0, 2) === lang);
    return list(
      pick.map((t) => t.term),
      SLANG_MAX,
    );
  };
}
