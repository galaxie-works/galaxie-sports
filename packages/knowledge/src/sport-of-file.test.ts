import { describe, expect, it } from 'vitest';

import { KNOWLEDGE_SPORTS, SOURCE_FILE_SPORT_PATTERN, loadKnowledge, sportOfKnowledgeFile } from './load.js';

/** O que o Postgres faz com `substring(x from padrão)`: o primeiro grupo, ou null. */
const sqlSport = (sourceFile: string) => new RegExp(SOURCE_FILE_SPORT_PATTERN).exec(sourceFile)?.[1] ?? null;

describe('esporte pelo arquivo da base (#1455)', () => {
  it('pasta do esporte ou começo do nome do arquivo de competições', () => {
    expect(sportOfKnowledgeFile('football/teams/br.yaml')).toBe('football');
    expect(sportOfKnowledgeFile('basketball/derbies/ar.yaml')).toBe('basketball');
    expect(sportOfKnowledgeFile('competitions/football.yaml')).toBe('football');
    expect(sportOfKnowledgeFile('competitions/football-europe-world.yaml')).toBe('football');
    expect(sportOfKnowledgeFile('competitions/formula-1.yaml')).toBe('formula-1');
    expect(sportOfKnowledgeFile('competitions/geral.yaml')).toBeNull();
    expect(sportOfKnowledgeFile('copy/pt-BR.yaml')).toBeNull();
  });

  it('a regra do SQL (source_file gravado no perfil) é a mesma do TypeScript', () => {
    const rels = [
      ...KNOWLEDGE_SPORTS.flatMap((s) => [
        `${s}/teams/br.yaml`,
        `competitions/${s}.yaml`,
        `competitions/${s}-x.yaml`,
      ]),
      'competitions/geral.yaml',
      'copy/pt-BR.yaml',
      'glossary/pt-BR.yaml',
    ];
    for (const rel of rels) expect(sqlSport(`data/knowledge/${rel}`), rel).toBe(sportOfKnowledgeFile(rel));
  });

  it('todo arquivo de competições da base diz o esporte no nome', async () => {
    const kb = await loadKnowledge();
    const files = kb.competitions.map((x) => x.file);
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((f) => sportOfKnowledgeFile(f) === null)).toEqual([]);
  });
});
