import { standingsZoneLabel, standingsZoneTone, type StandingsZoneTone } from '@galaxie/widgets';

const pctFormats = new Map<string, Intl.NumberFormat>();

/**
 * Aproveitamento do futebol americano e do beisebol: (vitórias + ½ empate) ÷ jogos, com três casas e o
 * separador do idioma (#2217). Em inglês segue a convenção americana sem o zero (".765", "1.000" invicto);
 * em português e espanhol o zero fica ("0,765", "1,000").
 * Usa o Intl com o idioma cru de propósito: o `numberFormat` leva `es` ao es-419, que escreve "0.500".
 */
export function winPct(won: number, drawn: number, played: number, locale: string): string {
  if (played <= 0) return '—';
  let fmt = pctFormats.get(locale);
  if (!fmt) {
    fmt = new Intl.NumberFormat(locale, {
      minimumFractionDigits: 3,
      maximumFractionDigits: 3,
      useGrouping: false,
    });
    pctFormats.set(locale, fmt);
  }
  const text = fmt.format((won + drawn / 2) / played);
  return locale === 'en' ? text.replace(/^0(?=\.)/, '') : text;
}

/**
 * Cor de cada faixa da tabela, uma por degrau: vaga direta (primária), vaga pela fase prévia (céu),
 * segunda copa continental (laranja), terceira (verde), repescagem contra a queda (amarelo) e queda
 * (vermelho). Qual faixa cada zona ocupa vem de `standingsZoneTone` de `@galaxie/widgets`, o mesmo
 * classificador do widget de tabela: vale para o código das regras e para o texto livre do fornecedor de
 * qualquer campeonato.
 */
const TONE_CLASS: Record<StandingsZoneTone, string> = {
  direct: 'bg-primary',
  qualifying: 'bg-sky-400',
  second: 'bg-orange-500',
  third: 'bg-success',
  relegationPlayoff: 'bg-warning',
  relegation: 'bg-destructive',
};

/** Classe da faixa de classificação (vaga, rebaixamento…); zona desconhecida fica neutra. */
export function zoneClass(description: string | null | undefined): string {
  if (!description?.trim()) return 'bg-transparent';
  const tone = standingsZoneTone(description);
  return tone ? TONE_CLASS[tone] : 'bg-muted-foreground';
}

/** Nome da zona na legenda (o mesmo do widget): código traduzido, texto do fornecedor limpo. */
export const zoneLabel = (description: string, labels: Record<string, string>): string =>
  standingsZoneLabel(description, labels);
