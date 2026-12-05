/**
 * Seed do tenant galaxie (#1935): a futura demo da Galaxie na produção. Cria (ou completa) as Comunidades dos clubes
 * e campeonatos de `data.ts`, os torcedores fictícios e as interações: posts, comentários, curtidas, enquetes com
 * votos, trivia com respostas, bolão de chaveamento, chat das salas de jogo e denúncias na fila de moderação.
 *
 * Idempotente: todo id sai de `seedId(chave, data)`, com a data fixa em `base`, e toda escrita usa
 * `on conflict do nothing`. Rodar de novo com a mesma `base` não muda nada; com outra `base` (o conteúdo sai do ar
 * em 90 dias pela ficha do país) entra uma nova leva de conteúdo para os mesmos torcedores e Comunidades.
 *
 * Não toca no tenant (módulos, países, privacy_url): isso é da criação do tenant. Exige que o tenant exista e tenha
 * o módulo `communities`.
 */
import {
  chatMessage,
  chatRoom,
  communityBracketContest,
  communityBracketEntry,
  communityComment,
  communityCommunity,
  communityMembership,
  communityPoll,
  communityPollOption,
  communityPollVote,
  communityPost,
  communityPostPhoto,
  communityReaction,
  communityTriviaAnswer,
  communityTriviaQuestion,
  providerMap,
  fanAccount,
  fanProfile,
  moderationCase,
  moderationReport,
  tenant,
  type Database,
} from '@galaxie/db';
import { addScopeRule } from '@galaxie/db/community';
import { getCommunityAppSite, saveCommunityAppSite } from '@galaxie/db/community-app';
import { createPublishableKey } from '@galaxie/db/widgets';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { clocksFor } from '../engage/moderation-routes.js';
import { moduleLimitCatalog } from '../engage/module-limits.js';
import {
  BRACKET,
  CHAT,
  CHAT_PREMATCH,
  CLUBS,
  COMMENTS,
  COMPETITIONS,
  COUNTRIES,
  FACE_GRIDS,
  LANG,
  LOCALE,
  MINORS,
  MISSING_SCENES,
  NICK_CITY,
  NICK_PREFIX,
  POLLS,
  POSTS,
  REPORTED,
  SCENE_GRIDS,
  STAFF_POSTS,
  TIME_ZONE,
  TRIVIA,
  type SeedCountry,
  type SeedLang,
} from './data.js';
import { pick, rng, sample, seedId } from './ids.js';

export interface SeedOptions {
  slug: string;
  /** Data de referência do conteúdo (o conteúdo fica nos 21 dias antes dela). */
  base: Date;
  /** Origem pública das imagens: o console da demo, que serve `/demo-seed/`. */
  assetsOrigin: string;
  /** Domínio base do App da Comunidade (o `COMMUNITY_APP_DOMAIN`); null = não cria o site. */
  appDomain: string | null;
  log?: (msg: string) => void;
}

const ACTOR = 'cli:seed-galaxie';
const STAFF = 'galaxie:seed-1935';
const DAY = 86_400_000;
/** Data de criação dos torcedores fictícios, fixa para todas as renovações do seed. */
const FAN_EPOCH = new Date('2026-10-06T12:00:00Z');

interface Fan {
  key: string;
  accountId: string;
  profileId: string;
  country: SeedCountry;
  lang: SeedLang;
  adult: boolean;
  clubKey: string | null;
  teamId: string | null;
  nickname: string;
}

interface Anchor {
  key: string;
  communityId: string;
  country: SeedCountry | null;
  name: string;
  teamId: string | null;
}

const fill = (s: string, club: string, rival: string) =>
  s.replaceAll('{club}', club).replaceAll('{rival}', rival);

export async function seedGalaxie(db: Database, opts: SeedOptions) {
  const log = opts.log ?? (() => {});
  const base = opts.base;
  const at = (daysAgo: number, r: () => number) =>
    new Date(base.getTime() - daysAgo * DAY + Math.floor(r() * 12 * 3600_000));
  const img = (name: string) => `${opts.assetsOrigin}/demo-seed/${name}.webp`;

  const [t] = await db.select().from(tenant).where(eq(tenant.slug, opts.slug));
  if (!t) throw new Error(`tenant ${opts.slug} não existe: crie com tenant:create antes`);
  if (!t.modules.includes('communities')) throw new Error(`tenant ${opts.slug} sem o módulo communities`);
  const tenantId = t.id;

  // ------------------------------------------------ ids do core pela api-sports
  const providerIds = async (entityType: 'participant' | 'competition', ids: string[]) => {
    const rows = await db
      .select({ providerId: providerMap.providerId, entityId: providerMap.entityId })
      .from(providerMap)
      .where(
        and(
          eq(providerMap.provider, 'api-sports'),
          eq(providerMap.sport, 'football'),
          eq(providerMap.entityType, entityType),
          inArray(providerMap.providerId, ids),
        ),
      );
    return new Map(rows.map((r) => [r.providerId, r.entityId]));
  };
  const teamIds = await providerIds(
    'participant',
    CLUBS.map((c) => c.apiId),
  );
  const compIds = await providerIds(
    'competition',
    COMPETITIONS.map((c) => c.apiId),
  );

  // ------------------------------------------------ Comunidades (pelo escopo, como o console faz)
  const limitDef = moduleLimitCatalog()['communities.max_communities'];
  const anchors: Anchor[] = [];
  const ruleOf = async (kind: 'participant' | 'competition', target: string) => {
    await addScopeRule(db, { tenantId, kind, target, actor: ACTOR, limitDef });
    const [c] = await db
      .select({ id: communityCommunity.id })
      .from(communityCommunity)
      .where(
        and(
          eq(communityCommunity.tenantId, tenantId),
          eq(communityCommunity.anchorType, kind),
          eq(communityCommunity.anchorId, target),
        ),
      );
    return c?.id ?? null;
  };
  for (const club of CLUBS) {
    const teamId = teamIds.get(club.apiId);
    if (!teamId) {
      log(`! time ${club.name} (api-sports ${club.apiId}) não está no banco: pulado`);
      continue;
    }
    const id = await ruleOf('participant', teamId);
    if (id)
      anchors.push({
        key: club.key,
        communityId: id,
        country: club.country as SeedCountry,
        name: club.name,
        teamId,
      });
  }
  for (const comp of COMPETITIONS) {
    const compId = compIds.get(comp.apiId);
    if (!compId) {
      log(`! campeonato ${comp.name} (api-sports ${comp.apiId}) não está no banco: pulado`);
      continue;
    }
    const id = await ruleOf('competition', compId);
    if (id)
      anchors.push({
        key: comp.key,
        communityId: id,
        country: (comp.country as SeedCountry | null) ?? null,
        name: comp.name,
        teamId: null,
      });
  }
  // chat e foto de membro ligados nas Comunidades da demo
  await db
    .update(communityCommunity)
    .set({ chatEnabled: true, memberPhotos: true })
    .where(
      and(
        eq(communityCommunity.tenantId, tenantId),
        inArray(
          communityCommunity.id,
          anchors.map((a) => a.communityId),
        ),
      ),
    );
  log(`Comunidades: ${anchors.length}`);

  // ------------------------------------------------ App da Comunidade em <slug>.<domínio base> (subdomínio da Galaxie)
  if (opts.appDomain && !(await getCommunityAppSite(db, tenantId))) {
    const origin = `https://${opts.slug}.${opts.appDomain}`;
    const pk = await createPublishableKey(db, {
      tenantId,
      name: `App da Comunidade (${opts.slug})`,
      allowedOrigins: [origin],
      env: 'live',
      actor: ACTOR,
    });
    await saveCommunityAppSite(db, tenantId, {
      slug: opts.slug,
      brandName: 'Galaxie Sports',
      logoUrl: null,
      primaryColor: '#0B5FFF',
      accentColor: null,
      loginUrl: `${opts.assetsOrigin}/community-handoff`,
      publishableKey: pk.key,
      shopWidgetId: null,
      defaultLocale: 'pt-BR',
      enabled: true,
    });
    log(`App da Comunidade: ${origin}`);
  }

  // ------------------------------------------------ torcedores
  const fans: Fan[] = [];
  // Identidade fixa: os ids dos torcedores não dependem da --base. Com uma --base nova (renovação), a conta e o perfil
  // continuam os mesmos, e o perfil novo não aponta para uma conta que o `account_external_uq` deixou de criar.
  const created = FAN_EPOCH;
  for (const country of COUNTRIES) {
    const lang = LANG[country];
    const clubs = CLUBS.filter((c) => c.country === country && teamIds.has(c.apiId));
    const faces = FACE_GRIDS[country].flatMap((g) => Array.from({ length: 9 }, (_, i) => `${g}-${i + 1}`));
    const people = [
      ...faces.map((face) => ({ face, adult: true })),
      ...Array.from({ length: MINORS[country] }, () => ({ face: null as string | null, adult: false })),
    ];
    for (const [i, p] of people.entries()) {
      const key = `fan:${country}:${i}`;
      const r = rng(key);
      const club = clubs.length ? clubs[i % clubs.length]! : null;
      const nickname = `${pick(r, NICK_PREFIX[lang])}_${club?.tag ?? 'futbol'}_${pick(r, NICK_CITY[country])}${
        10 + Math.floor(r() * 89)
      }`;
      const fan: Fan = {
        key,
        accountId: seedId(`${key}:account`, created),
        profileId: seedId(`${key}:profile`, created),
        country,
        lang,
        adult: p.adult,
        clubKey: club?.key ?? null,
        teamId: club ? (teamIds.get(club.apiId) ?? null) : null,
        nickname,
      };
      fans.push(fan);
      await db
        .insert(fanAccount)
        .values({
          tenantId,
          id: fan.accountId,
          externalAccountId: `galaxie-demo-${country.toLowerCase()}-${i}`,
          holderAdult: p.adult ? 'yes' : 'no',
          createdAt: created,
        })
        .onConflictDoNothing();
      // menor: metade com a autorização do responsável concedida, a outra metade com o pedido pendente (fluxo de idade)
      const granted = !p.adult && i % 2 === 0;
      await db
        .insert(fanProfile)
        .values({
          tenantId,
          id: fan.profileId,
          accountId: fan.accountId,
          externalProfileId: `galaxie-demo-${country.toLowerCase()}-${i}-p`,
          nickname,
          avatarUrl: p.face ? img(p.face) : null,
          avatarStatus: p.face ? 'visible' : null,
          avatarRef: p.face ? seedId(`${key}:avatar`, created) : null,
          avatarCheckedAt: p.face ? created : null,
          ageBand: p.adult ? '18plus' : '13_17',
          ageBandDetail: p.adult ? '18plus' : i % 3 === 0 ? '14_15' : '16_17',
          guardianStatus: p.adult ? 'none' : granted ? 'granted' : 'pending',
          guardianFeatures: granted ? ['read', 'predict'] : null,
          guardianDailyMinutes: granted ? 120 : null,
          country,
          locale: LOCALE[country],
          timeZone: TIME_ZONE[country],
          favoriteTeamId: fan.teamId,
          favoriteTeamSince: fan.teamId ? created : null,
          createdAt: created,
        })
        .onConflictDoNothing();
    }
  }
  log(`Torcedores: ${fans.length} (${fans.filter((f) => !f.adult).length} de 13 a 17)`);

  // ------------------------------------------------ membros
  const membersOf = new Map<string, Fan[]>();
  const join = async (a: Anchor, f: Fan) => {
    const list = membersOf.get(a.communityId) ?? [];
    if (list.includes(f)) return;
    list.push(f);
    membersOf.set(a.communityId, list);
    await db
      .insert(communityMembership)
      .values({ tenantId, communityId: a.communityId, profileId: f.profileId, joinedAt: created })
      .onConflictDoNothing();
  };
  for (const f of fans) {
    const r = rng(`${f.key}:join`);
    for (const a of anchors) {
      const own = a.key === f.clubKey;
      const league = a.teamId === null && a.country === f.country;
      const conmebol = a.teamId === null && a.country === null && r() < 0.5;
      if (own || league || conmebol) await join(a, f);
    }
  }

  // ------------------------------------------------ Feed, enquetes e trivia por Comunidade
  const clocksCache = new Map<string, Date>();
  const purgeAt = async (country: string, when: Date) => {
    const k = `${country}:${when.toISOString().slice(0, 10)}`;
    if (!clocksCache.has(k))
      clocksCache.set(k, (await clocksFor(db, tenantId, country, when)).contentPurgeAt);
    return clocksCache.get(k)!;
  };
  const scenes = (country: SeedCountry | null) =>
    [...(country ? SCENE_GRIDS[country] : []), ...SCENE_GRIDS.ALL]
      .flatMap((g) => [1, 2, 3, 4].map((i) => `${g}-${i}`))
      .filter((s) => !MISSING_SCENES.has(s));

  let posts = 0;
  let comments = 0;
  const reportTargets: {
    kind: 'comment' | 'post' | 'message';
    id: string;
    author: Fan;
    community: string | null;
    room: string | null;
    body: string;
    reason: string;
    when: Date;
  }[] = [];

  for (const a of anchors) {
    const members = membersOf.get(a.communityId) ?? [];
    const adults = members.filter((m) => m.adult);
    if (!adults.length) continue;
    const country = a.country ?? 'BR';
    const lang = LANG[country];
    const rivals = CLUBS.filter((c) => c.country === country && c.key !== a.key).map((c) => c.name);
    const r = rng(`feed:${a.key}:${base.toISOString()}`);
    const k = (s: string) => `${a.key}:${base.toISOString().slice(0, 10)}:${s}`;
    const sceneList = scenes(a.country);

    // posts da equipe (com foto)
    for (const [i, text] of STAFF_POSTS[lang].entries()) {
      const when = at(20 - i * 7, r);
      const id = seedId(k(`staff:${i}`), when);
      await db
        .insert(communityPost)
        .values({
          tenantId,
          id,
          communityId: a.communityId,
          author: 'staff',
          staffBy: STAFF,
          body: fill(text, a.name, pick(r, rivals.length ? rivals : [a.name])),
          photoUrl: i === 2 ? img(pick(r, sceneList)) : null,
          pinnedAt: i === 0 ? when : null,
          pinnedBy: i === 0 ? STAFF : null,
          purgeAt: await purgeAt(country, when),
          createdAt: when,
          updatedAt: when,
        })
        .onConflictDoNothing();
      posts++;
    }

    // posts de membros, comentários e curtidas
    const texts = sample(r, POSTS[lang], 8);
    for (const [i, text] of texts.entries()) {
      const author = pick(r, adults);
      const when = at(18 - i * 2, r);
      const id = seedId(k(`post:${i}`), when);
      const withPhoto = r() < 0.35;
      await db
        .insert(communityPost)
        .values({
          tenantId,
          id,
          communityId: a.communityId,
          author: 'member',
          profileId: author.profileId,
          body: fill(text, a.name, pick(r, rivals.length ? rivals : [a.name])),
          purgeAt: await purgeAt(author.country, when),
          createdAt: when,
          updatedAt: when,
        })
        .onConflictDoNothing();
      posts++;
      if (withPhoto)
        await db
          .insert(communityPostPhoto)
          .values({
            tenantId,
            postId: id,
            url: img(pick(r, sceneList)),
            status: 'visible',
            ref: seedId(k(`photo:${i}`), when),
            checkedAt: when,
            createdAt: when,
            updatedAt: when,
          })
          .onConflictDoNothing();
      for (const [j, c] of sample(r, COMMENTS[lang], 1 + Math.floor(r() * 4)).entries()) {
        const who = pick(r, adults);
        const cw = new Date(when.getTime() + (j + 1) * 37 * 60_000);
        await db
          .insert(communityComment)
          .values({
            tenantId,
            id: seedId(k(`comment:${i}:${j}`), cw),
            postId: id,
            profileId: who.profileId,
            body: c,
            purgeAt: await purgeAt(who.country, cw),
            createdAt: cw,
          })
          .onConflictDoNothing();
        comments++;
      }
      // curtidas: adultos e menores (curtir não é escrever)
      for (const fan of sample(r, members, Math.floor(r() * Math.min(members.length, 25))))
        await db
          .insert(communityReaction)
          .values({ tenantId, postId: id, profileId: fan.profileId, createdAt: when })
          .onConflictDoNothing();
    }

    // um conteúdo denunciado por Comunidade de clube (alternando o tipo)
    if (a.teamId) {
      const rep = REPORTED[lang][anchors.indexOf(a) % REPORTED[lang].length]!;
      const author = pick(r, adults);
      const when = at(3, r);
      if (rep.kind === 'post' || rep.kind === 'comment') {
        if (rep.kind === 'post') {
          const postId = seedId(k('reported:post'), when);
          await db
            .insert(communityPost)
            .values({
              tenantId,
              id: postId,
              communityId: a.communityId,
              author: 'member',
              profileId: author.profileId,
              body: rep.body,
              purgeAt: await purgeAt(author.country, when),
              createdAt: when,
              updatedAt: when,
            })
            .onConflictDoNothing();
          reportTargets.push({
            kind: 'post',
            id: postId,
            author,
            community: a.communityId,
            room: null,
            body: rep.body,
            reason: rep.reason,
            when,
          });
        } else {
          const [last] = await db
            .select({ id: communityPost.id })
            .from(communityPost)
            .where(and(eq(communityPost.tenantId, tenantId), eq(communityPost.communityId, a.communityId)))
            .orderBy(sql`${communityPost.id} desc`)
            .limit(1);
          if (last) {
            const id = seedId(k('reported:comment'), when);
            await db
              .insert(communityComment)
              .values({
                tenantId,
                id,
                postId: last.id,
                profileId: author.profileId,
                body: rep.body,
                purgeAt: await purgeAt(author.country, when),
                createdAt: when,
              })
              .onConflictDoNothing();
            reportTargets.push({
              kind: 'comment',
              id,
              author,
              community: a.communityId,
              room: null,
              body: rep.body,
              reason: rep.reason,
              when,
            });
          }
        }
      }
    }

    // enquetes com votos (menores também votam)
    for (const [i, p] of POLLS[lang].entries()) {
      const when = at(14 - i * 6, r);
      const pollId = seedId(k(`poll:${i}`), when);
      const [poll] = await db
        .insert(communityPoll)
        .values({
          tenantId,
          id: pollId,
          scope: 'community',
          communityId: a.communityId,
          kind: 'free',
          question: fill(p.question, a.name, a.name),
          createdBy: STAFF,
          createdAt: when,
          closesAt: i === 0 ? new Date(when.getTime() + 5 * DAY) : null,
          closedAt: i === 0 ? new Date(when.getTime() + 5 * DAY) : null,
          closedBy: i === 0 ? 'system' : null,
        })
        .onConflictDoNothing()
        .returning({ id: communityPoll.id });
      const optionIds = p.options.map((_, j) => seedId(k(`poll:${i}:opt:${j}`), when));
      if (poll)
        await db
          .insert(communityPollOption)
          .values(p.options.map((label, j) => ({ tenantId, pollId, id: optionIds[j]!, position: j, label })));
      const weights = p.options.map(() => 0.5 + r());
      const total = weights.reduce((s, w) => s + w, 0);
      for (const fan of sample(r, members, Math.floor(members.length * 0.7))) {
        let x = r() * total;
        let j = 0;
        while (j < weights.length - 1 && (x -= weights[j]!) > 0) j++;
        await db
          .insert(communityPollVote)
          .values({
            tenantId,
            pollId,
            profileId: fan.profileId,
            optionId: optionIds[j]!,
            createdAt: new Date(when.getTime() + Math.floor(r() * 2 * DAY)),
          })
          .onConflictDoNothing();
      }
    }

    // trivia com respostas (menores também jogam)
    for (const [i, q] of sample(r, TRIVIA[lang], 2).entries()) {
      const when = at(10 - i * 4, r);
      const qid = seedId(k(`trivia:${i}`), when);
      await db
        .insert(communityTriviaQuestion)
        .values({
          tenantId,
          id: qid,
          scope: 'community',
          communityId: a.communityId,
          question: q.question,
          options: q.options,
          correctIndex: q.correct,
          explanation: q.explanation,
          source: 'staff',
          status: 'published',
          createdBy: STAFF,
          publishedBy: STAFF,
          publishedAt: when,
          createdAt: when,
        })
        .onConflictDoNothing();
      for (const fan of sample(r, members, Math.floor(members.length * 0.6))) {
        const option = r() < 0.7 ? q.correct : Math.floor(r() * q.options.length);
        await db
          .insert(communityTriviaAnswer)
          .values({
            tenantId,
            questionId: qid,
            profileId: fan.profileId,
            optionIndex: option,
            correct: option === q.correct,
            createdAt: new Date(when.getTime() + Math.floor(r() * DAY)),
          })
          .onConflictDoNothing();
      }
    }
  }
  log(`Feed: ${posts} posts e ${comments} comentários`);

  // ------------------------------------------------ chat das salas: o último jogo de cada clube e o próximo
  let messages = 0;
  const rooms = new Map<string, string>();
  for (const a of anchors.filter((x) => x.teamId)) {
    const members = (membersOf.get(a.communityId) ?? []).filter((m) => m.adult);
    if (!members.length) continue;
    const lang = LANG[a.country ?? 'BR'];
    const games = await db.execute<{ id: string; starts_at: Date; status: string }>(sql`
      (select e.id, e.starts_at, e.status from core.event e join core.event_participant ep on ep.event_id = e.id
        where ep.participant_id = ${a.teamId} and e.status = 'finished' and e.starts_at < ${base.toISOString()}::timestamptz
        order by e.starts_at desc limit 1)
      union all
      (select e.id, e.starts_at, e.status from core.event e join core.event_participant ep on ep.event_id = e.id
        where ep.participant_id = ${a.teamId} and e.status = 'scheduled' and e.starts_at >= ${base.toISOString()}::timestamptz
        order by e.starts_at limit 1)`);
    for (const g of games) {
      const start = new Date(g.starts_at);
      const finished = g.status === 'finished';
      let roomId = rooms.get(g.id);
      if (!roomId) {
        roomId = seedId(`room:${g.id}`, start);
        await db
          .insert(chatRoom)
          .values({ tenantId, id: roomId, eventId: g.id, createdAt: start, updatedAt: start })
          .onConflictDoNothing();
        const [row] = await db
          .select({ id: chatRoom.id })
          .from(chatRoom)
          .where(and(eq(chatRoom.tenantId, tenantId), eq(chatRoom.eventId, g.id)));
        roomId = row!.id;
        rooms.set(g.id, roomId);
      }
      const r = rng(`chat:${a.key}:${g.id}`);
      const lines = finished ? CHAT[lang] : CHAT_PREMATCH[lang];
      const count = finished ? 14 : 4;
      for (let i = 0; i < count; i++) {
        const who = pick(r, members);
        const when = finished
          ? new Date(start.getTime() + (i * 7 + Math.floor(r() * 5)) * 60_000)
          : new Date(base.getTime() - (count - i) * 3600_000);
        await db
          .insert(chatMessage)
          .values({
            tenantId,
            roomId,
            id: seedId(`chat:${a.key}:${g.id}:${i}`, when),
            profileId: who.profileId,
            body: fill(pick(r, lines), a.name, a.name),
            purgeAt: await purgeAt(who.country, when),
            createdAt: when,
          })
          .onConflictDoNothing();
        messages++;
      }
      // a mensagem de assédio denunciada fica na sala do último jogo
      const rep = REPORTED[lang].find((x) => x.kind === 'message')!;
      if (finished && anchors.indexOf(a) % 3 === 1) {
        const author = pick(r, members);
        const when = new Date(start.getTime() + 61 * 60_000);
        const id = seedId(`chat:${a.key}:${g.id}:reported`, when);
        await db
          .insert(chatMessage)
          .values({
            tenantId,
            roomId,
            id,
            profileId: author.profileId,
            body: rep.body,
            purgeAt: await purgeAt(author.country, when),
            createdAt: when,
          })
          .onConflictDoNothing();
        reportTargets.push({
          kind: 'message',
          id,
          author,
          community: null,
          room: roomId,
          body: rep.body,
          reason: rep.reason,
          when,
        });
      }
    }
  }
  log(`Chat: ${rooms.size} salas e ${messages} mensagens`);

  // ------------------------------------------------ denúncias: casos abertos na fila, um já oculto pelo limite
  let cases = 0;
  for (const [i, target] of reportTargets.entries()) {
    const r = rng(`report:${target.id}`);
    const caseId = seedId(`case:${target.id}`, target.when);
    const reporters = sample(
      r,
      fans.filter(
        (f) => f.adult && f.profileId !== target.author.profileId && f.country === target.author.country,
      ),
      i % 4 === 0 ? 3 : 1,
    );
    const hidden = reporters.length >= 3;
    const clocks = await clocksFor(db, tenantId, target.author.country, target.when);
    await db
      .insert(moderationCase)
      .values({
        id: caseId,
        tenantId,
        source: 'report',
        targetType: target.kind,
        targetId: target.id,
        targetProfileId: target.author.profileId,
        module: target.kind === 'message' ? 'chat' : 'communities',
        room: target.room,
        community: target.community,
        reasons: [target.reason],
        severity: target.reason === 'harassment' ? 3 : 2,
        reportCount: reporters.length,
        hiddenAt: hidden ? target.when : null,
        content: target.body,
        contentPurgeAt: clocks.contentPurgeAt,
        createdAt: target.when,
        updatedAt: target.when,
      })
      .onConflictDoNothing();
    for (const [j, rep] of reporters.entries())
      await db
        .insert(moderationReport)
        .values({
          id: seedId(`report:${target.id}:${j}`, target.when),
          tenantId,
          caseId,
          reporterProfileId: rep.profileId,
          targetType: target.kind,
          targetId: target.id,
          reason: target.reason,
          note: null,
          createdAt: target.when,
        })
        .onConflictDoNothing();
    if (hidden) {
      const table =
        target.kind === 'post' ? communityPost : target.kind === 'comment' ? communityComment : chatMessage;
      await db
        .update(table)
        .set({ visibility: 'hidden' })
        .where(and(eq(table.tenantId, tenantId), eq(table.id, target.id)));
    }
    cases++;
  }
  log(`Moderação: ${cases} casos abertos`);

  // ------------------------------------------------ bolão de chaveamento (Libertadores da temporada encerrada)
  await seedBracket(db, {
    tenantId,
    fans,
    compId: compIds.get(COMPETITIONS.find((c) => c.key === BRACKET.competitionKey)!.apiId) ?? null,
    log,
    created,
  });
}

/**
 * Bolão da Libertadores: monta os confrontos das oitavas na ordem do chaveamento a partir dos jogos reais (os
 * vencedores de cada par de oitavas se cruzam nas quartas, e assim até a final) e grava os palpites dos adultos.
 * A varredura do bolão pontua as fases pelos resultados reais.
 */
async function seedBracket(
  db: Database,
  input: { tenantId: string; fans: Fan[]; compId: string | null; log: (s: string) => void; created: Date },
) {
  if (!input.compId) return input.log('! bolão: Libertadores fora do banco');
  const rows = await db.execute<{
    season_id: string;
    stage: string;
    starts_at: Date;
    home: string;
    away: string;
  }>(sql`
    select e.season_id, st.name->>'en' as stage, e.starts_at,
      (select participant_id from core.event_participant where event_id = e.id and side = 'home') as home,
      (select participant_id from core.event_participant where event_id = e.id and side = 'away') as away
    from core.event e join core.season s on s.id = e.season_id join core.stage st on st.id = e.stage_id
    where e.competition_id = ${input.compId} and s.year = ${BRACKET.year}
      and st.name->>'en' in ('Round of 16', 'Quarter-finals', 'Semi-finals', 'Final')`);
  const order = ['Round of 16', 'Quarter-finals', 'Semi-finals', 'Final'];
  const ties = order.map((name) => {
    const m = new Map<string, [string, string]>();
    for (const r of rows.filter((x) => x.stage === name && x.home && x.away)) {
      const pair = [r.home, r.away].sort() as [string, string];
      m.set(pair.join(':'), pair);
    }
    return [...m.values()];
  });
  if (ties[0]!.length !== 8 || ties[3]!.length !== 1)
    return input.log(`! bolão: chaveamento incompleto (${ties.map((t) => t.length).join('/')})`);
  // ordena do fim para o começo: cada confronto de uma fase é o par dos dois confrontos anteriores que contêm seus times
  const contains = (tie: [string, string], team: string) => tie.includes(team);
  let ordered: [string, string][] = ties[3]!;
  for (let round = 2; round >= 0; round--) {
    const next: [string, string][] = [];
    for (const tie of ordered)
      for (const team of tie) {
        const prev = ties[round]!.find((p) => contains(p, team));
        if (!prev) return input.log('! bolão: fase sem o confronto anterior');
        next.push(prev);
      }
    ordered = next;
  }
  const seasonId = rows[0]!.season_id;
  const firstGame = rows
    .filter((r) => r.stage === 'Round of 16')
    .reduce((m, r) => Math.min(m, new Date(r.starts_at).getTime()), Infinity);
  const contestId = seedId(`bracket:${seasonId}`, new Date(firstGame - 7 * DAY));
  await db
    .insert(communityBracketContest)
    .values({
      tenantId: input.tenantId,
      id: contestId,
      competitionId: input.compId,
      seasonId,
      sport: 'football',
      slots: ordered,
      rounds: 4,
      locksAt: new Date(firstGame),
      createdBy: STAFF,
      createdAt: new Date(firstGame - 7 * DAY),
    })
    .onConflictDoNothing();
  const [contest] = await db
    .select({ id: communityBracketContest.id })
    .from(communityBracketContest)
    .where(
      and(
        eq(communityBracketContest.tenantId, input.tenantId),
        eq(communityBracketContest.seasonId, seasonId),
      ),
    );
  let entries = 0;
  for (const f of input.fans.filter((x) => x.adult)) {
    const r = rng(`bracket:${f.key}`);
    if (r() > 0.6) continue;
    const picks: string[][] = [];
    let round: string[] = ordered.map((tie) => pick(r, tie));
    picks.push(round);
    while (round.length > 1) {
      const next: string[] = [];
      for (let i = 0; i < round.length; i += 2) next.push(pick(r, [round[i]!, round[i + 1]!]));
      picks.push(next);
      round = next;
    }
    await db
      .insert(communityBracketEntry)
      .values({
        tenantId: input.tenantId,
        contestId: contest!.id,
        profileId: f.profileId,
        picks,
        createdAt: new Date(firstGame - 2 * DAY),
        updatedAt: new Date(firstGame - 2 * DAY),
      })
      .onConflictDoNothing();
    entries++;
  }
  input.log(`Bolão: ${entries} palpites na Libertadores ${BRACKET.year}`);
}
