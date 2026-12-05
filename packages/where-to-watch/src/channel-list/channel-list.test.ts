import { describe, expect, it } from 'vitest';
import { loadWtwConfig } from '../config/loader.js';
import {
  AI_MAX_CHANNELS,
  aiBatches,
  channelMatchInput,
  channelMatchSchema,
  validateAiMatches,
  type AiBatch,
} from './ai.js';
import { analyzeChannel } from './analyze.js';
import { FIXTURE_EXPECTED, FIXTURE_UNMATCHED, fixtureChannels, fixtureRights } from './fixture.js';
import { ChannelDictionary, resolveChannels, universeRights } from './match.js';
import { ChannelListError, parseChannelList } from './parse.js';
import { clientChannelKey, processChannelList } from './process.js';
import { rightKey, type ChannelRight, type RightMatch } from './types.js';

const config = loadWtwConfig({ env: {} });
const dict = new ChannelDictionary(config);
const ch = (name: string, idx = 0, group: string | null = null) => ({ idx, name, group });

/** A IA como o Gemini respondeu no AI Studio para as sobras: nenhum canal para os streamings. */
const geminiLike = async (batch: AiBatch) => ({
  transmissores: batch.rights.map((_, i) => ({
    direito_idx: i,
    canal_cliente_idx: null,
    casamento: 'sem_canal_na_lista',
    nota_auditoria: null,
  })),
});

const byKey = (matches: RightMatch[]) => new Map(matches.map((m) => [rightKey(m), m]));

describe('normalização do nome do canal', () => {
  it('tira país, praça, qualidade e feed', () => {
    const f = analyzeChannel(ch('BR: |SP| GLOBO HD'));
    expect(f).toMatchObject({
      country: 'BR',
      countryFrom: 'nome',
      praca: 'SP',
      quality: 'HD',
      base: 'GLOBO',
      vod: false,
    });
    expect(analyzeChannel(ch('GLOBO RJ'))).toMatchObject({ country: null, praca: 'RJ', brand: 'GLOBO' });
    expect(analyzeChannel(ch('ARG: FOX SPORTS 2 HD'))).toMatchObject({
      country: 'AR',
      feed: '2',
      brand: 'FOX SPORTS 2',
      brandNoFeed: 'FOX SPORTS',
    });
    expect(analyzeChannel(ch('MEX | ESPN 3 FHD'))).toMatchObject({
      country: 'MX',
      feed: '3',
      quality: 'FHD',
    });
    expect(analyzeChannel(ch('[COL] WIN SPORTS +'))).toMatchObject({ country: 'CO', base: 'WIN SPORTS+' });
    expect(analyzeChannel(ch('CHI: TNT SPORTS ᴴᴰ'))).toMatchObject({
      country: 'CL',
      quality: 'HD',
      base: 'TNT SPORTS',
    });
  });

  it('VOD, pan-regional, país por extenso e país do grupo do M3U', () => {
    expect(analyzeChannel(ch('MX: MAX VOD')).vod).toBe(true);
    expect(analyzeChannel(ch('LATAM: ESPN HD'))).toMatchObject({ pan: true, country: null });
    expect(analyzeChannel(ch('ESPN 2 LATAM'))).toMatchObject({
      pan: true,
      country: null,
      feed: '2',
      brandNoFeed: 'ESPN',
    });
    expect(analyzeChannel(ch('FOX SPORTS ARGENTINA'))).toMatchObject({ country: 'AR', brand: 'FOX SPORTS' });
    expect(analyzeChannel(ch('ESPN', 0, 'CHILE | DEPORTES'))).toMatchObject({
      country: 'CL',
      countryFrom: 'grupo',
    });
    expect(analyzeChannel(ch('ESPN'), 'CO')).toMatchObject({ country: 'CO', countryFrom: 'lista' });
    // "PE" como prefixo é o Peru; no fim do nome de um canal do Brasil é a praça (Pernambuco)
    expect(analyzeChannel(ch('PE: AMERICA TV'))).toMatchObject({ country: 'PE' });
    expect(analyzeChannel(ch('BR: GLOBO PE'))).toMatchObject({ country: 'BR', praca: 'PE', brand: 'GLOBO' });
  });

  it('marca de um país só, sem prefixo, fica com o país da marca', () => {
    const [globo, espn] = resolveChannels(
      [analyzeChannel(ch('GLOBO RJ')), analyzeChannel(ch('ESPN HD', 1))],
      dict,
    );
    expect(globo!.country).toBe('BR');
    expect(espn!.country).toBeNull();
  });
});

describe('lista do cliente (M3U ou nomes colados)', () => {
  it('lê do M3U o nome, o grupo, o tvg-id e o tvg-chno: URL e logo ficam de fora (#702)', () => {
    const m3u = [
      '#EXTM3U',
      '#EXTINF:-1 tvg-id="globo.sp" tvg-chno="505" tvg-logo="http://logo.example/g.png" group-title="BRASIL",BR: |SP| GLOBO HD',
      'http://stream.example/live/1.ts',
      '#EXTINF:-1 tvg-name="ESPN, o canal" group-title="ESPORTES",ESPN HD',
      'http://stream.example/live/2.ts',
      '#EXTINF:-1 group-title="BRASIL",BR: |SP| GLOBO HD',
      'http://stream.example/live/3.ts',
    ].join('\n');
    const parsed = parseChannelList(m3u);
    expect(parsed.format).toBe('m3u');
    expect(parsed.channels).toEqual([
      { idx: 0, name: 'BR: |SP| GLOBO HD', group: 'BRASIL', operatorId: 'globo.sp', number: '505' },
      { idx: 1, name: 'ESPN HD', group: 'ESPORTES' },
    ]);
    expect(parsed.duplicates).toBe(1);
    expect(JSON.stringify(parsed)).not.toMatch(/stream\.example|logo\.example/);
  });

  it('CSV com cabeçalho: nome, id e número do canal na operadora (#702)', () => {
    const csv = [
      'Canal;ID;Número;Grupo',
      'BR: GLOBO HD;globo.br;5;BRASIL',
      '"ESPN; o canal";espn.br;;',
      'SporTV 2;;39;',
      ';sem.nome;1;',
      'http://stream.example/x;x;2;',
      'GLOBO SP;  https://evil.example/id  ;  7 ;',
    ].join('\r\n');
    const parsed = parseChannelList(csv);
    expect(parsed.format).toBe('csv');
    expect(parsed.channels).toEqual([
      { idx: 0, name: 'BR: GLOBO HD', group: 'BRASIL', operatorId: 'globo.br', number: '5' },
      { idx: 1, name: 'ESPN; o canal', group: null, operatorId: 'espn.br' },
      { idx: 2, name: 'SporTV 2', group: null, number: '39' },
      { idx: 3, name: 'GLOBO SP', group: null, number: '7' },
    ]);
    // vírgula também; cabeçalho em inglês
    expect(parseChannelList('name,number\nESPN 2,42\n').channels).toEqual([
      { idx: 0, name: 'ESPN 2', group: null, number: '42' },
    ]);
  });

  it('CSV de grade: "Canal" é o número quando há coluna Nome; ";" vence a vírgula entre aspas', () => {
    const parsed = parseChannelList(
      [
        'Canal;"Nome, do canal";Grupo;Id',
        '505;Globo HD;Abertos;globo.br',
        '# comentário;x;y;z',
        '506;Globo HD;Abertos;globo.br.sd',
        '507;Globo HD;Abertos;globo.br.sd',
        '508;SporTV;https://evil.example/g;cdn.example.com/live/1.m3u8',
      ].join('\n'),
    );
    expect(parsed.format).toBe('csv');
    // "Nome, do canal" não é um nome de coluna conhecido: "Canal" segue como o nome
    expect(parsed.channels[0]).toMatchObject({ name: '505', operatorId: 'globo.br' });

    const grade = parseChannelList(
      [
        'Canal;Nome;Grupo',
        '505;Globo HD;Abertos',
        '506;Globo HD;Abertos',
        '506;Globo HD;Abertos',
        '508;SporTV;https://evil.example/g',
      ].join('\n'),
    );
    expect(grade.channels).toEqual([
      { idx: 0, name: 'Globo HD', group: 'Abertos', number: '505' },
      // mesmo nome com outro número é outro canal (SD e HD); o repetido de verdade sai
      { idx: 1, name: 'Globo HD', group: 'Abertos', number: '506' },
      // grupo com URL não é guardado
      { idx: 2, name: 'SporTV', group: null, number: '508' },
    ]);
    expect(grade.duplicates).toBe(1);

    // id com cara de endereço não é guardado
    expect(parseChannelList('name;id\nESPN;cdn.example.com/live/1.m3u8\n').channels).toEqual([
      { idx: 0, name: 'ESPN', group: null },
    ]);
  });

  it('CSV pedido sem cabeçalho reconhecido: erro claro; nomes com vírgula seguem como texto', () => {
    expect(() => parseChannelList('ESPN,FOX\n', 'csv')).toThrow(ChannelListError);
    const parsed = parseChannelList('FOX SPORTS, ARGENTINA\nESPN HD\n');
    expect(parsed.format).toBe('text');
    expect(parsed.channels.map((c) => c.name)).toEqual(['FOX SPORTS, ARGENTINA', 'ESPN HD']);
  });

  it('nomes colados, um por linha (URLs e comentários ignorados)', () => {
    const parsed = parseChannelList('GLOBO SP\n\n  ESPN HD  \nhttp://x.example/1\n# comentário\n');
    expect(parsed.format).toBe('text');
    expect(parsed.channels.map((c) => c.name)).toEqual(['GLOBO SP', 'ESPN HD']);
    expect(() => parseChannelList('   \n')).toThrow(ChannelListError);
  });
});

describe('exemplo de referência: Palmeiras × Fluminense', () => {
  const rights = fixtureRights(config);

  it('casa como o esperado com a IA nas sobras', async () => {
    const res = await processChannelList({ channels: fixtureChannels(), rights, dict }, geminiLike);
    expect(res.violations).toEqual([]);
    const got = byKey(res.matches);
    expect(res.matches).toHaveLength(rights.length); // todo direito volta exatamente uma vez
    for (const [key, exp] of Object.entries(FIXTURE_EXPECTED))
      expect({ key, match: got.get(key)?.match, channels: got.get(key)?.channels }).toEqual({ key, ...exp });
    expect(got.get('CL:chilevision')!.note).toMatch(/SPORTS/);
    const used = new Set(res.matches.flatMap((m) => m.channels));
    for (const idx of FIXTURE_UNMATCHED) expect(used.has(idx)).toBe(false);
  });

  it('no exemplo, o código decide tudo: nenhuma sobra tem par possível e a IA nem é chamada', async () => {
    const res = await processChannelList({ channels: fixtureChannels(), rights, dict });
    expect(res.batches).toEqual([]);
    const origins = byKey(res.matches);
    expect(origins.get('BR:globo')!.origin).toBe('codigo');
    expect(origins.get('CL:espn')!.origin).toBe('codigo');
    expect(origins.get('MX:hbo_max')).toMatchObject({ match: 'sem_canal_na_lista', origin: 'codigo' });
  });

  it('a IA só vê os pares com palavra de marca em comum, sem VOD nem canal de outra emissora', async () => {
    const channels = [
      ...fixtureChannels(),
      { idx: 11, name: 'MX: HBO MAX EVENTOS', group: null },
      { idx: 12, name: 'CARTOON NETWORK', group: null },
    ];
    const res = await processChannelList({ channels, rights, dict });
    const origins = byKey(res.matches);
    expect(origins.get('BR:globo')!.origin).toBe('codigo');
    const sent = res.batches.flatMap((b) => b.rights.map((r) => rightKey(r))).sort();
    expect(sent).toEqual(['MX:hbo_max']);
    const sentChannels = res.batches.flatMap((b) => b.channels.map((c) => c.facts.idx));
    // "MX: MAX VOD" (6) é VOD, "MX: TNT SPORTS HD" (7) é de outra emissora, Cartoon (12) não divide marca
    expect(sentChannels).toEqual([11]);
    // entrada da IA: direitos e canais numerados, só índices e enums na saída
    const mx = res.batches.find((b) => b.country === 'MX')!;
    // mensagem no molde validado: direitos numerados (acesso do dicionário) e canais indexados
    const message = channelMatchInput(mx);
    expect(message).toContain('0: país "MX" | plataforma_id "hbo_max" | acesso "streaming_assinatura"');
    expect(message).toContain('11: "MX: HBO MAX EVENTOS"');
    expect(message).not.toMatch(/CARTOON|MAX VOD/);
    const schema = channelMatchSchema(mx) as {
      properties: { transmissores: { items: { properties: Record<string, { enum?: unknown[] }> } } };
    };
    const props = schema.properties.transmissores.items.properties;
    expect(props.direito_idx!.enum).toEqual([0]);
    expect(props.canal_cliente_idx!.enum).toContain(null);
    expect(props.canal_cliente_idx!.enum).not.toContain(6);
  });

  it('sem IA, as sobras ficam sem canal (o resultado esperado não depende dela)', async () => {
    const res = await processChannelList({ channels: fixtureChannels(), rights, dict });
    const got = byKey(res.matches);
    for (const [key, exp] of Object.entries(FIXTURE_EXPECTED)) expect(got.get(key)?.match).toBe(exp.match);
  });
});

describe('praça não é modelada', () => {
  it('Globo SP e Globo RJ na mesma lista: os dois exato com a Globo', async () => {
    const channels = ['BR: |SP| GLOBO HD', 'GLOBO RJ', 'BR | GLOBO MINAS FHD', 'RBS TV', 'GLOBONEWS'].map(
      (n, i) => ch(n, i),
    );
    const rights = universeRights(config, ['BR']).filter((r) => r.broadcasterId === 'globo');
    const res = await processChannelList({ channels, rights, dict });
    expect(res.matches).toEqual([
      expect.objectContaining({
        country: 'BR',
        broadcasterId: 'globo',
        match: 'exato',
        channels: [0, 1, 2, 3],
      }),
    ]);
  });
});

describe('validador depois da IA', () => {
  const rights = fixtureRights(config);
  const channels = resolveChannels(
    fixtureChannels().map((c) => analyzeChannel(c)),
    dict,
  );
  const cl: AiBatch = {
    country: 'CL',
    rights: rights.filter((r) => r.country === 'CL'),
    channels,
    omittedChannels: 0,
  };
  const item = (
    direito_idx: number,
    canal_cliente_idx: number | null,
    casamento: string,
    nota: string | null = null,
  ) => ({
    direito_idx,
    canal_cliente_idx,
    casamento,
    nota_auditoria: nota,
  });

  it('cada violação vira sem_canal_na_lista com nota', () => {
    // CL: 0 = chilevision, 1 = espn, 2 = paramount_plus
    const { matches, violations } = validateAiMatches(
      cl,
      {
        transmissores: [
          item(0, 99, 'exato'), // índice fora da lista
          item(1, 3, 'exato'), // canal da Argentina como exato
          item(1, 5, 'feed_generico'), // e o direito voltou duas vezes
          item(2, 4, 'exato'), // streaming exato com canal linear
        ],
      },
      dict,
    );
    expect(matches.map((m) => m.match)).toEqual([
      'sem_canal_na_lista',
      'sem_canal_na_lista',
      'sem_canal_na_lista',
    ]);
    expect(matches.every((m) => m.origin === 'ia' && m.note?.startsWith('Validador:'))).toBe(true);
    expect(violations.join('\n')).toMatch(/fora da lista/);
    expect(violations.join('\n')).toMatch(/voltou 2 vezes/);
    expect(violations.join('\n')).toMatch(/streaming/);
  });

  it('VOD, outra emissora e direito ausente também são recusados', () => {
    const { matches, violations } = validateAiMatches(
      cl,
      { transmissores: [item(0, 6, 'nome_divergente', 'x'), item(1, 7, 'feed_generico')] },
      dict,
    );
    expect(matches.map((m) => m.match)).toEqual([
      'sem_canal_na_lista',
      'sem_canal_na_lista',
      'sem_canal_na_lista',
    ]);
    expect(violations.join('\n')).toMatch(/VOD/);
    expect(violations.join('\n')).toMatch(/outra emissora \(tnt_sports\)/);
    expect(violations.join('\n')).toMatch(/não voltou/);
  });

  it('aceita o que segue as regras e só guarda nota na divergência', () => {
    const { matches, violations } = validateAiMatches(
      cl,
      {
        transmissores: [
          item(0, 4, 'nome_divergente', '  Sufixo  SPORTS  '),
          item(1, 5, 'feed_generico', 'ignorada'),
          item(2, null, 'sem_canal_na_lista'),
        ],
      },
      dict,
    );
    expect(violations).toEqual([]);
    expect(matches.map((m) => [m.match, m.channels, m.note])).toEqual([
      ['nome_divergente', [4], 'Sufixo SPORTS'],
      ['feed_generico', [5], 'ignorada'],
      ['sem_canal_na_lista', [], null],
    ]);
  });

  it('texto livre no lugar do enum não passa ("Paramount并发")', () => {
    const { matches } = validateAiMatches(cl, { transmissores: [item(2, 4, 'Paramount并发')] }, dict);
    expect(matches[2]!.match).toBe('sem_canal_na_lista');
  });
});

describe('correções do cliente', () => {
  it('vencem o código e não vão para a IA', async () => {
    const rights = fixtureRights(config);
    const res = await processChannelList({
      channels: fixtureChannels(),
      rights,
      dict,
      overrides: [
        {
          country: 'CL',
          broadcasterId: 'chilevision',
          channelKeys: [clientChannelKey('CL: CHILEVISION SPORTS')],
        },
        { country: 'BR', broadcasterId: 'globo', channelKeys: [] },
        { country: 'MX', broadcasterId: 'hbo_max', channelKeys: [clientChannelKey('ESPN 2 LATAM')] },
      ],
    });
    const got = byKey(res.matches);
    expect(got.get('CL:chilevision')).toMatchObject({ match: 'exato', channels: [4], origin: 'cliente' });
    expect(got.get('BR:globo')).toMatchObject({ match: 'sem_canal_na_lista', origin: 'cliente' });
    expect(got.get('MX:hbo_max')).toMatchObject({ match: 'feed_generico', channels: [5], origin: 'cliente' });
    expect(res.batches.flatMap((b) => b.rights.map(rightKey))).not.toContain('MX:hbo_max');
  });
});

describe('universo de direitos', () => {
  it('cada emissora de cada país é um direito, com o acesso do dicionário', () => {
    const rights = universeRights(config, ['BR', 'CL']);
    expect(rights.map((r) => r.idx)).toEqual(rights.map((_, i) => i));
    expect(rights.find((r) => r.country === 'BR' && r.broadcasterId === 'globoplay')?.access).toBe(
      'streaming',
    );
    expect(rights.find((r) => r.country === 'CL' && r.broadcasterId === 'chilevision')?.access).toBe(
      'linear',
    );
    expect(aiBatches([], [])).toEqual([]);
  });
});

describe('pedidos à IA acima do limite de canais', () => {
  const right = (idx: number, broadcasterId: string, name: string): ChannelRight => ({
    idx,
    country: 'BR',
    broadcasterId,
    name,
    medium: 'pay_tv',
    access: 'linear',
  });
  const resolved = (names: string[]) =>
    resolveChannels(
      names.map((n, i) => analyzeChannel(ch(n, i))),
      dict,
    );

  it('direito cujos candidatos passam do 400º vai em outro pedido, e cada direito volta uma vez', () => {
    const rights = [right(0, 'alfa', 'Alfa Esportes'), right(1, 'beta', 'Beta Esportes')];
    // 400 canais Alfa antes do único canal Beta: antes, o Beta ficava de fora e o direito sem canal
    const channels = resolved([
      ...Array.from({ length: AI_MAX_CHANNELS }, (_, i) => `BR: ALFA ${i + 1}`),
      'BR: BETA HD',
    ]);
    const batches = aiBatches(rights, channels);
    expect(batches.map((b) => b.rights.map((r) => r.broadcasterId))).toEqual([['alfa'], ['beta']]);
    expect(batches.map((b) => b.channels.length)).toEqual([AI_MAX_CHANNELS, 1]);
    expect(batches[1]!.channels[0]!.facts.name).toBe('BR: BETA HD');
    expect(batches.every((b) => b.channels.length <= AI_MAX_CHANNELS && b.omittedChannels === 0)).toBe(true);
  });

  it('direitos que dividem canais ficam no mesmo pedido; só o direito que sozinho passa do limite perde canais', () => {
    const rights = [right(0, 'alfa', 'Alfa Esportes'), right(1, 'alfa_2', 'Alfa Esportes 2')];
    const channels = resolved(Array.from({ length: AI_MAX_CHANNELS + 5 }, (_, i) => `BR: ALFA ${i + 1}`));
    const batches = aiBatches(rights, channels);
    expect(batches).toHaveLength(1);
    expect(batches[0]!.rights.map((r) => r.broadcasterId)).toEqual(['alfa', 'alfa_2']);
    expect(batches[0]!.channels).toHaveLength(AI_MAX_CHANNELS);
    expect(batches[0]!.omittedChannels).toBe(5);
  });
});
