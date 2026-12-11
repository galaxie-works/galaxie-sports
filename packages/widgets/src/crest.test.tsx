import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { Crest, nameShown } from './core/react.js';

afterEach(cleanup);

describe('Crest e o leitor de tela (#2194)', () => {
  it('escudo sozinho é anunciado pelo nome', () => {
    const { container } = render(<Crest src="https://cdn.example/fla.png" name="Flamengo" />);
    const img = container.querySelector('img')!;
    expect(img.getAttribute('alt')).toBe('Flamengo');
    expect(img.hasAttribute('aria-hidden')).toBe(false);
  });

  it('com o nome ao lado, imagem e iniciais ficam mudas', () => {
    const img = render(
      <Crest decorative src="https://cdn.example/fla.png" name="Flamengo" />,
    ).container.querySelector('img')!;
    expect(img.getAttribute('alt')).toBe('');
    expect(img.getAttribute('aria-hidden')).toBe('true');
    const span = render(<Crest decorative src={null} name="Flamengo" />).container.querySelector(
      '.gs-initials',
    )!;
    expect(span.getAttribute('aria-hidden')).toBe('true');
    expect(span.hasAttribute('role')).toBe(false);
    expect(span.hasAttribute('aria-label')).toBe(false);
  });

  it('nunca anuncia o "?" de reserva', () => {
    for (const name of ['?', '', '  ']) {
      const { container } = render(<Crest src={null} name={name} />);
      const span = container.querySelector('.gs-initials')!;
      expect(span.getAttribute('aria-hidden')).toBe('true');
      expect(span.getAttribute('aria-label')).toBeNull();
      cleanup();
      const img = render(<Crest src="https://cdn.example/x.png" name={name} />).container.querySelector(
        'img',
      )!;
      expect(img.getAttribute('alt')).toBe('');
      cleanup();
    }
  });

  it('as iniciais sem decorative seguem como imagem com rótulo', () => {
    const span = render(<Crest src={null} name="Flamengo" />).container.querySelector('.gs-initials')!;
    expect(span.getAttribute('role')).toBe('img');
    expect(span.getAttribute('aria-label')).toBe('Flamengo');
  });

  it('nameShown: com sigla ao lado o escudo segue anunciando o nome completo', () => {
    expect(nameShown({ name: 'Flamengo', short_name: 'FLA' })).toBe(false);
    expect(nameShown({ name: 'Flamengo', short_name: null })).toBe(true);
    expect(nameShown({ name: 'Flamengo', short_name: 'Flamengo' })).toBe(true);
    expect(nameShown(null)).toBe(true);
    expect(nameShown({ name: 'Flamengo', short_name: '' })).toBe(false); // `'' ?? name` mostra vazio
  });
});
