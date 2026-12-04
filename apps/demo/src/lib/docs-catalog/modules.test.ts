import { loadCatalog } from '@galaxie/billing';
import { describe, expect, it } from 'vitest';

import { PATH_PLAN } from '@/lib/cosmos/data-questions';
import { LOCALES } from '@/lib/i18n/config';
import { getDictionary } from '@/lib/i18n/dictionary';

import { docModules, docPlans, undocumentedModules } from './modules';

describe('docs Módulos e planos e Cosmos lendo o catálogo (#1448)', () => {
  const catalog = loadCatalog();

  it('nenhum módulo de dados `available` do yaml fica sem rotas e texto na página', () => {
    expect(undocumentedModules(catalog)).toEqual([]);
    const ids = docModules(catalog).map((m) => m.id);
    expect(ids).toEqual(['core_data', 'where_to_watch', 'semantic', 'live_intelligence', 'multisport']);
    for (const locale of LOCALES) {
      const list = getDictionary(locale).docs.modules.list;
      for (const m of docModules(catalog)) {
        expect(list[m.text].name, `${locale} ${m.id}`).toBeTruthy();
        expect(list[m.text].what, `${locale} ${m.id}`).toBeTruthy();
      }
    }
  });

  it('módulo fechado ou por contrato não aparece; muda quando o status muda no yaml', () => {
    const closed = {
      ...catalog.modules,
      multisport: { ...catalog.modules.multisport, status: 'contract' as const },
    };
    expect(docModules({ modules: closed }).map((m) => m.id)).not.toContain('multisport');
  });

  it('todos os planos do yaml, na ordem do arquivo; o plano com tudo mostra "todos os módulos"', () => {
    const plans = docPlans(catalog);
    expect(plans.map((p) => p.id)).toEqual(Object.keys(catalog.plans));
    expect(plans.find((p) => p.id === 'enterprise')?.modules).toBeNull();
    expect(plans.find((p) => p.id === 'fan_experience')).toEqual({
      id: 'fan_experience',
      name: 'Fan Experience',
      modules: ['core_data', 'where_to_watch', 'semantic'],
    });
    // plano novo no yaml entra na página sem mudar código
    const extra = { ...catalog.plans, regional: { ...catalog.plans.core_data!, name: 'Regional' } };
    expect(docPlans({ modules: catalog.modules, plans: extra }).at(-1)).toMatchObject({ id: 'regional' });
  });

  it('Cosmos: os módulos das rotas presas a módulo existem no catálogo e cobrem os módulos de dados', () => {
    const modules = new Set(PATH_PLAN.flatMap((p) => (p.module ? [p.module] : [])));
    for (const m of modules) expect(catalog.modules, m).toHaveProperty(m);
    const data = Object.entries(catalog.modules)
      .filter(([id, d]) => d.kind === 'data' && id !== 'core_data')
      .map(([id]) => id);
    for (const m of data) expect(modules, m).toContain(m);
  });
});
