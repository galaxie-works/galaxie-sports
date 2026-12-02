/**
 * Dados esportivos mínimos do seed (onda 1): o que as rotas do plano e as páginas públicas precisam para responder 200
 * com conteúdo de verdade. Um campeonato de futebol do Brasil com a temporada atual, dois times e um jogo marcado entre
 * eles; o basquete existe só como esporte (para o caso de "esporte fora do plano").
 *
 * Gravado direto pelas tabelas de `@galaxie/db`, como os testes de integração fazem: o E2E não roda o ingestor.
 */
import {
  competition,
  country,
  event,
  eventParticipant,
  participant,
  season,
  sport,
  type Database,
} from '@galaxie/db';

export interface SportsSeed {
  competitionId: string;
  seasonYear: number;
  homeTeamId: string;
  awayTeamId: string;
  eventId: string;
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
    .values({ competitionId: comp!.id, label: String(seasonYear), year: seasonYear, current: true })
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
  return {
    competitionId: comp!.id,
    seasonYear,
    homeTeamId: home!.id,
    awayTeamId: away!.id,
    eventId: ev!.id,
  };
}
