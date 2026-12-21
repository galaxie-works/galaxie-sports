import { describe, expect, it } from 'vitest';
import { eventContextLocales } from './event-context.js';

describe('eventContextLocales (#2881)', () => {
  it('es neutro lê o es-AR depois do próprio; os mercados, só o seu', () => {
    expect(eventContextLocales('es')).toEqual(['es', 'es-AR']);
    expect(eventContextLocales('es-MX')).toEqual(['es-MX']);
    expect(eventContextLocales('en')).toEqual(['en']);
  });
});
