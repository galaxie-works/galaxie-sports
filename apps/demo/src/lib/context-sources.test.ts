import { describe, expect, it } from 'vitest';

import { contextSources } from './context-sources';

const id = '0199a1b2-0000-7000-8000-000000000001';

describe('fontes do texto de IA (#67)', () => {
  it('nomeia cada fonte uma vez e junta os links do regulamento', () => {
    expect(
      contextSources([
        { kind: 'core', ref: `core.event:${id}`, url: null },
        { kind: 'core', ref: `core.event_incident:${id}`, url: null },
        { kind: 'rules', ref: 'config/rules/copa-do-brasil.yaml', url: null },
        { kind: 'rules', ref: 'regulamento', url: 'https://www.cbf.com.br/a.pdf' },
        { kind: 'rules', ref: 'regulamento', url: 'https://www.cbf.com.br/a.pdf' },
        { kind: 'core', ref: 'core.standing', url: null },
      ]),
    ).toEqual([
      { key: 'event', urls: [] },
      { key: 'incidents', urls: [] },
      { key: 'rules', urls: ['https://www.cbf.com.br/a.pdf'] },
      { key: 'standings', urls: [] },
    ]);
  });

  it('não mostra referência interna sem nome', () => {
    expect(contextSources([{ kind: 'core', ref: 'core.tabela_nova', url: null }])).toEqual([]);
  });
});
