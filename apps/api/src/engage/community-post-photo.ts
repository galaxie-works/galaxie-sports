/**
 * Foto do post de membro na moderação de imagem da Cosmos (#946, #1025), como a foto de perfil (`fan-avatar.ts`):
 *
 * - Foto nova fica `pending` e só o autor vê. A resposta do post não espera a moderação: ela roda depois.
 * - Liberada: `visible`. Fora da régua, sem saldo, função desligada ou imagem que não deu para ler: `held`, com caso na
 *   fila humana; volta ao ar quando a equipe arquiva o caso sem ação.
 * - Buscada pela URL que o widget mandou, com a proteção contra SSRF, e não guardada: o caso leva só a referência.
 * - `pending` sem decisão (processo caiu, a fila não aceitou o caso, lotado) tenta de novo na varredura periódica.
 */
import { createHash } from 'node:crypto';
import { moderateImage, type ImageModerationOutcome, type ImageScreener } from '@galaxie/cosmos';
import { localImageScreener } from '@galaxie/cosmos/image-screen-local';
import {
  closeCase,
  decidePostPhoto,
  pendingPostPhoto,
  stalePostPhotos,
  touchPostPhoto,
  type Database,
  type ModerationClocks,
} from '@galaxie/db';
import { guardedFetch, type GuardedFetch } from '@galaxie/net-guard';
import { AVATAR_LIMITS, fetchAvatar, scheduleAvatarCheck } from './fan-avatar.js';
import { readFan } from './fans.js';
import { clocksFor } from './moderation-routes.js';

export interface PostPhotoCheckInput {
  tenantId: string;
  ref: string;
  locale?: string;
  /** Faixa de idade do autor (sempre adulto na escrita; vai para a régua). */
  ageBand?: string | null;
  clocks: ModerationClocks;
}

export interface PostPhotoCheckDeps {
  fetch?: GuardedFetch;
  moderate?: (db: Database, input: Parameters<typeof moderateImage>[1]) => Promise<ImageModerationOutcome>;
  /** Triagem local antes da Cosmos; null desliga (testes). */
  screen?: ImageScreener | null;
  now?: () => Date;
}

/**
 * Modera a foto e grava a decisão, se ela ainda estiver pendente (o post pode ter sido apagado no meio). Devolve o
 * estado gravado; null = nada gravado (fica pendente para a próxima varredura, ou o post sumiu).
 */
export async function checkPostPhoto(
  db: Database,
  input: PostPhotoCheckInput,
  deps: PostPhotoCheckDeps = {},
): Promise<'visible' | 'held' | null> {
  const now = deps.now ?? (() => new Date());
  const photo = await pendingPostPhoto(db, input.tenantId, input.ref);
  if (!photo) return null;
  await touchPostPhoto(db, input.tenantId, input.ref, now());
  const image = await fetchAvatar(deps.fetch ?? guardedFetch(), photo.url);
  const hash = createHash('sha256').update(image).digest('hex');
  if (!(await pendingPostPhoto(db, input.tenantId, input.ref))) return null;
  const screen = deps.screen === undefined ? localImageScreener : deps.screen;
  const moderate =
    deps.moderate ??
    ((d: Database, i: Parameters<typeof moderateImage>[1]) => moderateImage(d, i, { screen }));
  const outcome = await moderate(db, {
    tenantId: input.tenantId,
    kind: 'community_image',
    image,
    ref: input.ref,
    targetType: 'post',
    targetProfileId: photo.profileId,
    module: 'communities',
    community: photo.communityId,
    ...(input.locale ? { locale: input.locale } : {}),
    authorAgeBand: input.ageBand ?? null,
    clocks: input.clocks,
  });
  // segurada sem caso na fila: fica pendente e tenta de novo, senão ninguém a liberaria
  if (!outcome.visible && !outcome.caseId) return null;
  const status = outcome.visible ? 'visible' : 'held';
  if (await decidePostPhoto(db, { tenantId: input.tenantId, ref: input.ref, status, hash, now: now() }))
    return status;
  // o post foi apagado durante a moderação: o caso não tem mais o que decidir
  if (outcome.caseId)
    await closeCase(db, {
      tenantId: input.tenantId,
      caseId: outcome.caseId,
      status: 'dismissed',
      actor: { id: 'system', kind: 'system' },
      reason: 'post_photo.gone',
      note: null,
      clocks: input.clocks,
    });
  return null;
}

/**
 * Tenta de novo as fotos pendentes há mais de `AVATAR_LIMITS.retryMs`, dentro do teto de conferências ao mesmo tempo.
 * `clocksOf` lê o relógio da ficha do país do autor (null = sem ficha: fica para depois).
 */
export async function retryPendingPostPhotos(
  db: Database,
  clocksOf: (tenantId: string, profileId: string) => Promise<ModerationClocks | null>,
  onError: (err: unknown) => void,
  deps: PostPhotoCheckDeps = {},
): Promise<number> {
  const now = (deps.now ?? (() => new Date()))();
  const stale = await stalePostPhotos(db, new Date(now.getTime() - AVATAR_LIMITS.retryMs));
  let started = 0;
  for (const p of stale) {
    if (!p.profileId) continue;
    const clocks = await clocksOf(p.tenantId, p.profileId).catch(() => null);
    if (!clocks) continue;
    if (
      !scheduleAvatarCheck(
        () => checkPostPhoto(db, { tenantId: p.tenantId, ref: p.ref, clocks }, deps),
        onError,
      )
    )
      break;
    started++;
  }
  return started;
}

/** Varredura das fotos pendentes a cada `everyMs`. Devolve quem para. */
export function startPostPhotoRetry(
  db: Database,
  log: { warn: (obj: unknown, msg: string) => void; error: (obj: unknown, msg: string) => void },
  everyMs = 10 * 60_000,
): () => void {
  let busy = false;
  const clocksOf = async (tenantId: string, profileId: string) => {
    const profile = await readFan(db, tenantId, profileId);
    return profile ? clocksFor(db, tenantId, profile.country, new Date()) : null;
  };
  const run = () => {
    if (busy) return;
    busy = true;
    retryPendingPostPhotos(db, clocksOf, (err) => log.error({ err }, 'moderação da foto do post falhou'))
      .catch((err: unknown) => log.warn({ err }, 'comunidades: varredura das fotos pendentes falhou'))
      .finally(() => {
        busy = false;
      });
  };
  const timer = setInterval(run, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
