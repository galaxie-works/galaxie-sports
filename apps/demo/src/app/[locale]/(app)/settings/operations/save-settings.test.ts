/**
 * Gravar vários ajustes de uma vez (#2125): confere todos antes, grava numa transação só e o erro leva o rótulo do
 * ajuste, não a chave técnica.
 */
import { POSTGAME_APIS, postgameIntervalKey, postgameModeKey, settingDef } from '@galaxie/runtime-config';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { settingText } from '@/components/ops/format';
import { getDictionary } from '@/lib/i18n/dictionary';

const requireAdmin = vi.fn();
const query = vi.fn();
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/server', () => ({ connection: async () => {} }));
vi.mock('@/lib/auth/admin', () => ({ requireAdmin: () => requireAdmin() }));
vi.mock('@/lib/auth/db', () => ({
  pool: {
    query: (...a: unknown[]) => query(...a),
    connect: async () => ({ query: (...a: unknown[]) => query(...a), release: () => {} }),
  },
}));
vi.mock('@/lib/i18n/server', () => ({ getRequestLocale: async () => 'pt-BR' }));

const { saveSettings } = await import('./actions');
const T = getDictionary('pt-BR').ops;

const [a, b] = POSTGAME_APIS;
const sql = () => query.mock.calls.map(([s]) => String(s));
const writes = () =>
  sql().filter((s) => /insert into ops\.runtime_setting \(|delete from ops\.runtime_setting /.test(s));

beforeEach(() => {
  [requireAdmin, query].forEach((m) => m.mockReset());
  requireAdmin.mockResolvedValue({ email: 'teste.admin@galaxie.test' });
  query.mockResolvedValue({ rows: [] });
});

describe('saveSettings (#2125)', () => {
  it('um valor inválido no meio não grava nenhum, e o erro diz o rótulo do ajuste', async () => {
    const res = await saveSettings({
      save: { [postgameModeKey(a!)]: 'off', [postgameIntervalKey(a!)]: 'abc', [postgameModeKey(b!)]: 'off' },
    });
    expect(res.ok).toBe(false);
    const label = settingText(T, settingDef(postgameIntervalKey(a!))!).label;
    expect(res.error?.startsWith(`${label}: `)).toBe(true);
    expect(res.error).not.toContain(postgameIntervalKey(a!));
    expect(sql().some((s) => s === 'begin')).toBe(false);
    expect(writes()).toEqual([]);
  });

  it('apaga e grava tudo numa transação só', async () => {
    // as duas chaves já têm sobrescrita: apagar uma e trocar a outra são duas gravações
    query.mockImplementation(async (s: string) => ({ rows: /for update/.test(s) ? [{ value: '20' }] : [] }));
    const res = await saveSettings({
      reset: [postgameIntervalKey(b!)],
      save: { [postgameModeKey(a!)]: 'off' },
    });
    expect(res.ok).toBe(true);
    expect(sql().filter((s) => s === 'begin')).toHaveLength(1);
    expect(sql().filter((s) => s === 'commit')).toHaveLength(1);
    expect(writes()).toHaveLength(2);
  });

  it('chave desconhecida é recusada sem gravar', async () => {
    const res = await saveSettings({ reset: ['NAO_EXISTE'] });
    expect(res).toEqual({ ok: false, error: T.errors.unknown });
    expect(writes()).toEqual([]);
  });

  it('sem sessão de admin nada é lido nem gravado', async () => {
    requireAdmin.mockRejectedValue(new Error('NEXT_REDIRECT'));
    await expect(saveSettings({ save: { [postgameModeKey(a!)]: 'off' } })).rejects.toThrow('NEXT_REDIRECT');
    expect(query).not.toHaveBeenCalled();
  });
});
