/** Ficha do lutador de MMA (`bio_facts.fighter`, #2734) no formato do contrato; o que falta é null. */
import type { FighterProfile } from '@galaxie/contracts';
import type { ParticipantBioFacts } from '@galaxie/db';

export function fighterProfile(p: {
  birthDate: string | null;
  bioFacts: ParticipantBioFacts | null;
}): FighterProfile {
  const f = p.bioFacts?.fighter ?? {};
  return {
    nickname: f.nickname ?? null,
    gender: f.gender ?? null,
    birth_date: p.birthDate,
    height_cm: f.height_cm ?? null,
    weight_kg: f.weight_kg ?? null,
    reach_cm: f.reach_cm ?? null,
    stance: f.stance ?? null,
    category: f.category ?? null,
    gym: f.gym ?? null,
    record: f.record ?? null,
  };
}
