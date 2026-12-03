import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, createDb, runMigrations, type Database } from '@galaxie/db';
import { formatRoomContext, loadRoomFacts } from '../src/chat/cosmos-context.js';

/* Contexto da sala para a Cosmos (#981, parte 2): a consulta lê jogo, competição, clássico, placar e perfis. */

const adminUrl = process.env.DATABASE_URL;
if (!adminUrl) throw new Error('DATABASE_URL é obrigatória para os testes de integração (pnpm infra:up).');
const dbName = `galaxie_test_${randomBytes(4).toString('hex')}`;
const testUrl = (() => {
  const u = new URL(adminUrl);
  u.pathname = `/${dbName}`;
  return u.toString();
})();

let pg: postgres.Sql;
let t: postgres.Sql;
let db: Database;
let tenantId: string;
let roomId: string;

beforeAll(async () => {
  pg = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await pg.unsafe(`CREATE DATABASE ${dbName}`);
  await runMigrations(testUrl);
  db = createDb(testUrl, { max: 2 });
  t = postgres(testUrl, { max: 1, onnotice: () => {} });
  await t`insert into core.sport (slug, name) values ('football', '{"pt-BR":"Futebol"}') on conflict do nothing`;
  const [comp] = await t`insert into core.competition (sport, slug, name, type)
    values ('football', 'liga-aurora', 'Liga Aurora', 'league') returning id`;
  const [home] = await t`insert into core.participant (sport, kind, name)
    values ('football', 'club', 'Clube Aurora') returning id`;
  const [away] = await t`insert into core.participant (sport, kind, name)
    values ('football', 'club', 'Atlético Serra') returning id`;
  const [derby] = await t`insert into semantic.derby (slug, name, scope, intensity, source_file)
    values ('classico-da-serra', 'Clássico da Serra', 'city', 5, 'teste.yaml') returning id`;
  await t`insert into semantic.team_profile (slug, participant_id, country_code, names, nicknames, fans, mascot, source_file)
    values ('aurora', ${home!.id}, 'BR', '{"short":"Aurora"}', '["Verdão","Porco"]',
            '{"demonym":"aurorense","group_nicknames":["Porcada"]}', 'Porco', 'teste.yaml')`;
  const [ev] =
    await t`insert into core.event (sport, competition_id, starts_at, ends_at_expected, status, clock, score, derby_id)
    values ('football', ${comp!.id}, now(), now() + interval '2 hours', 'live',
            '{"minute":67,"extra":null,"period":"2H"}', '{"home":1,"away":0}', ${derby!.id}) returning id`;
  await t`insert into core.event_participant (event_id, participant_id, side)
    values (${ev!.id}, ${home!.id}, 'home'), (${ev!.id}, ${away!.id}, 'away')`;
  const [tn] = await t`insert into api.tenant (slug, name, plan, modules)
    values ('t-contexto', 'Cliente', 'pro', '{}') returning id`;
  tenantId = tn!.id;
  const [room] =
    await t`insert into chat.room (tenant_id, event_id) values (${tenantId}, ${ev!.id}) returning id`;
  roomId = room!.id;
}, 60_000);

afterAll(async () => {
  await t?.end();
  await closeDb(db);
  await pg.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await pg.end();
});

describe('loadRoomFacts', () => {
  it('lê o jogo da sala com o perfil semântico de cada lado', async () => {
    const facts = await loadRoomFacts(db, tenantId, roomId);
    expect(facts).toMatchObject({
      competition: 'Liga Aurora',
      derby: 'Clássico da Serra',
      status: 'live',
      minute: 67,
      score: { home: 1, away: 0 },
    });
    expect(facts!.teams).toHaveLength(2);
    expect(formatRoomContext(facts)).toContain(
      'Clube Aurora (apelidos: Verdão, Porco; mascote: Porco; torcida: aurorense, Porcada) × Atlético Serra',
    );
  });

  it('sala de outro cliente não existe', async () => {
    expect(await loadRoomFacts(db, '00000000-0000-7000-8000-000000000000', roomId)).toBeNull();
  });
});
