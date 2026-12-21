import type { Vars } from './i18n/text';
import type { LegalIdentity } from './site';

export interface LegalSection {
  title: string;
  body: string;
}

/** Os valores preenchidos da empresa e do encarregado; o que é `null` fica de fora. */
export function legalVars(identity: LegalIdentity): Vars {
  return Object.fromEntries(
    Object.entries(identity).filter((entry): entry is [string, string] => Boolean(entry[1])),
  );
}

/** As seções que podem ir ao ar: a que cita um valor que ainda não existe não aparece (#1856). */
export function visibleSections(
  sections: Record<string, LegalSection>,
  vars: Vars,
): [string, LegalSection][] {
  return Object.entries(sections).filter(([, section]) =>
    [...section.body.matchAll(/\{(\w+)\}/g)].every(([, name]) => name! in vars),
  );
}
