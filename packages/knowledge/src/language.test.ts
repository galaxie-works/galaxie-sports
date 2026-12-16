import { describe, expect, it } from 'vitest';
import { guessLanguage, languageOf } from './language.js';

describe('idioma dos textos livres (#2082)', () => {
  it('reconhece inglês, sem confundir com português e espanhol', () => {
    expect(guessLanguage('Founded in 1889 by members of the local rowing club.')).toBe('en');
    expect(guessLanguage('Fundado em 1880 como St. Mark’s; adotou o nome Manchester City em 1894.')).toBe(
      'pt',
    );
    expect(guessLanguage('Fue fundado en 1905 y es el club más popular del país.')).toBe('es');
  });

  it('locale en tem idioma próprio', () => {
    expect(languageOf('en')).toBe('en');
    expect(languageOf('es-AR')).toBe('es');
    expect(languageOf('pt-BR')).toBe('pt');
  });
});
