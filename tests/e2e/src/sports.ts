/**
 * Dados esportivos mínimos do seed (onda 1): o que as rotas do plano e as páginas públicas precisam para responder 200
 * com conteúdo de verdade. Um campeonato de futebol do Brasil com a temporada atual e a tabela, dois times, um jogo
 * marcado para amanhã e um encerrado ontem (2 × 1, com gols e estatísticas no formato do espelho do fornecedor); o
 * basquete existe só como esporte (para o caso de "esporte fora do plano").
 *
 * Gravado direto pelas tabelas de `@galaxie/db`, como os testes de integração fazem: o E2E não roda o ingestor.
 */
import {
  competition,
  country,
  event,
  eventIncident,
  eventParticipant,
  footballFixture,
  participant,
  providerMap,
  season,
  sport,
  standing,
  type Database,
} from '@galaxie/db';

export interface SportsSeed {
  competitionId: string;
  seasonYear: number;
  homeTeamId: string;
  awayTeamId: string;
  /** Jogo marcado para amanhã. */
  eventId: string;
  /** Início dele (ISO), para o teste conferir a hora no fuso do contexto. */
  eventStartsAt: string;
  /** Jogo encerrado ontem, 2 × 1 para o mandante. */
  finishedEventId: string;
}

export const SEED_COMPETITION = 'Liga E2E';
export const SEED_HOME_TEAM = 'Atlético E2E';
export const SEED_AWAY_TEAM = 'Esporte Clube Teste';

export async function seedSports(db: Database, now: Date): Promise<SportsSeed> {
  await db.insert(sport).values([
    { slug: 'football', name: { 'pt-BR': 'Futebol', es: 'Fútbol', en: 'Football' } },
    { slug: 'basketball', name: { 'pt-BR': 'Basquete', es: 'Básquetbol', en: 'Basketball' } },
  ]);
  await db
    .insert(country)
    .values([{ code: 'BR', name: { en: 'Brazil', 'pt-BR': 'Brasil', es: 'Brasil' } }])
    .onConflictDoNothing();

  const seasonYear = now.getUTCFullYear();
  const [comp] = await db
    .insert(competition)
    .values({
      sport: 'football',
      slug: 'liga-e2e',
      name: SEED_COMPETITION,
      countryCode: 'BR',
      type: 'league',
      tier: 1,
    })
    .returning({ id: competition.id });
  const [seasonRow] = await db
    .insert(season)
    .values({
      competitionId: comp!.id,
      label: String(seasonYear),
      year: seasonYear,
      // a página do campeonato só lista temporadas com janela de datas; a folga cobre os jogos de ontem e amanhã na virada do ano
      startDate: `${seasonYear - 1}-12-01`,
      endDate: `${seasonYear + 1}-01-31`,
      current: true,
    })
    .returning({ id: season.id });
  const [home, away] = await db
    .insert(participant)
    .values([
      {
        sport: 'football',
        kind: 'club',
        name: SEED_HOME_TEAM,
        shortName: 'Atlético',
        code: 'ATE',
        countryCode: 'BR',
      },
      {
        sport: 'football',
        kind: 'club',
        name: SEED_AWAY_TEAM,
        shortName: 'Teste',
        code: 'ECT',
        countryCode: 'BR',
      },
    ])
    .returning({ id: participant.id });
  // amanhã, no horário nobre: o jogo aparece como "marcado" em qualquer fuso do teste
  const startsAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 22));
  const [ev] = await db
    .insert(event)
    .values({
      sport: 'football',
      competitionId: comp!.id,
      seasonId: seasonRow!.id,
      startsAt,
      endsAtExpected: new Date(startsAt.getTime() + 2 * 3600_000),
    })
    .returning({ id: event.id });
  await db.insert(eventParticipant).values([
    { eventId: ev!.id, participantId: home!.id, side: 'home' },
    { eventId: ev!.id, participantId: away!.id, side: 'away' },
  ]);

  // ontem, encerrado: placar, lances e estatísticas (o espelho do fornecedor guarda as estatísticas por ID dele)
  const finishedAt = new Date(startsAt.getTime() - 2 * 86_400_000);
  const [done] = await db
    .insert(event)
    .values({
      sport: 'football',
      competitionId: comp!.id,
      seasonId: seasonRow!.id,
      startsAt: finishedAt,
      endsAtExpected: new Date(finishedAt.getTime() + 2 * 3600_000),
      status: 'finished',
      statusDetail: 'FT',
      score: { home: 2, away: 1, halftime: { home: 1, away: 0 } },
    })
    .returning({ id: event.id });
  await db.insert(eventParticipant).values([
    { eventId: done!.id, participantId: home!.id, side: 'home' },
    { eventId: done!.id, participantId: away!.id, side: 'away' },
  ]);
  await db.insert(eventIncident).values([
    {
      eventId: done!.id,
      sequence: 1,
      minute: 23,
      type: 'goal',
      detail: 'Normal Goal',
      participantId: home!.id,
    },
    {
      eventId: done!.id,
      sequence: 2,
      minute: 58,
      type: 'goal',
      detail: 'Normal Goal',
      participantId: away!.id,
    },
    {
      eventId: done!.id,
      sequence: 3,
      minute: 81,
      type: 'goal',
      detail: 'Normal Goal',
      participantId: home!.id,
    },
  ]);
  const PROVIDER_HOME = 990_001;
  const PROVIDER_AWAY = 990_002;
  await db.insert(providerMap).values([
    {
      provider: 'api-sports',
      sport: 'football',
      entityType: 'participant',
      providerId: String(PROVIDER_HOME),
      entityId: home!.id,
    },
    {
      provider: 'api-sports',
      sport: 'football',
      entityType: 'participant',
      providerId: String(PROVIDER_AWAY),
      entityId: away!.id,
    },
  ]);
  const stats = (possession: string, shots: number) => [
    { type: 'Ball Possession', value: possession },
    { type: 'Total Shots', value: shots },
  ];
  await db.insert(footballFixture).values({
    eventId: done!.id,
    providerFixtureId: 990_101,
    round: 'Regular Season - 1',
    summary: {},
    detail: {
      statistics: [
        { team: { id: PROVIDER_HOME, name: SEED_HOME_TEAM }, statistics: stats('55%', 14) },
        { team: { id: PROVIDER_AWAY, name: SEED_AWAY_TEAM }, statistics: stats('45%', 9) },
      ],
    },
    detailFetchedAt: now,
  });
  await db.insert(standing).values([
    {
      seasonId: seasonRow!.id,
      participantId: home!.id,
      rank: 1,
      points: 3,
      played: 1,
      won: 1,
      goalsFor: 2,
      goalsAgainst: 1,
    },
    {
      seasonId: seasonRow!.id,
      participantId: away!.id,
      rank: 2,
      points: 0,
      played: 1,
      lost: 1,
      goalsFor: 1,
      goalsAgainst: 2,
    },
  ]);
  return {
    eventStartsAt: startsAt.toISOString(),
    finishedEventId: done!.id,
    competitionId: comp!.id,
    seasonYear,
    homeTeamId: home!.id,
    awayTeamId: away!.id,
    eventId: ev!.id,
  };
}
