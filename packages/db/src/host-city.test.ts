import { describe, expect, it } from 'vitest';

import { HOST_CITY_I18N, hostCityName } from './schema/multisport.js';

describe('hostCityName', () => {
  it('traduz a cidade-sede para pt e es', () => {
    expect(hostCityName('London', 'pt-BR')).toBe('Londres');
    expect(hostCityName('Tokyo', 'es-AR')).toBe('Tokio');
    expect(hostCityName('Beijing', 'es')).toBe('Pekín');
  });

  it('mantém o nome gravado em inglês e nas cidades sem tradução', () => {
    expect(hostCityName('London', 'en')).toBe('London');
    expect(hostCityName('Lima', 'pt-BR')).toBe('Lima');
    expect(hostCityName('Havana', 'pt-BR')).toBe('Havana');
  });

  it('não traz entrada vazia', () => {
    for (const names of Object.values(HOST_CITY_I18N)) {
      expect(Object.keys(names).length).toBeGreaterThan(0);
    }
  });
});
