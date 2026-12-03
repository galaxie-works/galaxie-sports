/** Cores do cliente como variáveis CSS. Só `#RRGGBB` passa (a API já confere; aqui é a segunda trava). */
const HEX = /^#[0-9A-Fa-f]{6}$/;

export function brandStyle(primary: string, accent: string | null): Record<string, string> {
  const p = HEX.test(primary) ? primary : '#0B5FFF';
  const a = accent && HEX.test(accent) ? accent : p;
  return { '--brand': p, '--brand-accent': a, '--brand-contrast': contrastOn(p) };
}

/** Texto preto ou branco sobre a cor, pelo contraste (WCAG). */
export function contrastOn(hex: string): string {
  const ch = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const l = 0.2126 * ch(1) + 0.7152 * ch(3) + 0.0722 * ch(5);
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.05 ? '#FFFFFF' : '#000000';
}
