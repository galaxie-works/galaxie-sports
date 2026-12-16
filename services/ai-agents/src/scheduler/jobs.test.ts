import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Database } from '@galaxie/db';
import { AI_JOB_VOLUMES, SCHEDULED_JOBS, scheduleKey, settingDef } from '@galaxie/runtime-config';
import { envKey, scheduleFromEnv as scheduleJobs } from '@galaxie/scheduler';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { AGENT_JOBS } from './jobs.js';

/** A agenda dos agentes com as sobrescritas do ambiente. */
const scheduleFromEnv = (env: NodeJS.ProcessEnv) => scheduleJobs(env, AGENT_JOBS);

describe('agenda dos agentes de IA', () => {
  it('só os agentes de IA, na ordem da agenda', () => {
    const jobs = scheduleFromEnv({ SCHEDULE_CONTEXT_RUN: 'off' });
    expect(jobs.map((j) => j.name)).toEqual([
      'recap-run',
      'wtw-run',
      'wtw-channel',
      'related-run',
      'wtw-rights',
      'review-suggestions',
      'lineups-revisit',
      'lineups-pages',
      'curator-run',
      'channel-lists',
    ]);
  });

  it('curador semântico uma vez por semana, abrindo o PR pela API (#59)', () => {
    const job = scheduleFromEnv({}).find((j) => j.name === 'curator-run')!;
    expect(job).toMatchObject({ cron: '0 6 * * 1', script: 'dist/cli/curator-run.js', args: ['--pr-api'] });
  });

  it('revisita a grade de canais e ofertas uma vez por semana, com teto de pesquisas por execução', () => {
    const job = scheduleFromEnv({}).find((j) => j.name === 'lineups-revisit')!;
    expect(job).toMatchObject({
      cron: '50 4 * * 1',
      script: 'dist/cli/lineups-research.js',
      args: ['--revisitar', '--dias', '30', '--max', '4', '--max-paginas', '10'],
    });
    expect(scheduleFromEnv({ SCHEDULE_LINEUPS_REVISIT: 'off' })).not.toContainEqual(
      expect.objectContaining({ name: 'lineups-revisit' }),
    );
  });

  it('confirma a grade pela página oficial uma vez por dia, depois da revisita', () => {
    const job = scheduleFromEnv({}).find((j) => j.name === 'lineups-pages')!;
    expect(job).toMatchObject({
      cron: '20 5 * * *',
      script: 'dist/cli/lineups-pages.js',
      args: ['--max-paginas', '20'],
    });
    expect(scheduleFromEnv({ SCHEDULE_LINEUPS_PAGES: 'off' })).not.toContainEqual(
      expect.objectContaining({ name: 'lineups-pages' }),
    );
  });

  it('confere as sobras das listas de canais a cada 10 min, repetindo as que falharam', () => {
    const job = scheduleFromEnv({}).find((j) => j.name === 'channel-lists')!;
    expect(job).toMatchObject({
      cron: '*/10 * * * *',
      script: 'dist/cli/channel-lists.js',
      args: ['--max', '10', '--repetir-falhas'],
    });
  });

  it('só a revisão de sugestões e as listas de canais pulam a subida sem trabalho (idleCheck)', async () => {
    const gated = AGENT_JOBS.filter((j) => j.idleCheck).map((j) => j.name);
    expect(gated).toEqual(['review-suggestions', 'channel-lists']);
    // a consulta usa a mesma fila da CLI: com o banco respondendo "nada", não há trabalho
    const none = { execute: async () => [{ found: false }] } as unknown as Database;
    const review = AGENT_JOBS.find((j) => j.name === 'review-suggestions')!;
    expect(await review.idleCheck!.hasWork(none, {})).toBe(false);
    const some = { execute: async () => [{ found: true }] } as unknown as Database;
    expect(await review.idleCheck!.hasWork(some, {})).toBe(true);
  });

  it('cada job aponta para um CLI que existe no pacote (dist/cli/x.js ← src/cli/x.ts)', () => {
    for (const job of AGENT_JOBS) {
      const match = /^dist\/cli\/([a-z0-9-]+)\.js$/.exec(job.script);
      expect(match, `${job.name}: ${job.script}`).not.toBeNull();
      expect(existsSync(new URL(`../cli/${match![1]}.ts`, import.meta.url)), job.script).toBe(true);
    }
  });

  it('volume de cada execução vem do painel (#1443): padrão igual ao de antes, env efetivo nos args', () => {
    const byName = (name: string) => AGENT_JOBS.find((j) => j.name === name)!;
    expect(byName('wtw-run').args).toEqual(['--limite', '100', '--chamadas', '2']);
    expect(byName('wtw-channel').args).toEqual(['--chamadas', '2']);
    expect(byName('wtw-rights').args).toEqual(['--chamadas', '4']);
    expect(byName('review-suggestions').args).toEqual(['--max', '10']);
    const env = { AI_JOB_WTW_RUN_CALLS: '5', AI_JOB_LINEUPS_REVISIT_DAYS: '14', AI_JOB_REVIEW_MAX: '999' };
    expect(byName('wtw-run').argsFor!(env)).toEqual(['--limite', '100', '--chamadas', '5']);
    expect(byName('lineups-revisit').argsFor!(env)).toEqual([
      '--revisitar',
      '--dias',
      '14',
      '--max',
      '4',
      '--max-paginas',
      '10',
    ]);
    // fora da faixa do painel: fica o padrão
    expect(byName('review-suggestions').argsFor!(env)).toEqual(['--max', '10']);
    // toda chave de volume é de um job dos agentes e está no registro como inteiro do perfil agents
    for (const v of AI_JOB_VOLUMES) {
      expect(byName(v.job), v.key).toBeDefined();
      expect(settingDef(v.key), v.key).toMatchObject({
        type: 'int',
        services: ['agents'],
        default: String(v.default),
      });
    }
  });

  it('nenhum cron de IA repetido no compose de produção (vazio = o do registro)', () => {
    const path = fileURLToPath(new URL('../../../../infra/vps-telemetry/compose.yml', import.meta.url));
    const prod = parse(readFileSync(path, 'utf8'), { merge: true }) as {
      services: Record<string, { environment?: Record<string, string> }>;
    };
    const env = prod.services.agents?.environment ?? {};
    for (const j of AGENT_JOBS) {
      const v = env[envKey(j.name)];
      if (v !== undefined) expect(v, j.name).toBe('${' + envKey(j.name) + ':-}');
    }
  });

  it('o registro do painel de Operação (@galaxie/runtime-config) tem a mesma agenda padrão e o mesmo perfil', () => {
    const fromCode = AGENT_JOBS.map((j) => ({ name: j.name, service: 'agents', cron: j.cron }));
    expect(
      SCHEDULED_JOBS.filter((j) => j.service === 'agents').map(({ name, service, cron }) => ({
        name,
        service,
        cron,
      })),
    ).toEqual(fromCode);
    for (const j of fromCode) expect(scheduleKey(j.name)).toBe(envKey(j.name));
  });
});

describe('stack de dev do NAS (infra/nas-dev/compose.yml): serviço agents', () => {
  const composePath = fileURLToPath(new URL('../../../../infra/nas-dev/compose.yml', import.meta.url));
  const compose = parse(readFileSync(composePath, 'utf8'), { merge: true }) as {
    services: Record<string, { environment?: Record<string, string> }>;
  };
  const environment = compose.services.agents?.environment ?? {};

  it('nenhum job dos agentes está agendado por padrão', () => {
    // sem nenhum ajuste: cada SCHEDULE_<JOB> da stack vale "off" (o ${VAR:-off} resolve para off)
    const env = Object.fromEntries(
      Object.entries(environment).map(([k, v]) => [k, String(v).replace(/\$\{[A-Z0-9_]+:-([^}]*)\}/g, '$1')]),
    );
    expect(scheduleFromEnv(env).map((j) => j.name)).toEqual([]);
  });

  it('cada job do código tem a sua variável SCHEDULE_ na stack (job novo sem ela ficaria ligado)', () => {
    const declared = Object.keys(environment).filter((k) => k.startsWith('SCHEDULE_'));
    expect(declared.sort()).toEqual(AGENT_JOBS.map((j) => envKey(j.name)).sort());
  });
});
