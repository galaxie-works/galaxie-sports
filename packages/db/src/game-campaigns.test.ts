import { describe, expect, it } from 'vitest';
import { campaignChecklist, type CampaignPolicy } from './game-campaigns.js';

const policy: CampaignPolicy = {
  maxValue: 100,
  legalClassificationRequired: true,
  excludedRegions: ['Quebec'],
};
const prize = (kind: string, unitValue: number | null = 50) => ({ kind, unitValue });
const state = (items: ReturnType<typeof campaignChecklist>) =>
  Object.fromEntries(items.map((i) => [i.key, i.state]));

describe('lista de checagem do país antes de publicar Prêmio (#1730)', () => {
  it('Campanha com prêmio: pendências da ficha travam até serem resolvidas', () => {
    const c = { legalClassification: null, organizerAccepted: false, prizes: [prize('coupon', 150)] };
    expect(state(campaignChecklist(policy, c))).toEqual({
      legal_classification: 'pending',
      organizer: 'pending',
      prize_cap: 'pending',
      raffle: 'not_applicable',
      excluded_regions: 'pending',
      minimum_age: 'done',
    });
    const ok = {
      legalClassification: 'Concurso cultural',
      organizerAccepted: true,
      prizes: [prize('coupon')],
    };
    expect(campaignChecklist(policy, ok, ['excluded_regions']).every((i) => i.state !== 'pending')).toBe(
      true,
    );
    // só a região excluída é confirmada pelo organizador; o resto sai da própria Campanha
    expect(
      campaignChecklist(policy, ok)
        .filter((i) => i.confirm)
        .map((i) => i.key),
    ).toEqual(['excluded_regions']);
  });

  it('ficha sem exclusões, sem teto e sem exigir classificação: nada a confirmar', () => {
    const open: CampaignPolicy = { maxValue: null, legalClassificationRequired: false, excludedRegions: [] };
    const c = { legalClassification: null, organizerAccepted: true, prizes: [prize('physical', 9_999)] };
    expect(campaignChecklist(open, c).some((i) => i.state === 'pending')).toBe(false);
  });

  it('só selo de reconhecimento não é campanha com prêmio', () => {
    const c = { legalClassification: null, organizerAccepted: false, prizes: [prize('badge', null)] };
    expect(campaignChecklist(policy, c).every((i) => i.state === 'not_applicable')).toBe(true);
  });
});
