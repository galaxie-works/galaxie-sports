import { useId } from 'react';

/** Raridades do Catálogo (`game.catalog_collection_card.rarity`). */
export const GS_CARD_RARITIES = ['common', 'special', 'rare', 'historic', 'legendary'] as const;
export type GsCardRarity = (typeof GS_CARD_RARITIES)[number];

export const isCardRarity = (r: unknown): r is GsCardRarity =>
  typeof r === 'string' && (GS_CARD_RARITIES as readonly string[]).includes(r);

/**
 * Cor base de cada moldura (guia de arte, seção 3). O cliente troca pelo tema com as variables
 * `--gs-card-<raridade>` (e `--gs-card-legendary-1` a `-4` no prisma); estas são a reserva da Galaxie.
 */
export const GS_CARD_FRAME_COLORS: Record<Exclude<GsCardRarity, 'legendary'>, string> = {
  common: '#6B7280',
  special: '#4F7CAC',
  rare: '#5B2A86',
  historic: '#D08A1B',
};
export const GS_CARD_PRISM = ['#7CF5FF', '#B98CFF', '#FFD36E', '#FF8FB1'] as const;

// Carta 3:4 em 300×400; borda de 4% da largura (guia, seção 3) e selo de 10% no canto superior direito (3.1)
const W = 300;
const H = 400;
const B = 12;
const BADGE = 30;
const PLATE_Y = 280;

/** Contorno da borda: o retângulo de fora menos o de dentro (regra evenodd), com o canto de cada raridade. */
function borderPath(rarity: GsCardRarity): string {
  const outer = `M0 0H${W}V${H}H0Z`;
  if (rarity === 'rare') {
    // cantos facetados: corte em 45°
    const c = B + 10;
    return `${outer}M${c} ${B}H${W - c}L${W - B} ${c}V${H - c}L${W - c} ${H - B}H${c}L${B} ${H - c}V${c}Z`;
  }
  const r = rarity === 'common' ? 4 : 2;
  return (
    `${outer}M${B + r} ${B}H${W - B - r}Q${W - B} ${B} ${W - B} ${B + r}V${H - B - r}` +
    `Q${W - B} ${H - B} ${W - B - r} ${H - B}H${B + r}Q${B} ${H - B} ${B} ${H - B - r}V${B + r}Q${B} ${B} ${B + r} ${B}Z`
  );
}

/** Selo de raridade (guia, 3.1): ponto, losango, gema, louro e prisma, numa caixa de 30×30. */
function Badge({ rarity, fill }: { rarity: GsCardRarity; fill: string }) {
  const s = BADGE;
  const c = s / 2;
  const shape = (() => {
    switch (rarity) {
      case 'common':
        return <circle cx={c} cy={c} r={6} fill={fill} />;
      case 'special':
        return (
          <>
            <path d={`M${c} 6L${s - 6} ${c}L${c} ${s - 6}L6 ${c}Z`} fill={fill} />
            <path
              d={`M${c} 11L${s - 11} ${c}L${c} ${s - 11}L11 ${c}Z`}
              fill="none"
              stroke="#0b1020"
              strokeWidth={1.2}
            />
          </>
        );
      case 'rare':
        return (
          <path
            d={`M${c} 5L${c + 3} ${c - 3}L${s - 5} ${c}L${c + 3} ${c + 3}L${c} ${s - 5}L${c - 3} ${c + 3}L5 ${c}L${c - 3} ${c - 3}Z`}
            fill={fill}
          />
        );
      case 'historic':
        return (
          <path
            d={`M${c - 4} 7A9 9 0 1 0 ${c + 4} 7`}
            fill="none"
            stroke={fill}
            strokeWidth={3}
            strokeLinecap="round"
            strokeDasharray="3 2"
          />
        );
      case 'legendary': {
        const pts = Array.from({ length: 10 }, (_, i) => {
          const a = (Math.PI / 5) * i - Math.PI / 2;
          const rr = i % 2 ? 4 : 9;
          return `${(c + rr * Math.cos(a)).toFixed(1)} ${(c + 2 + rr * Math.sin(a)).toFixed(1)}`;
        });
        return (
          <>
            <path d={`M${pts.join('L')}Z`} fill={fill} />
            <path
              d={`M${c} 1V4M${c - 8} 3L${c - 6} 6M${c + 8} 3L${c + 6} 6`}
              stroke={fill}
              strokeWidth={1.5}
              strokeLinecap="round"
            />
          </>
        );
      }
    }
  })();
  return (
    <g transform={`translate(${W - B - 4 - s} ${B + 4})`}>
      <rect width={s} height={s} rx={6} fill="rgba(11,16,32,.6)" />
      {/* contorno claro: a cor base escura (violeta) continua legível no fundo escuro */}
      <g stroke="rgba(255,255,255,.55)" strokeWidth={0.8}>
        {shape}
      </g>
    </g>
  );
}

/**
 * Moldura vetor da Carta (#1822), desenhada pela interface por cima da arte 3:4: a borda e o selo da raridade e,
 * com `plate`, a placa do título no terço de baixo (Carvão a 60%). A borda que veio na imagem gerada fica por baixo,
 * então a variação dela deixa de contar como defeito. Decorativa (`aria-hidden`): o nome e a raridade vão no rótulo
 * de quem a usa. Ocupa o pai inteiro (posição absoluta): o pai precisa de `position: relative` e proporção 3:4.
 */
export function CardFrame({ rarity, plate = true }: { rarity: GsCardRarity; plate?: boolean }) {
  const id = useId().replace(/:/g, '');
  const prism = `gs-prism-${id}`;
  const color =
    rarity === 'legendary' ? `url(#${prism})` : `var(--gs-card-${rarity}, ${GS_CARD_FRAME_COLORS[rarity]})`;
  return (
    <svg
      className="gs-card-frame"
      data-rarity={rarity}
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      {rarity === 'legendary' ? (
        <defs>
          <linearGradient id={prism} x1="0" y1="0" x2="1" y2="1">
            {GS_CARD_PRISM.map((c, i) => (
              <stop
                key={c}
                offset={i / (GS_CARD_PRISM.length - 1)}
                stopColor={`var(--gs-card-legendary-${i + 1}, ${c})`}
              />
            ))}
          </linearGradient>
        </defs>
      ) : null}
      {plate ? (
        <rect className="gs-card-plate" x={B} y={PLATE_Y} width={W - 2 * B} height={H - PLATE_Y - B} />
      ) : null}
      <path d={borderPath(rarity)} fill={color} fillRule="evenodd" />
      {rarity === 'special' || rarity === 'historic' ? (
        <rect
          x={B + 3}
          y={B + 3}
          width={W - 2 * B - 6}
          height={H - 2 * B - 6}
          rx={2}
          fill="none"
          stroke={color}
          strokeWidth={1.5}
          vectorEffect="non-scaling-stroke"
          opacity={0.8}
        />
      ) : null}
      <Badge rarity={rarity} fill={color} />
    </svg>
  );
}
