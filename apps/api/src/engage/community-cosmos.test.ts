import { describe, expect, it, vi } from 'vitest';
import type { ModerationItem, ModerationOutcome } from '@galaxie/cosmos';
import type { Database } from '@galaxie/db';
import { CommunityCosmos, type CommunityCosmosContent } from './community-cosmos.js';

/* Adaptador da Cosmos para as Comunidades (#1665): só no cliente que ligou; marcado, denunciado e Leitura total. */

vi.mock('@galaxie/cosmos', async (orig) => {
  const real = await orig<typeof import('@galaxie/cosmos')>();
  return {
    ...real,
    readModerationCeiling: vi.fn(async () => ({})),
    loadModerationConfig: vi.fn(
      async (_db: unknown, tenantId: string, _c: unknown, scope: { id: string }) => ({
        effective: {
          features: {
            // a exceção da Comunidade `c-off` desliga a função dentro de um cliente que ligou
            communities: tenantId !== 'off' && scope.id !== 'c-off',
            live_chat: true,
            full_read: tenantId === 'full',
          },
        },
      }),
    ),
  };
});

const clocks = { contentPurgeAt: new Date(0), decisionPurgeAt: new Date(0) };
const content = (over: Partial<CommunityCosmosContent> = {}): CommunityCosmosContent => ({
  tenantId: 't1',
  communityId: 'c1',
  kind: 'post',
  contentId: 'p1',
  profileId: 'pr1',
  text: 'que jogo',
  locale: 'pt-BR',
  rules: { action: 'allow', reasons: [], categories: [], suspect: false, evasion: false },
  clocks: async () => clocks,
  source: 'filter',
  ...over,
});
const suspect = { action: 'allow' as const, reasons: [], categories: [], suspect: true, evasion: false };

function setup(rows: unknown[] = []) {
  const submitted: ModerationItem[] = [];
  const executed: unknown[] = [];
  const db = {
    execute: vi.fn(async (q: unknown) => {
      executed.push(q);
      return rows;
    }),
  } as unknown as Database;
  const cosmos = new CommunityCosmos(db, {
    batcher: { submit: (i) => void submitted.push(i), drain: async () => {} },
    clocksFor: async () => clocks,
  });
  return { cosmos, submitted, executed };
}

describe('CommunityCosmos', () => {
  it('cliente ou Comunidade sem a função ligada: nada vai ao motor', async () => {
    const { cosmos, submitted } = setup();
    expect(await cosmos.submit(content({ tenantId: 'off', rules: suspect }))).toBe(false);
    expect(await cosmos.submit(content({ communityId: 'c-off', rules: suspect }))).toBe(false);
    expect(submitted).toHaveLength(0);
  });

  it('vai o marcado pelas regras e o denunciado, com o escopo da Comunidade; o limpo sem Leitura total não vai', async () => {
    const { cosmos, submitted } = setup();
    expect(await cosmos.submit(content())).toBe(false);
    expect(await cosmos.submit(content({ rules: suspect }))).toBe(true);
    expect(await cosmos.submit(content({ kind: 'comment', contentId: 'k1', source: 'report' }))).toBe(true);
    expect(submitted.map((i) => [i.module, i.kind, i.targetType, i.community, i.room])).toEqual([
      ['communities', 'wall_post', 'post', 'c1', null],
      ['communities', 'wall_post', 'comment', 'c1', null],
    ]);
  });

  it('com a Leitura total, o que o classificador não acha limpo também vai', async () => {
    const { cosmos } = setup();
    expect(await cosmos.submit(content({ tenantId: 'full', text: 'que jogo bonito' }))).toBe(false);
    expect(
      await cosmos.submit(content({ tenantId: 'full', text: 'kkk kkk kkk kkk kkk kkk kkk kkk kkk' })),
    ).toBe(true);
  });

  it('cada texto vai uma vez só; post e comentário com o mesmo id são coisas diferentes', async () => {
    const { cosmos, submitted } = setup();
    expect(await cosmos.submit(content({ rules: suspect }))).toBe(true);
    expect(await cosmos.submit(content({ rules: suspect, source: 'report' }))).toBe(false);
    expect(await cosmos.submit(content({ kind: 'comment', rules: suspect }))).toBe(true);
    expect(submitted).toHaveLength(2);
  });

  it('o que a Cosmos escondeu sai do ar; o "só sugere", o liberado e outro módulo ficam', async () => {
    const { cosmos, executed } = setup();
    const id = '0190a3e4-0000-7000-8000-000000000001';
    const outcome = (
      step: 'auto' | 'notify' | 'flag',
      allow = false,
      module = 'communities',
    ): ModerationOutcome => ({
      item: { module, targetType: 'post', tenantId: 't1', targetId: id } as ModerationItem,
      by: 'cosmos',
      verdict: null,
      plan: { allow, queue: step !== 'auto', actions: [{ action: 'hide', step }], level: 2, threshold: 2 },
    });
    await cosmos.applyDecision(outcome('flag'));
    await cosmos.applyDecision(outcome('auto', true));
    await cosmos.applyDecision(outcome('auto', false, 'chat'));
    expect(executed).toHaveLength(0);
    await cosmos.applyDecision(outcome('auto'));
    await cosmos.applyDecision(outcome('notify'));
    expect(executed).toHaveLength(2);
  });

  it('denúncia: o texto e o autor vêm da Comunidade; post da equipe e o já escondido não vão', async () => {
    const id = '0190a3e4-0000-7000-8000-000000000002';
    const row = (over: Record<string, unknown> = {}) => ({
      community_id: 'c1',
      profile_id: 'pr9',
      body: 'texto do autor',
      visibility: 'public',
      locale: 'es',
      country: 'AR',
      ...over,
    });
    const a = setup([row()]);
    expect(await a.cosmos.submitReport({ tenantId: 't1', kind: 'post', contentId: id })).toBe(true);
    expect(a.submitted[0]).toMatchObject({
      targetProfileId: 'pr9',
      text: 'texto do autor',
      locale: 'es',
      source: 'report',
      community: 'c1',
    });
    expect(
      await setup([row({ profile_id: null })]).cosmos.submitReport({
        tenantId: 't1',
        kind: 'post',
        contentId: id,
      }),
    ).toBe(false);
    expect(
      await setup([row({ visibility: 'hidden' })]).cosmos.submitReport({
        tenantId: 't1',
        kind: 'comment',
        contentId: id,
      }),
    ).toBe(false);
    expect(
      await setup([row()]).cosmos.submitReport({ tenantId: 't1', kind: 'post', contentId: 'nope' }),
    ).toBe(false);
  });
});
