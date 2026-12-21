import { AI_JOB_VOLUMES, SCHEDULED_JOBS, SETTINGS } from '@galaxie/runtime-config';
import { describe, expect, it } from 'vitest';

import { groupJobs, jobArea, jobsWithArea } from './job-areas';
import { settingPage } from './setting-page';

describe('Agenda dos jobs agrupada por área (#1075)', () => {
  it('todo job do registro tem área', () => {
    expect(jobsWithArea().sort()).toEqual(SCHEDULED_JOBS.map((j) => j.name).sort());
  });

  it('os 36 ajustes da Agenda (31, o live-sports da #2744, o tenant-lifecycle da F3, o usage-alerts e o close-month da F6, o curator-run do #59) e o volume dos jobs de IA (#1443)', () => {
    const schedule = SETTINGS.filter((d) => settingPage(d.key)?.item === 'schedule');
    expect(schedule).toHaveLength(36 + AI_JOB_VOLUMES.length);
    expect(schedule.filter((d) => d.job)).toHaveLength(SCHEDULED_JOBS.length);
  });

  it('grupos na ordem fixa, linhas em ordem alfabética e busca sem acento', () => {
    const rows = [
      { job: 'wtw-run', label: 'Onde assistir', key: 'SCHEDULE_WTW_RUN' },
      { job: 'live-run', label: 'Ao vivo', key: 'SCHEDULE_LIVE_RUN' },
      { job: 'recap-run', label: 'Crônica', key: 'SCHEDULE_RECAP_RUN' },
      { job: 'data-retention', label: 'Retenção', key: 'SCHEDULE_DATA_RETENTION' },
    ];
    const groups = groupJobs(rows);
    expect(groups.map((g) => g.area)).toEqual(['live', 'ai', 'maintenance']);
    expect(groups[1]!.rows.map((r) => r.label)).toEqual(['Crônica', 'Onde assistir']);
    expect(groupJobs(rows, 'cronica').flatMap((g) => g.rows.map((r) => r.job))).toEqual(['recap-run']);
    expect(groupJobs(rows, 'SCHEDULE_DATA').flatMap((g) => g.rows.map((r) => r.job))).toEqual([
      'data-retention',
    ]);
    expect(jobArea('job-novo')).toBe('maintenance');
  });
});
