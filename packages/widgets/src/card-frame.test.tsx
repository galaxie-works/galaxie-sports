import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CardFrame, GS_CARD_RARITIES, isCardRarity } from './index.js';

afterEach(cleanup);

describe('<CardFrame> (#1822)', () => {
  it('desenha borda, placa e selo de cada raridade, decorativa', () => {
    for (const rarity of GS_CARD_RARITIES) {
      const { container, unmount } = render(<CardFrame rarity={rarity} />);
      const svg = container.querySelector('svg.gs-card-frame')!;
      expect(svg.getAttribute('data-rarity')).toBe(rarity);
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      expect(svg.getAttribute('viewBox')).toBe('0 0 300 400');
      expect(svg.querySelector('rect.gs-card-plate')).toBeTruthy();
      expect(svg.querySelector('path[fill-rule="evenodd"]')).toBeTruthy();
      unmount();
    }
  });

  it('a cor vem do tema (--gs-card-<raridade>) com o padrão Galaxie de reserva', () => {
    const { container } = render(<CardFrame rarity="historic" />);
    expect(container.querySelector('path[fill-rule="evenodd"]')!.getAttribute('fill')).toBe(
      'var(--gs-card-historic, #D08A1B)',
    );
  });

  it('a lendária usa o prisma em gradiente, com id próprio por moldura', () => {
    const { container } = render(
      <>
        <CardFrame rarity="legendary" />
        <CardFrame rarity="legendary" />
      </>,
    );
    const grads = [...container.querySelectorAll('linearGradient')];
    expect(grads).toHaveLength(2);
    expect(grads[0]!.id).not.toBe(grads[1]!.id);
    expect(grads[0]!.querySelectorAll('stop')).toHaveLength(4);
    expect(grads[0]!.querySelector('stop')!.getAttribute('stop-color')).toBe(
      'var(--gs-card-legendary-1, #7CF5FF)',
    );
    const border = container.querySelector('path[fill-rule="evenodd"]')!;
    expect(border.getAttribute('fill')).toBe(`url(#${grads[0]!.id})`);
  });

  it('sem placa quando pedido; raridade desconhecida não é aceita', () => {
    const { container } = render(<CardFrame rarity="common" plate={false} />);
    expect(container.querySelector('rect.gs-card-plate')).toBeNull();
    expect(isCardRarity('rare')).toBe(true);
    expect(isCardRarity('epic')).toBe(false);
    expect(isCardRarity(null)).toBe(false);
  });
});
