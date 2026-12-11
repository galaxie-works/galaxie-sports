/**
 * Destaques do anfitrião na Sala do Jogo (#968): publicar avisa o canal no commit (não antes, nem se voltar atrás),
 * a lista mostra só os do cliente e no ar, e tirar do ar marca a linha e avisa de novo.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CHAT_HIGHLIGHT_CHANNEL,
  closeDb,
  createDb,
  listRoomHighlights,
  parseChatHighlight,
  listPolls,
  postCosmosHighlights,
  postCosmosPolls,
  closeCosmosPolls,
  postRoomHighlight,
  refreshCosmosHighlights,
  removeCosmosHighlights,
  readRoomHighlight,
  removeRoomHighlight,
  runMigrations,
  type ChatHighlightNotice,
  type Database,
} from '../src/index.js';

const adminUrl = process.env.DATABASE_URL;
if (!adminUrl) throw new Error('DATABASE_URL é obrigatória para os testes de integração (pnpm infra:up).');

const dbName = `galaxie_test_${randomBytes(4).toString('hex')}`;
const testUrl = (() => {
  const u = new URL(adminUrl);
  u.pathname = `/${dbName}`;
  return u.toString();
})();

let admin: postgres.Sql;
let pg: postgres.Sql;
let db: Database;
let tenantId: string;
let otherTenant: string;
const notices: ChatHighlightNotice[] = [];
const fixture = randomUUID();

beforeAll(async () => {
  admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  await runMigrations(testUrl);
  db = createDb(testUrl, { max: 3 });
  pg = postgres(testUrl, { max: 2, onnotice: () => {} });
  const tenant = async (slug: string) =>
    (
      await pg`insert into api.tenant (slug, name, plan, modules)
        values (${slug}, ${slug}, 'enterprise', ${['live_chat']}) returning id`
    )[0]!.id as string;
  tenantId = await tenant('anfitriao-a');
  otherTenant = await tenant('anfitriao-b');
  await pg.listen(CHAT_HIGHLIGHT_CHANNEL, (payload) => {
    const n = parseChatHighlight(payload);
    if (n) notices.push(n);
  });
}, 60_000);

afterAll(async () => {
  await pg?.end();
  if (db) await closeDb(db);
  await admin.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await admin.end();
});

const settle = () => new Promise((r) => setTimeout(r, 150));
const post = (body: string, tenant = tenantId) =>
  postRoomHighlight(db, {
    tenantId: tenant,
    eventId: fixture,
    body,
    hostLabel: 'Clube',
    minute: 12,
    by: 'tenant:u1',
  });

describe('destaques do anfitrião (#968)', () => {
  it('publica, avisa o canal e lista do mais novo ao mais antigo, só do cliente', async () => {
    notices.length = 0;
    const a = await post('Primeiro');
    const b = await post('Segundo');
    await post('De outro cliente', otherTenant);
    await settle();
    const list = await listRoomHighlights(db, tenantId, fixture);
    expect(list.map((h) => h.body)).toEqual(['Segundo', 'Primeiro']);
    expect(list[0]).toMatchObject({ hostLabel: 'Clube', minute: 12 });
    expect(notices.filter((n) => n.tenantId === tenantId)).toEqual([
      { tenantId, fixtureId: fixture, highlightId: a.id, removed: false },
      { tenantId, fixtureId: fixture, highlightId: b.id, removed: false },
    ]);
  });

  it('transação que volta atrás não publica nem avisa', async () => {
    notices.length = 0;
    await expect(
      db.transaction(async (tx) => {
        await postRoomHighlight(tx as unknown as Database, {
          tenantId,
          eventId: fixture,
          body: 'Volta atrás',
          hostLabel: 'Clube',
          minute: null,
          by: 'tenant:u1',
        });
        throw new Error('desfaz');
      }),
    ).rejects.toThrow('desfaz');
    await settle();
    expect((await listRoomHighlights(db, tenantId, fixture, 10)).map((h) => h.body)).not.toContain(
      'Volta atrás',
    );
    expect(notices).toEqual([]);
  });

  it('tirar do ar marca a linha, avisa e não repete', async () => {
    const h = await post('Sai do ar');
    notices.length = 0;
    expect(
      await removeRoomHighlight(db, { tenantId, eventId: fixture, highlightId: h.id, by: 'tenant:u2' }),
    ).toBe(true);
    expect(
      await removeRoomHighlight(db, { tenantId, eventId: fixture, highlightId: h.id, by: 'tenant:u2' }),
    ).toBe(false);
    // de outro cliente não tira
    const other = await post('Outro', otherTenant);
    expect(
      await removeRoomHighlight(db, { tenantId, eventId: fixture, highlightId: other.id, by: 'tenant:u2' }),
    ).toBe(false);
    await settle();
    expect(notices.filter((n) => n.removed)).toEqual([
      { tenantId, fixtureId: fixture, highlightId: h.id, removed: true },
    ]);
    expect(await readRoomHighlight(db, tenantId, h.id)).toBeNull();
    const [row] = await pg`select removed_by from chat.room_highlight where id = ${h.id}`;
    expect(row!.removed_by).toBe('tenant:u2');
  });

  it('o banco recusa texto vazio ou longo demais', async () => {
    await expect(post('')).rejects.toThrow();
    await expect(post('x'.repeat(281))).rejects.toThrow();
  });

  it('aviso inválido do canal vira null', () => {
    expect(parseChatHighlight('não é json')).toBeNull();
    expect(parseChatHighlight(JSON.stringify({ t: tenantId, f: fixture, h: 'x', x: false }))).toBeNull();
  });

  describe('Cosmos como anfitriã (#1828)', () => {
    const text = { 'pt-BR': "12' GOL! Time A", es: "12' ¡GOL! Time A", en: "12' GOAL! Time A" };
    const cosmos = (eventId: string, key = 'goal:a:p:12', kind = 'goal') =>
      postCosmosHighlights(db, { eventId, cosmosKey: key, kind, minute: 12, text });
    const mine = (rows: { tenantId: string }[], t: string) => rows.filter((r) => r.tenantId === t);
    let on: string;
    let off: string;
    let spanish: string;

    beforeAll(async () => {
      const tenant = async (slug: string, locale: string | null) =>
        (
          await pg`insert into api.tenant (slug, name, plan, modules, default_locale)
            values (${slug}, ${'Marca ' + slug}, 'enterprise', ${['live_chat']}, ${locale}) returning id`
        )[0]!.id as string;
      on = await tenant('cosmos-on', null);
      off = await tenant('cosmos-off', null);
      spanish = await tenant('cosmos-es', 'es-AR');
      for (const [t, v] of [
        [on, true],
        [off, null],
        [spanish, true],
      ] as const)
        await pg`insert into chat.tenant_config (tenant_id, cosmos_host, updated_by) values (${t}, ${v}, 'test')`;
    });

    it('publica só onde está ligada, no idioma do cliente, com a marca, e uma vez por lance', async () => {
      const ev = randomUUID();
      const first = await cosmos(ev);
      expect(mine(first, on)).toHaveLength(1);
      expect(mine(first, off)).toHaveLength(0);
      expect(mine(first, spanish)).toHaveLength(1);
      // outra cópia da API ouvindo o mesmo lance: nada de novo
      expect([...mine(await cosmos(ev), on), ...mine(await cosmos(ev), spanish)]).toEqual([]);
      const [es] = await listRoomHighlights(db, spanish, ev);
      expect(es).toMatchObject({
        body: text.es,
        hostLabel: 'Marca cosmos-es',
        minute: 12,
        postedBy: 'cosmos',
      });
      expect((await listRoomHighlights(db, on, ev))[0]!.body).toBe(text['pt-BR']);
    });

    it('com a lista da API (#2409), só os clientes dela; lista vazia, nenhum', async () => {
      const ev = randomUUID();
      const only = (tenantIds: string[], key: string) =>
        postCosmosHighlights(db, { eventId: ev, cosmosKey: key, kind: 'goal', minute: 12, text, tenantIds });
      expect(await only([], 'goal:a:p:12')).toEqual([]);
      // a coluna diz live_chat nos dois, mas a API tirou o espanhol (trial vencido, módulo retirado)
      const rows = await only([on], 'goal:a:p:13');
      expect(mine(rows, on)).toHaveLength(1);
      expect(mine(rows, spanish)).toHaveLength(0);
      // e entra quem a API pôs, mesmo sem o live_chat na coluna (módulo concedido no acordo)
      await pg`update api.tenant set modules = ${['core_data']} where id = ${spanish}`;
      try {
        expect(mine(await only([on, spanish], 'goal:a:p:14'), spanish)).toHaveLength(1);
      } finally {
        await pg`update api.tenant set modules = ${['live_chat']} where id = ${spanish}`;
      }
    });

    it('a sala manda no padrão do cliente', async () => {
      const ev = randomUUID();
      await pg`insert into chat.room (tenant_id, event_id, cosmos_host) values (${on}, ${ev}, false), (${off}, ${ev}, true)`;
      const rows = await cosmos(ev);
      expect(mine(rows, on)).toHaveLength(0);
      expect(mine(rows, off)).toHaveLength(1);
    });

    it('o humano manda: destaque ou enquete da equipe nos últimos 10 min seguram a Cosmos', async () => {
      const ev = randomUUID();
      await postRoomHighlight(db, {
        tenantId: on,
        eventId: ev,
        body: 'Recado da equipe',
        hostLabel: 'Marca',
        minute: null,
        by: 'tenant:u1',
      });
      await pg`insert into community.poll (tenant_id, scope, event_id, kind, question, created_by)
        values (${spanish}, 'room', ${ev}, 'free', 'Quem vence?', 'tenant:u2')`;
      const rows = await cosmos(ev);
      expect(mine(rows, on)).toHaveLength(0);
      expect(mine(rows, spanish)).toHaveLength(0);
      // a ação da equipe ficou para trás: a Cosmos volta
      await pg`update chat.room_highlight set created_at = now() - interval '11 minutes' where event_id = ${ev}`;
      await pg`update community.poll set created_at = now() - interval '11 minutes' where event_id = ${ev}`;
      const later = await cosmos(ev, 'red_card:b:q:30', 'red_card');
      expect(mine(later, on)).toHaveLength(1);
      expect(mine(later, spanish)).toHaveLength(1);
    });

    it('respeita os tipos de lance que o cliente ligou nas salas', async () => {
      const ev = randomUUID();
      await pg`update chat.tenant_config set event_kinds = ${['goal']} where tenant_id = ${on}`;
      try {
        expect(mine(await cosmos(ev, 'status:break:1', 'half_time'), on)).toHaveLength(0);
        expect(mine(await cosmos(ev), on)).toHaveLength(1);
      } finally {
        await pg`update chat.tenant_config set event_kinds = null where tenant_id = ${on}`;
      }
    });

    it('gol anulado tira do ar só o destaque da Cosmos daquele gol e avisa', async () => {
      const ev = randomUUID();
      await cosmos(ev);
      await pg`insert into chat.game_message (event_id, source_key, kind, data)
        values (${ev}, 'goal:a:p:12', 'goal', ${pg.json({ minute: 12, cancelled: true })})`;
      const staff = await postRoomHighlight(db, {
        tenantId: on,
        eventId: ev,
        body: 'Que gol!',
        hostLabel: 'Marca',
        minute: 12,
        by: 'tenant:u1',
      });
      await settle();
      notices.length = 0;
      expect(await removeCosmosHighlights(db, { eventId: ev, cosmosKey: 'goal:a:p:12' })).toBe(2);
      await settle();
      expect(notices.filter((n) => n.fixtureId === ev && n.removed)).toHaveLength(2);
      expect((await listRoomHighlights(db, on, ev)).map((h) => h.id)).toEqual([staff.id]);
    });

    it('correção que chegou antes do destaque: publica o lance como está gravado agora', async () => {
      const ev = randomUUID();
      // a outra cópia já acertou o placar (e a regravação não achou destaque para acertar)
      await pg`insert into chat.game_message (event_id, source_key, kind, data)
        values (${ev}, 'goal:a:p:12', 'goal', ${pg.json({ minute: 13, score: { home: 2, away: 0 } })})`;
      const render = (data: { minute: number | null; score: { home: number; away: number } | null }) => ({
        minute: data.minute,
        text: {
          'pt-BR': `${data.minute}' GOL! ${data.score?.home}x${data.score?.away}`,
          es: `${data.minute}' ¡GOL! ${data.score?.home}x${data.score?.away}`,
          en: `${data.minute}' GOAL! ${data.score?.home}x${data.score?.away}`,
        },
      });
      // esta cópia ainda carrega o lance velho (12', 1x0)
      await postCosmosHighlights(db, {
        eventId: ev,
        cosmosKey: 'goal:a:p:12',
        kind: 'goal',
        minute: 12,
        text: render({ minute: 12, score: { home: 1, away: 0 } }).text,
        render,
      });
      expect(await listRoomHighlights(db, on, ev)).toMatchObject([{ body: "13' GOL! 2x0", minute: 13 }]);
      // anulado nesse meio-tempo: nada
      const ev2 = randomUUID();
      await pg`insert into chat.game_message (event_id, source_key, kind, data)
        values (${ev2}, 'goal:a:p:12', 'goal', ${pg.json({ minute: 12, cancelled: true })})`;
      expect(
        await postCosmosHighlights(db, {
          eventId: ev2,
          cosmosKey: 'goal:a:p:12',
          kind: 'goal',
          minute: 12,
          text,
          render,
        }),
      ).toEqual([]);
    });

    it('gol já anulado quando a outra cópia vai publicar: nada de destaque', async () => {
      const ev = randomUUID();
      await pg`insert into chat.game_message (event_id, source_key, kind, data)
        values (${ev}, 'goal:a:p:12', 'goal', ${pg.json({ minute: 12, cancelled: true })})`;
      expect(await cosmos(ev)).toEqual([]);
    });

    it('publicar e anular o mesmo lance fazem fila: o destaque não volta depois do VAR', async () => {
      const ev = randomUUID();
      await pg`insert into chat.game_message (event_id, source_key, kind, data)
        values (${ev}, 'goal:a:p:12', 'goal', ${pg.json({ minute: 12 })})`;
      // a cópia B anula o gol e tenta tirar do ar antes de A confirmar
      let release!: () => void;
      const held = new Promise<void>((r) => (release = r));
      // a cópia A lê o lance (ainda vale), publica e demora no commit
      const publishing = db.transaction(async (tx) => {
        await postCosmosHighlights(tx as unknown as Database, {
          eventId: ev,
          cosmosKey: 'goal:a:p:12',
          kind: 'goal',
          minute: 12,
          text,
        });
        await held;
      });
      await settle();
      await pg`update chat.game_message set data = ${pg.json({ minute: 12, cancelled: true })} where event_id = ${ev}`;
      const removing = db.transaction((tx) =>
        removeCosmosHighlights(tx as unknown as Database, { eventId: ev, cosmosKey: 'goal:a:p:12' }),
      );
      await settle();
      release();
      await publishing;
      await removing;
      expect(await listRoomHighlights(db, on, ev)).toEqual([]);
    });

    it('gol anulado que volta a valer devolve o destaque dela; o que a equipe tirou fica fora', async () => {
      const ev = randomUUID();
      await pg`insert into chat.game_message (event_id, source_key, kind, data)
        values (${ev}, 'goal:a:p:12', 'goal', ${pg.json({ minute: 12 })})`;
      const posted = await cosmos(ev);
      const spanishRow = posted.find((r) => r.tenantId === spanish)!;
      // a equipe tira o da sala em espanhol; o VAR anula o gol e a Cosmos tira os dela
      await removeRoomHighlight(db, {
        tenantId: spanish,
        eventId: ev,
        highlightId: spanishRow.highlightId,
        by: 'tenant:u1',
      });
      await pg`update chat.game_message set data = ${pg.json({ minute: 12, cancelled: true })} where event_id = ${ev}`;
      await db.transaction((tx) =>
        removeCosmosHighlights(tx as unknown as Database, { eventId: ev, cosmosKey: 'goal:a:p:12' }),
      );
      expect(await listRoomHighlights(db, on, ev)).toEqual([]);
      // o VAR volta atrás
      await pg`update chat.game_message set data = ${pg.json({ minute: 12 })} where event_id = ${ev}`;
      const back = await db.transaction((tx) =>
        refreshCosmosHighlights(tx as unknown as Database, {
          eventId: ev,
          cosmosKey: 'goal:a:p:12',
          minute: 12,
          text,
          data: { minute: 12 },
        }),
      );
      expect(back).toBe(1);
      expect((await listRoomHighlights(db, on, ev)).map((h) => h.body)).toEqual([text['pt-BR']]);
      expect(await listRoomHighlights(db, spanish, ev)).toEqual([]);
    });

    it('aviso atrasado de uma correção mais velha não volta atrás', async () => {
      const ev = randomUUID();
      const newer = { minute: 90, score: { home: 3, away: 1 } };
      await pg`insert into chat.game_message (event_id, source_key, kind, data)
        values (${ev}, 'status:finished', 'full_time', ${pg.json(newer)})`;
      await cosmos(ev, 'status:finished', 'full_time');
      const refresh = (body: string, data: unknown) =>
        db.transaction((tx) =>
          refreshCosmosHighlights(tx as unknown as Database, {
            eventId: ev,
            cosmosKey: 'status:finished',
            minute: 90,
            text: { 'pt-BR': body, es: body, en: body },
            data,
          }),
        );
      // a outra cópia regravou com o placar novo
      expect(await refresh('Fim: 3 x 1', newer)).toBe(2);
      // o aviso atrasado da correção anterior chega depois: nada muda
      expect(await refresh('Fim: 2 x 1', { minute: 90, score: { home: 2, away: 1 } })).toBe(0);
      expect((await listRoomHighlights(db, on, ev))[0]!.body).toBe('Fim: 3 x 1');
    });

    it('aviso atrasado do VAR não derruba o gol que já voltou a valer', async () => {
      const ev = randomUUID();
      await pg`insert into chat.game_message (event_id, source_key, kind, data)
        values (${ev}, 'goal:a:p:12', 'goal', ${pg.json({ minute: 12 })})`;
      await cosmos(ev);
      expect(
        await db.transaction((tx) =>
          removeCosmosHighlights(tx as unknown as Database, { eventId: ev, cosmosKey: 'goal:a:p:12' }),
        ),
      ).toBe(0);
      expect(await listRoomHighlights(db, on, ev)).toHaveLength(1);
    });

    it('lance corrigido regrava só o destaque da Cosmos e avisa', async () => {
      const ev = randomUUID();
      const fixedData = { minute: 90, score: { home: 2, away: 1 } };
      await pg`insert into chat.game_message (event_id, source_key, kind, data)
        values (${ev}, 'status:finished', 'full_time', ${pg.json(fixedData)})`;
      await cosmos(ev, 'status:finished', 'full_time');
      await postRoomHighlight(db, {
        tenantId: on,
        eventId: ev,
        body: 'Fim de jogo!',
        hostLabel: 'Marca',
        minute: null,
        by: 'tenant:u1',
      });
      await settle();
      notices.length = 0;
      const fixed = { 'pt-BR': 'Fim: 2 x 1', es: 'Final: 2 x 1', en: 'Full time: 2 x 1' };
      const n = await db.transaction((tx) =>
        refreshCosmosHighlights(tx as unknown as Database, {
          eventId: ev,
          cosmosKey: 'status:finished',
          minute: 90,
          text: fixed,
          data: fixedData,
        }),
      );
      expect(n).toBe(2);
      const bodies = (await listRoomHighlights(db, spanish, ev)).map((h) => h.body);
      expect(bodies).toEqual([fixed.es]);
      expect((await listRoomHighlights(db, on, ev)).map((h) => h.body).sort()).toEqual(
        ['Fim de jogo!', fixed['pt-BR']].sort(),
      );
      // de novo, igual: nada muda
      expect(
        await db.transaction((tx) =>
          refreshCosmosHighlights(tx as unknown as Database, {
            eventId: ev,
            cosmosKey: 'status:finished',
            minute: 90,
            text: fixed,
            data: fixedData,
          }),
        ),
      ).toBe(0);
      await settle();
      expect(notices.filter((x) => x.fixtureId === ev && !x.removed)).toHaveLength(2);
    });

    describe('enquetes nos momentos do jogo', () => {
      const home = { id: randomUUID(), name: 'Time A' };
      const away = { id: randomUUID(), name: 'Time B' };
      const question = {
        'pt-BR': 'Quem marca o próximo gol?',
        es: '¿Quién anota el próximo gol?',
        en: 'Next?',
      };
      const nobody = { 'pt-BR': 'Ninguém', es: 'Nadie', en: 'No one' };
      const launch = (eventId: string, autoKind = 'cosmos:next_goal:goal:a:p:12', closesInMs = 600_000) =>
        postCosmosPolls(db, {
          eventId,
          kind: 'goal',
          sourceKey: autoKind.replace(/^cosmos:next_goal:/, ''),
          autoKind,
          question,
          home,
          away,
          extra: { position: 'last', label: nobody },
          closesAt: new Date(Date.now() + closesInMs),
        });
      const polls = (t: string, ev: string) =>
        listPolls(db, {
          tenantId: t,
          where: { roomEventId: ev },
          viewerProfileId: null,
          limit: 10,
          now: new Date(),
        });

      it('lança onde a Cosmos é anfitriã, no idioma do cliente, uma vez por lance', async () => {
        const ev = randomUUID();
        const first = await launch(ev);
        expect(mine(first, on)).toHaveLength(1);
        expect(mine(first, off)).toHaveLength(0);
        expect(mine(first, spanish)).toHaveLength(1);
        expect([...mine(await launch(ev), on), ...mine(await launch(ev), spanish)]).toEqual([]);
        const [es] = await polls(spanish, ev);
        expect(es).toMatchObject({
          question: question.es,
          autoKind: 'cosmos:next_goal:goal:a:p:12',
          open: true,
        });
        expect(es!.options.map((o) => o.label)).toEqual(['Time A', 'Time B', 'Nadie']);
        expect(es!.options[0]!.participantId).toBe(home.id);
        const [pt] = await polls(on, ev);
        expect(pt!.question).toBe(question['pt-BR']);
        const [row] = await pg`select created_by from community.poll where id = ${pt!.id}`;
        expect(row!.created_by).toBe('cosmos');
      });

      it('uma da Cosmos aberta por sala: a próxima espera a anterior fechar', async () => {
        const ev = randomUUID();
        expect(mine(await launch(ev, 'cosmos:winner'), on)).toHaveLength(1);
        expect(mine(await launch(ev, 'cosmos:next_goal:goal:x'), on)).toHaveLength(0);
        await pg`update community.poll set closes_at = now() - interval '1 second' where event_id = ${ev}`;
        expect(mine(await launch(ev, 'cosmos:next_goal:goal:x'), on)).toHaveLength(1);
      });

      it('dois lances ao mesmo tempo (cópias diferentes da API) abrem uma só enquete dela por sala', async () => {
        const ev = randomUUID();
        const [a, b] = await Promise.all([
          launch(ev, 'cosmos:winner'),
          launch(ev, 'cosmos:next_goal:goal:y'),
        ]);
        expect(mine([...a, ...b], on)).toHaveLength(1);
        expect(mine([...a, ...b], spanish)).toHaveLength(1);
        expect(await polls(on, ev)).toHaveLength(1);
      });

      it('gol anulado: a enquete do próximo gol não sai, e a já aberta fecha e libera a sala', async () => {
        const ev = randomUUID();
        const key = 'cosmos:next_goal:goal:a:p:12';
        await pg`insert into chat.game_message (event_id, source_key, kind, data)
          values (${ev}, 'goal:a:p:12', 'goal', ${pg.json({ minute: 12 })})`;
        expect(mine(await launch(ev, key), on)).toHaveLength(1);
        await pg`update chat.game_message set data = ${pg.json({ minute: 12, cancelled: true })} where event_id = ${ev}`;
        const closed = await db.transaction((tx) =>
          closeCosmosPolls(tx as unknown as Database, {
            eventId: ev,
            sourceKey: 'goal:a:p:12',
            autoKind: key,
          }),
        );
        expect(closed).toBe(2);
        expect((await polls(on, ev))[0]!.open).toBe(false);
        // outro gol anulado antes de a cópia lenta lançar a enquete dele: nada
        await pg`insert into chat.game_message (event_id, source_key, kind, data)
          values (${ev}, 'goal:b:q:30', 'goal', ${pg.json({ minute: 30, cancelled: true })})`;
        expect(await launch(ev, 'cosmos:next_goal:goal:b:q:30')).toEqual([]);
        // a sala ficou livre: o próximo lance que vale ganha a enquete
        expect(mine(await launch(ev, 'cosmos:after_break:status:break:1'), on)).toHaveLength(1);
      });

      it('o empate vai no meio', async () => {
        const ev = randomUUID();
        await postCosmosPolls(db, {
          eventId: ev,
          kind: 'kickoff',
          sourceKey: 'status:live',
          autoKind: 'cosmos:winner',
          question,
          home,
          away,
          extra: { position: 'middle', label: { 'pt-BR': 'Empate', es: 'Empate', en: 'Draw' } },
          closesAt: new Date(Date.now() + 60_000),
        });
        expect((await polls(on, ev))[0]!.options.map((o) => o.label)).toEqual(['Time A', 'Empate', 'Time B']);
      });

      it('respeita as enquetes automáticas desligadas e o humano que acabou de agir', async () => {
        const ev = randomUUID();
        await pg`update chat.tenant_config set auto_polls = false where tenant_id = ${on}`;
        await pg`insert into community.poll (tenant_id, scope, event_id, kind, question, created_by)
          values (${spanish}, 'room', ${ev}, 'free', 'Quem vence?', 'tenant:u2')`;
        try {
          const rows = await launch(ev);
          expect(mine(rows, on)).toHaveLength(0);
          expect(mine(rows, spanish)).toHaveLength(0);
        } finally {
          await pg`update chat.tenant_config set auto_polls = null where tenant_id = ${on}`;
        }
      });
    });
  });
});
