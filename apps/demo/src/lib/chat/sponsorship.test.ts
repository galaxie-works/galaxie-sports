import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.fn();
// transação: begin, commit e rollback respondem sozinhos; o resto passa pelo mesmo `query`
const clientQuery = (sql: string, params?: unknown[]) =>
  /^(begin|commit|rollback)$/.test(sql) ? Promise.resolve({ rows: [] }) : query(sql, params);
vi.mock('@/lib/auth/db', () => ({
  pool: {
    query: (...a: unknown[]) => query(...a),
    connect: async () => ({ query: clientQuery, release: () => {} }),
  },
}));

const { saveChatSponsorship, deleteChatSponsorship } = await import('./sponsorship');

const TENANT = '0190a1b2-0000-7000-8000-000000000001';
const ID = '0190a1b2-0000-7000-8000-0000000000aa';
const value = {
  sponsorId: '0190a1b2-0000-7000-8000-0000000000bb',
  scope: 'tenant' as const,
  eventId: null,
  competitionId: null,
  startsAt: null,
  endsAt: null,
  pinnedText: null,
  brandColor: '#112233',
};

beforeEach(() => {
  query.mockReset();
});

/** Responde o patrocinador, a alteração (`changed` linhas) e a conferência de existência. */
function answer(changed: number, exists: boolean) {
  query.mockImplementation(async (sql: string) => {
    if (sql.includes('from engage.sponsor')) return { rows: [{}], rowCount: 1 };
    if (/^\s*(update|delete)/.test(sql)) return { rows: changed ? [{ id: ID }] : [], rowCount: changed };
    if (sql.includes('select 1 from chat.sponsorship')) return { rows: [], rowCount: exists ? 1 : 0 };
    throw new Error(`consulta inesperada: ${sql}`);
  });
}

describe('patrocínio da sala: gravação concorrente (#1778)', () => {
  it('a alteração confere a versão lida e avança a hora', async () => {
    answer(1, true);
    await expect(
      saveChatSponsorship({ tenantId: TENANT, id: ID, version: '1796368871191458', value, actor: 'a' }),
    ).resolves.toBe(ID);
    const [sql, params] = query.mock.calls.find(([s]) => /^\s*update/.test(s as string))!;
    expect(sql).toContain('$11::text is null or');
    expect(sql).toContain("cs.updated_at + interval '1 microsecond'");
    expect((params as unknown[]).at(-1)).toBe('1796368871191458');
  });

  it('outra pessoa gravou no meio: recusa com stale, sem passar por cima', async () => {
    answer(0, true);
    await expect(
      saveChatSponsorship({ tenantId: TENANT, id: ID, version: '1', value, actor: 'a' }),
    ).rejects.toMatchObject({ code: 'stale' });
  });

  it('apagado no meio: notFound', async () => {
    answer(0, false);
    await expect(
      saveChatSponsorship({ tenantId: TENANT, id: ID, version: '1', value, actor: 'a' }),
    ).rejects.toMatchObject({ code: 'notFound' });
  });

  it('apagar confere a versão: alterado no meio recusa com stale', async () => {
    answer(0, true);
    await expect(deleteChatSponsorship(TENANT, ID, '1')).rejects.toMatchObject({ code: 'stale' });
    answer(1, true);
    await expect(deleteChatSponsorship(TENANT, ID, '2')).resolves.toBeUndefined();
    expect(query.mock.calls.at(-1)![1]).toEqual([TENANT, ID, '2']);
  });
});
