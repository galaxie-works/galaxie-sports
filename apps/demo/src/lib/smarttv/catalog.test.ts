import { describe, expect, it } from 'vitest';

import { isCountry, rankCompetitions, rankCountries, rankSports, type CatalogCompetition } from './catalog';
import { marketAudiences } from './audience';

const audience = marketAudiences(['BR', 'US']);
const comp = (slug: string, sport: string, country: string | null, tier = 1): CatalogCompetition => ({
  id: slug,
  slug,
  sport,
  name: slug,
  logo: null,
  tier,
  country: country ? { code: country, name: country } : null,
});
const list = [
  comp('premier-league', 'football', 'GB-ENG'),
  comp('nba', 'nba', 'US'),
  comp('eredivisie', 'football', 'NL', 2),
  comp('primeira-liga', 'football', 'PT', 2),
  comp('brasileirao-serie-b', 'football', 'BR', 2),
  comp('brasileirao-serie-a', 'football', 'BR'),
  comp('conmebol-libertadores', 'football', null),
];
const order = (market: string, games: (id: string) => number = () => 0) =>
  rankCompetitions(list, market, audience[market]!, games).map((c) => c.slug);

describe('catálogo da tela Campeonatos', () => {
  it('ordena pela audiência no país escolhido, com a config/geo real', () => {
    expect(order('BR').slice(0, 4)).toEqual([
      'brasileirao-serie-a',
      'conmebol-libertadores',
      'premier-league',
      'brasileirao-serie-b',
    ]);
    expect(order('US')[0]).toBe('nba');
  });

  it('no empate, quem tem jogo até amanhã vem antes', () => {
    const tied = (slugs: string[]) => slugs.filter((s) => s === 'eredivisie' || s === 'primeira-liga');
    expect(tied(order('BR'))).toEqual(['eredivisie', 'primeira-liga']);
    expect(tied(order('BR', (id) => (id === 'primeira-liga' ? 3 : 0)))).toEqual([
      'primeira-liga',
      'eredivisie',
    ]);
  });

  it('esportes: os mais vistos no país primeiro', () => {
    const sports = ['football', 'formula-1', 'nba', 'american-football'].map((slug) => ({ slug }));
    expect(rankSports(sports, audience.BR!)[0]!.slug).toBe('football');
    expect(rankSports(sports, audience.US!).map((s) => s.slug)).toEqual([
      'football',
      'nba',
      'american-football',
      'formula-1',
    ]);
  });

  it('países: o próprio, os das ligas mais vistas, a confederação e o resto', () => {
    const country = (code: string, confederation: string) => ({
      code,
      name: code,
      flag: null,
      confederation: { code: confederation },
    });
    const countries = [
      country('NL', 'UEFA'),
      country('GB-ENG', 'UEFA'),
      country('AR', 'CONMEBOL'),
      country('BR', 'CONMEBOL'),
    ];
    expect(rankCountries(countries, list, 'BR', audience.BR!).map((c) => c.code)).toEqual([
      'BR',
      'GB-ENG',
      'AR',
      'NL',
    ]);
  });

  it('WORLD e EUROPE não são países', () => {
    expect(['BR', 'GB-ENG'].every(isCountry)).toBe(true);
    expect(['WORLD', 'EUROPE'].some(isCountry)).toBe(false);
  });
});
