import { compileLists, DEFAULT_MODERATION_LISTS } from '@galaxie/engage';
import { describe, expect, it } from 'vitest';
import { pinnedTextRefused } from './sponsorship-screen';

const lists = compileLists(DEFAULT_MODERATION_LISTS);

describe('texto fixo do patrocinador (#985)', () => {
  it('recusa palavrão, que no chat só ficaria suspeito', () => {
    expect(pinnedTextRefused('Que merda de jogo', lists)).toBe(true);
    expect(pinnedTextRefused('what the fuck', lists)).toBe(true);
    expect(pinnedTextRefused('qué mierda', lists)).toBe(true);
  });

  it('aceita texto limpo', () => {
    expect(pinnedTextRefused('Oferecimento: Loja do Torcedor', lists)).toBe(false);
  });
});
