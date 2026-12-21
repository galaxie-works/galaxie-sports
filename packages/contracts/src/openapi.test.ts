import { Validator } from '@seriousme/openapi-schema-validator';
import { describe, expect, it } from 'vitest';
import { CompetitionsQuery } from './catalog.js';
import { LocaleQuery } from './common.js';
import { EventsQuery } from './events.js';
import { ExploreAgendaQuery } from './explore.js';
import { GamesListQuery, MedalHistoryQuery, ScheduleQuery } from './multisport.js';
import { SearchQuery } from './search.js';
import { CopyQuery } from './semantic.js';
import { TeamColors, teamGradient } from './teams.js';
import { buildOpenApiDocument } from './openapi.js';

describe('OpenAPI', () => {
  it('gera um documento OpenAPI 3.1 válido', async () => {
    const doc = buildOpenApiDocument({ serverUrl: 'http://localhost:8080' });
    const result = await new Validator().validate(JSON.parse(JSON.stringify(doc)));
    expect(result.errors ?? []).toEqual([]);
    expect(result.valid).toBe(true);
    expect(doc.openapi).toBe('3.1.0');
    // validar o documento inteiro leva mais de 5 s no runner lento do CI
  }, 60_000);

  it('publica as rotas do catálogo e os componentes principais', () => {
    const doc = buildOpenApiDocument();
    expect(Object.keys(doc.paths ?? {})).toEqual(
      expect.arrayContaining([
        '/v1/sports',
        '/v1/countries',
        '/v1/competitions',
        '/v1/competitions/{id}',
        '/v1/competitions/{id}/seasons/{season}/standings',
        '/v1/competitions/{id}/seasons/{season}/bracket',
        '/v1/venues/{id}',
        '/v1/competitions/{id}/context',
        '/v1/competitions/{id}/champions',
        '/v1/events',
        '/v1/events/live',
        '/v1/events/{id}',
        '/v1/events/{id}/timeline',
        '/v1/events/{id}/lineups',
        '/v1/events/{id}/stats',
        '/v1/events/{id}/sidelined',
        '/v1/events/{id}/h2h',
        '/v1/events/{id}/context',
        '/v1/events/{id}.ics',
        '/v1/teams',
        '/v1/teams/{id}',
        '/v1/teams/{id}/overview',
        '/v1/teams/{id}/events',
        '/v1/teams/{id}/squad',
        '/v1/teams/{id}/sidelined',
        '/v1/teams/{id}/transfers',
        '/v1/competitions/{id}/transfers',
        '/v1/people/{id}',
        '/v1/people/{id}/overview',
        '/v1/sports/formula-1/legends',
        '/v1/events/{id}/where-to-watch',
        '/v1/widgets/{id}/channel-guide',
        '/v1/screens/{id}',
        '/v1/platforms',
        '/v1/platforms/{id}/lineup',
        '/v1/account',
        '/v1/account/keys',
        '/v1/account/keys/rotate',
        '/v1/account/usage',
        '/v1/navigation',
        '/v1/explore/summary',
        '/v1/explore/agenda',
        '/v1/countries/{code}',
        '/v1/countries/{code}/competitions',
        '/v1/search',
      ]),
    );
    expect(Object.keys(doc.components?.schemas ?? {})).toEqual(
      expect.arrayContaining([
        'Problem',
        'Competition',
        'CompetitionSummary',
        'CompetitionContext',
        'Event',
        'EventRelevance',
        'RelevanceReason',
        'EventStake',
        'EventParticipant',
        'FanTag',
        'FanCheer',
        'EventReferee',
        'EventContext',
        'EventContextText',
        'EventContextSummary',
        'TeamSummary',
        'Team',
        'TeamColors',
        'TeamOverview',
        'Person',
        'WhereToWatch',
        'WhereToWatchOption',
        'WhereToWatchAvailability',
        'PlatformAvailability',
        'AvailabilityPlan',
        'Platform',
        'PlatformLineup',
      ]),
    );
    const team = doc.components?.schemas?.Team as { properties?: Record<string, unknown> };
    expect(team.properties).toHaveProperty('colors');
    expect(doc.components?.schemas?.TeamColors).toMatchObject({
      properties: { gradient: { example: 'linear-gradient(9deg, #000 0%, #006937 100%)' } },
      required: ['primary', 'secondary', 'monochrome', 'gradient'],
    });
    const overview = doc.components?.schemas?.TeamOverview as { required?: string[] };
    expect(overview.required).toEqual(expect.arrayContaining(['competitions', 'season', 'seasons']));
    expect(doc.components?.schemas?.TeamSeason).toMatchObject({
      required: ['year', 'labels', 'events', 'has_incidents', 'current'],
    });
    const params = (doc.paths?.['/v1/teams/{id}/overview']?.get?.parameters ?? []) as { name: string }[];
    expect(params.map((p) => p.name)).toContain('season');
    expect(doc.components?.schemas?.TeamCampaign).toMatchObject({
      properties: {
        status: {
          enum: [
            'champion',
            'runner_up',
            'third_place',
            'in_progress',
            'eliminated',
            'league',
            'finished_league',
          ],
        },
        label: { example: { 'pt-BR': 'Na final' } },
      },
      required: expect.arrayContaining(['status', 'stage_kind', 'label', 'detail', 'decided_by_event_id']),
    });
    expect(doc.components?.schemas).toHaveProperty('TeamCompetition');
    expect(doc.components?.securitySchemes?.galaxieKey).toMatchObject({
      in: 'header',
      name: 'x-galaxie-key',
    });
    expect(doc.components?.securitySchemes?.galaxiePublishableKey).toMatchObject({
      in: 'header',
      name: 'x-galaxie-publishable-key',
    });
  });
});

describe('OpenAPI — textos em inglês, sem bastidores', () => {
  // Valores de exemplo e de enum são dados (podem estar em português); só os textos para o leitor contam.
  const DATA_KEYS = new Set(['example', 'examples', 'default', 'enum', 'const']);
  const TEXT_KEYS = new Set(['summary', 'description', 'title']);
  // Bastidores que não vão para o cliente: documentos internos e o fornecedor de origem.
  const INTERNAL = [
    /docs\//,
    /config\//,
    /api-sports/,
    /#\d{2,}(?!\d)(?! \d+%)/, // número de issue (cor CSS como `#000 0%` não conta)
    /\bcore\.[a-z_]+/,
    /\b[\w-]+\.(ts|tsx|mjs|sql|yaml|yml)\b/,
    // Variáveis de ambiente (os códigos de erro em maiúsculas são públicos e ficam).
    /\b[A-Z]+_MIN_REVIEW_STATUS\b|_API_KEY\b|_SECRET\b|_KEK\b/,
  ];
  // Marcas do português. " do " fica de fora porque também é inglês ("do not").
  const PORTUGUESE =
    /[ãõçêô]|(?<![\p{L}])(é|não|com|para|uma|quando|pelo|pela|pelos|pelas|também|você|está|até|só|já|dos|das|da|nos|nas|ao|que|sem|em|ou|jogo|jogos|lances|torcedor)(?![\p{L}])/iu;
  // Nomes próprios e trechos citados podem ficar no original: URL, código, aspas e as divisões do Brasil.
  const quoted = (text: string) =>
    text
      .replace(/https?:\/\/\S+/g, '')
      .replace(/`[^`]*`/g, '')
      .replace(/"[^"]*"/g, '')
      .replace(/\bS[ée]rie [A-D]\b|\bCopa do (Brasil|Nordeste)\b/g, '');

  function texts(node: unknown, path: string, out: [string, string][]): [string, string][] {
    if (Array.isArray(node)) node.forEach((item, i) => texts(item, `${path}[${i}]`, out));
    else if (node && typeof node === 'object') {
      for (const [key, value] of Object.entries(node)) {
        if (DATA_KEYS.has(key)) continue;
        const at = `${path}.${key}`;
        if (typeof value === 'string' && TEXT_KEYS.has(key)) out.push([at, value]);
        else if (key === 'tags' && Array.isArray(value)) {
          value.forEach((tag: unknown, i) => {
            if (typeof tag === 'string') out.push([`${at}[${i}]`, tag]);
            else if (tag && typeof tag === 'object') {
              const { name, description } = tag as { name?: string; description?: string };
              if (name) out.push([`${at}[${i}].name`, name]);
              if (description) out.push([`${at}[${i}].description`, description]);
            }
          });
        } else texts(value, at, out);
      }
    }
    return out;
  }

  const all = texts(buildOpenApiDocument(), '$', []);

  it('encontra os textos do documento', () => {
    expect(all.length).toBeGreaterThan(1000);
  });

  it('nenhum summary, description, title ou tag em português', () => {
    expect(all.filter(([, text]) => PORTUGUESE.test(quoted(text)))).toEqual([]);
  });

  it('nenhum texto cita documento interno ou o fornecedor de origem', () => {
    expect(all.filter(([, text]) => INTERNAL.some((re) => re.test(text)))).toEqual([]);
  });

  it('a heurística pega português e deixa passar inglês e nomes próprios', () => {
    expect(PORTUGUESE.test(quoted('Não modificado (If-None-Match)'))).toBe(true);
    expect(PORTUGUESE.test(quoted('Jogos do time com o escudo'))).toBe(true);
    expect(PORTUGUESE.test(quoted('Time do coração para a busca'))).toBe(true);
    expect(PORTUGUESE.test(quoted('Sala só leitura'))).toBe(true);
    expect(PORTUGUESE.test(quoted('Válido até o fim'))).toBe(true);
    expect(PORTUGUESE.test(quoted('Lances novos na timeline do evento'))).toBe(true);
    expect(PORTUGUESE.test(quoted('O escudo é usado na lista'))).toBe(true);
    expect(PORTUGUESE.test(quoted('Do not store it: request a new one when it expires.'))).toBe(false);
    expect(PORTUGUESE.test(quoted('Level: `national` (Série A to D, Copa do Brasil).'))).toBe(false);
    expect(PORTUGUESE.test(quoted('Finds Palmeiras through the nickname "Verdão".'))).toBe(false);
    expect(PORTUGUESE.test(quoted('See https://github.com/f1db/f1db.'))).toBe(false);
  });

  it('a lista de bastidores pega issue, arquivo, tabela e documento interno', () => {
    const hit = (text: string) => INTERNAL.some((re) => re.test(text));
    expect(hit('Reactions (#967) once per second')).toBe(true);
    expect(hit('See docs/runbooks/chaves.md')).toBe(true);
    expect(hit('Defined in where-to-watch.ts')).toBe(true);
    expect(hit('Read from core.provider_map')).toBe(true);
    expect(hit('Ready-to-use CSS: `linear-gradient(9deg, #000 0%, <primary> 100%)`.')).toBe(false);
    expect(hit('Missing or invalid key (INVALID_KEY)')).toBe(false);
  });
});

describe('OpenAPI — chave publicável', () => {
  it('é alternativa à secreta nas leituras de /v1; conta, SSE, escrita e espelho só com a secreta', () => {
    const doc = buildOpenApiDocument();
    const read = [{ galaxieKey: [] }, { galaxiePublishableKey: [] }];
    const security = (path: string, method: 'get' | 'post' | 'put' = 'get') =>
      (doc.paths?.[path]?.[method] as { security?: unknown } | undefined)?.security;
    expect(doc.security).toEqual([{ galaxieKey: [] }]);
    for (const path of ['/v1/events', '/v1/events/{id}', '/v1/competitions/{id}/seasons/{season}/standings'])
      expect(security(path), path).toEqual(read);
    expect(security('/v1/events/{id}/where-to-watch')).toEqual(read);
    for (const path of ['/v1/account', '/v1/account/keys', '/v1/account/usage', '/v1/stream'])
      expect(security(path), path).toBeUndefined();
    // o espelho saiu da superfície pública (#1845)
    expect(doc.paths?.['/mirror/{sport}/{endpoint}']).toBeUndefined();
    // e nenhum exemplo aponta para ele: `mirror` em /v1/sports e /v1/navigation sai sempre null
    expect(JSON.stringify(doc)).not.toContain('/mirror/');
    expect(security('/v1/account/keys/rotate', 'post')).toBeUndefined();
    expect(security('/v1/channel-list', 'put')).toBeUndefined();
    expect(security('/v1/related/playback-errors', 'post')).toBeUndefined();
  });
});

describe('OpenAPI — tags do torcedor', () => {
  type Schema = {
    properties?: Record<string, Schema & { $ref?: string }>;
    required?: string[];
    example?: unknown;
    items?: Schema & { $ref?: string };
    anyOf?: (Schema & { $ref?: string })[];
  };
  const schemas = () => buildOpenApiDocument().components?.schemas as Record<string, Schema>;

  it('stake traz o participante (`team_id`, null em `both`)', () => {
    const stake = schemas().EventStake!;
    expect(stake.required).toEqual(expect.arrayContaining(['team', 'team_id', 'code', 'text']));
    expect(stake.properties?.team_id).toBeDefined();
  });

  it('participante traz `fan_tags` (obrigatório) e `cheer` (opcional)', () => {
    const p = schemas().EventParticipant!;
    expect(p.required).toEqual(expect.arrayContaining(['fan_tags']));
    expect(p.required).not.toContain('cheer');
    expect(p.properties?.fan_tags?.items?.$ref).toBe('#/components/schemas/FanTag');
    expect(p.properties?.fan_tags?.example).toEqual([
      { code: 'in_title_race', priority: 15, text: { 'pt-BR': 'Na briga pelo título' } },
      {
        code: 'can_qualify_for_libertadores_group_stage',
        priority: 43,
        text: { 'pt-BR': 'De olho na Libertadores' },
      },
    ]);
    const tag = schemas().FanTag!;
    expect(tag.required).toEqual(expect.arrayContaining(['code', 'priority', 'text']));
    expect(tag.properties?.text?.example).toEqual({ 'pt-BR': 'Na briga pelo título' });
    const cheer = schemas().FanCheer!;
    expect(cheer.required).toEqual(['text']);
    expect(cheer.properties?.text?.example).toBe('Avanti, Palestra!');
  });
});

describe('OpenAPI — árbitro e local do evento', () => {
  it('Event traz `referee` (nome e país) e `venue` (nome e cidade), ambos anuláveis', () => {
    const schemas = buildOpenApiDocument().components?.schemas as Record<
      string,
      { properties?: Record<string, { example?: unknown; description?: string }>; required?: string[] }
    >;
    expect(schemas.Event!.required).toEqual(expect.arrayContaining(['venue', 'referee']));
    expect(schemas.Event!.properties?.venue?.example).toMatchObject({
      name: 'Allianz Parque',
      city: 'São Paulo',
    });
    const referee = schemas.EventReferee!;
    expect(referee.required).toEqual(['name', 'country']);
    expect(referee.properties?.name?.example).toBe('Wilton Pereira Sampaio');
    expect(referee.properties?.country?.example).toBe('Brazil');
  });
});

describe('OpenAPI — estatísticas do evento', () => {
  it('cada estatística de time traz o type cru, o código estável, o rótulo e o número', () => {
    const schemas = buildOpenApiDocument().components?.schemas as Record<
      string,
      { properties?: Record<string, { enum?: string[]; example?: unknown }>; required?: string[] }
    >;
    const stat = schemas.TeamStatistic!;
    expect(stat.required).toEqual(
      expect.arrayContaining(['type', 'value', 'code', 'label', 'numeric', 'source']),
    );
    expect(stat.properties?.label?.example).toBe('Posse de bola');
    expect(JSON.stringify(stat.properties?.code)).toContain('pass_accuracy_pct');
  });
});

describe('OpenAPI — semântica e multiesporte', () => {
  it('publica as rotas de docs/06 §5 e docs/08 §4', () => {
    const doc = buildOpenApiDocument();
    expect(Object.keys(doc.paths ?? {})).toEqual(
      expect.arrayContaining([
        '/v1/derbies',
        '/v1/derbies/upcoming',
        '/v1/derbies/{slug}',
        '/v1/teams/{id}/semantic',
        '/v1/teams/{id}/rivals',
        '/v1/glossary',
        '/v1/copy',
        '/v1/multisport/games',
        '/v1/multisport/games/{slug}/medals',
        '/v1/multisport/games/{slug}/schedule',
        '/v1/multisport/games/{slug}/events/{id}',
        '/v1/multisport/games/{slug}/nocs/{noc}/athletes',
        '/v1/multisport/games/{slug}/today/{noc}',
        '/v1/multisport/history/medals',
      ]),
    );
    expect(Object.keys(doc.components?.schemas ?? {})).toEqual(
      expect.arrayContaining([
        'Derby',
        'TeamSemantic',
        'GlossaryTerm',
        'CopySuggestion',
        'MedalTable',
        'MedalHistory',
      ]),
    );
  });

  it('normaliza listas de tipos e CONs e aplica padrões', () => {
    expect(MedalHistoryQuery.parse({ noc: 'bra, arg' })).toMatchObject({
      noc: ['BRA', 'ARG'],
      type: ['OG', 'PAN'],
    });
    expect(GamesListQuery.parse({ type: 'og' }).type).toEqual(['OG']);
    expect(GamesListQuery.safeParse({ type: 'XX' }).success).toBe(false);
    expect(ScheduleQuery.parse({ medal_only: 'true', noc: 'bra' })).toMatchObject({
      medal_only: true,
      noc: 'BRA',
      limit: 50,
    });
    expect(CopyQuery.parse({ intent: 'cheer' })).toMatchObject({ sport: 'football', tone: 2 });
    expect(CopyQuery.safeParse({ intent: 'cheer', min_review_status: 'qualquer' }).success).toBe(false);
  });
});

describe('schemas de query', () => {
  it('normaliza filtros e aplica limite padrão', () => {
    const q = CompetitionsQuery.parse({ country: 'br', tier: '1', q: '  liber ' });
    expect(q).toMatchObject({ country: 'BR', tier: 1, q: 'liber', limit: 50 });
  });

  it('busca: termo aparado, tipos validados e limite por tipo', () => {
    expect(SearchQuery.parse({ q: '  verdão ', types: 'team, event,team' })).toMatchObject({
      q: 'verdão',
      types: ['team', 'event'],
      limit: 5,
    });
    expect(SearchQuery.safeParse({ q: 'a' }).success).toBe(false);
    expect(SearchQuery.safeParse({ q: 'palmeiras', types: 'clube' }).success).toBe(false);
    expect(SearchQuery.safeParse({ q: 'palmeiras', limit: '21' }).success).toBe(false);
  });

  it('agenda: rejeita datas que não existem no calendário (o Date.UTC normalizaria para outro dia)', () => {
    expect(EventsQuery.safeParse({ date: '2026-02-31' }).success).toBe(false);
    expect(EventsQuery.safeParse({ date: '2026-13-01' }).success).toBe(false);
    expect(EventsQuery.safeParse({ date: '2026-02-29' }).success).toBe(false);
    expect(EventsQuery.safeParse({ date: '2028-02-29' }).success).toBe(true);
    expect(EventsQuery.safeParse({ date: '0050-02-28' }).success).toBe(true);
    expect(EventsQuery.safeParse({ date: '0050-02-29' }).success).toBe(false);
    expect(EventsQuery.safeParse({ from: '2026-04-31' }).success).toBe(false);
    expect(EventsQuery.safeParse({ to: '2026-02-30T12:00:00Z' }).success).toBe(false);
    expect(EventsQuery.safeParse({ from: '2026-10-01', to: '2026-10-31T23:59:59-03:00' }).success).toBe(true);
    expect(ExploreAgendaQuery.safeParse({ day: '2026-06-31' }).success).toBe(false);
    expect(ExploreAgendaQuery.safeParse({ day: '2026-06-30' }).success).toBe(true);
    // o pattern do OpenAPI continua o mesmo
    const params = (buildOpenApiDocument().paths?.['/v1/events']?.get?.parameters ?? []) as {
      name: string;
      schema?: { pattern?: string };
    }[];
    expect(params.find((p) => p.name === 'date')?.schema?.pattern).toBe('^\\d{4}-\\d{2}-\\d{2}$');
  });

  it('rejeita locale e fuso desconhecidos', () => {
    expect(LocaleQuery.safeParse({ locale: 'fr-FR' }).success).toBe(false);
    expect(LocaleQuery.safeParse({ tz: 'Mars/Olympus' }).success).toBe(false);
    expect(LocaleQuery.safeParse({ locale: 'es-AR', tz: 'America/Sao_Paulo' }).success).toBe(true);
  });

  it('cores do time: gradiente sugerido a partir da primária e hex validado', () => {
    expect(teamGradient('#006937')).toBe('linear-gradient(9deg, #000 0%, #006937 100%)');
    const colors = {
      primary: '#006937',
      secondary: null,
      monochrome: false,
      gradient: teamGradient('#006937'),
    };
    expect(TeamColors.parse(colors)).toEqual(colors);
    expect(() => TeamColors.parse({ ...colors, primary: 'green' })).toThrow();
  });
});
