import { asc, eq, inArray } from 'drizzle-orm';
import { type Bracket, type Event, sportHas } from '@galaxie/contracts';
import { asset, event, eventParticipant, participant, stage, standing } from '@galaxie/db';
import { requireDb, type AppContext } from '../context.js';
import { formatInstant } from '../i18n.js';
import { teamLogoId } from '../assets/custom-logos.js';
import { assetUrl } from '../util.js';
import { BRACKET_KINDS, buildBracket, type BracketMatch, tieRulesOf } from './bracket.js';
import { loadTeamNames, teamNameOptions } from '../teams/display-name.js';

/** Competição e temporada já resolvidas (a rota aceita id ou slug e `current`). */
export interface BracketSeasonRef {
  competition: { id: string; slug: string; sport: string };
  season: { id: string; year: number; label: string };
}

/**
 * Carrega o chaveamento da temporada (#829): fases de mata-mata, jogos, participantes e regulamento, montados por
 * `buildBracket`. Usado pela rota `/v1/competitions/{id}/seasons/{season}/bracket` e pelo Palpite de chaveamento
 * das Comunidades (#961), que confere os vencedores de cada fase.
 */
export async function loadSeasonBracket(
  ctx: AppContext,
  ref: BracketSeasonRef,
  locale: string,
  tz: string,
): Promise<{ body: Bracket; matches: BracketMatch[] }> {
  const db = requireDb(ctx);
  const { competition: c, season: s } = ref;
  const stages = (
    await db
      .select({
        id: stage.id,
        kind: stage.kind,
        name: stage.name,
        label: stage.providerLabel,
        order: stage.order,
      })
      .from(stage)
      .where(eq(stage.seasonId, s.id))
      .orderBy(asc(stage.order))
  ).filter((st) => BRACKET_KINDS.has(st.kind));

  const rows = stages.length
    ? await db
        .select({
          id: event.id,
          stageId: event.stageId,
          startsAt: event.startsAt,
          updatedAt: event.updatedAt,
          status: event.status,
          score: event.score,
          participantId: eventParticipant.participantId,
          side: eventParticipant.side,
          result: eventParticipant.result,
        })
        .from(event)
        .innerJoin(eventParticipant, eq(eventParticipant.eventId, event.id))
        .where(
          inArray(
            event.stageId,
            stages.map((st) => st.id),
          ),
        )
    : [];
  const byId = new Map<string, BracketMatch>();
  for (const r of rows) {
    const m = byId.get(r.id) ?? {
      id: r.id,
      stageId: r.stageId!,
      startsAt: r.startsAt,
      updatedAt: r.updatedAt,
      status: r.status as Event['status'],
      score: r.score ?? null,
      homeId: null,
      awayId: null,
      winnerId: null,
    };
    if (r.side === 'home') m.homeId = r.participantId;
    if (r.side === 'away') m.awayId = r.participantId;
    if ((r.result as { winner?: unknown } | null)?.winner === true) m.winnerId = r.participantId;
    byId.set(r.id, m);
  }
  const matches = [...byId.values()];

  const ids = [...new Set(matches.flatMap((m) => [m.homeId, m.awayId]).filter((x): x is string => !!x))];
  const parts = ids.length
    ? await db
        .select({
          id: participant.id,
          name: participant.name,
          shortName: participant.shortName,
          key: asset.storageKey,
          url: asset.sourceUrl,
        })
        .from(participant)
        .leftJoin(asset, eq(asset.id, teamLogoId(ctx.logos.enabled())))
        .where(inArray(participant.id, ids))
    : [];
  const names = await loadTeamNames(db, ids, teamNameOptions(ctx, locale));
  const participants = new Map(
    parts.map((p) => [
      p.id,
      {
        id: p.id,
        ...names.of(p.id, p.name),
        short_name: p.shortName,
        logo: assetUrl(ctx.assetsBaseUrl, p.key, p.url),
      },
    ]),
  );

  // regulamento da fase (futebol): partidas por confronto (Copa do Brasil: jogo único nas primeiras fases)
  // e os desempates sem pênaltis (vantagem do empate, gol fora, melhor campanha)
  const rules = sportHas(c.sport, 'rules') ? await ctx.rules.get(c.slug, s.year) : null;
  // melhor campanha (Liguilla): a posição dos dois na tabela de referência da temporada
  const needsSeed = stages.some((st) => tieRulesOf(rules, st)?.levelAdvantage === 'better_seed');
  const seedRows = needsSeed
    ? await db
        .select({ group: standing.group, participantId: standing.participantId, rank: standing.rank })
        .from(standing)
        .where(eq(standing.seasonId, s.id))
    : [];
  const rounds = buildBracket({
    sport: c.sport,
    stages: stages.map((st) => ({ ...st, name: st.name as Record<string, string> })),
    matches,
    participants,
    locale,
    tz,
    now: ctx.now(),
    tieRules: (st) => tieRulesOf(rules, st, seedRows),
  });

  const updated = matches.reduce<Date | null>(
    (max, m) => (!max || m.updatedAt > max ? m.updatedAt : max),
    null,
  );
  const body: Bracket = {
    competition_id: c.id,
    sport: c.sport,
    season: { year: s.year, label: s.label },
    rounds,
    updated_at: updated ? formatInstant(updated, tz) : null,
  };
  return { body, matches };
}
