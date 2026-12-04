import { describe, expect, it } from 'vitest';

import { readTrialDays } from './tenants.js';

describe('readTrialDays (o painel manda nos dias do teste, decisão de 03/12)', () => {
  it('usa TRIAL_DAYS; sem valor ou inválido, o padrão do registro (30)', async () => {
    expect(await readTrialDays(undefined, { TRIAL_DAYS: '45' })).toBe(45);
    expect(await readTrialDays(undefined, {})).toBe(30);
    expect(await readTrialDays(undefined, { TRIAL_DAYS: '0' })).toBe(30);
    expect(await readTrialDays(undefined, { TRIAL_DAYS: 'abc' })).toBe(30);
  });
});
